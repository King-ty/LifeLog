//! File subsets for local recording. The same index envelope, stamp, write
//! lock, backup policy and recovery journal are used by the standalone CLI.
use super::*;
pub(super) use lifelog_core::day::{day_path, day_records};
use lifelog_core::day::{valid_day, valid_id};
#[path = "entry_upload.rs"]
mod entry_upload;
use std::collections::BTreeSet;
use std::io::Read;
use std::sync::Arc;
use std::time::UNIX_EPOCH;

#[path = "monthly_index.rs"]
mod monthly_index;
pub use monthly_index::{CatalogRead, IndexPage};

struct Guard {
    stamp: String,
    manifest: String,
    directories: String,
    folders: BTreeMap<String, u128>,
    meta: Arc<Value>,
}

// One memoized parse of `.timeflow-local/state.json` per Store. During a first
// large upload the sync flight journal lives in state.json (hundreds of MB) and
// catalog/select/record checks previously re-read, re-hashed, re-parsed and
// cloned it on every call. Stamps stay byte-identical (digest over the exact
// state bytes, manifest and directory stamps); only recomputation is skipped
// while file identity (device/inode, length, mtime/ctime) is unchanged. Reads
// take place under the workspace write lock; rename-based writes change inode,
// in-place writes change ctime/mtime, and our own atomic publishes also drop
// the memo explicitly. A torn/concurrently replaced read is never cached.
#[derive(Clone, Copy, PartialEq, Eq)]
enum StateFingerprint {
    #[cfg(unix)]
    Unix {
        dev: u64,
        ino: u64,
        len: u64,
        mtime: i64,
        mtime_ns: i64,
        ctime: i64,
        ctime_ns: i64,
    },
    #[cfg(windows)]
    Windows {
        size: u64,
        write_time: u64,
        create_time: u64,
        index: Option<u64>,
        volume: Option<u32>,
    },
    Other {
        len: u64,
        modified_ns: u128,
    },
}

#[cfg(windows)]
fn windows_file_id(file: &File) -> (Option<u64>, Option<u32>) {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    // SAFETY: `file` is a valid open handle for the duration of this call.
    let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle() as _, &mut info) };
    if ok == 0 {
        return (None, None);
    }
    let index = ((info.nFileIndexHigh as u64) << 32) | info.nFileIndexLow as u64;
    (Some(index), Some(info.dwVolumeSerialNumber))
}

fn state_fingerprint(file: &File, meta: &fs::Metadata) -> StateFingerprint {
    #[cfg(unix)]
    {
        let _ = file;
        use std::os::unix::fs::MetadataExt;
        return StateFingerprint::Unix {
            dev: meta.dev(),
            ino: meta.ino(),
            len: meta.len(),
            mtime: meta.mtime(),
            mtime_ns: meta.mtime_nsec(),
            ctime: meta.ctime(),
            ctime_ns: meta.ctime_nsec(),
        };
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        let (index, volume) = windows_file_id(file);
        return StateFingerprint::Windows {
            size: meta.file_size(),
            write_time: meta.last_write_time(),
            create_time: meta.creation_time(),
            index,
            volume,
        };
    }
    #[allow(unreachable_code)]
    {
        let _ = file;
        let modified_ns = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        StateFingerprint::Other {
            len: meta.len(),
            modified_ns,
        }
    }
}

struct StateCache {
    fingerprint: StateFingerprint,
    // SHA-256 state fed with the state.json bytes (identical to digest() part 0).
    prefix: Sha256,
    manifest: String,
    directories: String,
    stamp: String,
    meta: Arc<Value>,
}

#[derive(Default)]
pub(super) struct StateMemo {
    entry: Option<StateCache>,
    parses: u64,
    hits: u64,
}

