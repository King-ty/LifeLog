//! Keep both versions of a disputed row and its dependents on this device.
//! Never publish the unresolved local candidate as part of an unrelated edit.
use super::{
    super::{
        archive::{install, merge, rows::Builder},
        transfer::{self, DaySource, TABLES},
    },
    integrate, reconcile, recovery,
    review::{self, Action},
    send::{self, Stage},
    sync::{receipt, Session, CHANGED},
    tree::{self, Snapshot},
    Args, Header, Result, Transfer,
};
use lifelog_core::{
    held::{self, Dependencies, Selection},
    json::{data_file, day_file, same_content},
};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use uuid::Uuid;

const UNSAFE: &str = "sync.conflictScope";
fn path(table: &str, id: &str) -> Result<String> {
    let dir = TABLES
        .iter()
        .find(|(name, _)| *name == table)
        .ok_or(UNSAFE)?
        .1;
    Ok(format!("{dir}/{id}.json"))
}
fn get(view: &Snapshot, key: &str) -> Result<Value> {
    let (table, id) = key.split_once('/').ok_or(UNSAFE)?;
    if table == "entries" {
        return Ok(view.rows.get(id)?.unwrap_or_default());
    }
    Ok(view
        .files
        .get(&path(table, id)?)
        .cloned()
        .unwrap_or_default())
}
fn scope(
    items: &[Value],
    base: &Snapshot,
    local: &Snapshot,
    other: &Snapshot,
) -> Result<Selection> {
    let mut chosen = Selection::new();
    for item in items {
        let name = item["collection"].as_str().ok_or(UNSAFE)?;
        let key = held::key(name, &item["entityId"]).ok_or(UNSAFE)?;
        let before = get(base, &key)?;
        let absent = !item["groupId"].is_null()
            && before.is_null()
            && !item["remote"]["deletedAt"].is_null();
        if item["local"].is_null()
            || item["remote"].is_null()
            || !same_content(&get(local, &key)?, &item["local"])
            || !absent && !same_content(&before, &item["remote"])
        {
            return Err(UNSAFE.into());
        }
        chosen.insert(key);
    }
    let mut links = Dependencies::default();
    if !chosen.iter().all(|v| v.starts_with("notes/")) {
        for src in [base, local, other] {
            for (name, folder) in TABLES {
                let start = format!("{folder}/");
                for (_, row) in src
                    .files
                    .range(start.clone()..)
                    .take_while(|(k, _)| k.starts_with(&start))
                {
                    links.observe(name, row).ok_or(UNSAFE)?;
                }
            }
            src.rows
                .walk(|row| links.observe("entries", &row).ok_or(UNSAFE.into()))?;
        }
    }
    let hold = links.closure(chosen);
    for key in &hold {
        let prior = get(base, key)?;
        if !same_content(&prior, &get(other, key)?)
            || !prior.is_null() && get(local, key)?.is_null()
        {
            return Err(UNSAFE.into());
        }
    }
    Ok(hold)
}
fn replace(original: &Snapshot, selected: &Snapshot, hold: &Selection) -> Result<Snapshot> {
    let mut files = original.files.clone();
    let mut out = Builder::new()?;
    original.rows.walk(|r| {
        if !hold.contains(&held::key("entries", &r["id"]).ok_or(UNSAFE)?) {
            out.append(&[r])?;
        }
        Ok(())
    })?;
    for key in hold {
        let (table, id) = key.split_once('/').ok_or(UNSAFE)?;
        let value = get(selected, key)?;
        if table == "entries" {
            if !value.is_null() {
                out.append(&[value])?;
            }
        } else {
            let p = path(table, id)?;
            if value.is_null() {
                files.remove(&p);
            } else {
                files.insert(p, value);
            }
        }
    }
    transfer::check_files(&files).map_err(|_| UNSAFE)?;
    let rows = out.finish()?;
    rows.validate(&files).map_err(|_| UNSAFE)?;
    Ok(Snapshot { files, rows })
}

