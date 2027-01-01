//! Materialize an already durable journal under the workspace write lock.
//! The journal, state file, caches and single-record edits still use atomic().

use super::*;
use std::collections::BTreeSet;

// Bound unpublished names, even when one month contains the entire import.
// Staging holds paths and borrowed bodies, and opens at most four files at a time.
const GROUP_SIZE: usize = 128;

struct StagedFile(PathBuf);

impl StagedFile {
    fn publish(mut self, target: &Path) -> Result<(), String> {
        fs::rename(&self.0, target).map_err(display)?;
        self.0.clear();
        Ok(())
    }
}

impl Drop for StagedFile {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = fs::remove_file(&self.0);
        }
    }
}

fn sync_staged(file: &File, last: bool) -> std::io::Result<()> {
    // Darwin fsync drains this file to the device. File::sync_all on the
    // last file requests F_FULLFSYNC for all buffered writes on that device.
    // Every group is confined to one directory. Publish nothing before that
    // barrier succeeds. Other targets retain their per-file durability call.
    #[cfg(target_vendor = "apple")]
    if !last {
        use std::os::fd::AsRawFd;
        loop {
            // SAFETY: file owns a live descriptor for the duration of fsync.
            if unsafe { libc::fsync(file.as_raw_fd()) } == 0 {
                return Ok(());
            }
            let error = std::io::Error::last_os_error();
            if error.kind() != ErrorKind::Interrupted {
                return Err(error);
            }
        }
    }
    #[cfg(not(target_vendor = "apple"))]
    let _ = last;
    file.sync_all()
}

fn temporary_path(path: &Path, tag: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".tmp-");
    name.push(tag);
    PathBuf::from(name)
}