/// Continue digest() from a state-prefix hasher with manifest & directory parts
/// (NUL separators exactly as digest(&[state, manifest, directories])).
fn finish_state_stamp(prefix: Sha256, manifest: &str, directories: &str) -> String {
    let mut hasher = prefix;
    hasher.update([0]);
    hasher.update(manifest.as_bytes());
    hasher.update([0]);
    hasher.update(directories.as_bytes());
    format!("{:x}", hasher.finalize())
}

#[derive(Clone, Debug, Deserialize)]
pub struct FileSelection {
    pub folders: Vec<String>,
    pub ids: Vec<String>,
    #[serde(default)]
    pub days: Vec<String>,
    #[serde(default)]
    pub write: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryPatch {
    pub stamp: String,
    pub expected: String,
    pub selection: FileSelection,
    pub files: BTreeMap<String, String>,
    pub removed: Vec<String>,
    pub meta: Value,
    pub catalog: String,
    #[serde(default)]
    pub month_catalogs: BTreeMap<String, String>,
    pub force_backup: bool,
}

fn digest(parts: &[&str]) -> String {
    let mut hasher = Sha256::new();
    for (index, text) in parts.iter().enumerate() {
        if index > 0 {
            hasher.update([0]);
        }
        hasher.update(text.as_bytes());
    }
    format!("{:x}", hasher.finalize())
}

fn month_members(raw: &str) -> Option<BTreeMap<String, Vec<String>>> {
    #[derive(Deserialize)]
    struct Shard {
        version: u8,
        count: usize,
        members: BTreeMap<String, Vec<String>>,
    }
    let shard: Shard = serde_json::from_str(raw).ok()?;
    (shard.version == 2 && shard.members.values().map(Vec::len).sum::<usize>() == shard.count)
        .then_some(shard.members)
}

// Verify physical replacements as one logical transaction. Every old ID
// must still exist (possibly in a different day or as a tombstone), and
// only modified rows become pending. Same-day siblings are not edits.
/// Recompute a requested resolution under the write lock. A caller cannot
/// supply a replacement conflict list. The selected local values and the
/// rows about to be written must agree with the reviewed side.
fn reviewed(previous: &Snapshot, patch: &EntryPatch, request: &Value) -> Option<Value> {
    use lifelog_core::resolution;
    let read_entries = |files: &BTreeMap<String, String>| {
        let mut rows = BTreeMap::new();
        for (_, text) in files.iter().filter(|(path, _)| day_path(path)) {
            for row in serde_json::from_str::<Vec<Value>>(text).ok()? {
                let key = row["id"].as_str()?.to_owned();
                if rows.insert(key, row).is_some() {
                    return None;
                }
            }
        }
        Some(rows)
    };
    let mut entries = read_entries(&previous.files)?;
    let mut files = BTreeMap::new();
    for (name, text) in &previous.files {
        if !day_path(name) {
            files.insert(name.clone(), serde_json::from_str::<Value>(text).ok()?);
        }
    }
    let current = |table: &str, key: &str| {
        if table == "entries" {
            if !patch.selection.ids.iter().any(|id| id == key) {
                return None;
            }
            return Some(entries.get(key).cloned().unwrap_or_default());
        }
        Some(
            files
                .get(&resolution::catalog_path(table, key)?)
                .cloned()
                .unwrap_or_default(),
        )
    };
    let result = resolution::resolve(
        previous.meta["conflicts"].as_array()?,
        request["id"].as_str()?,
        request["side"].as_str()?,
        current,
    )?;
    let modified = patch.meta["originals"].as_object()?;
    if result.stale && !modified.is_empty() {
        return None;
    }
    entries.extend(read_entries(&patch.files)?);
    for (table, id, before) in result.apply {
        if table == "entries" {
            if entries.get(&id) != Some(&before) {
                return None;
            }
        } else {
            let path = resolution::catalog_path(&table, &id)?;
            let value = if let Some(text) = patch.files.get(&path) {
                serde_json::from_str::<Value>(text).ok()?
            } else {
                files.get(&path)?.clone()
            };
            if value != before {
                return None;
            }
        }
    }
    Some(Value::Array(result.pending))
}

fn changed_records(previous: &Snapshot, patch: &EntryPatch) -> Result<BTreeSet<String>, String> {
    let mut before = BTreeMap::new();
    let mut after = BTreeMap::new();
    for path in patch
        .files
        .keys()
        .chain(&patch.removed)
        .filter(|p| p.starts_with("entries/"))
    {
        for (files, rows) in [(&previous.files, &mut before), (&patch.files, &mut after)] {
            if let Some(text) = files.get(path) {
                for (id, row) in day_records(path, text)? {
                    if rows.insert(id, row).is_some() {
                        return Err("storage.journal".into());
                    }
                }
            }
        }
    }
    if before.keys().any(|id| !after.contains_key(id)) {
        return Err("storage.journal".into());
    }
    Ok(after
        .into_iter()
        .filter_map(|(id, row)| (before.get(&id) != Some(&row)).then_some(id))
        .collect())
}

impl Store {
    pub fn data_path(&self) -> String {
        self.root.to_string_lossy().into_owned()
    }

