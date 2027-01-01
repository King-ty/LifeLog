//! Reconcile an interrupted push from first-parent history. An advanced
//! branch alone never proves the batch was accepted or may safely be retried.
use super::{
    super::{
        archive::{install, merge},
        transfer::BASE,
    },
    integrate, reconcile,
    sync::{Session, CHANGED},
    transport::Git,
    tree, Header, Result, Transfer,
};
use serde_json::{json, Value};
use std::collections::BTreeSet;
const UNCERTAIN: &str = "sync.publishUncertain";

pub(super) struct Accepted {
    pub head: String,
    pub root: String,
    pub divergent: bool,
}
pub(super) fn find(
    git: &Git<'_>,
    tip: &str,
    expected: &str,
    batch: &str,
) -> Result<Option<Accepted>> {
    let mut accepted = None;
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
            // Multi-file Gitee writes can retain a simultaneous edit in
            // another file. Prove the old base is still on the same line.
            if parents.len() > 1 || accepted.is_some() || parent != expected && !git.gitee() {
                return Err(UNCERTAIN.into());
            }
            accepted = Some(Accepted {
                head: cursor,
                root: item["tree"]["sha"].as_str().ok_or(UNCERTAIN)?.to_owned(),
                divergent: parent != expected,
            });
        }
        cursor = parent.to_owned();
    }
    Ok(accepted)
}

fn concurrent(
    s: &Session<'_>,
    source: &Transfer<'_>,
    tip: &str,
    head: &str,
    remote: &tree::Snapshot,
) -> Result<()> {
    let m = &source.meta;
    let local = tree::Snapshot {
        files: source.files.clone(),
        rows: merge::materialize(source)?,
    };
    let old = reconcile::expand(&local.files, &local.rows, &m["baseline"])?;
    let sent = reconcile::expand(&old.files, &old.rows, &m["flight"]["sent"])?;
    // The batch must contain the transmitted values. Only unrelated
    // differences may have arrived through this unexpected parent.
    let changed = install::pack(&remote.files, &remote.rows, &sent.files, &sent.rows)?;
    if changed["originals"]
        .as_object()
        .ok_or(BASE)?
        .keys()
        .any(|key| m["flight"]["sent"]["originals"].get(key).is_some())
        || sent.rows.ids().any(|id| !remote.rows.contains(id))
        || sent.files.keys().any(|key| !remote.files.contains_key(key))
    {
        return Err(UNCERTAIN.into());
    }
    let (files, rows, conflicts) = integrate::combine(Some(&sent), &local, remote)?;
    let packed = install::pack(&files, &rows, &remote.files, &remote.rows)?;
    let mut next = s.linked(source, packed, head)?;
    merge::combine(&mut next, conflicts)?;
    next["dirty"] = json!(integrate::changed(&next["baseline"])?);
    next["syncOwner"] = Value::Null;
    install::pending(&mut next)?;
    install::guarded(source, &files, &rows, next, false, || {
        if s.git.fetch()?.as_ref().map(|v| v.0.as_str()) != Some(tip) {
            return Err(CHANGED.into());
        }
        Ok(())
    })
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
    if let Some(Accepted {
        head,
        root,
        divergent,
    }) = accepted
    {
        let remote = tree::snapshot(&s.git, &root)?;
        if remote.files["manifest.json"]["workspaceId"] != *id {
            return Err(BASE.into());
        }
        if divergent && !first {
            return concurrent(s, source, &tip, &head, &remote);
        }
        if remote.files.keys().any(|p| !source.files.contains_key(p)) {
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
    if !first && m["historyProgress"].is_null() && super::portable::needed(m) {
        return super::portable::recover(s, h).map(Some);
    }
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
