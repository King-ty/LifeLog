//! Merge a validated backup once. An invalid last page must not leave an
//! accepted first page or discard local, unrelated rows.
use super::{
    install, reader,
    replace::increment,
    rows::{Builder, Rows},
    schema,
    transfer::{self, Base, DaySource, Files, Result, Transfer, INVALID, TABLES},
    Args,
};
use lifelog_core::{groups::Groups, json::same_content, reconcile};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::Path,
};
const DAMAGED: &str = "sync.invalidSnapshot";

pub fn materialize(input: &impl DaySource) -> Result<Rows> {
    let mut writer = Builder::new()?;
    input.visit(|_, rows| writer.append(&rows))?;
    writer.finish()
}
pub fn combine(meta: &mut Value, incoming: Vec<Value>) -> Result<()> {
    if meta["conflicts"].is_null() {
        meta["conflicts"] = json!([]);
    }
    let existing = meta["conflicts"].as_array_mut().ok_or(INVALID)?;
    let mut ids = HashMap::new();
    for (i, c) in existing.iter().enumerate() {
        ids.insert(c["id"].as_str().ok_or(INVALID)?.to_owned(), i);
    }
    for mut c in incoming {
        let mut id = c["id"].as_str().ok_or(INVALID)?.to_owned();
        if let Some(&index) = ids.get(&id) {
            if same_content(&existing[index], &c) {
                continue;
            }
            id = format!("{id}:{}", uuid::Uuid::new_v4());
            c["id"] = json!(id);
        }
        ids.insert(id, existing.len());
        existing.push(c);
    }
    Ok(())
}
fn value<'a>(files: Option<&'a Files>, name: &str) -> &'a Value {
    files
        .and_then(|items| items.get(name))
        .unwrap_or(&Value::Null)
}
pub fn catalogs(
    base: Option<&Files>,
    local: &Files,
    incoming: &Files,
    conflicts: &mut Vec<Value>,
) -> Result<Files> {
    let mut manifest = incoming["manifest.json"].clone();
    let original = &local["manifest.json"];
    if manifest["workspaceId"] != original["workspaceId"] {
        return Err("backup.workspaceMismatch".into());
    }
    let allowed = manifest["requiredFeatures"].as_array_mut().ok_or(INVALID)?;
    let mut additions = BTreeSet::new();
    for feature in original["requiredFeatures"].as_array().ok_or(INVALID)? {
        if !allowed.contains(feature) {
            additions.insert(feature.as_str().ok_or(INVALID)?);
        }
    }
    allowed.extend(additions.into_iter().map(|s| json!(s)));
    let mut result = Files::from([("manifest.json".into(), manifest)]);
    let mut select = |collection: &str, id: &str, path: &str| -> Result<()> {
        let merged = reconcile::row(
            collection,
            id,
            value(base, path),
            value(Some(local), path),
            value(Some(incoming), path),
        )
        .ok_or(DAMAGED)?;
        if let Some(c) = merged.conflict {
            conflicts.push(c);
        }
        result.insert(path.to_owned(), merged.row);
        Ok(())
    };
    for (table, folder) in TABLES {
        let dir = format!("{folder}/");
        let mut seen = BTreeSet::new();
        for files in [base, Some(local), Some(incoming)].into_iter().flatten() {
            for (key, row) in files
                .range(dir.clone()..)
                .take_while(|(k, _)| k.starts_with(&dir))
            {
                if seen.insert(key) {
                    select(table, row["id"].as_str().ok_or(INVALID)?, key)?;
                }
            }
        }
    }
    select("preferences", "preferences", "preferences.json")?;
    transfer::check_files(&result)?;
    Ok(result)
}