    fn catalog_lock(&self) -> Result<DirectoryLock, String> {
        self.prepare()?;
        let guard = DirectoryLock::acquire(self.local().join("write.lock"), WRITE_LOCK_TIMEOUT)?;
        self.recover()?;
        Ok(guard)
    }

    fn directory_stamps(
        &self,
        path: &str,
        depth: u8,
        stamps: &mut Vec<String>,
        folders: &mut BTreeMap<String, u128>,
    ) -> Result<(), String> {
        let dir = self.root.join(path);
        let stat = match fs::symlink_metadata(&dir) {
            Ok(v) => v,
            Err(e) if depth == 0 && e.kind() == ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(display(e)),
        };
        if !stat.is_dir() || stat.file_type().is_symlink() {
            return Err("storage.path".into());
        }
        let ns = stat
            .modified()
            .map_err(display)?
            .duration_since(UNIX_EPOCH)
            .map_err(display)?
            .as_nanos();
        stamps.push(format!("{path}:{ns}\n"));
        if depth == 2 {
            folders.insert(path.to_string(), ns);
            return Ok(());
        }
        for child in fs::read_dir(dir).map_err(display)? {
            let child = child.map_err(display)?;
            let name = child
                .file_name()
                .into_string()
                .map_err(|_| "storage.path")?;
            if digits(&name, if depth == 0 { 4 } else { 2 }) {
                self.directory_stamps(&format!("{path}/{name}"), depth + 1, stamps, folders)?;
            }
        }
        Ok(())
    }

    // Caller still holds the write lock. Match the stamps of the committed
    // directories; optional cache errors cannot invalidate the transaction.
    pub(super) fn publish_import_index(&self, index: ImportIndex) {
        if let Ok(Some(guard)) = self.file_guard() {
            self.save_months(&guard, &index.month_catalogs, true);
            let _ = self.save_catalog(&guard.stamp, &index.catalog);
        }
    }

    fn file_guard(&self) -> Result<Option<Guard>, String> {
        Ok(self.index_guard()?.filter(|guard| !guard.meta.is_null()))
    }

    // Caller holds write.lock. A metadata write changes the catalog stamp
    // without changing any month. Only carry forward a previously verified
    // cache, using the *original* directory stamps so an external rename is
    // still detected. Corrupt or missing indexes stay eligible for repair.
    fn write_guarded_meta(
        &self,
        stamp: &str,
        manifest: &str,
        directories: &str,
        raw: &str,
    ) -> Result<String, String> {
        let catalog = self.cached_body(stamp);
        let next = digest(&[raw, manifest, directories]);
        self.atomic(&self.local().join("state.json"), raw)?;
        if let Some(body) = catalog {
            let _ = self.save_catalog(&next, &body);
        }
        Ok(next)
    }

