//! Full transfer inventory with bounded reads. The inventory contains the
//! hashes of day files, never the record bodies. Read only the named days,
//! then recheck the version before publishing an archive or transaction.
use super::{
    store::{self, Store},
    wire,
};
use lifelog_core::{day, file_version::FileVersion, index::utc_day};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use uuid::Uuid;

pub type Result<T> = std::result::Result<T, String>;
pub type Files = BTreeMap<String, Value>;
pub const INVALID: &str = "file.backupInvalid";
pub const STALE: &str = "backup.staleReview";
pub const BASE: &str = "sync.baseInvalid";
pub const WRITE: &str = "storage.write";
pub const TABLES: [(&str, &str); 11] = [
    ("categories", "categories"),
    ("tags", "tags"),
    ("tasks", "tasks"),
    ("notes", "notes"),
    ("plans", "plans"),
    ("planSeries", "plan-series"),
    ("projects", "projects"),
    ("projectBudgets", "project-budgets"),
    ("habits", "habits"),
    ("habitLogs", "habit-logs"),
    ("templates", "templates"),
];

pub fn path_of(entry: &Value) -> Option<String> {
    Some(format!(
        "entries/{}.json",
        utc_day(wire::instant(&entry["startedAt"])?)?
    ))
}
pub fn check_files(files: &Files) -> Result<()> {
    store::supported(files.get("manifest.json").ok_or(INVALID)?).ok_or(INVALID)?;
    store::content_check(files).ok_or(INVALID.into())
}
pub fn check_entry(row: &Value) -> Option<&str> {
    let id = row["id"].as_str().filter(|s| day::valid_id(s))?;
    let t = wire::instant(&row["startedAt"])?;
    if !row["endedAt"].is_null() && wire::instant(&row["endedAt"])? <= t {
        return None;
    }
    Some(id)
}
pub fn check_rows(files: &Files, rows: &[Value]) -> Result<()> {
    store::validate_rows(files, rows).ok_or(INVALID.into())
}

pub struct Transfer<'a> {
    pub store: &'a Store,
    pub id: String,
    pub version: String,
    pub files: Files,
    pub meta: Value,
    pub days: BTreeMap<String, String>,
}
// A header has no day inventory. Never allow it to stand in for an empty workspace.
pub struct Header {
    pub id: String,
    pub version: String,
    pub meta: Value,
}
#[derive(Deserialize)]
struct Inventory {
    version: String,
    meta: Value,
    days: BTreeMap<String, String>,
    files: BTreeMap<String, String>,
}

impl<'a> Transfer<'a> {
    pub fn header(store: &'a Store) -> Result<Header> {
        let (id, d) = Self::inventory(store, "header")?;
        Ok(Header {
            id,
            version: d.version,
            meta: d.meta,
        })
    }
    fn inventory(store: &'a Store, op: &str) -> Result<(String, Inventory)> {
        let id = Uuid::new_v4().to_string();
        let value = store.call("workspace_transfer", json!({"step":{"id":id,"op":op}}))?;
        let d: Inventory = serde_json::from_value(value).map_err(|_| INVALID)?;
        if d.meta["version"] != 1
            || d.meta["deviceId"].as_str().is_none_or(str::is_empty)
            || !d.files.contains_key("manifest.json")
        {
            return Err("storage.journal".into());
        }
        Ok((id, d))
    }
    pub fn inspect(store: &'a Store) -> Result<Self> {
        let (id, d) = Self::inventory(store, "inspect")?;
        let mut files = Files::new();
        for (path, text) in d.files {
            files.insert(path, serde_json::from_str(&text).map_err(|_| INVALID)?);
        }
        check_files(&files)?;
        Ok(Self {
            store,
            id,
            version: d.version,
            meta: d.meta,
            days: d.days,
            files,
        })
    }
    pub fn step(&self, mut step: Value) -> Result<Value> {
        step["id"] = json!(self.id);
        self.store.call("workspace_transfer", json!({"step":step}))
    }
    pub fn check(&self) -> Result<()> {
        if self.step(json!({"op":"check","expected":self.version}))? != true {
            return Err(STALE.into());
        }
        Ok(())
    }
    pub fn complete(&self) -> Result<()> {
        if self.meta["historyRemaining"].as_u64().unwrap_or_default() != 0 {
            return Err("storage.incomplete".into());
        }
        Ok(())
    }
}
pub trait DaySource {
    fn visit(&self, day: impl FnMut(&str, Vec<Value>) -> Result<()>) -> Result<()>;
}
impl DaySource for Transfer<'_> {
    /// Verify references, exact day and global identity uniqueness before
    /// handing a batch to a private sink. No page can publish independently.
    fn visit(&self, mut day: impl FnMut(&str, Vec<Value>) -> Result<()>) -> Result<()> {
        let mut keys = self.days.iter().peekable();
        let mut ids = HashSet::new();
        while keys.peek().is_some() {
            let mut requested = BTreeMap::new();
            let mut size = 0usize;
            for (path, hash) in keys.by_ref() {
                let bytes = hash
                    .split_once(':')
                    .and_then(|(n, _)| n.parse::<usize>().ok())
                    .ok_or(INVALID)?;
                size = size.saturating_add(bytes);
                requested.insert(path, hash);
                if size >= 512 * 1024 || requested.len() >= 128 {
                    break;
                }
            }
            let got = self.step(json!({"op":"read","days":requested}))?;
            for path in requested.keys() {
                let text = got
                    .get(path.as_str())
                    .and_then(Value::as_str)
                    .ok_or(STALE)?;
                let rows: Vec<Value> = serde_json::from_str(text).map_err(|_| INVALID)?;
                if rows.is_empty() {
                    return Err(INVALID.into());
                }
                for row in &rows {
                    let id = check_entry(row).ok_or(INVALID)?;
                    if path_of(row).as_deref() != Some(path.as_str())
                        || !ids.insert(Box::<str>::from(id))
                    {
                        return Err(INVALID.into());
                    }
                }
                check_rows(&self.files, &rows)?;
                day(path, rows)?;
            }
        }
        Ok(())
    }
}

