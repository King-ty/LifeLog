//! Private, disposable bare repositories shared by the installed clients.
//! All workspace edits, credentials and receipts live outside these caches.
#[cfg(target_env = "ohos")]
mod harmony;
#[cfg(test)]
mod tests;
mod transport;
mod trust;

use git2::{
    build::TreeUpdateBuilder, FileMode, ObjectType, Oid, Reference, Repository,
    RepositoryInitOptions,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use transport::{Endpoint, TRACK};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
static SERIAL: Mutex<()> = Mutex::new(());
fn invalid() -> Box<dyn std::error::Error> {
    "invalid cache operation".into()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Target {
    provider: String,
    owner: String,
    repo: String,
    branch: String,
}
#[derive(Deserialize)]
struct Request {
    target: Option<Target>,
    command: Operation,
}
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
enum Operation {
    Size,
    Clear,
    Fetch {
        token: String,
    },
    Commit {
        oid: String,
    },
    Tree {
        oid: String,
        offset: usize,
    },
    Blobs {
        oids: Vec<String>,
    },
    Stage {
        head: String,
        batch: String,
        first: bool,
        changes: Vec<Change>,
        #[serde(default)]
        upgrade: bool,
    },
    Push {
        head: String,
        batch: String,
        token: String,
    },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    path: String,
    content: Option<String>,
}
impl Target {
    fn endpoint(&self) -> Result<Endpoint<'_>> {
        let host = match self.provider.as_str() {
            "github" => "github.com",
            "gitee" => "gitee.com",
            _ => return Err(invalid()),
        };
        if self.owner.is_empty()
            || self.repo.is_empty()
            || self.owner.len() > 256
            || self.repo.len() > 256
            || !self
                .owner
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
            || !self
                .repo
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            || matches!(self.repo.as_str(), "." | "..")
            || self.branch.len() > 1024
            || self.branch.contains('\0')
            || !Reference::is_valid_name(&format!("refs/heads/{}", self.branch))
        {
            return Err(invalid());
        }
        Ok(Endpoint {
            target: self,
            url: format!("https://{host}/{}/{}.git", self.owner, self.repo),
        })
    }
}

fn oid(value: &str) -> Result<Oid> {
    if value.len() != 40 || !value.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(invalid());
    }
    Ok(Oid::from_str(value)?)
}
fn pending_ref(head: Oid, batch: &str) -> Result<String> {
    if batch.is_empty()
        || batch.len() > 128
        || !batch
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
    {
        return Err(invalid());
    }
    Ok(format!("refs/lifelog/staged/{head}-{batch}"))
}
fn entity(value: &str) -> bool {
    value.strip_suffix(".json").is_some_and(|s| {
        (8..=80).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    })
}
fn valid_day(year: &str, month: &str, file: &str) -> bool {
    let Some(day) = file.strip_suffix(".json") else {
        return false;
    };
    if year.len() != 4
        || day.len() != 2
        || !year.bytes().chain(day.bytes()).all(|b| b.is_ascii_digit())
    {
        return false;
    }
    let year = year.parse::<u16>().unwrap_or_default();
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let end = match month {
        "02" if leap => "29",
        "02" => "28",
        "04" | "06" | "09" | "11" => "30",
        "01" | "03" | "05" | "07" | "08" | "10" | "12" => "31",
        _ => return false,
    };
    ("01"..=end).contains(&day)
}
fn allowed(path: &str, remove: bool) -> bool {
    let components: Vec<_> = path.split('/').collect();
    match components.as_slice() {
        ["manifest.json" | "preferences.json"] => !remove,
        ["entries", year, month, file] => valid_day(year, month, file),
        ["categories" | "tags" | "tasks" | "notes" | "plans" | "plan-series" | "projects"
        | "project-budgets" | "habits" | "habit-logs" | "templates", id] => !remove && entity(id),
        _ => false,
    }
}

fn legacy_removal(path: &str, remove: bool, upgrade: bool) -> bool {
    if !upgrade || !remove {
        return false;
    }
    matches!(path.split('/').collect::<Vec<_>>().as_slice(),
        ["entries", year, month, filename] if valid_day(year, month, "01.json") && entity(filename))
}

fn stage(
    repo: &Repository,
    head: Oid,
    batch: &str,
    first: bool,
    changes: Vec<Change>,
    upgrade: bool,
) -> Result<Value> {
    let name = pending_ref(head, batch)?;
    if repo.refname_to_id(TRACK)? != head || changes.is_empty() || changes.len() > 128 {
        return Err(invalid());
    }
    let prior = if first {
        repo.find_commit(head)?.tree()?
    } else {
        repo.find_tree(repo.refname_to_id(&name)?)?
    };
    let mut updates = TreeUpdateBuilder::new();
    let mut size = 0;
    for change in changes {
        let path = &change.path;
        if path.len() > 256
            || (!allowed(path, change.content.is_none())
                && !legacy_removal(path, change.content.is_none(), upgrade))
        {
            return Err(invalid());
        }
        if let Some(body) = change.content {
            size += body.len();
            if size > 16 * 1024 * 1024 {
                return Err(invalid());
            }
            updates.upsert(path.as_str(), repo.blob(body.as_bytes())?, FileMode::Blob)?;
        } else {
            prior.get_path(Path::new(path))?;
            updates.remove(path.as_str())?;
        }
    }
    let tree = updates.create_updated(repo, &prior)?;
    repo.reference(&name, tree, true, "stage")?;
    Ok(json!({"tree":tree.to_string()}))
}