    pub(super) fn write_transfer_meta(&self, meta: &Value) -> Result<(), String> {
        let raw = serde_json::to_string_pretty(meta).map_err(display)?;
        if let Ok(Some(guard)) = self.file_guard() {
            self.write_guarded_meta(&guard.stamp, &guard.manifest, &guard.directories, &raw)?;
            Ok(())
        } else {
            // Derived data must never be required for the transfer to finish.
            self.atomic(&self.local().join("state.json"), &raw)
        }
    }

    // A fresh data-only checkout has a manifest but no device identity yet.
    // It may be inspected for indexing, never selected or edited as a device.
    pub(super) fn clear_state_memo(&self) {
        if let Ok(mut memo) = self.state_memo.lock() {
            memo.entry = None;
        }
    }

    #[cfg(test)]
    pub(super) fn state_memo_has_entry(&self) -> bool {
        self.state_memo
            .lock()
            .is_ok_and(|memo| memo.entry.is_some())
    }

    #[cfg(test)]
    pub(super) fn state_memo_stats(&self) -> (u64, u64) {
        let memo = self.state_memo.lock().unwrap();
        (memo.parses, memo.hits)
    }

    /// Load state.json (memoized by file identity) and compute its guard stamp
    /// without re-reading/re-hashing state bytes when only manifest/directories
    /// changed. Keeps digest(&[state, manifest, directories]) semantics intact.
    fn memoized_state(
        &self,
        manifest: &str,
        directories: &str,
    ) -> Result<(Arc<Value>, String), String> {
        let path = self.local().join("state.json");
        self.check_components(&path)?;
        let mut file = match File::open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::NotFound => {
                self.clear_state_memo();
                return Ok((Arc::new(Value::Null), digest(&["", manifest, directories])));
            }
            Err(e) => return Err(display(e)),
        };
        let fingerprint = state_fingerprint(&file, &file.metadata().map_err(display)?);
        let hit = if let Ok(mut memo) = self.state_memo.lock() {
            let matched = memo
                .entry
                .as_ref()
                .is_some_and(|entry| entry.fingerprint == fingerprint);
            if matched {
                memo.hits += 1;
                let entry = memo.entry.as_ref().unwrap();
                let stamp = if entry.manifest == manifest && entry.directories == directories {
                    entry.stamp.clone()
                } else {
                    finish_state_stamp(entry.prefix.clone(), manifest, directories)
                };
                Some((entry.meta.clone(), stamp))
            } else {
                None
            }
        } else {
            None
        };
        if let Some(hit) = hit {
            return Ok(hit);
        }
        let mut text = String::new();
        file.read_to_string(&mut text).map_err(display)?;
        let after = state_fingerprint(&file, &file.metadata().map_err(display)?);
        let parsed: Value = serde_json::from_str(&text).map_err(display)?;
        if !parsed.is_object() {
            return Err("storage.journal".into());
        }
        let meta = Arc::new(parsed);
        let mut prefix = Sha256::new();
        prefix.update(text.as_bytes());
        let stamp = finish_state_stamp(prefix.clone(), manifest, directories);
        // Only cache reads that were not rewritten while being read.
        if after == fingerprint {
            if let Ok(mut memo) = self.state_memo.lock() {
                memo.parses += 1;
                memo.entry = Some(StateCache {
                    fingerprint,
                    prefix,
                    manifest: manifest.to_owned(),
                    directories: directories.to_owned(),
                    stamp: stamp.clone(),
                    meta: meta.clone(),
                });
            }
        }
        Ok((meta, stamp))
    }

    fn index_guard(&self) -> Result<Option<Guard>, String> {
        let Some(manifest) = self.read_text(&self.root.join("manifest.json"))? else {
            return Ok(None);
        };
        let mut stamps = Vec::new();
        let mut folders = BTreeMap::new();
        self.directory_stamps("entries", 0, &mut stamps, &mut folders)?;
        stamps.sort();
        let directories = stamps.concat();
        let (meta, stamp) = self.memoized_state(&manifest, &directories)?;
        Ok(Some(Guard {
            stamp,
            manifest,
            directories,
            folders,
            meta,
        }))
    }

