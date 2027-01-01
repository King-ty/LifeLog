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
// Never import a target approval, the vault, device settings or record
// receipts from an acknowledgement. Only the verified link may change.
fn accept_link(meta: &mut Value, next: &mut Value) -> Result<(), String> {
    for field in [
        "linkedRemote",
        "linkedRemoteKey",
        "linkedWorkspaceId",
        "baseline",
        "baselineHead",
        "revision",
        "lastSyncedAt",
        "dirty",
        "autoBlocked",
        "autoBlockedError",
        "autoFailures",
        "nextAutoAttemptAt",
    ] {
        meta[field] = next[field].take();
    }
    if next["pendingEntries"].is_object() {
        meta["pendingEntries"] = next["pendingEntries"].take();
    } else {
        meta.as_object_mut()
            .ok_or(INVALID)?
            .remove("pendingEntries");
    }
    Ok(())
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
        let (snapshot, mut days) = self.inventory(!matches!(
            op.as_str(),
            "status" | "header" | "connect" | "connection"
        ))?;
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
        if op == "verifyLink" {
            let mut meta = snapshot.meta;
            let next = &step["meta"];
            if meta["recoveryPending"] != true
                || !meta["flight"].is_null()
                || !meta["initialUpload"].is_null()
                || !meta["syncOwner"].is_null()
                || !meta["remote"].is_object()
                || meta["remote"] != next["remote"]
                || !meta["linkedRemoteKey"].is_string()
                || meta["linkedRemoteKey"] != step["portable"]
                || !meta["baselineHead"].is_string()
                || meta["baselineHead"] != next["baselineHead"]
                || meta["linkedWorkspaceId"] != next["linkedWorkspaceId"]
                || meta["linkedWorkspaceId"] != meta["baseline"]["id"]
                || next["linkedWorkspaceId"] != next["baseline"]["id"]
                || !next["linkedWorkspaceId"].is_string()
                || !next["linkedRemoteKey"].is_string()
                || !next["baseline"]["originals"].is_object()
                || next["baseline"]["kind"] != "timeflow-base-v1"
                || !next["baseline"]["checksum"].is_string()
                || !next["dirty"].is_boolean()
                || next["revision"].as_u64()
                    != Some(
                        meta["revision"]
                            .as_u64()
                            .and_then(|n| n.checked_add(1))
                            .ok_or(INVALID)?,
                    )
            {
                return Err(INVALID.into());
            }
            accept_link(&mut meta, &mut step["meta"])?;
            meta.as_object_mut()
                .ok_or(INVALID)?
                .remove("recoveryPending");
            self.write_transfer_meta(&meta)?;
            return Ok(Value::Bool(true));
        }
        if op == "resolvePush" {
            // A restart may coexist with newer edits. Bind the exact old
            // receipt to this full inventory, and replace only sync metadata.
            let mut meta = snapshot.meta;
            if !meta["syncOwner"].is_string()
                || meta["syncOwner"] != step["owner"]
                || !meta["initialUpload"].is_null() && !meta["flight"].is_null()
            {
                return Err(INVALID.into());
            }
            let first = meta["flight"].is_null();
            let key = if first { "initialUpload" } else { "flight" };
            let marker = &meta[key];
            if !marker["batchId"].as_str().is_some_and(valid_id)
                || marker["batchId"] != step["batchId"]
                || marker["remoteKey"] != step["remoteKey"]
                || !marker["remoteKey"].is_string()
                || marker["expectedHead"] != step["expectedHead"]
                || first && !meta["baseline"].is_null()
                || !first
                    && (meta["linkedRemoteKey"] != marker["remoteKey"]
                        || meta["baselineHead"] != marker["expectedHead"])
            {
                return Err(INVALID.into());
            }
            if step["absent"] != true {
                let next = &step["meta"];
                let (id, checksum) = if first {
                    (&marker["workspaceId"], &marker["checksum"])
                } else {
                    (&marker["sent"]["id"], &marker["sent"]["checksum"])
                };
                if !id.is_string()
                    || !checksum.is_string()
                    || next["baseline"]["id"] != *id
                    || next["baseline"]["checksum"] != *checksum
                    || next["baseline"]["kind"] != "timeflow-base-v1"
                    || !next["baseline"]["originals"].is_object()
                    || !next["dirty"].is_boolean()
                    || next["linkedWorkspaceId"] != *id
                    || next["linkedRemoteKey"] != marker["remoteKey"]
                    || next["baselineHead"].as_str().is_none_or(str::is_empty)
                    || next["revision"].as_u64()
                        != Some(
                            meta["revision"]
                                .as_u64()
                                .and_then(|v| v.checked_add(1))
                                .ok_or(INVALID)?,
                        )
                    || first && marker["publishing"] != true
                {
                    return Err(INVALID.into());
                }
                accept_link(&mut meta, &mut step["meta"])?;
            }
            meta["flight"] = Value::Null;
            meta.as_object_mut().ok_or(INVALID)?.remove("initialUpload");
            self.write_transfer_meta(&meta)?;
            return Ok(Value::Bool(true));
        }
        if op == "firstUpload" || op == "confirmFirst" {
            let mut meta = snapshot.meta;
            if !meta["baseline"].is_null()
                || !meta["flight"].is_null()
                || !meta["syncOwner"].is_string()
            {
                return Err(INVALID.into());
            }
            if op == "firstUpload" {
                let marker = step["status"]["initialUpload"].take();
                let target = meta.as_object_mut().ok_or(INVALID)?;
                if marker.is_null() {
                    target.remove("initialUpload");
                } else {
                    if !marker["batchId"].as_str().is_some_and(valid_id)
                        || !marker["checksum"].is_string()
                    {
                        return Err(INVALID.into());
                    }
                    target.insert("initialUpload".into(), marker);
                }
            } else {
                let receipt = &meta["initialUpload"];
                let next = &step["meta"];
                if receipt["publishing"] != true
                    || next["baseline"]["checksum"] != receipt["checksum"]
                    || !next["baselineHead"].is_string()
                    || next["linkedRemoteKey"] != receipt["remoteKey"]
                    || next["linkedWorkspaceId"] != receipt["workspaceId"]
                {
                    return Err(INVALID.into());
                }
                for field in [
                    "linkedRemote",
                    "linkedRemoteKey",
                    "linkedWorkspaceId",
                    "baseline",
                    "baselineHead",
                    "revision",
                    "lastSyncedAt",
                    "dirty",
                    "autoBlocked",
                    "autoBlockedError",
                    "autoFailures",
                    "nextAutoAttemptAt",
                ] {
                    meta[field] = next[field].clone();
                }
                let target = meta.as_object_mut().ok_or(INVALID)?;
                target.remove("pendingEntries");
                target.remove("initialUpload");
            }
            self.write_transfer_meta(&meta)?;
            let mut files = snapshot.files;
            files.append(&mut days);
            return Ok(Value::String(self.snapshot_value(files, meta)?.version));
        }
        if op == "connection" {
            // Reconnect uses the header stamp, including the entire previous
            // local state. Keep the data files, index and unrelated state intact.
            let mut meta = snapshot.meta;
            let patch = step["status"].as_object().ok_or(INVALID)?;
            let changed = meta["remote"] != step["status"]["remote"];
            let number = |v: &Value| {
                if v.is_null() {
                    Ok(0)
                } else {
                    v.as_u64().ok_or(INVALID)
                }
            };
            let revision = number(&meta["revision"])?.checked_add(1).ok_or(INVALID)?;
            let connection = number(&meta["connectionRevision"])?
                .checked_add(u64::from(changed))
                .ok_or(INVALID)?;
            if !meta["syncOwner"].is_null()
                || !step["status"]["remote"].is_object()
                || step["status"]["revision"].as_u64() != Some(revision)
                || step["status"]["connectionRevision"].as_u64() != Some(connection)
                || step["reset"] == true && !changed
                || changed
                    && (!meta["flight"].is_null() || meta["initialUpload"]["publishing"] == true)
                    && meta["recoveryPending"] != true
            {
                return Err(INVALID.into());
            }
            // Connection changes may discard an obsolete baseline, never
            // replace one with caller-provided data or authorize publication.
            let target = meta.as_object_mut().ok_or(INVALID)?;
            for key in [
                "remote",
                "revision",
                "connectionRevision",
                "linkedRemote",
                "linkedRemoteKey",
                "linkedWorkspaceId",
                "autoBlocked",
                "autoBlockedError",
                "autoFailures",
                "nextAutoAttemptAt",
            ] {
                if let Some(value) = patch.get(key) {
                    target.insert(key.into(), value.clone());
                }
            }
            if step["reset"] == true {
                for key in ["baseline", "baselineHead", "lastSyncedAt"] {
                    target.insert(key.into(), Value::Null);
                }
                if target.get("recoveryPending").is_some_and(|v| *v == true) {
                    target.insert("flight".into(), Value::Null);
                    target.remove("recoveryPending");
                }
            }
            if changed {
                target.remove("initialUpload");
                target.remove("approvedTarget");
            }
            self.write_transfer_meta(&meta)?;
            return Ok(Value::Bool(true));
        }
        if op == "status" || op == "connect" {
            let mut meta = snapshot.meta;
            let target = meta.as_object_mut().ok_or(INVALID)?;
            let patch = step["status"].as_object().ok_or(INVALID)?;
            if op == "connect" {
                if [
                    "baseline",
                    "remote",
                    "flight",
                    "initialUpload",
                    "syncOwner",
                    "historyProgress",
                ]
                .iter()
                .any(|k| target.get(*k).is_some_and(|v| !v.is_null()))
                    || !step["status"]["remote"].is_object()
                {
                    return Err(INVALID.into());
                }
                for key in [
                    "remote",
                    "revision",
                    "connectionRevision",
                    "baselineHead",
                    "lastSyncedAt",
                ] {
                    target.insert(key.into(), patch.get(key).ok_or(INVALID)?.clone());
                }
            }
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
            self.write_transfer_meta(&meta)?;
            return Ok(Value::Bool(true));
        }
        if op == "verified" {
            // A full explicit check may repair the sparse preimages and
            // indexes. No edits to portable files, targets or acknowledged
            // heads are allowed, even when the local file was changed by hand.
            let mut meta = snapshot.meta;
            if !meta["syncOwner"].is_null()
                || !meta["flight"].is_null()
                || !meta["historyProgress"].is_null()
                || meta["initialUpload"]["publishing"] == true
                || meta["recoveryPending"] == true
            {
                return Err(INVALID.into());
            }
            let index: ImportIndex =
                serde_json::from_value(step["entryIndex"].take()).map_err(display)?;
            if !step["meta"].is_null() {
                let next = &step["meta"];
                if meta["baseline"]["kind"] != "timeflow-base-v1"
                    || !meta["baselineHead"].is_string()
                    || !meta["conflicts"].as_array().is_some_and(Vec::is_empty)
                    || next["revision"].as_u64()
                        != Some(
                            meta["revision"]
                                .as_u64()
                                .and_then(|n| n.checked_add(1))
                                .ok_or(INVALID)?,
                        )
                    || next["baseline"]["id"] != meta["baseline"]["id"]
                    || next["baseline"]["checksum"] != meta["baseline"]["checksum"]
                    || !next["baseline"]["originals"].is_object()
                {
                    return Err(INVALID.into());
                }
                for k in [
                    "revision",
                    "localRevision",
                    "baseline",
                    "dirty",
                    "autoBlocked",
                    "autoBlockedError",
                    "autoFailures",
                    "nextAutoAttemptAt",
                ] {
                    if let Some(v) = next.get(k) {
                        meta[k] = v.clone();
                    }
                }
                let m = meta.as_object_mut().ok_or(INVALID)?;
                m.remove("entryUndo");
                if let Some(v) = next.get("pendingEntries") {
                    m.insert("pendingEntries".into(), v.clone());
                } else {
                    m.remove("pendingEntries");
                }
                self.write_transfer_meta(&meta)?;
            }
            self.publish_import_index(index);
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
    fn seed_catalog(store: &Store) -> String {
        let prior = store.catalog(false).unwrap().unwrap();
        assert!(store.cache_catalog(&prior.stamp, "", "verified").unwrap());
        prior.stamp
    }
    fn check_catalog(store: &Store, prior: &str) -> String {
        let current = store.catalog(false).unwrap().unwrap();
        assert_ne!(current.stamp, prior);
        assert!(current.repair.is_none());
        assert_eq!(current.body.as_deref(), Some("verified"));
        current.stamp
    }
    #[test]
    fn metadata_writes_only_reuse_a_matching_catalog() {
        let dir = std::env::temp_dir().join(format!("ll-index-{}", Uuid::new_v4()));
        let store = Store::new(dir.clone());
        store.prepare().unwrap();
        fs::write(dir.join("manifest.json"), r#"{"workspaceId":"id"}"#).unwrap();
        store
            .atomic(&store.local().join("state.json"), "{}")
            .unwrap();
        let apply = |op: &str, patch: Value| {
            let expected = store.inventory(false).unwrap().0.version;
            let step = json!({"id":"remote-setup","op":op,"expected":expected,"status":patch});
            assert_eq!(store.transfer(step).unwrap(), json!(true));
        };
        let before = seed_catalog(&store);
        apply(
            "connect",
            json!({"remote":{},"revision":1,"connectionRevision":1,
            "baselineHead":null,"lastSyncedAt":null}),
        );
        let connected = check_catalog(&store, &before);
        apply("status", json!({"syncOwner":"owner"}));
        check_catalog(&store, &connected);
        fs::create_dir_all(dir.join("entries/2026/01")).unwrap();
        apply("status", json!({}));
        let changed = store.catalog(false).unwrap().unwrap();
        assert!(changed.body.is_none() && changed.repair.is_some());
        seed_catalog(&store);
        fs::write(store.local().join("entry-catalog.json"), "{").unwrap();
        apply("status", json!({"autoFailures":1}));
        let broken = store.catalog(false).unwrap().unwrap();
        assert!(broken.body.is_none() && broken.repair.is_some());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn connection_is_header_guarded_and_cannot_replace_data() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::new(root.path().join("workspace"));
        store.prepare().unwrap();
        fs::write(store.root.join("manifest.json"), r#"{"workspaceId":"id"}"#).unwrap();
        let state = store.local().join("state.json");
        let before = json!({"revision":3,"recoveryPending":false,"baseline":{"id":"keep"},"pendingEntries":{"row":true},"initialUpload":{"publishing":true}});
        store.atomic(&state, &before.to_string()).unwrap();
        let step = |expected: String| {
            json!({"op":"connection","id":"test-connection","expected":expected,
         "status":{"revision":4,"connectionRevision":1,"remote":{"kind":"path","url":"/synthetic","branch":"main"},"baseline":{"id":"invalid"},"pendingEntries":null}})
        };
        let prior = step(store.inventory(false).unwrap().0.version);
        assert!(store.transfer(prior.clone()).is_err());
        let mut current = before.clone();
        current["initialUpload"] = Value::Null;
        store.atomic(&state, &current.to_string()).unwrap();
        assert_eq!(store.transfer(prior).unwrap(), Value::Null);
        let accepted = step(store.inventory(false).unwrap().0.version);
        let catalog = seed_catalog(&store);
        assert_eq!(store.transfer(accepted.clone()).unwrap(), true);
        check_catalog(&store, &catalog);
        assert_eq!(store.transfer(accepted).unwrap(), Value::Null);
        let after = store.inventory(false).unwrap().0.meta;
        for k in ["baseline", "pendingEntries"] {
            assert_eq!(after[k], before[k]);
        }
    }
    #[test]
    fn initial_upload_checks_the_version_and_receipt_without_rewriting_day_files() {
        let dir = std::env::temp_dir().join(format!("ll-transfer-{}", Uuid::new_v4()));
        let store = Store::new(dir.clone());
        store.prepare().unwrap();
        let state = store.local().join("state.json");
        fs::write(dir.join("manifest.json"), r#"{"workspaceId":"id"}"#).unwrap();
        let row = dir.join("entries/2026/02/03.json");
        fs::create_dir_all(row.parent().unwrap()).unwrap();
        fs::write(&row, "first").unwrap();
        store
            .atomic(
                &state,
                r#"{"syncOwner":"owner","agentReceipts":{"sequence":1}}"#,
            )
            .unwrap();
        let id = "initial-upload";
        let marker = json!({"publishing":true,"checksum":"proof","remoteKey":"key","workspaceId":"id","batchId":"batch-123"});
        let snapshot = store.inventory(true).unwrap().0;
        let step = json!({"id":id,"op":"firstUpload","expected":snapshot.version,"status":{"initialUpload":marker}});
        fs::write(&row, "changed").unwrap();
        assert!(store.transfer(step.clone()).unwrap().is_null());
        fs::write(&row, "first").unwrap();
        let before = seed_catalog(&store);
        let stamp = store.transfer(step).unwrap();
        let publishing = check_catalog(&store, &before);
        assert!(stamp.is_string());
        assert_eq!(stamp, store.inventory(true).unwrap().0.version);
        let mut receipt = json!({"id":id,"op":"confirmFirst","expected":stamp,"meta":{
            "linkedRemoteKey":"key","linkedWorkspaceId":"id","baselineHead":"head","revision":1,
            "baseline":{"checksum":"wrong"},"dirty":false
        }});
        assert!(store.transfer(receipt.clone()).is_err());
        assert_eq!(
            store.inventory(true).unwrap().0.meta["initialUpload"],
            marker
        );
        receipt["meta"]["baseline"]["checksum"] = json!("proof");
        store.transfer(receipt).unwrap();
        check_catalog(&store, &publishing);
        let next = store.inventory(true).unwrap().0.meta;
        assert_eq!(next["agentReceipts"]["sequence"], 1);
        assert_eq!(next["baselineHead"], "head");
        assert!(next.get("initialUpload").is_none());
        assert_eq!(fs::read_to_string(&row).unwrap(), "first");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn reconnect_checks_the_complete_snapshot_and_keeps_approvals_separate() {
        let dir = std::env::temp_dir().join(format!("ll-reconnect-{}", Uuid::new_v4()));
        let store = Store::new(dir.clone());
        store.prepare().unwrap();
        fs::write(store.root.join("manifest.json"), r#"{"workspaceId":"id"}"#).unwrap();
        let before = json!({"recoveryPending":true,"revision":4,"deviceId":"original","remote":{"branch":"main"},"linkedRemoteKey":"digest","linkedWorkspaceId":"id","baselineHead":"head","baseline":{"id":"id"}});
        store
            .atomic(&store.local().join("state.json"), &before.to_string())
            .unwrap();
        let stamp = store.inventory(true).unwrap().0.version;
        let mut step = json!({"op":"verifyLink","id":"transfer-test","expected":stamp,"portable":"wrong",
            "meta":{"remote":{"branch":"main"},"deviceId":"bad","approvedTarget":{"key":"key"},"revision":5,"linkedWorkspaceId":"id","linkedRemoteKey":"key","baselineHead":"head","dirty":true,"baseline":{"id":"id","kind":"timeflow-base-v1","checksum":"proof","originals":{"entries/one":null}},"pendingEntries":{"one":5}}});
        assert!(store.transfer(step.clone()).is_err());
        step["portable"] = json!("digest");
        step["meta"]["baselineHead"] = json!("other");
        assert!(store.transfer(step.clone()).is_err());
        step["meta"]["baselineHead"] = json!("head");
        assert_eq!(store.transfer(step.clone()).unwrap(), true);
        assert!(store.transfer(step).unwrap().is_null());
        let after = store.inventory(true).unwrap().0.meta;
        assert_eq!(after["deviceId"], "original");
        assert_eq!(after["pendingEntries"]["one"], 5);
        assert!(after["approvedTarget"].is_null());
        assert!(after.get("recoveryPending").is_none());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn replay_requires_the_same_owner_and_batch_and_never_replaces_user_state() {
        let dir = std::env::temp_dir().join(format!("ll-receipt-{}", Uuid::new_v4()));
        let store = Store::new(dir.clone());
        store.prepare().unwrap();
        fs::write(store.root.join("manifest.json"), r#"{"workspaceId":"id"}"#).unwrap();
        let state = store.local().join("state.json");
        let before = json!({"syncOwner":"retry","revision":4,"deviceId":"original","agentReceipts":{"seq":3},"initialUpload":{"batchId":"first-batch","expectedHead":"","remoteKey":"key","workspaceId":"id","checksum":"proof","publishing":true}});
        store.atomic(&state, &before.to_string()).unwrap();
        let stamp = store.inventory(true).unwrap().0.version;
        let mut step = json!({"op":"resolvePush","id":"transfer-test","owner":"wrong","expected":stamp,"batchId":"first-batch","remoteKey":"key","expectedHead":"",
            "meta":{"deviceId":"bad","revision":5,"linkedWorkspaceId":"id","linkedRemoteKey":"key","baselineHead":"head","dirty":true,"baseline":{"id":"id","kind":"timeflow-base-v1","checksum":"proof","originals":{"entries/one":null}},"pendingEntries":{"one":5}}});
        assert!(store.transfer(step.clone()).is_err());
        step["owner"] = json!("retry");
        step["batchId"] = json!("other-batch");
        assert!(store.transfer(step.clone()).is_err());
        step["batchId"] = json!("first-batch");
        step["meta"]["baseline"]["checksum"] = json!("bad");
        assert!(store.transfer(step.clone()).is_err());
        step["meta"]["baseline"]["checksum"] = json!("proof");
        assert_eq!(store.transfer(step.clone()).unwrap(), true);
        assert!(store.transfer(step).unwrap().is_null());
        let after = store.inventory(true).unwrap().0.meta;
        assert_eq!(after["deviceId"], "original");
        assert_eq!(after["agentReceipts"]["seq"], 3);
        assert_eq!(after["pendingEntries"]["one"], 5);
        assert!(after["initialUpload"].is_null());
        fs::remove_dir_all(dir).unwrap();
    }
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
