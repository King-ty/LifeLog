//! A portable backup is evidence of a previous link, never proof of a
//! successful upload. Check the selected repository and its immutable objects
//! before allowing the normal merge or any new publication.
use super::{
    super::archive::{install, merge},
    document, integrate, reconcile,
    sync::{Session, CHANGED},
    tree::{self, Snapshot},
    Args, Header, Result, Transfer,
};
use lifelog_core::json::same_content;
use serde_json::{json, Value};
const UNVERIFIED: &str = "backup.unverified";

pub fn same_target(s: &Session<'_>, key: &str) -> bool {
    key == s.target.key || key == document::portable_id(&s.target.key)
}

fn equivalent(left: &Snapshot, right: &Snapshot) -> Result<bool> {
    if left.files.len() != right.files.len()
        || left.rows.len() != right.rows.len()
        || left.files.iter().any(|(key, value)| {
            right
                .files
                .get(key)
                .is_none_or(|other| !same_content(value, other))
        })
    {
        return Ok(false);
    }
    for id in left.rows.ids() {
        let Some(other) = right.rows.get(id)? else {
            return Ok(false);
        };
        if !same_content(&left.rows.get(id)?.ok_or(UNVERIFIED)?, &other) {
            return Ok(false);
        }
    }
    Ok(true)
}

pub fn verify(s: &Session<'_>, h: Header, args: &Args) -> Result<Value> {
    let source = Transfer::inspect(s.store)?;
    source.complete()?;
    let m = &source.meta;
    if *m != h.meta {
        return Err(CHANGED.into());
    }
    let id = &source.files["manifest.json"]["workspaceId"];
    let (tip, root) = s.git.fetch()?.ok_or(UNVERIFIED)?;
    let live = tree::snapshot(&s.git, &root)?;
    if live.files["manifest.json"]["workspaceId"] != *id {
        if !args.has("merge-workspace") {
            return Err("cli.mergeWorkspaceRequired".into());
        }
        return integrate::join(s, &source, args, &tip, live);
    }
    if m["linkedWorkspaceId"] != *id
        || !m["linkedRemoteKey"]
            .as_str()
            .is_some_and(|key| same_target(s, key))
    {
        return Err(UNVERIFIED.into());
    }
    let saved = m["baselineHead"].as_str().ok_or(UNVERIFIED)?;
    let confirmed = if saved == tip {
        live
    } else {
        drop(live);
        let prior = s.git.root(saved).map_err(|_| UNVERIFIED)?;
        tree::snapshot(&s.git, &prior).map_err(|_| UNVERIFIED)?
    };
    let current = merge::materialize(&source)?;
    let local =
        reconcile::expand(&source.files, &current, &m["baseline"]).map_err(|_| UNVERIFIED)?;
    if !equivalent(&local, &confirmed)? {
        return Err(UNVERIFIED.into());
    }
    drop(local);
    let packed = install::pack(&source.files, &current, &confirmed.files, &confirmed.rows)?;
    let mut next = s.linked(&source, packed, saved)?;
    next["dirty"] = json!(integrate::changed(&next["baseline"])?);
    install::pending(&mut next)?;
    if s.git.fetch()?.as_ref().map(|v|&v.0)!=Some(&tip)
        || source.step(json!({"op":"verifyLink","expected":source.version,"portable":m["linkedRemoteKey"],"meta":next}))? != true {
        return Err(CHANGED.into());
    }
    let refreshed = Transfer::header(s.store)?;
    if refreshed.meta["recoveryPending"] == true
        || refreshed.meta["revision"] != next["revision"]
        || refreshed.meta["remote"] != next["remote"]
    {
        return Err(CHANGED.into());
    }
    super::sync::direct(s, refreshed, args)?.ok_or_else(|| CHANGED.into())
}
