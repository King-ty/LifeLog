//! Filesystem storage shared with the standalone CLI.
//!
//! Both clients serialize transactions with `.timeflow-local/write.lock` and
//! replay the same journal. A hash of the complete snapshot makes a frontend
//! transaction retry when the CLI changed any data or local sync metadata.

#[path = "journal_files.rs"]
mod journal_files;
#[path = "recording.rs"]
mod recording;
#[path = "transfer.rs"]
mod transfer;
pub use recording::{CatalogRead, EntryPatch, FileSelection, IndexPage};

use crate::backups::{self, BackupInfo};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};
use uuid::Uuid;

/// Workspaces hold thousands of small files, so a startup or background backup
/// can legitimately keep the write lock for several seconds — on mobile and on
/// desktop alike. Waiting is better than surfacing a false "workspace busy"
/// error while a legitimate backup is still running.
const WRITE_LOCK_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub files: BTreeMap<String, String>,
    pub meta: Value,
    pub version: String,
    pub path: String,
}

// Optional, derived data supplied by a file client. Never include it in
// the journal, exported snapshot, or portable workspace.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportIndex {
    pub catalog: String,
    pub month_catalogs: BTreeMap<String, String>,
}

#[derive(Deserialize, Serialize)]
struct Transaction {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    migration: Option<BTreeMap<String, String>>,
    files: BTreeMap<String, String>,
    removed: Vec<String>,
    meta: Value,
}

pub struct Store {
    root: PathBuf,
    sync: Mutex<Option<DirectoryLock>>,
    // At most one unfinished month of file names. Record bodies never live here.
    index_paths: Mutex<Option<(String, Vec<String>)>>,
    // Parsed state.json memo keyed by file identity (see recording.rs).
    state_memo: Mutex<recording::StateMemo>,
}

