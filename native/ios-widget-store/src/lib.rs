//! Widget extension uses exactly the host's lock, journal, CAS and backups.
//! No Tauri, credentials, networking, or separate mutation implementation.
use lifelog_store::storage;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    ffi::{CStr, CString},
    os::raw::c_char,
    path::PathBuf,
};
const MAX_REPLY: usize = 12 * 1024 * 1024;

// Count the exact escaped JSON envelope before any write. Serializing only
// after commit could report failure even though a widget action was saved.
#[derive(Serialize)]
struct Reply<T> {
    value: T,
}
#[derive(Serialize)]
struct ProjectedSnapshot<'a> {
    files: &'a BTreeMap<String, String>,
    meta: &'a Value,
    version: &'a str,
    path: &'a str,
}
struct Budget {
    remaining: usize,
}
impl std::io::Write for Budget {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        if bytes.len() > self.remaining {
            return Err(std::io::Error::other("sync.capacity"));
        }
        self.remaining -= bytes.len();
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
fn check_reply<T: Serialize>(value: &T) -> Result<(), String> {
    serde_json::to_writer(
        Budget {
            remaining: MAX_REPLY,
        },
        &Reply { value },
    )
    .map_err(|_| "sync.capacity".into())
}
fn encode_reply<T: Serialize>(value: &T) -> Result<String, String> {
    check_reply(value)?;
    serde_json::to_string(&Reply { value }).map_err(|_| "storage.write".into())
}
#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "camelCase")]
enum Request {
    Rule {
        message: String,
    },
    Read,
    Catalog {
        rebuild: bool,
    },
    IndexPage {
        stamp: String,
        month: String,
        offset: usize,
    },
    Index {
        stamp: String,
        month: String,
        body: String,
    },
    Select {
        stamp: String,
        selection: storage::FileSelection,
    },
    Record {
        patch: storage::EntryPatch,
    },
    Commit {
        expected: String,
        files: BTreeMap<String, String>,
        meta: Value,
    },
}
#[no_mangle]
pub unsafe extern "C" fn lifelog_widget_store(
    root: *const c_char,
    input: *const c_char,
) -> *mut c_char {
    let result = std::panic::catch_unwind(|| -> Result<String, String> {
        if root.is_null() || input.is_null() {
            return Err("storage.write".into());
        }
        let root = unsafe { CStr::from_ptr(root) }
            .to_str()
            .map_err(|_| "storage.write")?;
        let text = unsafe { CStr::from_ptr(input) }.to_bytes();
        if text.len() > 64 * 1024 * 1024 {
            return Err("sync.capacity".into());
        }
        let store = storage::Store::new(PathBuf::from(root));
        match serde_json::from_slice::<Request>(text).map_err(|_| "storage.write")? {
            Request::Rule { message } => {
                let result = lifelog_core::rules::exchange(&message).ok_or("storage.journal")?;
                encode_reply(&result)
            }
            Request::Catalog { rebuild } => {
                encode_reply::<Option<storage::CatalogRead>>(&store.catalog(rebuild)?)
            }
            Request::IndexPage {
                stamp,
                month,
                offset,
            } => encode_reply::<Option<storage::IndexPage>>(
                &store.index_page(&stamp, &month, offset)?,
            ),
            Request::Index { stamp, month, body } => {
                encode_reply(&store.cache_catalog(&stamp, &month, &body)?)
            }
            Request::Select { stamp, selection } => {
                encode_reply(&store.select_entries(&stamp, &selection)?)
            }
            Request::Record { patch } => encode_reply(&store.record(patch)?),
            Request::Read => encode_reply(&store.read()?),
            Request::Commit {
                expected,
                files,
                meta,
            } => {
                check_reply(&ProjectedSnapshot {
                    files: &files,
                    meta: &meta,
                    version: &"0".repeat(64),
                    path: root,
                })?;
                encode_reply(&store.commit_with_backup(&expected, files, meta, false)?)
            }
        }
    })
    .unwrap_or_else(|_| Err("storage.write".into()));
    let reply = match result {
        Ok(value) => value,
        Err(error) => json!({"error":error}).to_string(),
    };
    CString::new(reply)
        .map(|v| v.into_raw())
        .unwrap_or(std::ptr::null_mut())
}
#[no_mangle]
pub unsafe extern "C" fn lifelog_widget_free(value: *mut c_char) {
    if !value.is_null() {
        drop(unsafe { CString::from_raw(value) });
    }
}

#[cfg(test)]
mod bridge_tests {
    use super::*;
    #[test]
    fn planning_a_card_action_does_not_open_a_workspace() {
        let parent = tempfile::tempdir().unwrap();
        let folder = parent.path().join("empty");
        let path = CString::new(folder.to_str().unwrap()).unwrap();
        let message = json!({"op":"links","selection":{"projectId":"focus"}}).to_string();
        let request =
            CString::new(json!({"operation":"rule","message":message}).to_string()).unwrap();
        let raw = unsafe { lifelog_widget_store(path.as_ptr(), request.as_ptr()) };
        assert!(!raw.is_null());
        let result: Value =
            unsafe { serde_json::from_slice(CStr::from_ptr(raw).to_bytes()).unwrap() };
        unsafe { lifelog_widget_free(raw) };
        assert_eq!(result["value"], json!({"projectId":"focus"}).to_string());
        assert!(!folder.exists());
    }

    #[test]
    fn oversized_widget_commit_is_rejected_before_any_mutation() {
        let root = tempfile::tempdir().unwrap();
        let store = storage::Store::new(root.path().into());
        let files = BTreeMap::from([
            ("manifest.json".into(), "{\"workspaceId\":\"qa\"}".into()),
            ("preferences.json".into(), "{}".into()),
        ]);
        let first = store
            .commit_with_backup(
                &store.read().unwrap().version,
                files.clone(),
                json!({"revision":1}),
                false,
            )
            .unwrap()
            .unwrap();
        let mut changed = files;
        changed.insert(
            "notes/large.json".into(),
            json!({"text":"\\".repeat(MAX_REPLY / 2)}).to_string(),
        );
        let input = CString::new(json!({"operation":"commit", "expected":first.version, "files":changed, "meta":{"revision":2}}).to_string()).unwrap();
        let path = CString::new(root.path().to_str().unwrap()).unwrap();
        let pointer = unsafe { lifelog_widget_store(path.as_ptr(), input.as_ptr()) };
        assert!(!pointer.is_null());
        let result: Value =
            serde_json::from_slice(unsafe { CStr::from_ptr(pointer) }.to_bytes()).unwrap();
        unsafe {
            lifelog_widget_free(pointer);
        }
        assert_eq!(result["error"], "sync.capacity");
        assert_eq!(store.read().unwrap().version, first.version);
        assert!(!root.path().join("notes/large.json").exists());
        assert!(!root
            .path()
            .join(".timeflow-local/transaction.json")
            .exists());
    }
}
