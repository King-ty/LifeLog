//! Build monthly checkpoints while writing private, durable day batches.
//! Only the final versioned operation can publish a workspace.
use super::{
    rows::Rows,
    transfer::{self, DaySource, Files, Result, Transfer, INVALID, STALE, TABLES, WRITE},
};
use lifelog_core::{
    changes::Month,
    file_version::FileVersion,
    index::Catalog,
    json::{data_file, day_file, same_content},
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};

pub fn catalog_edits(current: &Files, base: &Files) -> Result<Map<String, Value>> {
    let mut originals = Map::new();
    for path in current.keys().chain(base.keys()).collect::<BTreeSet<_>>() {
        let now = current.get(path).unwrap_or(&Value::Null);
        let old = base.get(path).unwrap_or(&Value::Null);
        if let Some(k) = path
            .strip_suffix(".json")
            .filter(|s| matches!(*s, "manifest" | "preferences"))
        {
            if !same_content(now, old) {
                originals.insert(k.into(), old.clone());
            }
            continue;
        }
        let (dir, file) = path.split_once('/').ok_or(INVALID)?;
        let collection = TABLES.iter().find(|p| p.1 == dir).ok_or(INVALID)?.0;
        let id = file.strip_suffix(".json").ok_or(INVALID)?;
        if now["updatedAt"] != old["updatedAt"] || !same_content(now, old) {
            originals.insert(format!("{collection}/{id}"), old.clone());
        }
    }
    Ok(originals)
}
pub fn pack(current: &Files, entries: &Rows, base: &Files, prior: &Rows) -> Result<Value> {
    if current["manifest.json"]["workspaceId"] != base["manifest.json"]["workspaceId"] {
        return Err(INVALID.into());
    }
    let mut originals = catalog_edits(current, base)?;
    let mut version = FileVersion::new(base).ok_or(INVALID)?;
    for id in entries.ids() {
        if !prior.contains(id) {
            originals.insert(format!("entries/{id}"), Value::Null);
        }
    }
    prior.visit(|key, rows| {
        let body = day_file(&rows).ok_or(INVALID)?;
        version.day(key, &body, rows.len()).ok_or(INVALID)?;
        for row in rows {
            let id = row["id"].as_str().ok_or(INVALID)?;
            if entries
                .get(id)?
                .is_none_or(|v| v["updatedAt"] != row["updatedAt"] || !same_content(&v, &row))
            {
                originals.insert(format!("entries/{id}"), row);
            }
        }
        Ok(())
    })?;
    let mut packed = json!({"kind":"timeflow-base-v1","id":base["manifest.json"]["workspaceId"],"checksum":version.encode().ok_or(INVALID)?});
    packed["originals"] = Value::Object(originals);
    Ok(packed)
}
pub fn pending(meta: &mut Value) -> Result<()> {
    let revision = meta["revision"].as_u64().ok_or(INVALID)?;
    let mut ids = Map::new();
    if let Some(changes) = meta["baseline"]["originals"].as_object() {
        for key in changes.keys().filter_map(|s| s.strip_prefix("entries/")) {
            ids.insert(key.to_owned(), json!(revision));
        }
    }
    if ids.is_empty() {
        meta.as_object_mut()
            .ok_or(INVALID)?
            .remove("pendingEntries");
    } else {
        meta["pendingEntries"] = Value::Object(ids);
    }
    Ok(())
}

#[derive(Default)]
struct Pages {
    pages: BTreeMap<String, String>,
    bytes: usize,
    checks: BTreeMap<u32, String>,
}
impl Pages {
    fn put(&mut self, source: &Transfer<'_>) -> Result<()> {
        if self.pages.is_empty() {
            return Ok(());
        }
        let slot = u32::try_from(self.checks.len()).map_err(|_| WRITE)?;
        let body = serde_json::to_string(&self.pages).map_err(|_| WRITE)?;
        let digest = source.step(json!({"op":"put","slot":slot,"body":body,"durable":true}))?;
        self.checks
            .insert(slot, digest.as_str().ok_or(WRITE)?.to_owned());
        self.bytes = 0;
        self.pages.clear();
        Ok(())
    }
}