// Only the changed files are staged. A moved ID contributes both paths.
fn stage(
    s: &Session<'_>,
    head: &str,
    incoming: &Snapshot,
    sent: &Snapshot,
    delta: Value,
) -> Result<Value> {
    let batch = Uuid::new_v4().to_string();
    let mut staging = Stage::new(&s.git, head, &batch, false);
    for (key, row) in &sent.files {
        if Some(row) != incoming.files.get(key) {
            staging.add(key, Some(data_file(row).ok_or(UNSAFE)?))?;
        }
    }
    let mut affected = BTreeSet::new();
    for (key, row) in delta["originals"].as_object().ok_or(UNSAFE)? {
        if let Some(id) = key.strip_prefix("entries/") {
            if let Some(old) = incoming.rows.get(id)? {
                affected.insert(transfer::path_of(&old).ok_or(UNSAFE)?);
            }
            affected.insert(transfer::path_of(row).ok_or(UNSAFE)?);
        }
    }
    if !affected.is_empty() {
        sent.rows.visit(|key, rows| {
            if affected.remove(key) {
                staging.add(key, Some(day_file(&rows).ok_or(UNSAFE)?))?;
            }
            Ok(())
        })?;
        for old in affected {
            staging.add(&old, None)?;
        }
    }
    staging.finish()?;
    let captured =
        json!({"kind":delta["kind"],"id":delta["id"],"checksum":delta["checksum"],"originals":{}});
    Ok(
        json!({"isolated":true,"batchId":batch,"expectedHead":head,"remoteKey":s.target.key,"sent":delta,"captured":captured}),
    )
}

pub fn sync(s: &Session<'_>, h: Header, args: &Args) -> Result<Value> {
    let m = &h.meta;
    if args.has("merge-workspace")
        || m["recoveryPending"] == true
        || !m["historyProgress"].is_null()
        || m["baseline"]["id"] != m["linkedWorkspaceId"]
        || m["linkedRemoteKey"] != s.target.key
        || !m["flight"].is_null()
        || !m["initialUpload"].is_null()
    {
        return Err(UNSAFE.into());
    }
    let source = Transfer::inspect(s.store)?;
    if source.meta != *m {
        return Err(CHANGED.into());
    }
    source.complete()?;
    let (head, root) = s.git.fetch()?.ok_or(UNSAFE)?;
    let local = Snapshot {
        files: source.files.clone(),
        rows: merge::materialize(&source)?,
    };
    let base = reconcile::expand(&local.files, &local.rows, &m["baseline"])?;
    let remote = tree::snapshot(&s.git, &root)?;
    if remote.files["manifest.json"]["workspaceId"] != m["linkedWorkspaceId"] {
        return Err(UNSAFE.into());
    }
    let hold = scope(
        m["conflicts"].as_array().ok_or(UNSAFE)?,
        &base,
        &local,
        &remote,
    )?;
    let masked = replace(&local, &base, &hold)?;
    let (files, rows, extra) = integrate::combine(Some(&base), &masked, &remote)?;
    let sent = Snapshot { files, rows };
    let visible = replace(&sent, &local, &hold)?;
    let prior = install::pack(&visible.files, &visible.rows, &remote.files, &remote.rows)?;
    let mut next = s.linked(&source, prior, &head)?;
    let disputed = !extra.is_empty();
    merge::combine(&mut next, extra)?;
    next["dirty"] = json!(true);
    install::pending(&mut next)?;
    let delta = install::pack(&remote.files, &remote.rows, &sent.files, &sent.rows)?;
    let push = !disputed && integrate::changed(&delta)?;
    if !push && !disputed && m["baselineHead"] == head {
        return Ok(receipt(m, &s.target));
    }
    let mut note = None;
    if push {
        let approval = json!({"key":s.target.key,"visibility":"local"});
        if m["approvedTarget"] != approval {
            note = Some(review::ask(s, args, Action::Upload)?);
            next["approvedTarget"] = approval;
        }
        next["flight"] = stage(s, &head, &remote, &sent, delta)?;
    }
    let batch = next["flight"]["batchId"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    install::guarded(&source, &visible.files, &visible.rows, next, false, || {
        if s.git.fetch()?.as_ref().map(|v| &v.0) != Some(&head) {
            return Err(CHANGED.into());
        }
        Ok(())
    })?;
    if disputed {
        return Err("sync.conflicts".into());
    }
    let saved = Transfer::header(s.store)?;
    let complete = if push {
        if saved.meta["flight"]["batchId"] != batch || saved.meta["remote"] != s.target.stored {
            return Err(CHANGED.into());
        }
        send::push(&s.git, &head, &batch)?;
        recovery::resume(s, saved)?.ok_or(CHANGED)?.0
    } else {
        saved
    };
    let mut response = receipt(&complete.meta, &s.target);
    if let Some(note) = note {
        response["reviewed"] = json!([note]);
    }
    Ok(response)
}
