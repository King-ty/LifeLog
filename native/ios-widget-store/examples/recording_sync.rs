//! Local performance harness for the same file store used by the native app.
//! Only a fresh temporary directory is opened. No workspace argument or
//! credential commands are accepted. The directory disappears on exit.
#[allow(dead_code)]
#[path = "../../../native/store/src/backups.rs"]
mod backups;
#[allow(dead_code)]
#[path = "../../../native/store/src/storage.rs"]
mod storage;
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use storage::{CatalogRead, EntryPatch, FileSelection, Store};

fn request(store: &Store, mut call: Value) -> Result<Value, String> {
    let command = call["command"].as_str().ok_or("command")?.to_owned();
    let args = &mut call["args"];
    let decode_error = |e: serde_json::Error| e.to_string();
    let value = match command.as_str() {
        "sync_acquire" => json!(store.acquire_sync()?),
        "sync_release" => {
            store.release_sync(args["token"].as_str().ok_or("token")?)?;
            Value::Null
        }
        "workspace_transfer" => store.transfer(args["step"].take())?,
        "workspace_manifest" => json!(store.manifest()?),
        "workspace_read" => json!(store.read()?),
        "workspace_commit" => json!(store.commit_reviewed(
            &args["expected"].as_str().ok_or("version")?.to_owned(),
            serde_json::from_value(args["files"].take()).map_err(decode_error)?,
            args["meta"].take(),
            args["forceBackup"].as_bool().unwrap_or(false),
            serde_json::from_value(args["entryIndex"].take()).map_err(decode_error)?,
            args["upgrade"].as_bool().unwrap_or(false),
        )?),
        "workspace_entry_sync" => store.entry_sync(args["step"].take())?,
        "workspace_catalog" => {
            let data: Option<CatalogRead> =
                store.catalog(args["rebuild"].as_bool().unwrap_or(false))?;
            json!(data)
        }
        "workspace_index_page" => {
            let page: Option<storage::IndexPage> = store.index_page(
                args["stamp"].as_str().ok_or("stamp")?,
                args["month"].as_str().ok_or("month")?,
                args["offset"].as_u64().ok_or("offset")? as usize,
            )?;
            json!(page)
        }
        "workspace_index" => json!(store.cache_catalog(
            args["stamp"].as_str().ok_or("stamp")?,
            args["month"].as_str().ok_or("month")?,
            args["body"].as_str().ok_or("body")?,
        )?),
        "workspace_select" => {
            let selection: FileSelection =
                serde_json::from_value(args["selection"].take()).map_err(decode_error)?;
            json!(store.select_entries(args["stamp"].as_str().ok_or("stamp")?, &selection)?)
        }
        "workspace_record" => {
            json!(store.record(
                serde_json::from_value::<EntryPatch>(args["patch"].take()).map_err(decode_error)?
            )?)
        }
        _ => return Err("Unknown operation".to_string()),
    };
    Ok(value)
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    let store = Store::new(dir.path().to_path_buf());
    let mut out = io::BufWriter::new(io::stdout().lock());
    for input in io::stdin().lock().lines() {
        let result = request(&store, serde_json::from_str(&input?)?);
        serde_json::to_writer(&mut out, &result)?;
        writeln!(out)?;
        out.flush()?;
    }
    Ok(())
}
