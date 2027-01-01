//! A narrow JNI entry to the existing journal/CAS/backup store. It does not
//! initialize Tauri or create a window. Only the packaged widget worker calls it.
use crate::storage::Store;
use jni::{
    objects::{JClass, JString},
    sys::jstring,
    JNIEnv,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::BTreeMap, path::PathBuf};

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
        selection: crate::storage::FileSelection,
    },
    Record {
        patch: crate::storage::EntryPatch,
    },
    Commit {
        expected: String,
        files: BTreeMap<String, String>,
        meta: Value,
    },
}
fn execute(root: String, input: String) -> Result<Value, String> {
    let store = Store::new(PathBuf::from(root));
    match serde_json::from_str::<Request>(&input).map_err(|_| "小组件操作无效")? {
        Request::Rule { message } => lifelog_core::rules::exchange(&message)
            .map(Value::String)
            .ok_or_else(|| "storage.journal".to_owned()),
        Request::Catalog { rebuild } => {
            serde_json::to_value(store.catalog(rebuild)?).map_err(|e| e.to_string())
        }
        Request::IndexPage {
            stamp,
            month,
            offset,
        } => Ok(json!(store.index_page(&stamp, &month, offset)?)),
        Request::Index { stamp, month, body } => {
            Ok(json!(store.cache_catalog(&stamp, &month, &body)?))
        }
        Request::Select { stamp, selection } => {
            serde_json::to_value(store.select_entries(&stamp, &selection)?)
                .map_err(|e| e.to_string())
        }
        Request::Record { patch } => Ok(json!(store.record(patch)?)),
        Request::Read => serde_json::to_value(store.read()?).map_err(|e| e.to_string()),
        Request::Commit {
            expected,
            files,
            meta,
        } => serde_json::to_value(store.commit_with_backup(&expected, files, meta, false)?)
            .map_err(|e| e.to_string()),
    }
}
#[no_mangle]
pub extern "system" fn Java_app_timeflow_mobilehost_WidgetStorage_perform(
    mut env: JNIEnv,
    _class: JClass,
    root: JString,
    input: JString,
) -> jstring {
    let result =
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<Value, String> {
            let root: String = env.get_string(&root).map_err(|e| e.to_string())?.into();
            let input: String = env.get_string(&input).map_err(|e| e.to_string())?.into();
            execute(root, input)
        }))
        .unwrap_or_else(|_| Err("本机存储暂时不可用".into()));
    let envelope = match result {
        Ok(value) => json!({"value":value}),
        Err(error) => json!({"error":error}),
    };
    env.new_string(envelope.to_string())
        .map(|s| s.into_raw())
        .unwrap_or(std::ptr::null_mut())
}