// The CLI uses the same suffix. Only remove a regular file reserved by this
// exact journal. Never enumerate or clean arbitrary user *.tmp-* paths.
fn discard_interrupted(path: &Path, tag: &str) -> Result<(), String> {
    let temp = temporary_path(path, tag);
    match fs::symlink_metadata(&temp) {
        Ok(m) if m.is_file() => fs::remove_file(temp).map_err(display),
        Ok(_) => Err("storage.path".into()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(display(e)),
    }
}

// Include links to new directories. Even when all bytes already match,
// the previous process could have stopped between mkdir and parent sync.
fn remember_directory(dirs: &mut BTreeSet<PathBuf>, root: &Path, parent: &Path) {
    for dir in parent.ancestors() {
        if dirs.contains(dir) {
            break;
        }
        dirs.insert(dir.to_owned());
        if dir == root {
            break;
        }
    }
}

impl Store {
    fn stage(&self, path: &Path, text: &str, tag: &str, last: bool) -> Result<StagedFile, String> {
        self.check_components(path)?;
        let parent = path.parent().ok_or("无效文件路径")?;
        create_dirs_synced(parent)?;
        self.check_components(path)?;
        let tmp = temporary_path(path, tag);
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let mut file = options.open(&tmp).map_err(display)?;
        let staged = StagedFile(tmp);
        file.write_all(text.as_bytes()).map_err(display)?;
        sync_staged(&file, last).map_err(display)?;
        Ok(staged)
    }

    pub(super) fn atomic(&self, path: &Path, text: &str) -> Result<(), String> {
        self.stage(path, text, &Uuid::new_v4().to_string(), true)?
            .publish(path)?;
        // File identity changes on rename (caught by the memo fingerprint too);
        // drop cached parses explicitly as soon as we publish state/journal.
        if matches!(
            path.file_name().and_then(|n| n.to_str()),
            Some("state.json" | "transaction.json")
        ) {
            self.clear_state_memo();
        }
        sync_directory(path.parent().ok_or("无效文件路径")?)
    }

    fn stage_group(&self, group: &[(PathBuf, &str)], tag: &str) -> Result<Vec<StagedFile>, String> {
        let prepare = |rows: &[(PathBuf, &str)]| {
            rows.iter()
                .enumerate()
                .map(|(i, (path, text))| self.stage(path, text, tag, i + 1 == rows.len()))
                .collect::<Result<Vec<_>, _>>()
        };
        // Apple needs exactly one final barrier after every earlier fsync.
        // Elsewhere overlap independent file syncs, never publication.
        if cfg!(target_vendor = "apple") || group.len() < 16 {
            return prepare(group);
        }
        thread::scope(|scope| {
            let mut workers = Vec::new();
            let size = group.len().div_ceil(4);
            let mut pending = group;
            while pending.len() > size {
                let (part, rest) = pending.split_at(size);
                let Ok(worker) = thread::Builder::new().spawn_scoped(scope, move || prepare(part))
                else {
                    // A thread limit must not prevent recovery. Finish locally.
                    break;
                };
                workers.push(worker);
                pending = rest;
            }
            let tail = prepare(pending);
            let mut staged = Vec::with_capacity(group.len());
            for worker in workers {
                staged.extend(worker.join().map_err(|_| "storage.write")??);
            }
            staged.extend(tail?);
            Ok(staged)
        })
    }

    fn publish_group(&self, group: &[(PathBuf, &str)], tag: &str) -> Result<(), String> {
        let staged = self.stage_group(group, tag)?;
        for (file, (path, _)) in staged.into_iter().zip(group) {
            self.check_components(path)?;
            file.publish(path)?;
        }
        Ok(())
    }

    /// Return the directory fences still required before committing metadata.
    pub(super) fn replace_journal_files(
        &self,
        tx: &Transaction,
        journal: &str,
    ) -> Result<BTreeSet<PathBuf>, String> {
        // Every compatible journal includes the two root documents. A move
        // of one record can also remove its old path.
        let bulk = tx.files.len() > 3 || tx.removed.len() > 1;
        let tag = bulk.then(|| {
            let digest = format!("{:x}", Sha256::digest(journal.as_bytes()));
            format!("ll-{}", &digest[..32])
        });
        let mut dirs = BTreeSet::new();
        let mut group: Vec<(PathBuf, &str)> = Vec::new();
        for (name, text) in &tx.files {
            let target = self.root.join(name);
            let changed = self.read_text(&target)?.as_deref() != Some(text.as_str());
            let Some(tag) = tag.as_deref() else {
                if changed {
                    self.atomic(&target, text)?;
                }
                continue;
            };
            let parent = target.parent().ok_or("无效文件路径")?;
            discard_interrupted(&target, tag)?;
            remember_directory(&mut dirs, &self.root, parent);
            if !changed {
                continue;
            }
            if group.len() == GROUP_SIZE
                || group
                    .last()
                    .is_some_and(|(p, _)| p.parent() != Some(parent))
            {
                self.publish_group(&group, tag)?;
                group.clear();
            }
            group.push((target, text));
        }
        if let Some(tag) = tag {
            self.publish_group(&group, &tag)?;
        }
        for name in &tx.removed {
            let path = self.root.join(name);
            self.check_components(&path)?;
            let parent = path.parent().ok_or("无效文件路径")?;
            match fs::remove_file(&path) {
                Ok(()) if !bulk => sync_directory(parent)?,
                Ok(()) => remember_directory(&mut dirs, &self.root, parent),
                Err(e) if e.kind() == ErrorKind::NotFound => {
                    if bulk && parent.try_exists().map_err(display)? {
                        remember_directory(&mut dirs, &self.root, parent);
                    }
                }
                Err(e) => return Err(display(e)),
            }
        }
        Ok(dirs)
    }
}

#[test]
fn group_failure_leaves_targets_intact_and_discards_only_owned_temps() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::new(root.path().to_owned());
    let group = (0..35)
        .map(|i| (root.path().join(format!("entry-{i}.json")), "new"))
        .collect::<Vec<_>>();
    let collision = temporary_path(&group[12].0, "test");
    fs::write(&collision, "untouched").unwrap();
    fs::write(&group[0].0, "old").unwrap();

    assert!(store.publish_group(&group, "test").is_err());
    assert_eq!(fs::read_to_string(&group[0].0).unwrap(), "old");
    assert_eq!(fs::read_to_string(collision).unwrap(), "untouched");
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
}
