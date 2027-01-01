//! Publish a complete ownership record in a single directory rename. A
//! process can exit at *any* instruction, including during cleanup. Neither
//! an unfinished acquisition nor a half-removed lock may occupy the live name.
use std::{
    fs,
    io::{self, ErrorKind},
    path::Path,
};
use uuid::Uuid;

#[cfg(any(target_vendor = "apple", target_os = "linux", target_os = "android"))]
fn publish(from: &Path, to: &Path) -> io::Result<()> {
    use rustix::fs::{renameat_with, RenameFlags, CWD};
    renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE).map_err(Into::into)
}

#[cfg(windows)]
fn publish(from: &Path, to: &Path) -> io::Result<()> {
    // Windows does not replace existing directories with a directory move.
    match fs::rename(from, to) {
        Err(_) if fs::symlink_metadata(to).is_ok() => Err(ErrorKind::AlreadyExists.into()),
        other => other,
    }
}

// Preserve the directory protocol on filesystems without exclusive rename.
// Never use a plain Unix rename: it could replace a legacy owner that has
// created the directory but has not yet populated its PID.
fn legacy(path: &Path, token: &str) -> io::Result<()> {
    fs::create_dir(path)?;
    let result = owner(path, token);
    if result.is_err() {
        let _ = fs::remove_dir_all(path);
    }
    result
}

fn owner(path: &Path, token: &str) -> io::Result<()> {
    fs::write(path.join("token"), token)?;
    fs::write(path.join("pid"), std::process::id().to_string())
}

#[cfg(not(any(
    target_vendor = "apple",
    target_os = "linux",
    target_os = "android",
    windows
)))]
fn publish(_from: &Path, _to: &Path) -> io::Result<()> {
    Err(ErrorKind::Unsupported.into())
}

pub(super) fn acquire(path: &Path) -> io::Result<String> {
    // Avoid scratch files while another owner holds the lock. Exclusivity
    // comes from the rename itself, never from this fast check.
    if fs::symlink_metadata(path).is_ok() {
        return Err(ErrorKind::AlreadyExists.into());
    }
    let parent = path.parent().ok_or(ErrorKind::InvalidInput)?;
    let draft = tempfile::Builder::new()
        .prefix(".lock-pending-")
        .tempdir_in(parent)?;
    let token = Uuid::new_v4().to_string();
    owner(draft.path(), &token)?;
    match publish(draft.path(), path) {
        Ok(()) => {
            let _ = draft.keep();
        }
        Err(err) if matches!(err.kind(), ErrorKind::Unsupported | ErrorKind::InvalidInput) => {
            legacy(path, &token)?;
        }
        Err(err) => return Err(err),
    }
    Ok(token)
}

pub(super) fn retire(path: &Path) -> io::Result<()> {
    let old = path.with_file_name(format!(".lock-retired-{}", Uuid::new_v4()));
    fs::rename(path, &old)?;
    // The public name is already free. Cleanup cannot touch a new owner and
    // its failure must not turn a committed transaction into a failed one.
    let _ = fs::remove_dir_all(old);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::lock_owner;

    #[test]
    fn interruption_before_publication_and_after_retirement_does_not_block() {
        let parent = tempfile::tempdir().unwrap();
        let pending = parent.path().join(".lock-pending-fixture");
        let path = parent.path().join("write.lock");
        fs::create_dir(&pending).unwrap();
        fs::write(pending.join("token"), "not-yet-owned").unwrap();
        assert!(!path.exists());
        let token = acquire(&path).unwrap();
        let identity = lock_owner(&path).unwrap();
        assert_eq!(identity.pid, std::process::id() as i32);
        assert_eq!(identity.token.as_ref(), Some(&token));
        assert_eq!(acquire(&path).unwrap_err().kind(), ErrorKind::AlreadyExists);
        let retired = parent.path().join(".lock-retired-fixture");
        fs::rename(&path, &retired).unwrap();
        fs::remove_file(retired.join("pid")).unwrap();
        let next = acquire(&path).unwrap();
        fs::remove_dir_all(retired).unwrap();
        assert_eq!(lock_owner(&path).unwrap().token, Some(next));
        retire(&path).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn publishing_cannot_replace_an_empty_legacy_lock() {
        let parent = tempfile::tempdir().unwrap();
        let path = parent.path().join("sync.lock");
        let pending = parent.path().join("pending");
        fs::create_dir(&pending).unwrap();
        owner(&pending, "candidate").unwrap();
        fs::create_dir(&path).unwrap();
        assert!(publish(&pending, &path).is_err());
        assert!(path.read_dir().unwrap().next().is_none());
        assert_eq!(
            lock_owner(&pending).unwrap().token.as_deref(),
            Some("candidate")
        );
    }

    #[test]
    fn simultaneous_claims_publish_a_single_complete_owner() {
        use std::sync::Barrier;
        let parent = tempfile::tempdir().unwrap();
        let path = parent.path().join("write.lock");
        let barrier = Barrier::new(8);
        let winners = std::thread::scope(|threads| {
            let attempts = (0..8)
                .map(|_| {
                    threads.spawn(|| {
                        barrier.wait();
                        let result = acquire(&path);
                        if let Err(e) = &result {
                            assert_eq!(e.kind(), ErrorKind::AlreadyExists);
                        }
                        assert!(lock_owner(&path).unwrap().token.is_some());
                        result.ok()
                    })
                })
                .collect::<Vec<_>>();
            attempts
                .into_iter()
                .filter_map(|t| t.join().unwrap())
                .collect::<Vec<_>>()
        });
        assert_eq!(winners.len(), 1);
        assert_eq!(lock_owner(&path).unwrap().token.as_ref(), winners.first());
        retire(&path).unwrap();
        assert!(parent.path().read_dir().unwrap().next().is_none());
    }
}