fn page(repo: &Repository, id: Oid, offset: usize) -> Result<Value> {
    let tree = repo.find_tree(id)?;
    if offset > tree.len() {
        return Err(invalid());
    }
    let odb = repo.odb()?;
    let end = tree.len().min(offset + 512);
    let mut rows = Vec::with_capacity(end - offset);
    for index in offset..end {
        let e = tree.get(index).ok_or_else(invalid)?;
        let kind = match e.kind() {
            Some(ObjectType::Blob) if matches!(e.filemode(), 0o100644 | 0o100755) => "blob",
            Some(ObjectType::Tree) => "tree",
            _ => "other",
        };
        let mut row = json!({"path":e.name()?,"type":kind,"sha":e.id().to_string()});
        if kind == "blob" {
            row["size"] = json!(odb.read_header(e.id())?.0);
        }
        rows.push(row);
    }
    Ok(json!({"tree":rows,"more":end<tree.len()}))
}
fn blobs(repo: &Repository, oids: Vec<String>) -> Result<Value> {
    if oids.len() > 128 {
        return Err(invalid());
    }
    let mut result = Vec::with_capacity(oids.len());
    let mut size = 0;
    for raw in oids {
        let id = oid(&raw)?;
        size += repo.odb()?.read_header(id)?.0;
        if size > 64 * 1024 * 1024 {
            return Err(invalid());
        }
        let blob = repo.find_blob(id)?;
        result.push(Value::String(
            std::str::from_utf8(blob.content())?.to_owned(),
        ));
    }
    Ok(Value::Array(result))
}

fn total(path: &Path) -> Result<u64> {
    let meta = fs::symlink_metadata(path)?;
    if meta.is_symlink() {
        return Ok(0);
    }
    if !meta.is_dir() {
        return Ok(meta.len());
    }
    let mut size = 0;
    for item in fs::read_dir(path)? {
        size += total(&item?.path())?;
    }
    Ok(size)
}
fn caches(root: &Path, clear: bool) -> Result<Value> {
    let mut size = 0;
    if root.exists() {
        for item in fs::read_dir(root)? {
            let item = item?;
            let name = item.file_name();
            let name = name.to_string_lossy();
            if !item.file_type()?.is_dir()
                || !name
                    .strip_suffix(".git")
                    .is_some_and(|id| id.len() == 64 && id.bytes().all(|b| b.is_ascii_hexdigit()))
            {
                continue;
            }
            if clear {
                fs::remove_dir_all(item.path())?;
            } else {
                size += total(&item.path())?;
            }
        }
    }
    Ok(json!(size))
}
fn location(root: &Path, endpoint: &Endpoint<'_>) -> PathBuf {
    let key = Sha256::digest(format!("{}\n{}", endpoint.url, endpoint.target.branch).as_bytes());
    root.join(format!("{key:x}.git"))
}

// libgit2 hides parents at a shallow boundary when walking history. Receipt
// recovery needs the IDs recorded in the commit, even without their objects.
// Git places all parent headers immediately after the tree, in merge order.
fn stored_parents(commit: &git2::Commit<'_>) -> Result<Vec<Oid>> {
    commit
        .raw_header_bytes()
        .split(|b| *b == b'\n')
        .skip(1)
        .map_while(|line| line.strip_prefix(b"parent "))
        .map(|raw| oid(std::str::from_utf8(raw)?))
        .collect()
}

fn run(root: &Path, endpoint: &Endpoint<'_>, op: Operation) -> Result<Value> {
    let path = location(root, endpoint);
    if path.is_symlink() {
        return Err(invalid());
    }
    let repo = if path.exists() {
        // open() reads the shallow boundary on re-open as well.
        Repository::open(&path)?
    } else {
        if !matches!(op, Operation::Fetch { .. }) {
            return Err(invalid());
        }
        fs::create_dir_all(root)?;
        let mut init = RepositoryInitOptions::new();
        init.bare(true).external_template(false);
        Repository::init_opts(&path, &init)?
    };
    if !repo.is_bare() || repo.path().canonicalize()? != path.canonicalize()? {
        return Err(invalid());
    }
    match op {
        Operation::Fetch { token } => endpoint.fetch(&repo, &token),
        Operation::Commit { oid: raw } => {
            let c = repo.find_commit(oid(&raw)?)?;
            let parents: Vec<_> = stored_parents(&c)?
                .into_iter()
                .map(|id| json!({"sha":id.to_string()}))
                .collect();
            Ok(
                json!({"tree":{"sha":c.tree_id().to_string()},"message":c.message()?,"parents":parents}),
            )
        }
        Operation::Tree { oid: raw, offset } => page(&repo, oid(&raw)?, offset),
        Operation::Blobs { oids } => blobs(&repo, oids),
        Operation::Stage {
            head,
            batch,
            first,
            changes,
            upgrade,
        } => stage(&repo, oid(&head)?, &batch, first, changes, upgrade),
        Operation::Push { head, batch, token } => endpoint.push(&repo, &token, oid(&head)?, &batch),
        _ => Err(invalid()),
    }
}

// Never send native error text, URLs, credentials or file paths over IPC.
pub fn execute(
    root: &Path,
    request: Value,
    system_roots: Option<&Path>,
) -> std::result::Result<Value, &'static str> {
    let _guard = SERIAL.lock().map_err(|_| "git.unavailable")?;
    let result = (|| -> Result<Value> {
        if root.is_symlink() {
            return Err(invalid());
        }
        let Request { target, command } = serde_json::from_value(request)?;
        match command {
            Operation::Clear => return caches(root, true),
            Operation::Size => return caches(root, false),
            _ => {}
        }
        trust::initialize(root, system_roots)?;
        let target = target.ok_or_else(invalid)?;
        run(root, &target.endpoint()?, command)
    })();
    result.map_err(|_| "git.unavailable")
}
