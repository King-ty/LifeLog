//! A transfer stages private pages, then publishes one small journal. The
//! journal owns its parts until the last data and metadata fences complete.
//! Older clients reject it because it has no inline "files" member.
use super::*;
use serde_json::json;
use std::collections::BTreeSet;

type Files = BTreeMap<String, String>;
const INVALID: &str = "storage.journal";
pub(super) fn measure(body: &str) -> String {
    format!("{}:{:x}", body.len(), Sha256::digest(body.as_bytes()))
}
fn valid_id(id: &str) -> bool {
    (8..=80).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Paged {
    transfer: String,
    catalog: Files,
    parts: BTreeMap<u32, String>,
    removed: Vec<String>,
    before: Files,
    state: String,
    meta: Value,
}
impl Store {
    fn staging(&self, id: &str) -> Result<PathBuf, String> {
        if !valid_id(id) {
            return Err(INVALID.into());
        }
        let path = self.local().join(format!("transfer-{id}"));
        self.check_components(&path)?;
        Ok(path)
    }
    fn stage_path(&self, id: &str, slot: u32) -> Result<PathBuf, String> {
        Ok(self.staging(id)?.join(format!("{slot}.json")))
    }
    fn inventory(&self, days: bool) -> Result<(Snapshot, Files), String> {
        let mut files = Files::new();
        self.scan_projected(&self.root, "", &mut files, days, true)?;
        let text = self
            .read_text(&self.local().join("state.json"))?
            .ok_or(INVALID)?;
        let meta = serde_json::from_str(&text).map_err(display)?;
        let mut snapshot = self.snapshot_value(files, meta)?;
        let mut hashes = Files::new();
        snapshot.files.retain(|path, body| {
            if path.starts_with("entries/") {
                hashes.insert(path.clone(), body.clone());
                false
            } else {
                true
            }
        });
        Ok((snapshot, hashes))
    }

    pub fn transfer(&self, mut step: Value) -> Result<Value, String> {
        let op = step["op"].as_str().ok_or(INVALID)?.to_owned();
        let id = step["id"].as_str().ok_or(INVALID)?.to_owned();
        self.prepare()?;
        let dir = self.staging(&id)?;
        if op == "put" || op == "get" {
            let slot: u32 = step["slot"]
                .as_u64()
                .ok_or(INVALID)?
                .try_into()
                .map_err(display)?;
            let path = self.stage_path(&id, slot)?;
            if op == "get" {
                return Ok(Value::String(self.read_text(&path)?.ok_or(INVALID)?));
            }
            let body = step["body"].as_str().ok_or(INVALID)?;
            // Scratch pages are immutable and never part of the published
            // workspace. Only the final day batches need durable writes.
            if !dir.exists() {
                create_dirs_synced(&dir)?;
            }
            require_directory(&dir)?;
            let mut out = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)
                .map_err(display)?;
            out.write_all(body.as_bytes()).map_err(display)?;
            if step["durable"] == true {
                out.sync_all().map_err(display)?;
            }
            return Ok(Value::String(measure(body)));
        }
        if op == "read" {
            let expected: Files = serde_json::from_value(step["days"].take()).map_err(display)?;
            let mut result = Files::new();
            for (path, hash) in expected {
                if !recording::day_path(&path) {
                    return Err(INVALID.into());
                }
                let text = self.read_text(&self.root.join(&path))?.ok_or(INVALID)?;
                if measure(&text) != hash {
                    return Ok(Value::Null);
                }
                result.insert(path, text);
            }
            return serde_json::to_value(result).map_err(display);
        }
        let _lock = DirectoryLock::acquire(self.local().join("write.lock"), WRITE_LOCK_TIMEOUT)?;
        self.recover()?;
        if op == "dispose" {
            if dir.exists() {
                require_directory(&dir)?;
                fs::remove_dir_all(dir).map_err(display)?;
            }
            return Ok(Value::Null);
        }
        let (snapshot, mut days) = self.inventory(op != "status" && op != "header")?;
        if op == "inspect" || op == "header" {
            return Ok(
                json!({"version":snapshot.version,"files":snapshot.files,"meta":snapshot.meta,"days":days}),
            );
        }
        if step["expected"].as_str() != Some(&snapshot.version) {
            return Ok(Value::Null);
        }
        if op == "check" {
            return Ok(Value::Bool(true));
        }
        if op == "status" {
            let mut meta = snapshot.meta;
            let target = meta.as_object_mut().ok_or(INVALID)?;
            let patch = step["status"].as_object().ok_or(INVALID)?;
            for field in [
                "syncOwner",
                "autoBlocked",
                "autoBlockedError",
                "autoFailures",
                "nextAutoAttemptAt",
                "approvedTarget",
            ] {
                if let Some(value) = patch.get(field) {
                    target.insert(field.into(), value.clone());
                } else {
                    target.remove(field);
                }
            }
            self.atomic(
                &self.local().join("state.json"),
                &serde_json::to_string_pretty(&meta).map_err(display)?,
            )?;
            return Ok(Value::Bool(true));
        }
        if op != "commit" {
            return Err(INVALID.into());
        }
        for (path, text) in snapshot.files {
            days.insert(path, measure(&text));
        }
        let parts: BTreeMap<u32, String> =
            serde_json::from_value(step["parts"].take()).map_err(display)?;
        if !parts.is_empty() {
            sync_directory(&dir)?;
        }
        let mut tx = Paged {
            transfer: id,
            catalog: serde_json::from_value(step["files"].take()).map_err(display)?,
            meta: step["meta"].take(),
            parts,
            before: days,
            state: measure(
                &self
                    .read_text(&self.local().join("state.json"))?
                    .ok_or(INVALID)?,
            ),
            removed: vec![],
        };
        let index: ImportIndex =
            serde_json::from_value(step["entryIndex"].take()).map_err(display)?;
        let names = self.validate_paged(&tx)?;
        tx.removed = tx
            .before
            .keys()
            .filter(|k| !names.contains(*k))
            .cloned()
            .collect();
        self.ensure_gitignore()?;
        let text = serde_json::to_string(&tx).map_err(display)?;
        self.atomic(&self.local().join("transaction.json"), &text)?;
        self.apply_paged(&tx, &text)?;
        self.publish_import_index(index);
        Ok(Value::Bool(true))
    }
    fn read_part(&self, tx: &Paged, slot: u32) -> Result<Files, String> {
        let body = self
            .read_text(&self.stage_path(&tx.transfer, slot)?)?
            .ok_or(INVALID)?;
        if tx.parts.get(&slot) != Some(&measure(&body)) {
            return Err(INVALID.into());
        }
        serde_json::from_str(&body).map_err(display)
    }
    fn validate_paged(&self, tx: &Paged) -> Result<BTreeSet<String>, String> {
        self.staging(&tx.transfer)?;
        validate_files(&tx.catalog, &tx.meta)?;
        self.check_components(&self.local().join("state.json"))?;
        let mut names = BTreeSet::new();
        for path in tx.catalog.keys() {
            if path.starts_with("entries/") {
                return Err(INVALID.into());
            }
            self.check_components(&self.root.join(path))?;
            names.insert(path.clone());
        }
        for slot in tx.parts.keys() {
            for (name, text) in self.read_part(tx, *slot)? {
                if !recording::day_path(&name) || !names.insert(name.clone()) {
                    return Err(INVALID.into());
                }
                self.check_components(&self.root.join(&name))?;
                recording::day_records(&name, &text)?;
            }
        }
        for path in tx.before.keys() {
            if !data_path(path) {
                return Err(INVALID.into());
            }
            self.check_components(&self.root.join(path))?;
        }
        Ok(names)
    }
    pub(super) fn recover_transfer(&self, text: &str) -> Result<(), String> {
        let tx: Paged = serde_json::from_str(text).map_err(display)?;
        let names = self.validate_paged(&tx)?;
        let state = self
            .read_text(&self.local().join("state.json"))?
            .ok_or(INVALID)?;
        if measure(&state) != tx.state
            && serde_json::from_str::<Value>(&state).map_err(display)? != tx.meta
        {
            return Err("migration.interrupted".into());
        }
        let removed: Vec<_> = tx
            .before
            .keys()
            .filter(|k| !names.contains(*k))
            .cloned()
            .collect();
        if removed != tx.removed {
            return Err(INVALID.into());
        }
        // A CLI or external editor may have written after the interruption.
        // Validate *all* destinations before replaying even the first page.
        let check = |path: &str, next: Option<&str>| -> Result<(), String> {
            let prev = self.read_text(&self.root.join(path))?;
            if prev.as_deref() != next
                && prev.as_deref().map(measure).as_ref() != tx.before.get(path)
            {
                return Err("migration.interrupted".into());
            }
            Ok(())
        };
        for (path, body) in &tx.catalog {
            check(path, Some(body))?;
        }
        for slot in tx.parts.keys() {
            for (path, body) in self.read_part(&tx, *slot)? {
                check(&path, Some(&body))?;
            }
        }
        for name in &tx.removed {
            check(name, None)?;
        }
        self.apply_paged(&tx, text)
    }

    fn apply_paged(&self, tx: &Paged, text: &str) -> Result<(), String> {
        let mut dirs = BTreeSet::new();
        let tag = measure(text);
        let mut page = Transaction {
            files: Files::new(),
            removed: vec![],
            meta: Value::Null,
            migration: None,
        };
        for slot in tx.parts.keys() {
            page.files = self.read_part(tx, *slot)?;
            dirs.extend(self.replace_journal_files(&page, &tag)?);
        }
        page.files = tx.catalog.clone();
        page.removed = tx.removed.clone();
        dirs.extend(self.replace_journal_files(&page, &tag)?);
        for dir in dirs.into_iter().rev() {
            self.check_components(&dir)?;
            sync_directory(&dir)?;
        }
        self.atomic(
            &self.local().join("state.json"),
            &serde_json::to_string_pretty(&tx.meta).map_err(display)?,
        )?;
        fs::remove_file(self.local().join("transaction.json")).map_err(display)?;
        sync_directory(&self.local())?;
        if let Ok(dir) = self.staging(&tx.transfer) {
            let _ = fs::remove_dir_all(dir);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checked_parts_survive_an_interruption_and_reject_later_edits() {
        let dir = std::env::temp_dir().join(format!("ll-transfer-{}", Uuid::new_v4()));
        let store = Store::new(dir.clone());
        store.prepare().unwrap();
        let state = store.local().join("state.json");
        store.atomic(&state, "{}").unwrap();
        let id = "example-transfer";
        let mut tx = Paged {
            transfer: id.into(),
            catalog: BTreeMap::from([
                ("manifest.json".into(), "{}".into()),
                ("preferences.json".into(), "{}".into()),
            ]),
            parts: BTreeMap::new(),
            before: BTreeMap::new(),
            removed: vec![],
            state: measure("{}"),
            meta: json!({"revision":1}),
        };
        let mut pages = vec![];
        for slot in 1..=2 {
            let path = format!("entries/2026/01/0{slot}.json");
            let text=json!([{"id":format!("example-{slot}"),"startedAt":format!("2026-01-0{slot}T12:00:00Z")}]).to_string();
            let body = json!({path.clone():text}).to_string();
            let digest = store
                .transfer(json!({"id":id,"op":"put","slot":slot,"body":body,"durable":true}))
                .unwrap();
            tx.parts.insert(slot, digest.as_str().unwrap().into());
            pages.push((path, text, body));
        }
        let journal = store.local().join("transaction.json");
        store
            .atomic(&journal, &serde_json::to_string(&tx).unwrap())
            .unwrap();
        let target = dir.join(&pages[0].0);
        let last = store.stage_path(id, 2).unwrap();
        fs::write(&last, "{}").unwrap();
        assert!(store.read().is_err());
        assert!(!target.exists());
        assert!(journal.exists());
        fs::write(last, &pages[1].2).unwrap();
        store.atomic(&target, "modified").unwrap();
        assert!(store.read().is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "modified");
        store.atomic(&target, &pages[0].1).unwrap();
        store.atomic(&state, "{\"revision\":5}").unwrap();
        assert!(store.read().is_err());
        store.atomic(&state, "{}").unwrap();
        let restored = store.read().unwrap();
        assert_eq!(restored.files[&pages[1].0], pages[1].1);
        assert_eq!(restored.meta, tx.meta);
        assert!(!journal.exists());
        assert!(!store.staging(id).unwrap().exists());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn stale_target_and_invalid_transfer_paths_are_refused() {
        let dir = std::env::temp_dir().join(format!("ll-transfer-{}", Uuid::new_v4()));
        let store = Store::new(dir.clone());
        store.prepare().unwrap();
        let id = "example-transfer";
        let state = store.local().join("state.json");
        store.atomic(&state, "{}").unwrap();
        let before = store.transfer(json!({"op":"inspect","id":id})).unwrap();
        store.atomic(&state, "{\"revision\":9}").unwrap();
        assert!(store
            .transfer(json!({"op":"commit","id":id,"expected":before["version"]}))
            .unwrap()
            .is_null());
        assert!(store
            .transfer(json!({"op":"dispose","id":"../example"}))
            .is_err());
        assert!(store
            .transfer(json!({"op":"read","id":id,"days":{"../secrets":"untrusted"}}))
            .is_err());
        assert!(!store.local().join("transaction.json").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