/// Only the sparse edits can outlive a read batch. In particular a move may
/// require restoring the original to a UTC day absent from today's workspace.
pub struct Base<'a> {
    pub files: Files,
    checksum: &'a str,
    entries: HashSet<&'a str>,
    originals: BTreeMap<String, Vec<&'a Value>>,
}
impl<'a> Base<'a> {
    pub fn expand(files: &Files, packed: &'a Value) -> Result<Self> {
        let checksum = packed["checksum"].as_str().ok_or(BASE)?;
        if !checksum.starts_with("file-months-v2:") {
            return Err(BASE.into());
        }
        Self::parts(files, packed)
    }
    pub fn parts(files: &Files, packed: &'a Value) -> Result<Self> {
        let checksum = packed["checksum"].as_str().ok_or(BASE)?;
        if packed["kind"] != "timeflow-base-v1"
            || packed["id"] != files["manifest.json"]["workspaceId"]
        {
            return Err(BASE.into());
        }
        let mut result = Self {
            files: files.clone(),
            checksum,
            entries: HashSet::new(),
            originals: BTreeMap::new(),
        };
        for (key, row) in packed["originals"].as_object().ok_or(BASE)? {
            if matches!(key.as_str(), "manifest" | "preferences") {
                result.files.insert(format!("{key}.json"), row.clone());
                continue;
            }
            let (table, id) = key.split_once('/').ok_or(BASE)?;
            if !day::valid_id(id) || (!row.is_null() && row["id"] != id) {
                return Err(BASE.into());
            }
            if table == "entries" {
                result.entries.insert(id);
                if !row.is_null() {
                    result
                        .originals
                        .entry(path_of(row).ok_or(BASE)?)
                        .or_default()
                        .push(row);
                }
                continue;
            }
            let folder = TABLES.iter().find(|p| p.0 == table).ok_or(BASE)?.1;
            let path = format!("{folder}/{id}.json");
            if row.is_null() {
                result.files.remove(&path);
            } else {
                result.files.insert(path, row.clone());
            }
        }
        check_files(&result.files).map_err(|_| BASE)?;
        if result.files["manifest.json"]["workspaceId"] != packed["id"] {
            return Err(BASE.into());
        }
        Ok(result)
    }
    pub fn visit(
        &self,
        source: &impl DaySource,
        accept: impl FnMut(&str, Vec<Value>) -> Result<()>,
    ) -> Result<()> {
        if self.project(source, accept)? != self.checksum {
            return Err(BASE.into());
        }
        Ok(())
    }
    // The receipt reader also handles the older logical checksum. Always
    // verify the returned proof or the corresponding historical digest.
    pub fn project(
        &self,
        source: &impl DaySource,
        mut accept: impl FnMut(&str, Vec<Value>) -> Result<()>,
    ) -> Result<String> {
        let mut marks = FileVersion::new(&self.files).ok_or(BASE)?;
        let mut old = self.originals.iter().peekable();
        let mut emit = |key: &str, mut rows: Vec<Value>, pre: &[&Value]| -> Result<()> {
            rows.extend(pre.iter().copied().cloned());
            if rows.is_empty() {
                return Ok(());
            }
            for row in &rows {
                check_entry(row).ok_or(BASE)?;
            }
            check_rows(&self.files, &rows).map_err(|_| BASE)?;
            rows.sort_unstable_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
            let body = lifelog_core::json::day_file(&rows).ok_or(BASE)?;
            marks.day(key, &body, rows.len()).ok_or(BASE)?;
            accept(key, rows)
        };
        source.visit(|path, mut rows| {
            rows.retain(|row| {
                !self
                    .entries
                    .contains(row["id"].as_str().unwrap_or_default())
            });
            while let Some((key, extra)) = old.next_if(|(k, _)| k.as_str() < path) {
                emit(key, Vec::new(), extra)?;
            }
            let additions = old
                .next_if(|(k, _)| k.as_str() == path)
                .map_or(&[][..], |(_, extra)| extra.as_slice());
            emit(path, rows, additions)
        })?;
        for (key, extra) in old {
            emit(key, Vec::new(), extra)?;
        }
        marks.encode().ok_or_else(|| BASE.into())
    }
}
