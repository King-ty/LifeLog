//! Disambiguate a local or restored pending publication. A backup may
//! identify a batch but cannot prove it happened. Reopen both immutable
//! commits and install the verified result in one guarded local journal.
use super::{
    super::archive::{install, merge, receipt},
    integrate,
    reconnect::{equivalent, same_target},
    recovery,
    sync::{Session, CHANGED},
    tree::{self, Snapshot},
    Header, Result, Transfer,
};
use serde_json::{json, Value};
const INVALID: &str = "backup.unverified";

pub fn needed(m: &Value) -> bool {
    let flight = &m["flight"];
    let current = |v: &Value| {
        v["kind"] == "timeflow-base-v1"
            && v["checksum"]
                .as_str()
                .is_some_and(|s| s.starts_with("file-months-v2:"))
            && v["order"].is_null()
    };
    (!m["baseline"].is_null() && !current(&m["baseline"]))
        || (!flight.is_null()
            && (m["recoveryPending"] == true
                || !current(&flight["sent"])
                || !current(&flight["captured"])
                || !flight["captured"]["originals"]
                    .as_object()
                    .is_some_and(|o| o.is_empty())))
}

pub fn recover(s: &Session<'_>, h: Header) -> Result<(Header, bool)> {
    let source = Transfer::inspect(s.store)?;
    let m = &source.meta;
    if *m != h.meta || m["remote"] != s.target.stored {
        return Err(CHANGED.into());
    }
    let id = &source.files["manifest.json"]["workspaceId"];
    let f = &m["flight"];
    let key = f["remoteKey"]
        .as_str()
        .or_else(|| m["linkedRemoteKey"].as_str())
        .ok_or(INVALID)?;
    if !same_target(s, key)
        || m["linkedRemoteKey"]
            .as_str()
            .is_some_and(|k| !same_target(s, k))
        || !m["linkedWorkspaceId"].is_null() && m["linkedWorkspaceId"] != *id
    {
        return Err(INVALID.into());
    }
    let receipt::Receipt {
        current,
        baseline,
        flight,
    } = receipt::load(&source)?;
    let (tip, root) = s.git.fetch()?.ok_or(INVALID)?;
    let latest = tree::list(&s.git, "", &root)?;
    if let Some(manifest) = latest.get("manifest.json") {
        let file =
            std::collections::BTreeMap::from([("manifest.json".to_owned(), manifest.clone())]);
        tree::visit(&s.git, &file, |_, text| {
            let value: Value = serde_json::from_str(text).map_err(|_| INVALID)?;
            if value["workspaceId"] != *id {
                return Err(INVALID.into());
            }
            Ok(())
        })?;
    } else if baseline.is_some() {
        return Err(INVALID.into());
    }
    let mut verified = if let Some(saved) = baseline {
        let head = m["baselineHead"].as_str().ok_or(INVALID)?;
        let object = s.git.root(head).map_err(|_| INVALID)?;
        let prior = tree::inspect_layout(&s.git, &object)?.data;
        if !equivalent(&saved, &prior)? {
            return Err(INVALID.into());
        }
        Some((head.to_owned(), prior))
    } else {
        None
    };
    let mut local = current;
    let mut conflicts = vec![];
    if let Some((sent, captured)) = flight {
        let batch = f["batchId"].as_str().ok_or(INVALID)?;
        let expected = f["expectedHead"].as_str().ok_or(INVALID)?;
        if let Some(found) = recovery::find(&s.git, &tip, expected, batch)? {
            let actual = tree::snapshot(&s.git, &found.root)?;
            if actual.files["manifest.json"]["workspaceId"] != *id {
                return Err(INVALID.into());
            }
            if found.divergent {
                let (_, prior) = verified.as_ref().ok_or(INVALID)?;
                let changed = install::pack(&prior.files, &prior.rows, &sent.files, &sent.rows)?;
                let extra = install::pack(&actual.files, &actual.rows, &sent.files, &sent.rows)?;
                if extra["originals"]
                    .as_object()
                    .ok_or(INVALID)?
                    .keys()
                    .any(|k| changed["originals"].get(k).is_some())
                {
                    return Err(INVALID.into());
                }
            } else if !equivalent(&sent, &actual)? {
                return Err(INVALID.into());
            }
            let (files, rows, extra) = integrate::combine(Some(&captured), &local, &actual)?;
            conflicts = extra;
            local = Snapshot { files, rows };
            verified = Some((found.head, actual));
        }
    }
    let mut next = if let Some((head, confirmed)) = verified {
        let packed = install::pack(&local.files, &local.rows, &confirmed.files, &confirmed.rows)?;
        let mut meta = s.linked(&source, packed, &head)?;
        meta["dirty"] = json!(integrate::changed(&meta["baseline"])?);
        meta
    } else {
        let mut meta = m.clone();
        meta["revision"] = json!(super::revision(&m["revision"], true)?);
        meta["flight"] = Value::Null;
        meta["dirty"] = json!(true);
        meta.as_object_mut()
            .ok_or(INVALID)?
            .remove("recoveryPending");
        meta
    };
    next["syncOwner"] = Value::Null;
    merge::combine(&mut next, conflicts)?;
    install::pending(&mut next)?;
    if m["recoveryPending"] == true {
        next.as_object_mut()
            .ok_or(INVALID)?
            .remove("approvedTarget");
    }
    install::guarded(&source, &local.files, &local.rows, next, false, || {
        if s.git.fetch()?.as_ref().map(|v| &v.0) != Some(&tip) {
            return Err(CHANGED.into());
        }
        Ok(())
    })?;
    Ok((Transfer::header(s.store)?, true))
}
