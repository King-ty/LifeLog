//! Headless RPC host sharing the GUI's storage, Git transport, credentials and
//! ZIP spools. One JSON object per stdin line (`{id, cmd, args}`) yields
//! `{id, data}` or `{id, error}` (camelCase args, mirroring Tauri commands).
use lifelog_store::{archive_spool, backups, storage, Store};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Clone, Serialize, Deserialize)]
struct Credential {
    key: String,
    token: String,
    remembered: bool,
    generation: String,
}

enum Vault {
    Keyring { account: String },
    Ephemeral(Mutex<Option<Credential>>),
}

impl Vault {
    fn read(&self) -> Result<Option<Credential>, String> {
        match self {
            Vault::Ephemeral(slot) => Ok(slot.lock().map_err(|_| "钥匙串暂时不可用")?.clone()),
            Vault::Keyring { account } => match entry(account)?.get_password() {
                Ok(raw) => serde_json::from_str(&raw)
                    .map(Some)
                    .map_err(|_| "钥匙串中的连接格式无法识别".into()),
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(_) => Err("无法读取系统钥匙串，请解锁钥匙串后重新打开 App".into()),
            },
        }
    }
    fn write(&self, value: Credential) -> Result<(), String> {
        if let Vault::Ephemeral(slot) = self {
            *slot.lock().map_err(|_| "钥匙串暂时不可用")? =
                (value.remembered && !value.token.is_empty()).then_some(value);
            return Ok(());
        }
        let Vault::Keyring { account } = self else {
            unreachable!()
        };
        let entry = entry(account)?;
        if !value.remembered || value.token.is_empty() {
            match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(_) => Err("无法清除系统钥匙串中的令牌，请解锁后重试".into()),
            }
        } else {
            if value.key.is_empty() || value.generation.is_empty() {
                return Err("令牌连接信息不完整".into());
            }
            let raw = serde_json::to_string(&value).map_err(|_| "无法保存令牌")?;
            entry
                .set_password(&raw)
                .map_err(|error| format!("无法写入系统钥匙串，令牌未保存（{error}）"))
        }
    }
}
fn entry(account: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("app.timeflow.desktop.github", account)
        .map_err(|_| "无法打开系统钥匙串".to_string())
}

struct Host {
    store: Store,
    vault: Vault,
    vault_lock: Mutex<()>,
    git_root: PathBuf,
    zip_root: PathBuf,
    system_roots: Option<PathBuf>,
}