/// Accumulate checkpoints and encode one day at a time. Explicit verification
/// can count canonical bytes without rewriting a single portable file.
pub fn checkpoints(
    entries: &Rows,
    mut visit: impl FnMut(&str, String, usize) -> Result<()>,
) -> Result<Value> {
    let mut catalog = Catalog::empty();
    let mut months = BTreeMap::new();
    let mut active = Month::empty();
    let mut folder = String::new();
    let mut seen = BTreeSet::new();
    let mut flush = |name: &str, month: &Month| -> Result<()> {
        if !name.is_empty() {
            month
                .append_to(name, &mut catalog, &mut seen)
                .ok_or(INVALID)?;
            months.insert(
                name.to_owned(),
                serde_json::to_string(month).map_err(|_| INVALID)?,
            );
        }
        Ok(())
    };
    entries.visit(|path, rows| {
        let day = path.get(8..18).ok_or(INVALID)?;
        if day[..7] != folder {
            flush(&folder, &active)?;
            active = Month::empty();
            folder = day[..7].to_owned();
        }
        active.add_day(&folder, day, &rows).ok_or(INVALID)?;
        let body = day_file(&rows).ok_or(INVALID)?;
        visit(path, body, rows.len())?;
        Ok(())
    })?;
    flush(&folder, &active)?;
    if catalog.count != entries.len() as u64 {
        return Err(INVALID.into());
    }
    catalog.check().ok_or(INVALID)?;
    Ok(
        json!({"catalog":serde_json::to_string(&catalog).map_err(|_|INVALID)?,"monthCatalogs":months}),
    )
}
fn staged(
    source: &Transfer<'_>,
    files: &Files,
    entries: &Rows,
    mut meta: Value,
    mut version: Option<FileVersion>,
    guard: impl FnOnce() -> Result<()>,
) -> Result<()> {
    let mut pages = Pages::default();
    let index = checkpoints(entries, |path, body, count| {
        if let Some(v) = &mut version {
            v.day(path, &body, count).ok_or(INVALID)?;
        }
        if pages.bytes.saturating_add(body.len()) > 512 * 1024 {
            pages.put(source)?;
        }
        pages.bytes += body.len();
        pages.pages.insert(path.to_owned(), body);
        Ok(())
    })?;
    pages.put(source)?;
    let mut encoded = Map::new();
    for (path, row) in files {
        encoded.insert(path.clone(), Value::String(data_file(row).ok_or(INVALID)?));
    }
    let mut step = json!({"op":"commit","expected":source.version,
        "entryIndex":index,
        "parts":pages.checks});
    step["files"] = Value::Object(encoded);
    if let Some(v) = version {
        meta["baseline"]["checksum"] = json!(v.encode().ok_or(INVALID)?);
    }
    step["meta"] = meta;
    guard()?;
    if source.step(step)? != true {
        return Err(STALE.into());
    }
    Ok(())
}
pub fn commit(source: &Transfer<'_>, files: &Files, entries: &Rows, meta: Value) -> Result<()> {
    guarded(source, files, entries, meta, false, || Ok(()))
}
// When adopting the complete remote tree, calculate its file version from
// the very same days used to build the journal and monthly checkpoints.
pub fn guarded(
    source: &Transfer<'_>,
    files: &Files,
    entries: &Rows,
    meta: Value,
    adopt: bool,
    guard: impl FnOnce() -> Result<()>,
) -> Result<()> {
    transfer::check_files(files)?;
    let version = if adopt {
        Some(FileVersion::new(files).ok_or(INVALID)?)
    } else {
        None
    };
    let result = staged(source, files, entries, meta, version, guard);
    // The store recovers any active transaction before cleaning its scratch
    // pages. Never remove journal-owned files directly from this adapter.
    if result.is_err() {
        let _ = source.step(json!({"op":"dispose"}));
    }
    result
}