impl Store {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            sync: Mutex::new(None),
            index_paths: Mutex::new(None),
            state_memo: Mutex::new(recording::StateMemo::default()),
        }
    }

    /// Inspecting the format must not enumerate the entry directories.
    pub fn manifest(&self) -> Result<Option<String>, String> {
        self.prepare()?;
        let _guard = DirectoryLock::acquire(self.local().join("write.lock"), WRITE_LOCK_TIMEOUT)?;
        self.recover()?;
        self.read_text(&self.root.join("manifest.json"))
    }

    pub fn read(&self) -> Result<Snapshot, String> {
        self.prepare()?;
        let _guard = DirectoryLock::acquire(self.local().join("write.lock"), WRITE_LOCK_TIMEOUT)?;
        self.recover()?;
        self.snapshot()
    }

    /// `None` means the caller must rerun its mutation against a fresh read.
    #[cfg(test)]
    pub fn commit(
        &self,
        expected: &str,
        files: BTreeMap<String, String>,
        meta: Value,
    ) -> Result<Option<Snapshot>, String> {
        self.commit_with_backup(expected, files, meta, false)
    }

    #[allow(dead_code)] // Widget hosts and compatibility callers omit the index.
    pub fn commit_with_backup(
        &self,
        expected: &str,
        files: BTreeMap<String, String>,
        meta: Value,
        force_backup: bool,
    ) -> Result<Option<Snapshot>, String> {
        self.commit_indexed(expected, files, meta, force_backup, None)
    }

    pub fn commit_indexed(
        &self,
        expected: &str,
        files: BTreeMap<String, String>,
        meta: Value,
        force_backup: bool,
        entry_index: Option<ImportIndex>,
    ) -> Result<Option<Snapshot>, String> {
        self.commit_reviewed(expected, files, meta, force_backup, entry_index, false)
    }

    pub fn commit_reviewed(
        &self,
        expected: &str,
        files: BTreeMap<String, String>,
        meta: Value,
        force_backup: bool,
        entry_index: Option<ImportIndex>,
        upgrade: bool,
    ) -> Result<Option<Snapshot>, String> {
        validate_files(&files, &meta)?;
        self.prepare()?;
        let _guard = DirectoryLock::acquire(self.local().join("write.lock"), WRITE_LOCK_TIMEOUT)?;
        self.recover()?;
        let before = self.snapshot()?;
        if before.version != expected {
            return Ok(None);
        }
        self.ensure_gitignore()?;
        if upgrade {
            // Keep the exact old bodies outside the Git tree. The same version
            // may be retried after an I/O error, never overwrite a different copy.
            let archived = self
                .local()
                .join(format!("before-entry-days-{}.json", before.version));
            let raw = serde_json::to_string(&(&before.files, &before.meta)).map_err(display)?;
            match self.read_text(&archived)? {
                Some(saved) if saved != raw => return Err("migration.changed".into()),
                Some(_) => (),
                None => self.atomic(&archived, &raw)?,
            }
        } else if force_backup && before.files.contains_key("manifest.json") {
            self.backup_locked(&before)?;
        }
        let removed = before
            .files
            .keys()
            .filter(|p| !files.contains_key(*p))
            .cloned()
            .collect();
        let mut tx = Transaction {
            migration: None,
            // A journal is a set of writes plus explicit removals, not a second
            // complete workspace. Keep the two root files for compatibility
            // with older desktop validators; unchanged entities need no replay.
            files: files
                .iter()
                .filter(|(name, text)| {
                    name.as_str() == "manifest.json"
                        || name.as_str() == "preferences.json"
                        || before.files.get(*name) != Some(*text)
                })
                .map(|(name, text)| (name.clone(), text.clone()))
                .collect(),
            removed,
            meta,
        };
        if upgrade {
            // The existing CLI-compatible replay guard protects every source
            // and destination across process termination, including deletions.
            tx.migration = Some(
                tx.files
                    .keys()
                    .chain(tx.removed.iter())
                    .map(|path| {
                        let digest = before
                            .files
                            .get(path)
                            .map(|b| format!("{:x}", Sha256::digest(b.as_bytes())))
                            .unwrap_or_default();
                        (path.clone(), digest)
                    })
                    .collect(),
            );
        }
        let journal = serde_json::to_string(&tx).map_err(display)?;
        self.atomic(&self.local().join("transaction.json"), &journal)?;
        self.recover()?;
        if let Some(index) = entry_index {
            self.publish_import_index(index);
        }
        // Recovery has durably applied every file and metadata under this same
        // CLI-compatible write lock. Hash that committed state instead of
        // rereading thousands of files a second time before returning to UI.
        self.snapshot_value(files, tx.meta).map(Some)
    }

    pub fn list_backups(&self) -> Result<Vec<BackupInfo>, String> {
        self.prepare()?;
        let _guard = DirectoryLock::acquire(self.local().join("write.lock"), WRITE_LOCK_TIMEOUT)?;
        self.recover()?;
        self.list_backups_locked()
    }

    pub fn read_backup(&self, id: &str) -> Result<String, String> {
        if !backups::valid_id(id) {
            return Err("备份 ID 无效".into());
        }
        self.prepare()?;
        let _guard = DirectoryLock::acquire(self.local().join("write.lock"), WRITE_LOCK_TIMEOUT)?;
        self.recover()?;
        let raw = self
            .read_text(&self.local().join("backups").join(id))?
            .ok_or("本机备份不存在")?;
        backups::inspect(id, &raw)?;
        Ok(raw)
    }

    pub fn create_backup(&self) -> Result<BackupInfo, String> {
        self.prepare()?;
        let _guard = DirectoryLock::acquire(self.local().join("write.lock"), WRITE_LOCK_TIMEOUT)?;
        self.recover()?;
        self.backup_locked(&self.snapshot()?)?
            .ok_or("工作区尚未初始化".into())
    }

    fn backup_ids_locked(&self) -> Result<Vec<String>, String> {
        let directory = self.local().join("backups");
        self.check_components(&directory)?;
        let items = match fs::read_dir(&directory) {
            Ok(items) => items,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(vec![]),
            Err(error) => return Err(display(error)),
        };
        let mut ids = vec![];
        for item in items {
            let item = item.map_err(display)?;
            let Some(id) = item.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            // Leave unrelated files and interrupted atomic-write temporaries alone.
            if !backups::valid_id(&id) {
                continue;
            }
            self.check_components(&item.path())?;
            ids.push(id);
        }
        ids.sort_by(|a, b| b.cmp(a));
        Ok(ids)
    }

    fn list_backups_locked(&self) -> Result<Vec<BackupInfo>, String> {
        let mut snapshots = vec![];
        for id in self.backup_ids_locked()? {
            let raw = self
                .read_text(&self.local().join("backups").join(&id))?
                .ok_or("本机备份在读取时消失")?;
            snapshots.push(backups::inspect(&id, &raw)?);
        }
        snapshots.sort_by(|a, b| b.id.cmp(&a.id));
        Ok(snapshots)
    }

    fn backup_locked(&self, snapshot: &Snapshot) -> Result<Option<BackupInfo>, String> {
        if !snapshot.files.contains_key("manifest.json") {
            return Ok(None);
        }
        // Only manual snapshots use this index. IDs encode their timestamps.
        let mut snapshots: Vec<BackupInfo> = self
            .backup_ids_locked()?
            .into_iter()
            .map(|id| BackupInfo {
                id,
                created_at: String::new(),
                entries: 0,
                bytes: 0,
            })
            .collect();
        let timestamp = backups::next_timestamp(&snapshots, chrono::Utc::now().timestamp_millis());
        let (info, raw) = backups::encode(&snapshot.files, &snapshot.meta, timestamp)?;
        let directory = self.local().join("backups");
        self.atomic(&directory.join(&info.id), &raw)?;
        snapshots.push(info.clone());
        for id in backups::expired_ids(&snapshots) {
            let path = directory.join(id);
            self.check_components(&path)?;
            fs::remove_file(path).map_err(display)?;
            sync_directory(&directory)?;
        }
        Ok(Some(info))
    }

    /// Hold this lease for the entire network sync, including final integration.
    /// The CLI uses the same directory, so neither transport can push concurrently.
    pub fn acquire_sync(&self) -> Result<String, String> {
        self.prepare()?;
        let mut held = self
            .sync
            .lock()
            .map_err(|_| "同步锁状态不可用".to_owned())?;
        if held.is_some() {
            return Err("另一个同步任务正在运行".into());
        }
        let guard =
            DirectoryLock::acquire(self.local().join("sync.lock"), Duration::from_millis(200))?;
        let token = guard.token.clone();
        *held = Some(guard);
        Ok(token)
    }

    pub fn release_sync(&self, token: &str) -> Result<(), String> {
        let mut held = self
            .sync
            .lock()
            .map_err(|_| "同步锁状态不可用".to_owned())?;
        match held.as_ref() {
            Some(guard) if guard.token == token => {
                let mut guard = held.take().expect("checked above");
                guard.release()
            }
            _ => Err("同步锁已变化，不能释放另一个任务的锁".into()),
        }
    }

    /// The native host calls this before replacing the WebView document. The old
    /// JavaScript context can no longer run its `finally` handler, but this
    /// process may still own its transport lease. Never acquire or reclaim any
    /// on-disk lock here: only release the guard actually held by this Store.
    pub fn reset_sync(&self) -> Result<(), String> {
        let mut held = self
            .sync
            .lock()
            .map_err(|_| "同步锁状态不可用".to_owned())?;
        match held.take() {
            Some(mut guard) => guard.release(),
            None => Ok(()),
        }
    }

    fn local(&self) -> PathBuf {
        self.root.join(".timeflow-local")
    }

    fn prepare(&self) -> Result<(), String> {
        if self.root.exists() {
            require_directory(&self.root)?;
        } else {
            create_dirs_synced(&self.root)?;
            require_directory(&self.root)?;
        }
        let local = self.local();
        match fs::create_dir(&local) {
            Ok(()) => {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    fs::set_permissions(&local, fs::Permissions::from_mode(0o700))
                        .map_err(display)?;
                }
                sync_directory(&self.root)?;
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(display(e)),
        }
        require_directory(&local)
    }

    fn snapshot(&self) -> Result<Snapshot, String> {
        let mut files = BTreeMap::new();
        self.scan(&self.root, "", &mut files, true)?;
        let state_path = self.local().join("state.json");
        let meta = match self.read_text(&state_path)? {
            Some(text) => {
                serde_json::from_str(&text).map_err(|e| format!("本机状态文件损坏：{e}"))?
            }
            None => Value::Null,
        };
        self.snapshot_value(files, meta)
    }

    fn snapshot_value(
        &self,
        files: BTreeMap<String, String>,
        meta: Value,
    ) -> Result<Snapshot, String> {
        // Existing portable data must never look like an empty workspace just
        // because its per-device metadata has not yet been created.
        let bytes = serde_json::to_vec(&(&files, &meta)).map_err(display)?;
        let version = format!("{:x}", Sha256::digest(bytes));
        Ok(Snapshot {
            files,
            meta,
            version,
            path: self.root.to_string_lossy().into_owned(),
        })
    }

    fn scan(
        &self,
        directory: &Path,
        prefix: &str,
        files: &mut BTreeMap<String, String>,
        include_entries: bool,
    ) -> Result<(), String> {
        self.scan_projected(directory, prefix, files, include_entries, false)
    }

    fn scan_projected(
        &self,
        directory: &Path,
        prefix: &str,
        files: &mut BTreeMap<String, String>,
        include_entries: bool,
        summarize_days: bool,
    ) -> Result<(), String> {
        require_directory(directory)?;
        for item in fs::read_dir(directory).map_err(display)? {
            let item = item.map_err(display)?;
            let name = item
                .file_name()
                .into_string()
                .map_err(|_| "数据路径包含无法读取的名称".to_owned())?;
            if name.starts_with('.') {
                continue;
            }
            let relative = if prefix.is_empty() {
                name
            } else {
                format!("{prefix}/{name}")
            };
            if !include_entries && relative == "entries" {
                continue;
            }
            let is_directory = data_directory(&relative);
            let is_file = data_path(&relative);
            if !is_directory && !is_file {
                continue;
            }
            let kind = item.file_type().map_err(display)?;
            if kind.is_symlink() {
                return Err(format!("数据路径不能是符号链接：{relative}"));
            }
            if is_directory && kind.is_dir() {
                self.scan_projected(
                    &item.path(),
                    &relative,
                    files,
                    include_entries,
                    summarize_days,
                )?;
            } else if is_file && kind.is_file() {
                let text = self
                    .read_text(&item.path())?
                    .ok_or("数据文件在读取时消失")?;
                let body = if summarize_days && relative.starts_with("entries/") {
                    transfer::measure(&text)
                } else {
                    text
                };
                files.insert(relative, body);
            } else {
                return Err(format!("数据路径类型错误：{relative}"));
            }
        }
        Ok(())
    }

    fn recover(&self) -> Result<(), String> {
        let path = self.local().join("transaction.json");
        let Some(text) = self.read_text(&path)? else {
            return Ok(());
        };
        if text.starts_with("{\"transfer\":") {
            return self.recover_transfer(&text);
        }
        let tx: Transaction = serde_json::from_str(&text)
            .map_err(|e| format!("未完成事务损坏，已保留恢复文件：{e}"))?;
        validate_files(&tx.files, &tx.meta)?;
        // Validate the entire journal before touching any destination.
        self.check_components(&self.local().join("state.json"))?;
        for name in tx.files.keys().chain(tx.removed.iter()) {
            if !data_path(name) {
                return Err(format!("恢复事务包含无效数据路径：{name}"));
            }
            self.check_components(&self.root.join(name))?;
        }
        if tx.removed.iter().any(|name| tx.files.contains_key(name)) {
            return Err("恢复事务同时写入和删除同一文件".into());
        }
        if let Some(before) = &tx.migration {
            let interrupted = "迁移中断后文件发生变化。已保留原文件和恢复日志，请先核对保护副本。";
            if before.len() != tx.removed.len() + tx.files.len() {
                return Err(interrupted.into());
            }
            // A day replacement can have many sources. Every path must
            // still contain its reviewed bytes or its exact completed state.
            for name in tx.removed.iter().chain(tx.files.keys()) {
                let hash = before.get(name).ok_or(interrupted)?;
                let target = tx.files.get(name);
                if (target.is_none() && (!name.starts_with("entries/") || hash.is_empty()))
                    || (!hash.is_empty()
                        && (hash.len() != 64 || !hash.bytes().all(|c| c.is_ascii_hexdigit())))
                {
                    return Err(interrupted.into());
                }
                let current = self.read_text(&self.root.join(name))?;
                let safe = match current {
                    None => target.is_none() || hash.is_empty(),
                    Some(body) => {
                        target == Some(&body)
                            || format!("{:x}", Sha256::digest(body.as_bytes())) == *hash
                    }
                };
                if !safe {
                    return Err(interrupted.into());
                }
            }
        }
        // Child directories before parents. Keep the journal until both the
        // portable files and the corresponding local state are durable.
        for dir in self.replace_journal_files(&tx, &text)?.into_iter().rev() {
            self.check_components(&dir)?;
            sync_directory(&dir)?;
        }
        self.atomic(
            &self.local().join("state.json"),
            &serde_json::to_string_pretty(&tx.meta).map_err(display)?,
        )?;
        fs::remove_file(path).map_err(display)?;
        sync_directory(&self.local())
    }

    fn ensure_gitignore(&self) -> Result<(), String> {
        let path = self.root.join(".gitignore");
        let mut text = self.read_text(&path)?.unwrap_or_default();
        let mut changed = false;
        for rule in [".timeflow-local/", "*.tmp-*"] {
            if !text.lines().any(|line| line.trim() == rule) {
                if !text.is_empty() && !text.ends_with('\n') {
                    text.push('\n');
                }
                text.push_str(rule);
                text.push('\n');
                changed = true;
            }
        }
        if changed {
            self.atomic(&path, &text)?;
        }
        Ok(())
    }

    fn read_text(&self, path: &Path) -> Result<Option<String>, String> {
        self.check_components(path)?;
        match fs::read_to_string(path) {
            Ok(value) => Ok(Some(value)),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
            Err(e) => Err(display(e)),
        }
    }

    fn check_components(&self, path: &Path) -> Result<(), String> {
        let relative = path
            .strip_prefix(&self.root)
            .map_err(|_| "路径超出工作区".to_owned())?;
        let mut current = self.root.clone();
        require_directory(&current)?;
        for component in relative.components() {
            let Component::Normal(part) = component else {
                return Err("路径超出工作区".into());
            };
            current.push(part);
            match fs::symlink_metadata(&current) {
                Ok(metadata) if metadata.file_type().is_symlink() => {
                    return Err("工作区数据及本机状态不能使用符号链接".into())
                }
                Ok(_) => {}
                Err(e) if e.kind() == ErrorKind::NotFound => {}
                Err(e) => return Err(display(e)),
            }
        }
        Ok(())
    }
}

