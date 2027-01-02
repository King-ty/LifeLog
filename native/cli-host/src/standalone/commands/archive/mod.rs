use super::transfer::DaySource;
mod csv;
pub(super) mod document;
pub(super) mod install;
mod legacy;
pub(super) mod merge;
mod reader;
mod replace;
mod review;
pub(super) mod rows;
mod schema;
mod writer;

use super::{
    store::Store,
    transfer::{self, Base, Result, Transfer, INVALID, WRITE},
    wire, Args, Reply,
};
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;
use writer::Writer;

const DEST: &str = "backup.destination";
fn check_path(root: Option<&Path>, target: &Path) -> Result<()> {
    let Some(root) = root else { return Ok(()) };
    let root = root.canonicalize().map_err(|_| DEST)?;
    if let Ok(rel) = target.strip_prefix(&root) {
        let first = rel
            .iter()
            .next()
            .and_then(|f| f.to_str())
            .ok_or(DEST)?
            .to_ascii_lowercase();
        if matches!(
            first.as_str(),
            ".timeflow-local" | ".git" | "entries" | "manifest.json" | "preferences.json"
        ) || transfer::TABLES.iter().any(|p| p.1 == first)
        {
            return Err(DEST.into());
        }
    }
    Ok(())
}

/// Publish in the destination directory without an overwrite race, including
/// on failure to validate the final page or a concurrent workspace edit.
fn publish(
    root: Option<&Path>,
    path: &Path,
    zip: bool,
    produce: impl FnOnce(&mut File) -> Result<()>,
) -> Result<PathBuf> {
    if zip
        && !path
            .to_string_lossy()
            .to_ascii_lowercase()
            .ends_with(".zip")
    {
        return Err(DEST.into());
    }
    let target = std::path::absolute(path).map_err(|_| DEST)?;
    let parent = target.parent().ok_or(DEST)?;
    check_path(root, &target)?;
    fs::create_dir_all(parent).map_err(|_| DEST)?;
    let dir = parent.canonicalize().map_err(|_| DEST)?;
    let dest = dir.join(target.file_name().ok_or(DEST)?);
    check_path(root, &dest)?;
    if dest.symlink_metadata().is_ok() {
        return Err(DEST.into());
    }
    let mut tmp = NamedTempFile::new_in(&dir).map_err(|_| DEST)?;
    produce(tmp.as_file_mut())?;
    tmp.as_file().sync_all().map_err(|_| WRITE)?;
    tmp.persist_noclobber(&dest).map_err(|_| DEST)?;
    #[cfg(unix)]
    File::open(&dir)
        .and_then(|d| d.sync_all())
        .map_err(|_| WRITE)?;
    Ok(target)
}
fn now() -> Result<String> {
    wire::iso(jiff::Timestamp::now().as_millisecond()).ok_or(INVALID.into())
}
// Older full snapshots and pending receipts use a different fingerprint.
// Select the compatibility reader before any output, never after publishing.
fn compatibility_reader(meta: &Value) -> bool {
    !meta["flight"].is_null()
        || (!meta["baseline"].is_null()
            && !meta["baseline"]["checksum"]
                .as_str()
                .is_some_and(|s| s.starts_with("file-months-v2:")))
}

pub(super) fn protect(args: &Args, store: &Store) -> Option<Result<()>> {
    if !args.has("backup") {
        return Some(Ok(()));
    }
    let Some(path) = args.get("backup") else {
        return Some(Err(DEST.into()));
    };
    let source = match Transfer::inspect(store) {
        Ok(t) => t,
        Err(code) => return Some(Err(code)),
    };
    if compatibility_reader(&source.meta) {
        return None;
    }
    Some(save(&source, Path::new(path)).map(|_| ()))
}
fn save(source: &Transfer<'_>, path: &Path) -> Result<PathBuf> {
    source.complete()?;
    let base = &source.meta["baseline"];
    let sparse = if base.is_null() {
        None
    } else {
        Some(Base::expand(&source.files, base)?)
    };
    let baseline = match &sparse {
        None => Value::Null,
        Some(b) => document::catalog(&b.files)?,
    };
    let doc = document::build(
        document::catalog(&source.files)?,
        baseline,
        &source.meta,
        &now()?,
    )?;
    publish(Some(&source.store.root), path, true, |file| {
        Writer::write(file, doc, |table, out| {
            let mut pos = 0;
            let emit = |_: &str, rows: Vec<Value>| out.rows(table, &mut pos, &rows);
            match table {
                "workspace/entries" => source.visit(emit),
                "baseline/entries" => sparse.as_ref().ok_or(INVALID)?.visit(source, emit),
                _ => Ok(()),
            }
        })?;
        source.check()
    })
}
fn export(args: &Args, source: &Transfer<'_>, format: &str) -> Result<Value> {
    let out = args.get("output");
    source.complete()?;
    match format {
        "zip" => {
            save(source, Path::new(out.ok_or(DEST)?))?;
        }
        "csv" => {
            let zone = args
                .get("timezone")
                .map(str::to_owned)
                .unwrap_or_else(wire::system_zone);
            if let Some(path) = out {
                publish(Some(&source.store.root), Path::new(path), false, |file| {
                    csv::write(source, &zone, file)
                })?;
            } else {
                csv::write(source, &zone, std::io::stdout().lock())?;
                return Ok(Value::Null);
            }
        }
        _ => return Err("backup.legacyJsonImport".into()),
    }
    Ok(json!({"exported":out,"format":format}))
}
pub(super) fn handle(args: &Args) -> Option<Reply> {
    if args.command() == "convert-backup" {
        return legacy::command(args, None);
    }
    let store = Store::open(args)?;
    if args.command() == "backup" && args.subcommand() == "export" {
        return legacy::command(args, Some(&store));
    }
    let result = match (args.command(), args.subcommand()) {
        ("import", path) if args.pos.len() == 2 && args.only(&["backup"]) => {
            let source = match Transfer::inspect(&store) {
                Ok(t) => t,
                Err(e) => return Some(Reply::storage_error(args.locale(), &e)),
            };
            if compatibility_reader(&source.meta) {
                return None;
            }
            merge::import(&source, args, path)
        }
        ("backup", "list") => store.call("backups_list", json!({})),
        ("backup", "create") => {
            let header = store
                .call(
                    "workspace_transfer",
                    json!({"step":{"id":uuid::Uuid::new_v4().to_string(),"op":"header"}}),
                )
                .ok()?;
            if header["meta"]["historyRemaining"]
                .as_u64()
                .unwrap_or_default()
                > 0
            {
                Err("storage.incomplete".to_owned())
            } else {
                store.call("backups_create", json!({}))
            }
        }
        ("backup", "compact") => Err("backup.legacyJsonImport".to_owned()),
        ("export", _) => {
            let format = args.get("format").unwrap_or_else(|| {
                if args.get("output").is_some_and(|v| v.ends_with(".csv")) {
                    "csv"
                } else {
                    "zip"
                }
            });
            let source = match Transfer::inspect(&store) {
                Ok(t) => t,
                Err(code) => return Some(Reply::storage_error(args.locale(), &code)),
            };
            if format == "zip" && compatibility_reader(&source.meta) {
                return None;
            }
            export(args, &source, format)
        }
        _ => return None,
    };
    Some(match result {
        Ok(Value::Null) => Reply::raw(String::new()),
        Ok(v) => Reply::output(v, args.has("json")).expect("serializable output"),
        Err(code) => Reply::storage_error(args.locale(), &code),
    })
}

pub(super) use review::restore;