fn decode<T: DeserializeOwned>(args: &Value) -> Result<T, String> {
    serde_json::from_value(args.clone()).map_err(|_| "invalid.arguments".to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransferArgs {
    step: Value,
}
#[derive(Deserialize)]
struct RebuildArgs {
    rebuild: bool,
}
#[derive(Deserialize)]
struct IndexPageArgs {
    stamp: String,
    month: String,
    offset: usize,
}
#[derive(Deserialize)]
struct IndexArgs {
    stamp: String,
    month: String,
    body: String,
}
#[derive(Deserialize)]
struct SelectArgs {
    stamp: String,
    selection: storage::FileSelection,
}
#[derive(Deserialize)]
struct RecordArgs {
    patch: storage::EntryPatch,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitArgs {
    expected: String,
    files: BTreeMap<String, String>,
    meta: Value,
    force_backup: Option<bool>,
    entry_index: Option<storage::ImportIndex>,
    upgrade: Option<bool>,
}
#[derive(Deserialize)]
struct PrefixesArgs {
    prefixes: Vec<String>,
}
#[derive(Deserialize)]
struct IdArgs {
    id: String,
}
#[derive(Deserialize)]
struct TokenArgs {
    token: String,
}
#[derive(Deserialize)]
struct CredentialArgs {
    value: Credential,
}
#[derive(Deserialize)]
struct OperationArgs {
    operation: Value,
}
#[derive(Deserialize)]
struct AppendArgs {
    id: String,
    data: String,
}
#[derive(Deserialize)]
struct ReadArgs {
    id: String,
    offset: u64,
    length: usize,
}
#[derive(Deserialize)]
struct PathArgs {
    path: String,
}
#[derive(Deserialize)]
struct SaveToArgs {
    id: String,
    path: String,
}

impl Host {
    fn call(&self, cmd: &str, args: Value) -> Result<Value, String> {
        match cmd {
            "ping" => Ok(json!({"ok": true})),
            "workspace_transfer" => Ok(self.store.transfer(decode::<TransferArgs>(&args)?.step)?),
            "workspace_manifest" => Ok(serde_json::to_value(self.store.manifest()?).unwrap()),
            "workspace_read" => Ok(serde_json::to_value(self.store.read()?).unwrap()),
            "workspace_path" => Ok(Value::String(self.store.data_path())),
            "workspace_catalog" => Ok(serde_json::to_value(
                self.store.catalog(decode::<RebuildArgs>(&args)?.rebuild)?,
            )
            .unwrap()),
            "workspace_index_page" => {
                let a = decode::<IndexPageArgs>(&args)?;
                Ok(
                    serde_json::to_value(self.store.index_page(&a.stamp, &a.month, a.offset)?)
                        .unwrap(),
                )
            }
            "workspace_index" => {
                let a = decode::<IndexArgs>(&args)?;
                Ok(Value::Bool(
                    self.store.cache_catalog(&a.stamp, &a.month, &a.body)?,
                ))
            }
            "workspace_select" => {
                let a = decode::<SelectArgs>(&args)?;
                Ok(
                    serde_json::to_value(self.store.select_entries(&a.stamp, &a.selection)?)
                        .unwrap(),
                )
            }
            "workspace_entry_sync" => {
                Ok(self.store.entry_sync(decode::<TransferArgs>(&args)?.step)?)
            }
            "workspace_record" => {
                let a = decode::<RecordArgs>(&args)?;
                Ok(serde_json::to_value(self.store.record(a.patch)?).unwrap())
            }
            "workspace_commit" => {
                let a = decode::<CommitArgs>(&args)?;
                Ok(serde_json::to_value(self.store.commit_reviewed(
                    &a.expected,
                    a.files,
                    a.meta,
                    a.force_backup.unwrap_or(false),
                    a.entry_index,
                    a.upgrade.unwrap_or(false),
                )?)
                .unwrap())
            }
            "workspace_resolve_ids" => {
                let a = decode::<PrefixesArgs>(&args)?;
                Ok(serde_json::to_value(self.store.resolve_id_prefixes(&a.prefixes)?).unwrap())
            }
            "backups_list" => {
                let list: Vec<backups::BackupInfo> = self.store.list_backups()?;
                Ok(serde_json::to_value(list).unwrap())
            }
            "backups_read" => Ok(Value::String(
                self.store.read_backup(&decode::<IdArgs>(&args)?.id)?,
            )),
            "backups_create" => Ok(serde_json::to_value(self.store.create_backup()?).unwrap()),
            "sync_acquire" => Ok(Value::String(self.store.acquire_sync()?)),
            "sync_release" => {
                self.store
                    .release_sync(&decode::<TokenArgs>(&args)?.token)?;
                Ok(Value::Null)
            }
            "git_cache" => {
                let a = decode::<OperationArgs>(&args)?;
                lifelog_git_cache::execute(
                    &self.git_root,
                    a.operation,
                    self.system_roots.as_deref(),
                )
                .map_err(String::from)
            }
            "credential_read" => {
                let _guard = self.vault_lock.lock().map_err(|_| "钥匙串暂时不可用")?;
                Ok(serde_json::to_value(self.vault.read()?).unwrap())
            }
            "credential_write" => {
                let _guard = self.vault_lock.lock().map_err(|_| "钥匙串暂时不可用")?;
                self.vault.write(decode::<CredentialArgs>(&args)?.value)?;
                Ok(Value::Null)
            }
            "archive_create" => Ok(Value::String(archive_spool::create(&self.zip_root)?)),
            "archive_append" => {
                let a = decode::<AppendArgs>(&args)?;
                archive_spool::append(&a.id, &a.data)?;
                Ok(Value::Null)
            }
            "archive_discard" => {
                archive_spool::discard(&decode::<IdArgs>(&args)?.id)?;
                Ok(Value::Null)
            }
            "archive_read" => {
                let a = decode::<ReadArgs>(&args)?;
                Ok(Value::String(archive_spool::read(
                    &a.id, a.offset, a.length,
                )?))
            }
            "archive_import" => {
                let a = decode::<PathArgs>(&args)?;
                let id = archive_spool::import_copy(&PathBuf::from(a.path), &self.zip_root)?;
                let size = archive_spool::spool_size(&id)?;
                Ok(json!({"id": id, "size": size}))
            }
            "archive_save_to" => {
                let a = decode::<SaveToArgs>(&args)?;
                let target = PathBuf::from(&a.path);
                if !target.is_absolute() {
                    return Err("storage.write".into());
                }
                let from = archive_spool::path(&a.id)?;
                archive_spool::save_copy(&from, &target)?;
                Ok(Value::Null)
            }
            _ => Err("unknown.command".into()),
        }
    }
}

fn workspace_root(explicit: Option<PathBuf>) -> PathBuf {
    let root = explicit
        .or_else(|| std::env::var_os("TIMEFLOW_DIR").map(PathBuf::from))
        .unwrap_or_else(|| {
            PathBuf::from(
                std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
                    .expect("Home directory unavailable"),
            )
            .join(".local/share/timeflow")
        });
    if root.is_absolute() {
        root
    } else {
        std::env::current_dir()
            .expect("Working directory unavailable")
            .join(root)
    }
}

fn main() {
    let mut explicit = None;
    let mut cache = None;
    let mut ephemeral_vault = false;
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        match arg.to_string_lossy().as_ref() {
            "--dir" => explicit = args.next().map(PathBuf::from),
            "--cache-dir" => cache = args.next().map(PathBuf::from),
            "--ephemeral-vault" => ephemeral_vault = true,
            _ => {
                eprintln!("lifelog-host: unknown argument");
                std::process::exit(2);
            }
        }
    }
    let root = workspace_root(explicit);
    let cache = cache
        .or_else(|| std::env::var_os("LIFELOG_CACHE_DIR").map(PathBuf::from))
        .unwrap_or_else(|| root.join(".timeflow-local/cache"));
    let account = format!(
        "workspace-{:x}",
        Sha256::digest(root.to_string_lossy().as_bytes())
    );
    let host = Host {
        store: Store::new(root),
        vault: if ephemeral_vault {
            Vault::Ephemeral(Mutex::new(None))
        } else {
            Vault::Keyring { account }
        },
        vault_lock: Mutex::new(()),
        git_root: cache.join("lifelog-git"),
        zip_root: cache.join("zip-staging"),
        system_roots: std::env::var_os("LIFELOG_SYSTEM_ROOTS").map(PathBuf::from),
    };
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    for line in std::io::stdin().lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        if line.trim().is_empty() {
            continue;
        }
        let request: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => {
                writeln!(out, "{}", json!({"id": null, "error": "invalid.request"})).ok();
                out.flush().ok();
                continue;
            }
        };
        let id = request.get("id").cloned().unwrap_or(Value::Null);
        let cmd = request.get("cmd").and_then(Value::as_str).unwrap_or("");
        let args = request.get("args").cloned().unwrap_or(Value::Null);
        let reply = match host.call(cmd, args) {
            Ok(data) => json!({"id": id, "data": data}),
            Err(error) => json!({"id": id, "error": error}),
        };
        if writeln!(out, "{reply}").and_then(|()| out.flush()).is_err() {
            break;
        }
    }
}