    fn selected_locked(
        &self,
        guard: &Guard,
        selection: &FileSelection,
    ) -> Result<Snapshot, String> {
        let mut files = BTreeMap::new();
        self.scan(&self.root, "", &mut files, false)?;
        if selection.ids.iter().any(|id| !valid_id(id))
            || selection
                .folders
                .iter()
                .any(|folder| folder.len() != 7 || !data_directory(&format!("entries/{folder}")))
        {
            return Err("storage.path".into());
        }
        let folders: BTreeSet<_> = selection.folders.iter().map(String::as_str).collect();
        let mut days: BTreeSet<String> = selection.days.iter().cloned().collect();
        if days.iter().any(|day| !valid_day(day)) {
            return Err("storage.path".into());
        }
        let ids: BTreeSet<_> = selection.ids.iter().map(String::as_str).collect();
        let mut parts = BTreeMap::new();
        for folder in guard.folders.keys() {
            let month = &folder[8..];
            let all = folders.contains(month);
            let selected = days.iter().any(|day| day.starts_with(month));
            if !all && !selected && ids.is_empty() {
                continue;
            }
            let shard = if (selection.write && !all) || (!ids.is_empty() && !all) {
                self.month_body(guard, month)?
            } else {
                None
            };
            if !ids.is_empty() && !all {
                // A record ID does not identify a file. Resolve it using only
                // the local ID lists. Missing metadata affects one month.
                let indexed = shard.as_deref().and_then(month_members);
                if let Some(members) = indexed {
                    for (date, rows) in members {
                        if rows.iter().any(|id| ids.contains(id.as_str())) {
                            let day = format!("{month}/{date}");
                            if !valid_day(&day) {
                                return Err("storage.journal".into());
                            }
                            days.insert(day);
                        }
                    }
                } else {
                    for name in self.list_month(folder)? {
                        let path = format!("{folder}/{name}");
                        let text = self
                            .read_text(&self.root.join(&path))?
                            .ok_or("entryEdit.changed")?;
                        let rows = day_records(&path, &text)?;
                        if rows.keys().any(|id| ids.contains(id.as_str())) {
                            files.insert(path, text);
                        }
                    }
                }
            }
            if all {
                self.scan(&self.root.join(folder), folder, &mut files, true)?;
            } else if days.iter().any(|day| day.starts_with(month)) {
                if selection.write {
                    if let Some(body) = shard {
                        parts.insert(month.to_owned(), body);
                    }
                }
                for day in days.iter().filter(|day| day.starts_with(month)) {
                    let path = format!("entries/{day}.json");
                    if let Some(text) = self.read_text(&self.root.join(&path))? {
                        files.insert(path, text);
                    }
                }
            }
        }
        // Copy only retained keys (cloning a multi-hundred-MB flight journal
        // merely to remove it dominated large-sync selection).
        let source = guard.meta.as_object().ok_or("storage.journal")?;
        let present = |key: &str| source.get(key).is_some_and(|v| !v.is_null());
        let dirty_flag = source
            .get("dirty")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let dirty = !present("baseline") || present("flight") || dirty_flag;
        let mut projected = serde_json::Map::with_capacity(source.len());
        for (key, value) in source {
            if !matches!(
                key.as_str(),
                "baseline" | "flight" | "joinBackups" | "pendingEntries"
            ) {
                projected.insert(key.clone(), value.clone());
            }
        }
        if !parts.is_empty() {
            projected.insert(
                "entryMonths".into(),
                serde_json::to_value(parts).map_err(display)?,
            );
        }
        projected.insert("dirty".into(), Value::Bool(dirty));
        self.snapshot_value(files, Value::Object(projected))
    }