fn grouped(
    local: &Rows,
    remote: &Rows,
    base: Option<&Rows>,
    groups: Groups,
    conflicts: &mut Vec<Value>,
    merged: Rows,
) -> Result<Rows> {
    let sets = groups.selected(conflicts);
    if sets.is_empty() {
        return Ok(merged);
    }
    let mut replacements = BTreeMap::new();
    let mut members = Vec::new();
    for (name, ids) in sets {
        for id in ids {
            let prior = base
                .map(|rows| rows.get(&id))
                .transpose()?
                .flatten()
                .unwrap_or_default();
            let left = local.get(&id)?.unwrap_or_default();
            let right = remote.get(&id)?.unwrap_or_default();
            if let Some(c) = lifelog_core::groups::grouped(&name, &id, &prior, &left, &right) {
                replacements.insert(id, c["local"].clone());
                members.push(c);
            }
        }
    }
    conflicts.retain(|v| {
        v["collection"] != "entries"
            || !v["entityId"]
                .as_str()
                .is_some_and(|id| replacements.contains_key(id))
    });
    conflicts.extend(members);
    let mut out = Builder::new()?;
    merged.walk(|value| {
        let key = value["id"].as_str().ok_or(INVALID)?;
        let v = replacements.get(key).unwrap_or(&value);
        out.append(std::slice::from_ref(v))
    })?;
    out.finish()
}
pub fn records(
    base: Option<&Rows>,
    local: &Rows,
    remote: &Rows,
    files: &Files,
    conflicts: &mut Vec<Value>,
) -> Result<Rows> {
    if base.is_some_and(|b| {
        b.ids()
            .any(|id| !local.contains(id) || !remote.contains(id))
    }) {
        return Err(DAMAGED.into());
    }
    let mut staged = Builder::new()?;
    let mut groups = Groups::default();
    let mut accept = |id: &str, l: &Value, r: &Value| -> Result<()> {
        let b = base
            .map(|rows| rows.get(id))
            .transpose()?
            .flatten()
            .unwrap_or_default();
        for row in [&b, l, r] {
            groups.observe(row).ok_or(INVALID)?;
        }
        let mut change = reconcile::row("entries", id, &b, l, r).ok_or(DAMAGED)?;
        // Independently valid edits can combine into an invalid time span.
        // Keep the local body and surface the entire row in this case.
        if !l.is_null()
            && !r.is_null()
            && change.conflict.is_none()
            && (transfer::check_entry(&change.row).is_none()
                || transfer::check_rows(files, std::slice::from_ref(&change.row)).is_err())
        {
            change.conflict = Some(reconcile::conflict("entries", id, &b, l, r));
            change.row = l.clone();
        }
        if let Some(c) = change.conflict {
            conflicts.push(c);
        }
        staged.append(std::slice::from_ref(&change.row))
    };
    local.walk(|row| {
        let id = row["id"].as_str().ok_or(INVALID)?;
        let incoming = remote.get(id)?.unwrap_or_default();
        accept(id, &row, &incoming)
    })?;
    remote.walk(|row| {
        let id = row["id"].as_str().ok_or(INVALID)?;
        if !local.contains(id) {
            accept(id, &Value::Null, &row)?;
        }
        Ok(())
    })?;
    let result = grouped(local, remote, base, groups, conflicts, staged.finish()?)?;
    result.validate(files)?;
    Ok(result)
}
pub fn import(source: &Transfer<'_>, args: &Args, path: &str) -> Result<Value> {
    source.complete()?;
    let mut input = reader::open(source.store, path, false)?;
    let remote = schema::workspace(&mut input.doc["workspace"], false)?;
    let mut conflicts = Vec::new();
    let files = catalogs(None, &source.files, &remote, &mut conflicts)?;
    let local = materialize(source)?;
    let rows = records(None, &local, &input.entries, &files, &mut conflicts)?;
    let mut meta = source.meta.clone();
    let m = &source.meta;
    if !m["baseline"].is_null() {
        let prior = Base::expand(&source.files, &m["baseline"])?;
        let mut page = Builder::new()?;
        prior.visit(&local, |_, values| page.append(&values))?;
        meta["baseline"] = install::pack(&files, &rows, &prior.files, &page.finish()?)?;
    }
    combine(&mut meta, conflicts)?;
    meta["dirty"] = Value::Bool(true);
    meta["revision"] = json!(increment(m, "revision", 0)?);
    meta["localRevision"] = json!(increment(
        m,
        "localRevision",
        m["revision"].as_u64().unwrap_or_default()
    )?);
    install::pending(&mut meta)?;
    source.check()?;
    if args.has("backup") {
        super::save(source, Path::new(args.get("backup").ok_or(super::DEST)?))?;
    }
    let answer = json!({"status":"imported","entries":input.entries.len()});
    install::commit(source, &files, &rows, meta)?;
    Ok(answer)
}
