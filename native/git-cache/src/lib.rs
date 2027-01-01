//! Private, disposable bare repositories shared by the installed clients.
//! All workspace edits, credentials and receipts live outside these caches.
#[cfg(target_env = "ohos")]
mod harmony;
#[cfg(test)]
mod local_tests;
mod system_git;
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
use transport::{coded, CodedError, Endpoint, Mode, TRACK};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
static SERIAL: Mutex<()> = Mutex::new(());
fn invalid() -> Box<dyn std::error::Error> {
    "invalid cache operation".into()
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Target {
    #[serde(default)]
    provider: String,
    #[serde(default)]
    owner: String,
    #[serde(default)]
    repo: String,
    branch: String,
    /// Omitted/"provider": hosted GitHub/Gitee endpoint (HTTPS + PAT, unchanged).
    /// "path": a local git repository folder chosen by the user.
    /// "url": custom git URL (desktop SSH agent or user git credential helpers).
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    url: Option<String>,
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
    Inspect,
    InitTarget {
        // Struct-variant fields keep snake_case unless renamed explicitly.
        #[serde(rename = "confirmedEmpty")]
        confirmed_empty: bool,
    },
    Fetch {
        #[serde(default)]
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
        /// Commit oid, or "" only for explicit initialization of an empty branch
        /// (non-provider endpoints; requires EMPTY_MARK present).
        head: String,
        batch: String,
        first: bool,
        changes: Vec<Change>,
        #[serde(default)]
        upgrade: bool,
        #[serde(default)]
        init: bool,
    },
    Push {
        head: String,
        batch: String,
        #[serde(default)]
        token: String,
        #[serde(default)]
        init: bool,
    },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    path: String,
    content: Option<String>,
}
pub(crate) enum Validated {
    Provider { host: &'static str },
    Path(PathBuf),
    Url(String),
}
fn valid_branch(branch: &str) -> bool {
    !branch.is_empty()
        && branch.len() <= 1024
        && !branch.contains('\0')
        && Reference::is_valid_name(&format!("refs/heads/{branch}"))
}
/// Resolve a user-chosen directory. OS-managed ancestor links (e.g. macOS
/// `/tmp`, `/var`) resolve normally, as they would on direct open; the chosen
/// folder and every existing tail component below the deepest existing
/// ancestor are checked *before* canonicalization and must not be symlinks.
/// Repo-open guards additionally require a real `.git` directory inside root.
fn canonical_nosymlink(raw: &str) -> Result<PathBuf> {
    if raw.is_empty() || raw.len() > 4096 || raw.chars().any(|c| c.is_control() || c == '\0') {
        return Err(invalid());
    }
    let path = Path::new(raw);
    if !path.is_absolute() || path == Path::new("/") || path.parent().is_none() {
        return Err(invalid());
    }
    let mut tail = Vec::new();
    let mut base = path.to_path_buf();
    while !base.exists() {
        let name = base.file_name().ok_or_else(invalid)?.to_os_string();
        tail.push(name);
        base = base.parent().ok_or_else(invalid)?.to_path_buf();
    }
    // Inspect the literal components (deepest existing ancestor -> chosen dir)
    // with symlink_metadata, never following them.
    let mut walk = base.clone();
    for name in tail.iter().rev() {
        walk.push(name);
        if let Ok(meta) = fs::symlink_metadata(&walk) {
            if meta.file_type().is_symlink() {
                return Err(invalid());
            }
        }
    }
    // Any symlinked component below an OS alias (/x -> /private/x) could
    // redirect us to an unintended location (e.g. ~/linkdir/repo); only those
    // OS aliases are tolerated before canonicalization.
    let mut prefix = PathBuf::new();
    for part in path.components() {
        prefix.push(part);
        if let Ok(meta) = fs::symlink_metadata(&prefix) {
            if meta.file_type().is_symlink() {
                let resolved = prefix.canonicalize()?;
                let alias = PathBuf::from(format!("/private{}", prefix.display()));
                if resolved != alias {
                    return Err(invalid());
                }
            }
        }
    }
    let mut resolved = base.canonicalize()?;
    for name in tail.iter().rev() {
        resolved.push(name);
    }
    Ok(strip_windows_verbatim(resolved))
}

/// Windows `fs::canonicalize` returns `\\?\`-prefixed verbatim paths, which
/// confuse child tools/URL parsers and complicate equality; map drive-letter
/// and UNC verbatim forms back to plain paths (Windows only).
fn strip_windows_verbatim(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix("\\\\?\\UNC\\") {
            return PathBuf::from(format!("\\\\{rest}"));
        }
        if let Some(rest) = text.strip_prefix("\\\\?\\") {
            let mut chars = rest.chars();
            if matches!((chars.next(), chars.next()), (Some(d), Some(':')) if d.is_ascii_alphabetic())
                && !rest.starts_with("UNC\\")
            {
                return PathBuf::from(rest);
            }
        }
    }
    path
}
fn valid_host(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-:".contains(&b))
        && !host.starts_with(['.', '-', ':'])
}
fn hosted_domains(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    let host = host.split(':').next().unwrap_or(host.as_str());
    host == "github.com" || host == "gitee.com"
}
/// SSH target (`ssh://user@host[:port]/path` or scp-like `user@host:path`) or
/// custom `https://host/path` (hosted GitHub/Gitee must keep provider mode).
/// Credentials in URLs, http/git/file protocols and blank paths are refused.
fn validate_git_url(raw: &str) -> Result<String> {
    if raw.is_empty()
        || raw.len() > 2048
        || raw
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\\' || c == '\0')
    {
        return Err(invalid());
    }
    let lower = raw.to_ascii_lowercase();
    if lower.starts_with("https://") {
        let rest = &raw[8..];
        let (authority, tail) = match rest.find('/') {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, ""),
        };
        if authority.is_empty()
            || authority.contains('@')
            || tail.len() < 2
            || !valid_host(authority)
            || hosted_domains(authority)
        {
            return Err(invalid());
        }
        return Ok(raw.trim_end_matches('/').to_owned());
    }
    if lower.starts_with("ssh://") {
        let rest = &raw[6..];
        let (authority, tail) = match rest.find('/') {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, ""),
        };
        let (user, hostport) = authority.split_once('@').ok_or_else(invalid)?;
        if user.is_empty()
            || user.len() > 64
            || !user
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            || tail.len() < 2
            || !valid_host(hostport)
        {
            return Err(invalid());
        }
        return Ok(raw.to_owned());
    }
    if raw.contains("://") {
        return Err(invalid());
    }
    // scp-like user@host:path (no passwords, no bracketed weirdness)
    let (authority, tail) = raw.split_once(':').ok_or_else(invalid)?;
    let (user, host) = authority.split_once('@').ok_or_else(invalid)?;
    if tail.is_empty()
        || user.is_empty()
        || user.len() > 64
        || !user
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        || !valid_host(host)
        || host.contains(':')
    {
        return Err(invalid());
    }
    Ok(format!(
        "ssh://{user}@{host}/{}",
        tail.trim_start_matches('/')
    ))
}
#[cfg(not(any(target_os = "android", target_os = "ios", target_env = "ohos")))]
fn ssh_user(raw: &str) -> Result<String> {
    if let Some(rest) = raw.strip_prefix("ssh://") {
        let authority = rest.split('/').next().ok_or_else(invalid)?;
        let (user, _) = authority.split_once('@').ok_or_else(invalid)?;
        return Ok(user.to_owned());
    }
    Err(invalid())
}
/// True only when libgit2's callback URL is the exact configured endpoint
/// (never a redirect target or a different repository on the same host).
fn urls_match(configured: &str, callback_url: &str) -> Result<()> {
    let norm = |u: &str| u.trim_end_matches('/').trim_end_matches(".git").to_owned();
    let expected = validate_git_url(configured)?;
    if norm(&expected) == norm(callback_url) {
        Ok(())
    } else {
        Err(invalid())
    }
}
/// Open a user-designated local git repository (bare dir or folder holding a
/// `.git` directory) without searching parents, reading `.git` pointer files or
/// touching any working-tree/untracked file. Fails with `git.notRepository` for
/// plain folders; rejects gitdirs resolving outside the chosen folder.
fn guard_designated_open(
    root: &Path,
) -> std::result::Result<git2::Repository, Box<dyn std::error::Error>> {
    let canonical = canonical_nosymlink(&root.to_string_lossy())?;
    if !fs::symlink_metadata(&canonical)?.is_dir() {
        return transport::coded("git.notRepository");
    }
    let dotgit = canonical.join(".git");
    if let Ok(meta) = fs::symlink_metadata(&dotgit) {
        if !meta.is_dir() || meta.file_type().is_symlink() {
            // `.git` pointer files (linked worktrees/submodules) are refused.
            return Err(invalid());
        }
    }
    let is_bare = canonical.join("HEAD").is_file() && canonical.join("objects").is_dir();
    if !is_bare && !dotgit.is_dir() {
        return transport::coded("git.notRepository");
    }
    let repo = git2::Repository::open_ext(
        &canonical,
        git2::RepositoryOpenFlags::NO_SEARCH,
        [] as [&str; 0],
    )?;
    let gitdir = strip_windows_verbatim(repo.path().canonicalize()?);
    if !gitdir.starts_with(&canonical) {
        return Err(invalid());
    }
    Ok(repo)
}
impl Target {
    #[cfg(test)]
    fn endpoint(&self) -> Result<Endpoint<'_>> {
        let validated = self.validate()?;
        // Validated owns a PathBuf; provider tests only exercise provider targets.
        match &validated {
            Validated::Provider { host } => Ok(Endpoint {
                target: self,
                url: format!("https://{host}/{}/{}.git", self.owner, self.repo),
                mode: Mode::Provider,
            }),
            _ => Err(invalid()),
        }
    }
    fn validate(&self) -> Result<Validated> {
        if !valid_branch(&self.branch) {
            return Err(invalid());
        }
        let hosted = |s: &Self| -> Result<&'static str> {
            if self.path.is_some() || self.url.is_some() {
                return Err(invalid());
            }
            let host = match s.provider.as_str() {
                "github" => "github.com",
                "gitee" => "gitee.com",
                _ => return Err(invalid()),
            };
            if s.owner.is_empty()
                || s.repo.is_empty()
                || s.owner.len() > 256
                || s.repo.len() > 256
                || !s
                    .owner
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
                || !s
                    .repo
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                || matches!(s.repo.as_str(), "." | "..")
            {
                return Err(invalid());
            }
            Ok(host)
        };
        let bare_fields = self.provider.is_empty() && self.owner.is_empty() && self.repo.is_empty();
        match self.kind.as_deref().unwrap_or("provider") {
            "provider" => Ok(Validated::Provider {
                host: hosted(self)?,
            }),
            "path" if bare_fields && self.url.is_none() => Ok(Validated::Path(
                canonical_nosymlink(self.path.as_deref().ok_or_else(invalid)?)?,
            )),
            "url" if bare_fields && self.path.is_none() => Ok(Validated::Url(validate_git_url(
                self.url.as_deref().ok_or_else(invalid)?,
            )?)),
            _ => Err(invalid()),
        }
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
    endpoint: &Endpoint<'_>,
    head: Option<Oid>,
    batch: &str,
    first: bool,
    changes: Vec<Change>,
    upgrade: bool,
    init: bool,
) -> Result<Value> {
    if init != head.is_none() || (init && matches!(endpoint.mode, Mode::Provider)) {
        return Err(invalid());
    }
    let anchor = match head {
        Some(h) => {
            if repo.refname_to_id(TRACK)? != h {
                return Err(invalid());
            }
            h
        }
        None => repo
            .refname_to_id("refs/lifelog/empty")
            .map_err(|_| invalid())?,
    };
    let name = pending_ref(anchor, batch)?;
    if changes.is_empty() || changes.len() > 128 {
        return Err(invalid());
    }
    let prior = match (first, head) {
        (true, Some(h)) => repo.find_commit(h)?.tree()?,
        (true, None) => repo.find_tree(repo.treebuilder(None)?.write()?)?,
        (false, _) => repo.find_tree(repo.refname_to_id(&name)?)?,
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
// libgit2 validates every Windows repository path against MAX_PATH (260)
// reserving 92 chars for its longest static entry (pack lock name + max hex
// OID), so repository directories must stay <= 168 chars (no verbatim-prefix
// bypass exists). Keep compact hashed directory names (32 hex chars + ".git",
// legacy 64-hex dirs stay clearable), use the caller-provided root whenever it
// fits a conservative budget, and relocate over-long paths on Windows into a
// short per-user directory keyed by the caller root's digest (keeping
// isolation, size reporting and clearing scoped to the same caller root).
const CACHE_HEX: usize = 32;
const LEGACY_CACHE_HEX: usize = 64;
const WINDOWS_REPO_BUDGET: usize = 150;

fn cache_name(endpoint: &Endpoint<'_>) -> String {
    let key = Sha256::digest(format!("{}\n{}", endpoint.url, endpoint.target.branch).as_bytes());
    let hex = format!("{key:x}");
    format!("{}.git", &hex[..CACHE_HEX])
}
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn root_digest(root: &Path) -> String {
    let hex = format!("{:x}", Sha256::digest(root.to_string_lossy().as_bytes()));
    hex[..CACHE_HEX].to_owned()
}
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn path_units(path: &Path) -> usize {
    // Conservative UTF-16 unit count (libgit2 counts UTF-8 code points).
    path.to_string_lossy().encode_utf16().count()
}
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn choose_repo_dir(
    root: &Path,
    fallback: Option<&Path>,
    root_hash: &str,
    name: &str,
    budget: usize,
) -> PathBuf {
    let primary = root.join(name);
    // libgit2 appends a trailing separator to repository paths before checking.
    if path_units(&primary) + 1 <= budget {
        return primary;
    }
    match fallback {
        Some(base) => base.join(root_hash).join(name),
        None => primary,
    }
}
#[cfg(windows)]
fn windows_fallback_base() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .map(|p| p.join("LifeLog").join("git"))
}
fn fallback_root(root: &Path) -> Option<PathBuf> {
    #[cfg(windows)]
    {
        return windows_fallback_base().map(|base| base.join(root_digest(root)));
    }
    #[cfg(not(windows))]
    {
        let _ = root;
        None
    }
}
fn location(root: &Path, endpoint: &Endpoint<'_>) -> PathBuf {
    let name = cache_name(endpoint);
    #[cfg(windows)]
    {
        return choose_repo_dir(
            root,
            windows_fallback_base().as_deref(),
            &root_digest(root),
            &name,
            WINDOWS_REPO_BUDGET,
        );
    }
    #[cfg(not(windows))]
    {
        let _ = WINDOWS_REPO_BUDGET;
        root.join(name)
    }
}
/// Create a cache parent directory without following symlinks in components
/// created below `trusted` (for a relocated path the per-user folder chain is
/// checked; the caller root was already symlink-checked by callers).
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn ensure_cache_parent(parent: &Path, trusted: &Path) -> Result<()> {
    let mut checked = Vec::new();
    let mut cur = Some(parent);
    while let Some(p) = cur {
        if p == trusted {
            break;
        }
        checked.push(p.to_path_buf());
        cur = p.parent();
    }
    for p in checked.into_iter().rev() {
        match fs::symlink_metadata(&p) {
            Ok(meta) if meta.file_type().is_symlink() => return Err(invalid()),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => fs::create_dir(&p)?,
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}
fn scan_caches(dir: &Path, clear: bool) -> Result<u64> {
    let mut size = 0;
    if dir.exists() && !dir.is_symlink() {
        for item in fs::read_dir(dir)? {
            let item = item?;
            let name = item.file_name();
            let name = name.to_string_lossy();
            let is_cache_dir = name.strip_suffix(".git").is_some_and(|id| {
                matches!(id.len(), CACHE_HEX | LEGACY_CACHE_HEX)
                    && id.bytes().all(|b| b.is_ascii_hexdigit())
            });
            if !item.file_type()?.is_dir() || !is_cache_dir {
                continue;
            }
            if clear {
                fs::remove_dir_all(item.path())?;
            } else {
                size += total(&item.path())?;
            }
        }
    }
    Ok(size)
}
fn caches(root: &Path, clear: bool) -> Result<Value> {
    let mut size = scan_caches(root, clear)?;
    if let Some(extra) = fallback_root(root) {
        if extra != root {
            size += scan_caches(&extra, clear)?;
            if clear && fs::symlink_metadata(&extra).is_ok_and(|m| m.is_dir()) {
                let _ = fs::remove_dir(&extra);
            }
        }
    }
    Ok(json!(size))
}
fn is_path_too_long(e: &(dyn std::error::Error + 'static)) -> bool {
    let mut cur = Some(e);
    while let Some(err) = cur {
        if let Some(g) = err.downcast_ref::<git2::Error>() {
            if g.class() == git2::ErrorClass::Filesystem
                && (g.message().starts_with("path too long")
                    || g.message().contains("(path too long)"))
            {
                return true;
            }
        }
        cur = std::error::Error::source(err);
    }
    false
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

// Never overwrite a repository that does not declare our format ("timelog").
// Checked against the already-fetched head (offline); absent heads stay open
// to explicit confirmed initialization only.
fn guard_writable(repo: &Repository, endpoint: &Endpoint<'_>, init: bool) -> Result<()> {
    if matches!(endpoint.mode, Mode::Provider) {
        return Ok(());
    }
    let Some(dir_repo) = endpoint.open_designated()? else {
        if init {
            return Ok(());
        }
        if let Ok(head) = repo.refname_to_id(TRACK) {
            if let Ok(commit) = repo.find_commit(head) {
                return match commit.tree() {
                    Ok(tree) => match tree.get_path(Path::new("manifest.json")) {
                        Ok(entry) => {
                            let blob = repo.find_blob(entry.id())?;
                            let ok = serde_json::from_slice::<Value>(blob.content())
                                .ok()
                                .and_then(|v| v.get("format")?.as_str().map(str::to_owned))
                                .as_deref()
                                == Some("timelog");
                            if ok {
                                Ok(())
                            } else {
                                coded("git.foreignRepository")
                            }
                        }
                        Err(_) => coded("git.foreignRepository"),
                    },
                    Err(_) => coded("git.unavailable"),
                };
            }
        }
        return Ok(());
    };
    let reference = format!("refs/heads/{}", endpoint.target.branch);
    let head = match dir_repo.find_reference(&reference) {
        Ok(reference) => Some(reference.peel_to_commit()?.id()),
        Err(e) if e.code() == git2::ErrorCode::NotFound => None,
        Err(_) => return coded("git.unavailable"),
    };
    match head {
        None if init => Ok(()),
        None => coded("git.branchMissing"),
        Some(_) if init => coded("git.branchExists"),
        Some(head) => {
            let ours = transport::summary_repo(&dir_repo, head)?.ours;
            if ours {
                Ok(())
            } else {
                coded("git.foreignRepository")
            }
        }
    }
}

fn run(root: &Path, endpoint: &Endpoint<'_>, op: Operation) -> Result<Value> {
    let allow_init_create = matches!(op, Operation::Fetch { .. } | Operation::Inspect);
    let path = location(root, endpoint);
    if path.is_symlink() {
        return Err(invalid());
    }
    let repo = if path.exists() {
        // open() reads the shallow boundary on re-open as well.
        Repository::open(&path).inspect_err(|e| transport::trace_err("cache-open", e))?
    } else {
        if !allow_init_create {
            return Err(invalid());
        }
        fs::create_dir_all(root).inspect_err(|e| transport::trace_err("cache-mkdir", e))?;
        let parent = path.parent().ok_or_else(invalid)?;
        if !parent.starts_with(root) {
            #[cfg(windows)]
            if let Some(base) = windows_fallback_base() {
                // base = <LOCALAPPDATA>/LifeLog/git; anchor is LOCALAPPDATA.
                let anchor = base.parent().and_then(|p| p.parent()).ok_or_else(invalid)?;
                ensure_cache_parent(&base, anchor)
                    .and_then(|()| ensure_cache_parent(parent, &base))
                    .inspect_err(|e| transport::trace_err("cache-mkdir", e.as_ref()))?;
            } else {
                return Err(invalid());
            }
        }
        let mut init = RepositoryInitOptions::new();
        init.bare(true).external_template(false);
        Repository::init_opts(&path, &init).inspect_err(|e| {
            transport::trace_err("cache-init", e);
            if transport::trace_enabled() {
                eprintln!(
                    "transport-trace cache-init shape: ascii={} len={}",
                    path.to_string_lossy().is_ascii(),
                    path.as_os_str().len()
                );
                #[cfg(test)]
                eprintln!("transport-trace cache-init test-detail: {}", e.message());
            }
        })?
    };
    let canonical_mismatch = strip_windows_verbatim(repo.path().canonicalize()?)
        != strip_windows_verbatim(path.canonicalize()?);
    if !repo.is_bare() || canonical_mismatch {
        if transport::trace_enabled() {
            eprintln!(
                "transport-trace cache-check: bare={} mismatch={}",
                repo.is_bare(),
                canonical_mismatch
            );
        }
        return Err(invalid());
    }
    match op {
        Operation::Inspect => endpoint.inspect(&repo, &endpoint.target.branch),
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
            init,
        } => {
            guard_writable(&repo, endpoint, init)?;
            let head = if head.is_empty() {
                None
            } else {
                Some(oid(&head)?)
            };
            stage(&repo, endpoint, head, &batch, first, changes, upgrade, init)
        }
        Operation::Push {
            head,
            batch,
            token,
            init,
        } => {
            guard_writable(&repo, endpoint, init)?;
            let expected = if head.is_empty() {
                None
            } else {
                Some(oid(&head)?)
            };
            if expected.is_some() != !init {
                return Err(invalid());
            }
            endpoint.push(&repo, &token, expected, &batch)
        }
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
        let target = target.ok_or_else(invalid)?;
        let validated = target.validate()?;
        // Local folder inspection/initialization needs no trust store or cache.
        if let Validated::Path(folder) = &validated {
            match &command {
                Operation::Inspect => {
                    return transport::Endpoint::folder_state(folder, &target.branch)
                }
                Operation::InitTarget { confirmed_empty } => {
                    if !confirmed_empty {
                        return coded("git.confirmationRequired");
                    }
                    return Endpoint::init_designated(folder);
                }
                _ => {}
            }
        }
        if matches!(command, Operation::InitTarget { .. }) {
            return coded("git.unsupported");
        }
        trust::initialize(root, system_roots)
            .inspect_err(|e| transport::trace_err("trust-init", e.as_ref()))?;
        let endpoint = Endpoint::new(&target, &validated)?;
        run(root, &endpoint, command)
    })();
    result.map_err(|e| {
        transport::trace_err("execute", e.as_ref());
        #[cfg(test)]
        if transport::trace_enabled() {
            eprintln!("transport-trace execute test-detail: {e}");
        }
        if let Some(coded) = e.downcast_ref::<CodedError>() {
            coded.0
        } else if is_path_too_long(e.as_ref()) {
            "git.pathTooLong"
        } else {
            "git.unavailable"
        }
    })
}