    /// Read-only continuation of an already checked catalog view. Recheck
    /// the guard on every page. Do not rescan taxonomy or clone metadata.
    pub fn read_month(
        &self,
        stamp: &str,
        month: &str,
    ) -> Result<Option<BTreeMap<String, String>>, String> {
        let folder = format!("entries/{month}");
        if month.len() != 7 || !data_directory(&folder) {
            return Err("storage.path".into());
        }
        let _lock = self.catalog_lock()?;
        let Some(guard) = self.file_guard()? else {
            return Ok(None);
        };
        if guard.stamp != stamp || !guard.folders.contains_key(&folder) {
            return Ok(None);
        }
        let mut files = BTreeMap::new();
        self.scan(&self.root.join(&folder), &folder, &mut files, true)?;
        Ok(Some(files))
    }

    pub fn select_entries(
        &self,
        stamp: &str,
        selection: &FileSelection,
    ) -> Result<Option<Snapshot>, String> {
        let _lock = self.catalog_lock()?;
        let Some(guard) = self.file_guard()? else {
            return Ok(None);
        };
        if guard.stamp != stamp {
            return Ok(None);
        }
        self.selected_locked(&guard, selection).map(Some)
    }

    /// Resolve record ID prefixes (short IDs typed by CLI callers) to full IDs
    /// using only local month ID lists; a missing month list falls back to that
    /// month alone. Read-only; uniqueness is left to the caller.
    pub fn resolve_id_prefixes(&self, prefixes: &[String]) -> Result<Vec<String>, String> {
        for p in prefixes {
            if p.is_empty()
                || p.len() > 80
                || !p
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                return Err("storage.path".into());
            }
        }
        let _lock = self.catalog_lock()?;
        let Some(guard) = self.file_guard()? else {
            return Ok(Vec::new());
        };
        let mut found: Vec<String> = Vec::new();
        for folder in guard.folders.keys() {
            let month = &folder[8..];
            let shard = self.month_body(&guard, month)?;
            if let Some(members) = shard.as_deref().and_then(month_members) {
                for rows in members.into_values() {
                    for id in rows {
                        if prefixes.iter().any(|p| id.starts_with(p.as_str()))
                            && !found.contains(&id)
                        {
                            found.push(id);
                        }
                    }
                }
            } else {
                for name in self.list_month(folder)? {
                    let path = format!("{folder}/{name}");
                    let text = self
                        .read_text(&self.root.join(&path))?
                        .ok_or("entryEdit.changed")?;
                    for id in day_records(&path, &text)?.into_keys() {
                        if prefixes.iter().any(|p| id.starts_with(p.as_str()))
                            && !found.contains(&id)
                        {
                            found.push(id);
                        }
                    }
                }
            }
        }
        found.sort();
        Ok(found)
    }

    pub fn record(&self, patch: EntryPatch) -> Result<Option<String>, String> {
        validate_files(&patch.files, &patch.meta)?;
        let _lock = self.catalog_lock()?;
        let Some(guard) = self.file_guard()? else {
            return Ok(None);
        };
        if guard.stamp != patch.stamp {
            return Ok(None);
        }
        let previous = self.selected_locked(&guard, &patch.selection)?;
        if previous.version != patch.expected {
            return Ok(None);
        }
        if patch.meta["revision"].as_u64()
            != guard.meta["revision"]
                .as_u64()
                .and_then(|n| n.checked_add(1))
            || patch.meta["revision"].as_u64().is_none()
        {
            return Err("storage.journal".into());
        }
        let identity = |text: &str| -> Result<Value, String> {
            let object: Value = serde_json::from_str(text).map_err(display)?;
            Ok(object["workspaceId"].clone())
        };
        if identity(&previous.files["manifest.json"])? != identity(&patch.files["manifest.json"])? {
            return Err("entryEdit.changed".into());
        }
        let changed = changed_records(&previous, &patch)?;
        for name in patch.files.keys() {
            if !previous.files.contains_key(name)
                && self.read_text(&self.root.join(name))?.is_some()
            {
                return Ok(None);
            }
            if name != "manifest.json" && name != "preferences.json" && !super::data_path(name) {
                return Err("storage.path".into());
            }
        }
        for path in &patch.removed {
            if path == "manifest.json"
                || path == "preferences.json"
                || !(day_path(path) || super::data_path(path))
                || !previous.files.contains_key(path)
                || patch.files.contains_key(path)
            {
                return Err("storage.journal".into());
            }
        }
        let review = if let Some(request) = patch.meta.get("resolve") {
            if !patch.meta["pull"].is_null() {
                return Err("storage.journal".into());
            }
            Some(reviewed(&previous, &patch, request).ok_or("entryEdit.changed")?)
        } else {
            None
        };
        if patch.force_backup {
            self.backup_locked(&self.snapshot()?)?;
        }
        let pull = &patch.meta["pull"];
        if let Some(pages) = pull.get("pages") {
            let proofs: Vec<entry_upload::MonthProof> =
                serde_json::from_value(pages.clone()).map_err(display)?;
            if !self.match_months(&guard, &proofs)? {
                return Ok(None);
            }
        }
        let mut meta = Arc::unwrap_or_clone(guard.meta);
        if !pull.is_null() {
            if meta["dirty"] != false
                || patch.meta["dirty"] != false
                || !meta["syncOwner"].is_null()
                || !meta["flight"].is_null()
                || meta["baseline"]["kind"] != "timeflow-base-v1"
                || meta["baseline"]["checksum"] != pull["base"]
                || meta["linkedRemoteKey"] != pull["key"]
                || meta["baselineHead"] != pull["previous"]
                || !pull["head"].as_str().is_some_and(|h| !h.is_empty())
                || !pull["checksum"]
                    .as_str()
                    .is_some_and(|v| v.starts_with("file-months-v2:"))
                || !meta["baseline"]["originals"]
                    .as_object()
                    .is_some_and(|items| items.is_empty())
                || meta["pendingEntries"]
                    .as_object()
                    .is_some_and(|items| !items.is_empty())
            {
                return Ok(None);
            }
            meta["baseline"]["checksum"] = pull["checksum"].clone();
            meta["baselineHead"] = pull["head"].clone();
            meta["lastSyncedAt"] = pull["at"].clone();
        } else if meta["baseline"]["kind"] == "timeflow-base-v1" {
            let additions = patch.meta["originals"]
                .as_object()
                .ok_or("storage.journal")?;
            let records = meta["baseline"]["originals"]
                .as_object_mut()
                .ok_or("storage.journal")?;
            for (key, body) in additions {
                records.entry(key.clone()).or_insert_with(|| body.clone());
            }
        }
        for key in [
            "revision",
            "localRevision",
            "dirty",
            "entryUndo",
            "widgetSettings",
            "agentReceipts",
        ] {
            if let Some(value) = patch.meta.get(key) {
                meta[key] = value.clone();
            } else if key == "entryUndo" {
                meta.as_object_mut().unwrap().remove(key);
            }
        }
        if let Some(conflicts) = review {
            meta["conflicts"] = conflicts;
        }
        if pull.is_null() && !changed.is_empty() {
            if meta["pendingEntries"].is_null() {
                meta["pendingEntries"] = Value::Object(Default::default());
            }
            let pending = meta["pendingEntries"]
                .as_object_mut()
                .ok_or("storage.journal")?;
            for id in changed {
                pending.insert(id, patch.meta["revision"].clone());
            }
        }
        let tx = Transaction {
            migration: None,
            files: patch.files,
            removed: patch.removed,
            meta,
        };
        self.ensure_gitignore()?;
        self.atomic(
            &self.local().join("transaction.json"),
            &serde_json::to_string(&tx).map_err(display)?,
        )?;
        self.recover()?;
        // Once the journal is durable a cache problem is not a failed write.
        if let Ok(Some(next)) = self.file_guard() {
            self.save_months(&next, &patch.month_catalogs, false);
            let _ = self.save_catalog(&next.stamp, &patch.catalog);
            Ok(Some(next.stamp))
        } else {
            Ok(Some(String::new()))
        }
    }
}