fn display(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn require_directory(path: &Path) -> Result<(), String> {
    let kind = fs::symlink_metadata(path).map_err(display)?.file_type();
    if kind.is_symlink() || !kind.is_dir() {
        return Err("工作区目录必须是普通目录，不能是符号链接".into());
    }
    Ok(())
}

fn digits(text: &str, length: usize) -> bool {
    text.len() == length && text.bytes().all(|b| b.is_ascii_digit())
}

fn data_directory(path: &str) -> bool {
    let parts: Vec<_> = path.split('/').collect();
    match parts.as_slice() {
        ["categories" | "tags" | "tasks" | "notes" | "plans" | "plan-series" | "projects"
        | "project-budgets" | "habits" | "habit-logs" | "templates" | "entries"] => true,
        ["entries", year] => digits(year, 4),
        ["entries", year, month] => digits(year, 4) && digits(month, 2),
        _ => false,
    }
}

fn data_path(path: &str) -> bool {
    if path.contains('\\') || path.chars().any(char::is_control) {
        return false;
    }
    if path == "manifest.json" || path == "preferences.json" {
        return true;
    }
    let parts: Vec<_> = path.split('/').collect();
    let filename = match parts.as_slice() {
        ["categories" | "tags" | "tasks" | "notes" | "plans" | "plan-series" | "projects"
        | "project-budgets" | "habits" | "habit-logs" | "templates", filename] => *filename,
        ["entries", year, month, filename] if digits(year, 4) && digits(month, 2) => *filename,
        _ => return false,
    };
    !filename.starts_with('.') && filename.len() > 5 && filename.ends_with(".json")
}

fn validate_files(files: &BTreeMap<String, String>, meta: &Value) -> Result<(), String> {
    if !meta.is_object() {
        return Err("本机状态必须是 JSON 对象".into());
    }
    if !files.contains_key("manifest.json") || !files.contains_key("preferences.json") {
        return Err("工作区缺少 manifest.json 或 preferences.json".into());
    }
    for (name, text) in files {
        if !data_path(name) {
            return Err(format!("无效数据路径：{name}"));
        }
        serde_json::from_str::<Value>(text)
            .map_err(|e| format!("数据文件不是有效 JSON：{name}：{e}"))?;
    }
    Ok(())
}

fn sync_directory(path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        File::open(path)
            .and_then(|file| file.sync_all())
            .map_err(display)?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

/// Persist every newly created directory entry before a transaction journal can
/// be deleted. Syncing only the final month directory does not persist the
/// parent-to-child links for a newly created entries/year/month hierarchy.
fn create_dirs_synced(path: &Path) -> Result<(), String> {
    match fs::metadata(path) {
        Ok(metadata) if metadata.is_dir() => return Ok(()),
        Ok(_) => return Err("数据目录路径已被文件占用".into()),
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(display(e)),
    }
    let parent = path.parent().ok_or("无效目录路径")?;
    create_dirs_synced(parent)?;
    match fs::create_dir(path) {
        Ok(()) => sync_directory(parent),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => {
            if fs::metadata(path).map_err(display)?.is_dir() {
                Ok(())
            } else {
                Err("数据目录路径已被文件占用".into())
            }
        }
        Err(e) => Err(display(e)),
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct LockOwner {
    pid: i32,
    token: Option<String>,
}

fn lock_owner(path: &Path) -> Option<LockOwner> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return None;
    }
    for name in ["pid", "token"] {
        if fs::symlink_metadata(path.join(name))
            .ok()
            .is_some_and(|m| m.file_type().is_symlink())
        {
            return None;
        }
    }
    let text = fs::read_to_string(path.join("pid")).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let pid: i32 = trimmed.parse().ok()?;
    if pid <= 0 {
        return None;
    }
    Some(LockOwner {
        pid,
        token: fs::read_to_string(path.join("token")).ok(),
    })
}

fn process_dead(pid: i32) -> bool {
    if pid <= 0 {
        return false;
    }
    #[cfg(unix)]
    {
        // EPERM still proves the process exists. Only ESRCH is safe to reclaim.
        unsafe {
            libc::kill(pid, 0) == -1
                && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
        }
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::{
            Foundation::{CloseHandle, GetLastError, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0},
            System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
        };
        unsafe {
            let process = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid as u32);
            if process.is_null() {
                // Access denied is not proof of death. A missing positive PID
                // returns INVALID_PARAMETER; only that error permits reclaim.
                return GetLastError() == ERROR_INVALID_PARAMETER;
            }
            let stopped = WaitForSingleObject(process, 0) == WAIT_OBJECT_0;
            CloseHandle(process);
            stopped
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = pid;
        false
    }
}

const ABANDONED_LOCK_GRACE: Duration = Duration::from_secs(30);

fn reclaim_dead(path: &Path) -> Result<bool, String> {
    let Some(before) = lock_owner(path) else {
        return reclaim_unowned(path, ABANDONED_LOCK_GRACE);
    };
    if !process_dead(before.pid) {
        return Ok(false);
    }
    // Serializes reclaimers. After acquiring the marker, re-read ownership:
    // another reclaimer may already have removed the old directory and a new
    // live owner may have acquired its replacement. Never remove that lock.
    let marker = path.join(".reclaim");
    match fs::create_dir(&marker) {
        Ok(()) => {}
        Err(e) if matches!(e.kind(), ErrorKind::AlreadyExists | ErrorKind::NotFound) => {
            return Ok(false)
        }
        Err(e) => return Err(display(e)),
    }
    if lock_owner(path).as_ref() == Some(&before) && process_dead(before.pid) {
        fs::remove_dir_all(path).map_err(display)?;
        Ok(true)
    } else {
        // A new owner may already have replaced the whole directory. Leave its
        // marker alone; removing by path could delete a newer reclaimer's gate.
        // A live owner will remove it when releasing the directory normally.
        Ok(false)
    }
}

/// A crash or power loss between `create_dir` and the `pid` write — or a
/// zero-filled `pid` file after an unclean NTFS shutdown — leaves a lock that
/// no live process owns and `lock_owner` cannot parse. Reclaim it once every
/// timestamp in the lock is older than `grace`, so an acquisition that is still
/// being initialized is never stolen.
fn reclaim_unowned(path: &Path, grace: Duration) -> Result<bool, String> {
    let fresh = [path.to_path_buf(), path.join("pid"), path.join("token")]
        .into_iter()
        .filter_map(|entry| {
            fs::symlink_metadata(entry)
                .ok()?
                .modified()
                .ok()?
                .elapsed()
                .ok()
        })
        .any(|age| age < grace);
    if fresh {
        return Ok(false);
    }
    let marker = path.join(".reclaim");
    match fs::create_dir(&marker) {
        Ok(()) => {}
        Err(e) if matches!(e.kind(), ErrorKind::AlreadyExists | ErrorKind::NotFound) => {
            return Ok(false);
        }
        Err(e) => return Err(display(e)),
    }
    // Re-check under the marker: a live owner may have replaced the directory.
    if lock_owner(path).is_none() {
        fs::remove_dir_all(path).map_err(display)?;
        return Ok(true);
    }
    Ok(false)
}

struct DirectoryLock {
    path: PathBuf,
    token: String,
    released: bool,
}

impl DirectoryLock {
    fn acquire(path: PathBuf, timeout: Duration) -> Result<Self, String> {
        let until = Instant::now() + timeout;
        loop {
            match fs::create_dir(&path) {
                Ok(()) => {
                    let token = Uuid::new_v4().to_string();
                    let result = (|| {
                        // Write token first, then pid, so stale-lock recovery can
                        // never observe a valid PID before ownership is complete.
                        fs::write(path.join("token"), &token).map_err(display)?;
                        fs::write(path.join("pid"), std::process::id().to_string())
                            .map_err(display)?;
                        Ok::<_, String>(())
                    })();
                    if let Err(error) = result {
                        let _ = fs::remove_dir_all(&path);
                        return Err(error);
                    }
                    return Ok(Self {
                        path,
                        token,
                        released: false,
                    });
                }
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {
                    // The previous owner can release between mkdir and this
                    // inspection. Retry that ordinary hand-off instead of
                    // reporting a spurious missing-directory error.
                    match fs::symlink_metadata(&path) {
                        Err(e) if e.kind() == ErrorKind::NotFound => continue,
                        Err(e) => return Err(display(e)),
                        Ok(meta) if meta.file_type().is_symlink() || !meta.is_dir() => {
                            return Err("本机锁路径必须是普通目录".into());
                        }
                        Ok(_) => {}
                    }
                    if reclaim_dead(&path)? {
                        continue;
                    }
                    if Instant::now() >= until {
                        return Err(if path.ends_with("sync.lock") {
                            "另一个同步任务正在运行；若为无 PID 的残留锁，请确认无任务后移除 .timeflow-local/sync.lock"
                        } else {
                            "工作区正在写入，请稍后重试；若为无 PID 的残留锁，请确认无任务后移除 .timeflow-local/write.lock"
                        }.into());
                    }
                    thread::sleep(Duration::from_millis(25));
                }
                Err(e) => return Err(display(e)),
            }
        }
    }

    fn release(&mut self) -> Result<(), String> {
        if self.released {
            return Ok(());
        }
        let matches = lock_owner(&self.path).is_some_and(|owner| {
            owner.pid == std::process::id() as i32 && owner.token.as_deref() == Some(&self.token)
        });
        if !matches {
            return Err("本机锁所有权已变化，未删除其他任务的锁".into());
        }
        fs::remove_dir_all(&self.path).map_err(display)?;
        self.released = true;
        Ok(())
    }
}

impl Drop for DirectoryLock {
    fn drop(&mut self) {
        let _ = self.release();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    include!("recording_tests.rs");
    include!("journal_tests.rs");
    struct TestRoot(PathBuf);
    impl TestRoot {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!("timeflow-storage-test-{}", Uuid::new_v4())))
        }
        fn store(&self) -> Store {
            Store::new(self.0.clone())
        }
    }
    impl Drop for TestRoot {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn files() -> BTreeMap<String, String> {
        BTreeMap::from([
            (
                "manifest.json".into(),
                "{\"workspaceId\":\"test-workspace\"}".into(),
            ),
            (
                "preferences.json".into(),
                "{\"timezoneMode\":\"auto\"}".into(),
            ),
            (
                "notes/test-note.json".into(),
                "{\"text\":\"测试随手记\"}".into(),
            ),
            (
                "plan-series/test-series.json".into(),
                "{\"title\":\"重复日程\"}".into(),
            ),
            (
                "plans/test-plan.json".into(),
                "{\"title\":\"测试日程\"}".into(),
            ),
            (
                "tasks/test-task.json".into(),
                "{\"title\":\"测试任务\"}".into(),
            ),
            (
                "entries/2026/09/01.json".into(),
                r#"[{"id":"test-record","description":"中文记录"}]"#.into(),
            ),
        ])
    }

    #[test]
    fn format_check_is_bounded_and_upgrade_archives_only_reviewed_bytes() {
        let root = TestRoot::new();
        let store = root.store();
        assert!(store.manifest().unwrap().is_none());
        let path = "entries/2026/09/test-record.json";
        let mut old = files();
        old.remove("entries/2026/09/01.json");
        old.insert(
            path.into(),
            r#"{"id":"test-record","description":"中文记录"}"#.into(),
        );
        let before = store
            .commit(
                &store.read().unwrap().version,
                old.clone(),
                json!({"revision":1}),
            )
            .unwrap()
            .unwrap();
        let archive = store
            .local()
            .join(format!("before-entry-days-{}.json", before.version));
        let convert = || {
            store.commit_reviewed(
                &before.version,
                files(),
                json!({"revision":2}),
                false,
                None,
                true,
            )
        };
        fs::write(root.0.join(path), [0xff]).unwrap();
        assert_eq!(
            store.manifest().unwrap().as_deref(),
            Some(old["manifest.json"].as_str())
        );
        assert!(store.read().is_err());
        fs::write(root.0.join(path), "{}").unwrap();
        assert!(convert().unwrap().is_none());
        assert!(!archive.exists());
        fs::write(root.0.join(path), &old[path]).unwrap();
        let after = convert().unwrap().unwrap();
        assert_eq!(after.files, files());
        assert_eq!(root.store().read().unwrap().files, files());
        assert_eq!(
            fs::read_to_string(&archive).unwrap(),
            serde_json::to_string(&(&old, &before.meta)).unwrap()
        );
        assert!(convert().unwrap().is_none());
        assert!(!root.0.join(path).exists());
    }

    #[test]
    fn habit_and_template_files_survive_native_restart() {
        let root = TestRoot::new();
        let mut snapshot = files();
        snapshot.insert(
            "templates/test-template.json".into(),
            "{\"id\":\"test-template\",\"name\":\"Read\"}".into(),
        );
        snapshot.insert(
            "habits/test-habit.json".into(),
            "{\"id\":\"test-habit\"}".into(),
        );
        snapshot.insert(
            "habit-logs/test-log.json".into(),
            "{\"id\":\"test-log\",\"amount\":3}".into(),
        );
        let store = root.store();
        store
            .commit(
                &store.read().unwrap().version,
                snapshot.clone(),
                json!({"revision":1}),
            )
            .unwrap()
            .unwrap();
        assert_eq!(root.store().read().unwrap().files, snapshot);
    }

    // Opt-in: exercises real disk IO, always in a fresh disposable directory.
    // TIMEFLOW_BENCH_SNAPSHOT points to synthetic encodeDesktopState output.
    #[test]
    #[ignore]
    fn mixed_workspace_disk_benchmark() {
        let source = std::env::var("TIMEFLOW_BENCH_SNAPSHOT").expect("synthetic snapshot path");
        let input: Value = serde_json::from_str(&fs::read_to_string(source).unwrap()).unwrap();
        let files: BTreeMap<String, String> =
            serde_json::from_value(input["files"].clone()).unwrap();
        let root = TestRoot::new();
        let store = root.store();
        let blank = store.read().unwrap();
        let mut saved = store
            .commit(&blank.version, files.clone(), input["meta"].clone())
            .unwrap()
            .unwrap();
        let mut reads = Vec::new();
        let mut writes = Vec::new();
        for i in 0..5 {
            let at = Instant::now();
            let before = store.read().unwrap();
            reads.push(at.elapsed().as_secs_f64() * 1000.0);
            let mut next = before.files.clone();
            let path = next
                .keys()
                .find(|p| p.starts_with("entries/"))
                .unwrap()
                .clone();
            let mut entry: Value = serde_json::from_str(&next[&path]).unwrap();
            entry[0]["description"] = json!(format!("synthetic disk edit {i}"));
            next.insert(path, serde_json::to_string(&entry).unwrap());
            let at = Instant::now();
            saved = store
                .commit(&before.version, next, before.meta)
                .unwrap()
                .unwrap();
            writes.push(at.elapsed().as_secs_f64() * 1000.0);
        }
        let at = Instant::now();
        let protection = store.create_backup().unwrap();
        let backup_ms = at.elapsed().as_secs_f64() * 1000.0;
        assert!(!store.read_backup(&protection.id).unwrap().is_empty());
        let at = Instant::now();
        let restored = store
            .commit_with_backup(&saved.version, files.clone(), input["meta"].clone(), true)
            .unwrap()
            .unwrap();
        let restore_ms = at.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(restored.files, files);
        assert_eq!(store.read().unwrap().version, restored.version);
        println!(
            "{}",
            json!({"files":files.len(),"readMs":reads,"commitMs":writes,"backupMs":backup_ms,"restoreMs":restore_ms,"restoredEqual":true})
        );
    }

    #[test]
    fn roundtrip_and_cas_preserve_intervening_cli_metadata() {
        let root = TestRoot::new();
        let store = root.store();
        let blank = store.read().unwrap();
        assert!(blank.files.is_empty());
        assert!(blank.meta.is_null());
        let saved = store
            .commit(
                &blank.version,
                files(),
                json!({"revision": 1, "deviceId":"device"}),
            )
            .unwrap()
            .unwrap();
        assert_eq!(saved.files, files());
        assert_eq!(store.read().unwrap().version, saved.version);
        assert!(store
            .commit(&blank.version, files(), json!({"revision": 99}))
            .unwrap()
            .is_none());
        fs::write(
            root.0.join(".timeflow-local/state.json"),
            "{\"revision\":2,\"cliField\":true}",
        )
        .unwrap();
        assert!(store
            .commit(&saved.version, files(), json!({"revision": 99}))
            .unwrap()
            .is_none());
        assert_eq!(store.read().unwrap().meta["cliField"], true);
        assert!(fs::read_to_string(root.0.join(".gitignore"))
            .unwrap()
            .contains(".timeflow-local/"));
    }

    #[test]
    fn recovers_cli_journal_before_read_and_removes_retired_files() {
        let root = TestRoot::new();
        let store = root.store();
        let initial = store.read().unwrap();
        store
            .commit(&initial.version, files(), json!({"revision":1}))
            .unwrap()
            .unwrap();
        let mut updated = files();
        updated.remove("entries/2026/09/01.json");
        let tx = json!({"files":updated,"removed":["entries/2026/09/01.json"],"meta":{"revision":2,"source":"cli"}});
        fs::write(
            root.0.join(".timeflow-local/transaction.json"),
            tx.to_string(),
        )
        .unwrap();
        let recovered = store.read().unwrap();
        assert_eq!(recovered.meta["source"], "cli");
        assert!(!root.0.join("entries/2026/09/01.json").exists());
        assert!(!root.0.join(".timeflow-local/transaction.json").exists());
    }

    #[test]
    fn interrupted_migration_preserves_a_later_edit_at_either_location() {
        let root = TestRoot::new();
        let store = root.store();
        let initial = store.read().unwrap();
        store
            .commit(&initial.version, files(), json!({"revision":1}))
            .unwrap()
            .unwrap();
        let from = "entries/2026/09/01.json";
        let to = "entries/2026/08/01.json";
        let mut target = files();
        let body = target.remove(from).unwrap();
        target.insert(to.into(), body.clone());
        let mut hashes: BTreeMap<_, _> = files()
            .into_iter()
            .map(|(path, raw)| (path, format!("{:x}", Sha256::digest(raw.as_bytes()))))
            .collect();
        hashes.insert(to.into(), String::new());
        let tx = json!({"files":target,"removed":[from],"migration":hashes,"meta":{"revision":2}});
        let journal = root.0.join(".timeflow-local/transaction.json");
        fs::write(&journal, tx.to_string()).unwrap();
        fs::write(root.0.join(from), "{}").unwrap();
        assert!(store.read().is_err());
        assert!(journal.exists());
        assert!(!root.0.join(to).exists());
        fs::write(root.0.join(from), &body).unwrap();
        fs::create_dir_all(root.0.join("entries/2026/08")).unwrap();
        fs::write(root.0.join(to), "{}").unwrap();
        assert!(store.read().is_err());
        assert!(root.0.join(from).exists());
        fs::write(root.0.join(to), &body).unwrap();
        let recovered = store.read().unwrap();
        assert_eq!(recovered.files[to], body);
        assert!(!root.0.join(from).exists());
        assert!(!journal.exists());
    }

    #[test]
    fn sparse_journal_recovery_preserves_unlisted_files_after_partial_replay() {
        let root = TestRoot::new();
        let store = root.store();
        let blank = store.read().unwrap();
        store
            .commit(&blank.version, files(), json!({"revision":1}))
            .unwrap()
            .unwrap();
        let mut expected = files();
        expected.insert(
            "tasks/test-task.json".into(),
            "{\"title\":\"恢复任务\"}".into(),
        );
        expected.remove("entries/2026/09/01.json");
        let sparse: BTreeMap<String, String> = expected
            .iter()
            .filter(|(name, _)| {
                ["manifest.json", "preferences.json", "tasks/test-task.json"]
                    .contains(&name.as_str())
            })
            .map(|(name, text)| (name.clone(), text.clone()))
            .collect();
        let tx =
            json!({"files":sparse,"removed":["entries/2026/09/01.json"],"meta":{"revision":2}});
        fs::write(
            root.0.join(".timeflow-local/transaction.json"),
            tx.to_string(),
        )
        .unwrap();
        // A previous replay completed this write, but not its removal or metadata.
        fs::write(
            root.0.join("tasks/test-task.json"),
            &expected["tasks/test-task.json"],
        )
        .unwrap();
        let recovered = store.read().unwrap();
        assert_eq!(recovered.files, expected);
        assert_eq!(recovered.meta["revision"], 2);
        assert_eq!(store.read().unwrap().version, recovered.version);
        assert!(!root.0.join(".timeflow-local/transaction.json").exists());
    }

    #[test]
    fn clock_rollback_keeps_the_newest_backup_in_a_full_history() {
        let root = TestRoot::new();
        let store = root.store();
        let blank = store.read().unwrap();
        store
            .commit(&blank.version, files(), json!({"revision":1}))
            .unwrap()
            .unwrap();
        let directory = root.0.join(".timeflow-local/backups");
        fs::create_dir_all(&directory).unwrap();
        let future = chrono::Utc::now().timestamp_millis() + 86_400_000;
        for i in 0..backups::LIMIT {
            let (info, raw) = backups::encode(&files(), &json!({}), future + i as i64).unwrap();
            fs::write(directory.join(info.id), raw).unwrap();
        }
        let created = store.create_backup().unwrap();
        let items = store.list_backups().unwrap();
        assert_eq!(items.len(), backups::LIMIT);
        assert_eq!(items[0].id, created.id);
        assert!(created.id[..13].parse::<i64>().unwrap() > future + 29);
        assert!(store.read_backup(&created.id).is_ok());
    }

    #[test]
    fn rejects_unsafe_commit_and_journal_paths_before_writing() {
        let root = TestRoot::new();
        let store = root.store();
        let initial = store.read().unwrap();
        for path in [
            "../escape.json",
            "categories/../../escape.json",
            "/tmp/escape.json",
            "entries/2026/09/../../escape.json",
            "tags\\escape.json",
            ".timeflow-local/state.json",
        ] {
            let mut invalid = files();
            invalid.insert(path.into(), "{}".into());
            assert!(
                store.commit(&initial.version, invalid, json!({})).is_err(),
                "{path}"
            );
        }
        let tx = json!({"files":files(), "removed":["../escape.json"], "meta":{}});
        fs::write(
            root.0.join(".timeflow-local/transaction.json"),
            tx.to_string(),
        )
        .unwrap();
        assert!(store.read().is_err());
        assert!(!root.0.join("manifest.json").exists());
        assert!(root.0.join(".timeflow-local/transaction.json").exists());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlink_data_and_private_state() {
        use std::os::unix::fs::symlink;
        let root = TestRoot::new();
        let outside = TestRoot::new();
        fs::create_dir_all(&outside.0).unwrap();
        let store = root.store();
        let initial = store.read().unwrap();
        symlink(&outside.0, root.0.join("entries")).unwrap();
        assert!(store.commit(&initial.version, files(), json!({})).is_err());
        assert!(!outside.0.join("2026").exists());
        fs::remove_file(root.0.join("entries")).unwrap();
        fs::write(outside.0.join("state.json"), "{}").unwrap();
        symlink(
            outside.0.join("state.json"),
            root.0.join(".timeflow-local/state.json"),
        )
        .unwrap();
        assert!(store.read().is_err());
    }

    #[test]
    fn live_write_lock_is_never_removed() {
        let root = TestRoot::new();
        let store = root.store();
        store.prepare().unwrap();
        let path = store.local().join("write.lock");
        let first = DirectoryLock::acquire(path.clone(), Duration::ZERO).unwrap();
        assert!(DirectoryLock::acquire(path.clone(), Duration::from_millis(30)).is_err());
        assert_eq!(lock_owner(&path).unwrap().token, Some(first.token.clone()));
        drop(first);
        assert!(!path.exists());
    }

    #[test]
    fn abandoned_write_lock_without_valid_pid_is_reclaimed_after_grace() {
        let root = TestRoot::new();
        let store = root.store();
        store.prepare().unwrap();
        let path = store.local().join("write.lock");
        // An unclean shutdown can leave a zero-filled pid file on NTFS, or none
        // at all if power failed between create_dir and the pid write.
        for corrupt in [Some([0u8; 4].as_slice()), None] {
            fs::create_dir(&path).unwrap();
            if let Some(bytes) = corrupt {
                fs::write(path.join("pid"), bytes).unwrap();
            }
            assert!(lock_owner(&path).is_none());
            // A freshly created lock is never stolen while an owner may still write.
            assert!(!reclaim_unowned(&path, ABANDONED_LOCK_GRACE).unwrap());
            assert!(path.exists());
            // Once aged past the grace window it is reclaimed automatically.
            assert!(reclaim_unowned(&path, Duration::ZERO).unwrap());
            assert!(!path.exists());
        }
    }

    #[test]
    fn waits_for_cli_write_and_then_recovers_its_journal() {
        let root = TestRoot::new();
        let store = root.store();
        store.prepare().unwrap();
        let lock_path = store.local().join("write.lock");
        fs::create_dir(&lock_path).unwrap();
        // Older CLI versions wrote only the PID; native code must still honor it.
        fs::write(lock_path.join("pid"), std::process::id().to_string()).unwrap();
        let reader = thread::spawn(move || store.read());
        thread::sleep(Duration::from_millis(60));
        let tx = json!({"files":files(),"removed":[],"meta":{"revision":4,"source":"cli"}});
        fs::write(
            root.0.join(".timeflow-local/transaction.json"),
            tx.to_string(),
        )
        .unwrap();
        fs::remove_dir_all(lock_path).unwrap();
        assert_eq!(reader.join().unwrap().unwrap().meta["source"], "cli");
    }

    #[test]
    fn sync_lock_blocks_another_store_and_release_requires_ownership() {
        let root = TestRoot::new();
        let first = root.store();
        let second = root.store();
        let token = first.acquire_sync().unwrap();
        assert!(second.acquire_sync().is_err());
        assert!(first.release_sync("not-the-owner").is_err());
        assert!(first.local().join("sync.lock").exists());
        first.release_sync(&token).unwrap();
        let another = second.acquire_sync().unwrap();
        assert_ne!(token, another);
        drop(second);
        assert!(!first.local().join("sync.lock").exists());
    }

    #[test]
    fn document_reset_releases_owned_sync_and_leaves_other_owners_alone() {
        let root = TestRoot::new();
        let first = root.store();
        let second = root.store();
        let old_token = first.acquire_sync().unwrap();
        first.reset_sync().unwrap();
        assert!(!first.local().join("sync.lock").exists());
        let new_token = second.acquire_sync().unwrap();
        first.reset_sync().unwrap();
        assert_eq!(
            lock_owner(&first.local().join("sync.lock")).unwrap().token,
            Some(new_token.clone())
        );
        assert!(first.release_sync(&old_token).is_err());
        second.release_sync(&new_token).unwrap();
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn reclaims_confirmed_dead_pid_but_retains_incomplete_locks() {
        let root = TestRoot::new();
        let store = root.store();
        store.prepare().unwrap();
        let path = store.local().join("write.lock");
        // A reaped child gives a real dead PID rather than assuming an arbitrary
        // large PID does not exist on the test machine.
        #[cfg(unix)]
        let (program, args) = ("sh", ["-c", "exit 0"]);
        #[cfg(windows)]
        let (program, args) = ("cmd", ["/C", "exit 0"]);
        let mut child = std::process::Command::new(program)
            .args(args)
            .spawn()
            .unwrap();
        let pid = child.id();
        child.wait().unwrap();
        fs::create_dir(&path).unwrap();
        fs::write(path.join("pid"), pid.to_string()).unwrap();
        fs::write(path.join("token"), "old-owner").unwrap();
        let held = DirectoryLock::acquire(path.clone(), Duration::ZERO).unwrap();
        assert_ne!(held.token, "old-owner");
        drop(held);
        fs::create_dir(&path).unwrap();
        assert!(DirectoryLock::acquire(path.clone(), Duration::ZERO).is_err());
        assert!(path.exists());
    }

    #[test]
    fn existing_portable_files_without_metadata_are_preserved() {
        let root = TestRoot::new();
        fs::create_dir_all(&root.0).unwrap();
        fs::write(root.0.join("manifest.json"), "{}").unwrap();
        let snapshot = root.store().read().unwrap();
        assert!(snapshot.meta.is_null());
        assert_eq!(snapshot.files["manifest.json"], "{}");
    }

    #[test]
    fn only_explicit_snapshots_are_created_and_stale_writes_are_rejected() {
        let root = TestRoot::new();
        let store = root.store();
        let blank = store.read().unwrap();
        let initial = store
            .commit(
                &blank.version,
                files(),
                json!({"revision":1,"token":"secret-marker"}),
            )
            .unwrap()
            .unwrap();
        assert!(store.list_backups().unwrap().is_empty());
        store.create_backup().unwrap();
        let mut changed = files();
        changed.insert(
            "entries/2026/09/01.json".into(),
            json!([{"id":"test-record","description":"changed"}]).to_string(),
        );
        let updated = store
            .commit(&initial.version, changed.clone(), json!({"revision":2}))
            .unwrap()
            .unwrap();
        let snapshots = store.list_backups().unwrap();
        assert_eq!(snapshots.len(), 1);
        let original = store.read_backup(&snapshots[0].id).unwrap();
        assert!(original.contains("中文记录"));
        assert!(!original.contains("secret-marker"));
        let updated = store
            .commit(&updated.version, changed.clone(), json!({"revision":3}))
            .unwrap()
            .unwrap();
        assert_eq!(store.list_backups().unwrap().len(), 1);
        store
            .commit_with_backup(&updated.version, files(), json!({"revision":4}), true)
            .unwrap()
            .unwrap();
        let snapshots = store.list_backups().unwrap();
        assert_eq!(snapshots.len(), 2);
        assert!(snapshots
            .iter()
            .any(|info| store.read_backup(&info.id).unwrap().contains("changed")));
        assert!(store.read_backup("../state.json").is_err());
        assert!(store
            .commit_with_backup(&updated.version, changed, json!({}), true)
            .unwrap()
            .is_none());
        assert_eq!(store.list_backups().unwrap().len(), 2);
    }

    #[test]
    fn failed_explicit_snapshot_does_not_block_regular_writes_or_remove_unknown_files() {
        let root = TestRoot::new();
        let store = root.store();
        let blank = store.read().unwrap();
        let initial = store
            .commit(&blank.version, files(), json!({}))
            .unwrap()
            .unwrap();
        let directory = store.local().join("backups");
        fs::write(&directory, "blocked").unwrap();
        let mut changed = files();
        changed.remove("entries/2026/09/01.json");
        assert!(store
            .commit_with_backup(&initial.version, changed.clone(), json!({}), true)
            .is_err());
        assert_eq!(store.read().unwrap().version, initial.version);
        assert!(!store.local().join("transaction.json").exists());
        assert!(store
            .commit(&initial.version, changed, json!({}))
            .unwrap()
            .is_some());
        fs::remove_file(&directory).unwrap();
        store.create_backup().unwrap();
        fs::write(directory.join("keep.txt"), "unrelated").unwrap();
        for _ in 0..35 {
            store.create_backup().unwrap();
        }
        assert_eq!(store.list_backups().unwrap().len(), 30);
        assert_eq!(
            fs::read_to_string(directory.join("keep.txt")).unwrap(),
            "unrelated"
        );
    }
}
