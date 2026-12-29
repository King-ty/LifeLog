//! File subsets for local recording. The same index envelope, stamp, write
//! lock, backup policy and recovery journal are used by the standalone CLI.
use super::*;
#[path = "entry_upload.rs"]
mod entry_upload;
use std::collections::BTreeSet;
use std::time::UNIX_EPOCH;

#[derive(Serialize)]
pub struct CatalogRead {
    pub stamp: String,
    pub body: Option<String>,
    pub snapshot: Option<Snapshot>,
}

#[derive(Deserialize, Serialize)]
struct Envelope {
    body: String,
    sha: String,
}

struct Guard {
    stamp: String,
    manifest: String,
    directories: String,
    folders: Vec<String>,
    meta: Value,
}

#[derive(Clone, Debug, Deserialize)]
pub struct FileSelection {
    pub folders: Vec<String>,
    pub ids: Vec<String>,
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

fn valid_id(id: &str) -> bool {
    (8..=80).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

fn file_id(path: &str) -> Option<&str> {
    let name = path.strip_prefix("entries/")?.rsplit('/').next()?;
    name.strip_suffix(".json").filter(|id| valid_id(id))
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
        folders: &mut Vec<String>,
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
            folders.push(path.to_string());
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

    fn file_guard(&self) -> Result<Option<Guard>, String> {
        let Some(state) = self.read_text(&self.local().join("state.json"))? else {
            return Ok(None);
        };
        let Some(manifest) = self.read_text(&self.root.join("manifest.json"))? else {
            return Ok(None);
        };
        let mut stamps = Vec::new();
        let mut folders = Vec::new();
        self.directory_stamps("entries", 0, &mut stamps, &mut folders)?;
        stamps.sort();
        folders.sort();
        let directories = stamps.concat();
        Ok(Some(Guard {
            stamp: digest(&[&state, &manifest, &directories]),
            manifest,
            directories,
            folders,
            meta: serde_json::from_str(&state).map_err(display)?,
        }))
    }

    fn save_catalog(&self, stamp: &str, body: &str) -> Result<(), String> {
        let raw = serde_json::to_string(&Envelope {
            body: body.into(),
            sha: digest(&[stamp, body]),
        })
        .map_err(display)?;
        self.atomic(&self.local().join("entry-catalog.json"), &raw)
    }

    fn cached_body(&self, stamp: &str) -> Result<Option<String>, String> {
        Ok(self
            .read_text(&self.local().join("entry-catalog.json"))?
            .and_then(|text| serde_json::from_str::<Envelope>(&text).ok())
            .filter(|e| e.sha == digest(&[stamp, &e.body]))
            .map(|e| e.body))
    }

    pub fn catalog(&self, rebuild: bool) -> Result<Option<CatalogRead>, String> {
        let _lock = self.catalog_lock()?;
        let Some(guard) = self.file_guard()? else {
            return Ok(None);
        };
        let body = if rebuild {
            None
        } else {
            self.cached_body(&guard.stamp)?
        };
        let snapshot = if body.is_none() {
            Some(self.snapshot()?)
        } else {
            None
        };
        Ok(Some(CatalogRead {
            stamp: guard.stamp,
            body,
            snapshot,
        }))
    }

    pub fn cache_catalog(&self, stamp: &str, version: &str, body: &str) -> Result<bool, String> {
        let _lock = self.catalog_lock()?;
        let Some(guard) = self.file_guard()? else {
            return Ok(false);
        };
        if guard.stamp != stamp || self.snapshot()?.version != version {
            return Ok(false);
        }
        // A failed cache write must not prevent reading the authoritative data.
        let _ = self.save_catalog(stamp, body);
        Ok(true)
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
        let folders: BTreeSet<_> = selection.folders.iter().map(|s| s.as_str()).collect();
        let ids: BTreeSet<_> = selection.ids.iter().collect();
        for folder in &guard.folders {
            if folders.contains(&folder[8..]) {
                self.scan(&self.root.join(folder), folder, &mut files, true)?;
            } else {
                for id in &ids {
                    let path = format!("{folder}/{id}.json");
                    let target = self.root.join(&path);
                    match fs::symlink_metadata(&target) {
                        Err(e) if e.kind() == ErrorKind::NotFound => continue,
                        Err(e) => return Err(display(e)),
                        Ok(_) => {}
                    }
                    files.insert(path, self.read_text(&target)?.ok_or("entryEdit.changed")?);
                }
            }
        }
        let mut meta = guard.meta.clone();
        let obj = meta.as_object_mut().ok_or("storage.journal")?;
        let baseline = obj.remove("baseline").is_some_and(|v| !v.is_null());
        let flight = obj.remove("flight").is_some_and(|v| !v.is_null());
        obj.remove("joinBackups");
        obj.remove("baselineLocations");
        obj.remove("pendingEntries");
        let dirty =
            !baseline || flight || obj.get("dirty").and_then(Value::as_bool).unwrap_or(false);
        obj.insert("dirty".into(), Value::Bool(dirty));
        self.snapshot_value(files, meta)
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
        let mut changed = BTreeSet::new();
        for (name, text) in &patch.files {
            if !previous.files.contains_key(name)
                && self.read_text(&self.root.join(name))?.is_some()
            {
                return Ok(None);
            }
            if name.starts_with("entries/") {
                let id = file_id(name).ok_or("storage.path")?;
                let value: Value = serde_json::from_str(text).map_err(display)?;
                if value["id"].as_str() != Some(id) || !changed.insert(id.to_owned()) {
                    return Err("storage.journal".into());
                }
            } else if name != "manifest.json"
                && name != "preferences.json"
                && !name.starts_with("tags/")
                && !name.starts_with("plans/")
            {
                return Err("storage.path".into());
            }
        }
        for path in &patch.removed {
            let id = file_id(path).ok_or("storage.path")?;
            if !previous.files.contains_key(path)
                || patch.files.contains_key(path)
                || !changed.contains(id)
            {
                return Err("storage.journal".into());
            }
        }
        if patch.force_backup
            || patch
                .files
                .iter()
                .any(|(name, body)| previous.files.get(name) != Some(body))
        {
            let backups: Vec<_> = self
                .backup_ids_locked()?
                .into_iter()
                .map(|id| BackupInfo {
                    id,
                    created_at: String::new(),
                    entries: 0,
                    bytes: 0,
                })
                .collect();
            if backups::due(
                &backups,
                chrono::Utc::now().timestamp_millis(),
                patch.force_backup,
            ) {
                self.backup_locked(&self.snapshot()?, patch.force_backup)?;
            }
        }
        let mut meta = guard.meta;
        if meta["baseline"]["kind"] == "timeflow-base-v1" {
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
        ] {
            if let Some(value) = patch.meta.get(key) {
                meta[key] = value.clone();
            } else if key == "entryUndo" {
                meta.as_object_mut().unwrap().remove(key);
            }
        }
        if !changed.is_empty() {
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
            let _ = self.save_catalog(&next.stamp, &patch.catalog);
            Ok(Some(next.stamp))
        } else {
            Ok(Some(String::new()))
        }
    }
}
