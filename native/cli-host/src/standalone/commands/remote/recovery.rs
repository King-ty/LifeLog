//! Reconcile an interrupted push from first-parent history. An advanced
//! branch alone never proves the batch was accepted or may safely be retried.
use super::{
    super::{
        archive::{install, merge},
        transfer::BASE,
    },
    integrate,
    sync::{Session, CHANGED},
    transport::Git,
    tree, Header, Result, Transfer,
};
use serde_json::{json, Value};
use std::collections::BTreeSet;
const UNCERTAIN: &str = "sync.publishUncertain";

fn find(git: &Git<'_>, tip: &str, expected: &str, batch: &str) -> Result<Option<(String, String)>> {
    let mut cursor = tip.to_owned();
    let line = format!("TimeFlow-Batch: {batch}");
    let mut seen = BTreeSet::new();
    while cursor != expected {
        if cursor.is_empty() || !seen.insert(cursor.clone()) {
            return Err(UNCERTAIN.into());
        }
        if seen.len().is_multiple_of(100) {
            git.valid()?;
        }
        let item = git
            .call(json!({"op":"commit","oid":cursor}))
            .map_err(|_| UNCERTAIN)?;
        let parents = item["parents"].as_array().ok_or(UNCERTAIN)?;
        let parent = match parents.first() {
            Some(v) => v["sha"].as_str().ok_or(UNCERTAIN)?,
            None => "",
        };
        if item["message"]
            .as_str()
            .ok_or(UNCERTAIN)?
            .lines()
            .any(|s| s.trim() == line)
        {
            if parent != expected || parents.len() > 1 {
                return Err(UNCERTAIN.into());
            }
            return Ok(Some((
                cursor,
                item["tree"]["sha"].as_str().ok_or(UNCERTAIN)?.to_owned(),
            )));
        }
        cursor = parent.to_owned();
    }
    Ok(None)
}

fn settle(s: &Session<'_>, source: &Transfer<'_>, first: bool) -> Result<()> {
    let m = &source.meta;
    let marker = if first {
        &m["initialUpload"]
    } else {
        &m["flight"]
    };
    let batch = marker["batchId"]
        .as_str()
        .filter(|v| {
            !v.is_empty()
                && v.len() <= 80
                && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        .ok_or(UNCERTAIN)?;
    let expected = marker["expectedHead"].as_str().ok_or(UNCERTAIN)?;
    let id = &source.files["manifest.json"]["workspaceId"];
    let (workspace, checksum) = if first {
        (&marker["workspaceId"], &marker["checksum"])
    } else {
        (&marker["sent"]["id"], &marker["sent"]["checksum"])
    };
    if marker["remoteKey"] != s.target.key
        || workspace != id
        || !first
            && (m["linkedRemoteKey"] != s.target.key
                || m["baselineHead"] != expected
                || marker["captured"]["checksum"] != *checksum)
        || (!m["conflicts"].as_array().is_some_and(Vec::is_empty)
            && (first || marker["isolated"] != true))
        || m["recoveryPending"] == true
    {
        return Err(UNCERTAIN.into());
    }
    let tip = s.git.fetch()?.map(|v| v.0).unwrap_or_default();
    let accepted = if first && marker["publishing"] != true {
        None
    } else {
        find(&s.git, &tip, expected, batch)?
    };
    let mut step = json!({"op":"resolvePush","expected":source.version,"owner":m["syncOwner"],"remoteKey":s.target.key,"expectedHead":expected,"batchId":batch});
    if let Some((head, root)) = accepted {
        let remote = tree::snapshot(&s.git, &root)?;
        if remote.files["manifest.json"]["workspaceId"] != *id
            || remote.files.keys().any(|p| !source.files.contains_key(p))
        {
            return Err(BASE.into());
        }
        let current = merge::materialize(source)?;
        if remote.rows.ids().any(|id| !current.contains(id)) {
            return Err(BASE.into());
        }
        let packed = install::pack(&source.files, &current, &remote.files, &remote.rows)?;
        if packed["checksum"] != *checksum {
            return Err(BASE.into());
        }
        let mut next = s.linked(source, packed, &head)?;
        next["dirty"] = json!(integrate::changed(&next["baseline"])?);
        install::pending(&mut next)?;
        step["meta"] = next;
    } else {
        step["absent"] = Value::Bool(true);
    }
    if s.git.fetch()?.map(|v| v.0).unwrap_or_default() != tip {
        return Err(CHANGED.into());
    }
    if source.step(step)? != true {
        return Err(CHANGED.into());
    }
    Ok(())
}

// Only the lease holder can repair an abandoned owner. A command never
// delegates after changing a receipt or authorizing a new attempt.
pub fn resume(s: &Session<'_>, h: Header) -> Result<Option<(Header, bool)>> {
    let m = &h.meta;
    let first = !m["initialUpload"].is_null();
    let flight = &m["flight"];
    if !first && flight.is_null() {
        if let Some(owner) = m["syncOwner"].as_str() {
            s.release(owner)?;
            return Ok(Some((Transfer::header(s.store)?, true)));
        }
        return Ok(Some((h, false)));
    }
    if m["recoveryPending"] == true
        || !m["historyProgress"].is_null()
        || !flight.is_null()
            && (first
                || !flight["captured"]["originals"]
                    .as_object()
                    .is_some_and(|v| v.is_empty())
                || !flight["sent"]["checksum"]
                    .as_str()
                    .is_some_and(|v| v.starts_with("file-months-v2:")))
    {
        return Ok(None);
    }
    let saved = m["approvedTarget"].clone();
    s.owned(h, saved, |source| settle(s, source, first))?;
    Ok(Some((Transfer::header(s.store)?, true)))
}
