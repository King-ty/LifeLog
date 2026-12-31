use super::{invalid, Target, Validated};
use git2::{
    AutotagOption, Cred, CredentialType, FetchOptions, Oid, PushOptions, Remote, RemoteCallbacks,
    RemoteRedirect, Repository, RepositoryInitOptions, Signature,
};
use serde_json::{json, Value};
use std::{cell::Cell, fs, path::Path};
#[cfg(not(any(target_os = "android", target_os = "ios", target_env = "ohos")))]
pub(super) const HAS_SSH: bool = true;
#[cfg(any(target_os = "android", target_os = "ios", target_env = "ohos"))]
pub(super) const HAS_SSH: bool = false;

pub(super) const TRACK: &str = "refs/remotes/lifelog/current";
const EMPTY_MARK: &str = "refs/lifelog/empty";
const OUTGOING: &str = "refs/heads/lifelog-pending";
const MAX_MANIFEST: usize = 64 * 1024;

pub(super) type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

pub(crate) fn coded<T>(code: &'static str) -> Result<T> {
    Err(Box::new(CodedError(code)))
}
#[derive(Debug)]
pub(crate) struct CodedError(pub &'static str);
impl std::fmt::Display for CodedError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}
impl std::error::Error for CodedError {}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Mode<'a> {
    Provider,
    Path(&'a Path),
    Url(&'a str),
}

pub(super) struct Endpoint<'a> {
    pub target: &'a Target,
    pub url: String,
    pub mode: Mode<'a>,
}

/// Every endpoint still funnels remote exchange through the private bare cache.
/// Local `path` endpoints address only the user-designated git directory (bare
/// or containing a `.git` directory) through libgit2's object/ref protocol; we
/// never read, create or rewrite its working tree, and never shell out to git.
/// Well-formed local `file://` URL for a validated gitdir address: avoids
/// git2 parsing Windows drive letters (colon right after the drive) as a
/// scp/SSH endpoint while keeping POSIX, drive-letter and UNC shapes explicit.
pub(crate) fn local_file_url(path: &str) -> Option<String> {
    if path.is_empty() || path.chars().any(|c| c.is_control() || c == '#' || c == '?') {
        return None;
    }
    // Keep literal '%' out of ambiguity only if valid escapes are absent? No:
    // libgit2 accepts plain paths in file URLs, but '#'/'?' would be parsed as
    // URL fragment/query, and '%' would need decoding; refuse those (fail closed).
    if path.contains('%') {
        return None;
    }
    if path.starts_with("//") {
        // UNC share (//server/share/...): explicit host form.
        let rest = path.trim_start_matches('/');
        let (host, tail) = rest.split_once('/')?;
        if host.is_empty() || tail.is_empty() {
            return None;
        }
        return Some(format!("file://{host}/{tail}"));
    }
    if path.starts_with('/') {
        return Some(format!("file://{path}"));
    }
    let bytes = path.as_bytes();
    if bytes.len() > 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'/' {
        return Some(format!("file:///{path}"));
    }
    None
}

/// Diagnostic switch for field/CI triage. Output is strictly limited to static
/// step labels, static error categories, our own static codes and git2 enum
/// names (ErrorCode/ErrorClass) — never messages, paths, URLs or credentials.
pub(super) fn trace_enabled() -> bool {
    std::env::var_os("LIFELOG_TEST_TRANSPORT_TRACE").is_some()
}

/// Safe category label for any transport error (never includes text from it).
pub(super) fn safe_err_kind(e: &(dyn std::error::Error + 'static)) -> String {
    if let Some(c) = e.downcast_ref::<CodedError>() {
        return format!("coded:{}", c.0);
    }
    if let Some(g) = e.downcast_ref::<git2::Error>() {
        return format!("git2:{:?}/{:?}", g.code(), g.class());
    }
    if e.downcast_ref::<std::io::Error>().is_some() {
        return "io".into();
    }
    if e.downcast_ref::<serde_json::Error>().is_some() {
        return "serde".into();
    }
    // `Box<dyn Error>` from `&str`/`String` wraps a private type; compare
    // against our own static literals (never printed) to label them safely.
    let rendered = e.to_string();
    if rendered == "invalid cache operation" {
        return "static-invalid".into();
    }
    "other".into()
}

pub(super) fn trace_err(step: &str, e: &(dyn std::error::Error + 'static)) {
    if trace_enabled() {
        eprintln!("transport-trace {step}: {}", safe_err_kind(e));
    }
}

#[cfg(test)]
fn debug_step(step: &str, res: &Result<()>) {
    match res {
        Ok(()) => {
            if trace_enabled() {
                eprintln!("transport-trace {step}: ok");
            }
        }
        Err(e) => {
            trace_err(step, e.as_ref());
            if trace_enabled() {
                if let Some(g) = e.downcast_ref::<git2::Error>() {
                    eprintln!("transport-trace {step} test-detail: {}", g.message());
                }
            }
        }
    }
}

impl<'a> Endpoint<'a> {
    pub fn new(target: &'a Target, validated: &'a Validated) -> Result<Self> {
        match validated {
            Validated::Provider { host } => Ok(Self {
                target,
                url: format!("https://{host}/{}/{}.git", target.owner, target.repo),
                mode: Mode::Provider,
            }),
            Validated::Path(root) => Ok(Self {
                target,
                url: format!("lifelog-local:{}", root.display()),
                mode: Mode::Path(root),
            }),
            Validated::Url(raw) => Ok(Self {
                target,
                url: raw.clone(),
                mode: Mode::Url(raw),
            }),
        }
    }

    /// Canonical gitdir address for a validated local target: forward slashes,
    /// no verbatim prefix, no trailing slash (avoids Windows path/UNC pitfalls).
    fn local_address(&self) -> Result<String> {
        let designated = self.open_designated()?;
        let dir_repo = designated.ok_or_else(invalid)?;
        let raw = dir_repo.path().to_str().ok_or_else(invalid)?;
        let normalized = raw.replace('\\', "/");
        let trimmed = normalized.trim_end_matches('/').to_owned();
        local_file_url(&trimmed).ok_or_else(invalid)
    }

    fn connect<'repo>(&self, repo: &'repo Repository) -> Result<Remote<'repo>> {
        let owned;
        let url = match self.mode {
            Mode::Path(_) => {
                owned = self.local_address()?;
                owned.as_str()
            }
            _ => &self.url,
        };
        // Anonymous remote: no stored origin, helper or token-bearing URL.
        // Redirects stay disabled. For local paths we also guard the open below.
        let remote = repo.remote_anonymous(url)?;
        if remote.url()? != url || remote.pushurl()?.is_some_and(|u| u != url) {
            return Err(invalid());
        }
        Ok(remote)
    }

    fn callbacks<'b>(&'b self, token: &'b str) -> RemoteCallbacks<'b> {
        let mut callbacks = RemoteCallbacks::new();
        match self.mode {
            Mode::Provider => {
                let mut attempted = false;
                callbacks.credentials(move |url, _, allowed| {
                    if attempted
                        || !allowed.contains(CredentialType::USER_PASS_PLAINTEXT)
                        || url.trim_end_matches('/') != self.url
                        || token.is_empty()
                    {
                        return Err(git2::Error::from_str("credential unavailable"));
                    }
                    attempted = true;
                    let user = if self.target.provider == "github" {
                        "x-access-token"
                    } else {
                        &self.target.owner
                    };
                    Cred::userpass_plaintext(user, token)
                });
            }
            Mode::Path(_) => {}
            Mode::Url(raw) => {
                let mut attempted = false;
                callbacks.credentials(move |url, username_from_url, allowed| {
                    if attempted {
                        return Err(git2::Error::from_str("credential unavailable"));
                    }
                    if super::urls_match(raw, url).is_err() {
                        return Err(git2::Error::from_str("destination mismatch"));
                    }
                    if allowed.contains(CredentialType::SSH_KEY) {
                        #[cfg(not(any(
                            target_os = "android",
                            target_os = "ios",
                            target_env = "ohos"
                        )))]
                        {
                            let user = super::ssh_user(raw)
                                .or_else(|_| username_from_url.map(str::to_owned).ok_or(()))
                                .ok();
                            if let Some(user) = user {
                                attempted = true;
                                return Cred::ssh_key_from_agent(&user);
                            }
                        }
                        return Err(git2::Error::from_str("ssh unavailable"));
                    }
                    if allowed.contains(CredentialType::USER_PASS_PLAINTEXT) {
                        // Reuse the user's configured git credential helpers
                        // (single attempt, never stored or logged here).
                        attempted = true;
                        let config = git2::Config::open_default()?;
                        return Cred::credential_helper(&config, url, username_from_url);
                    }
                    Err(git2::Error::from_str("credential unavailable"))
                });
            }
        }
        callbacks
    }

    /// Local designated repository opened without touching its working tree and
    /// constrained so gitdir/pointers cannot escape the chosen directory.
    pub fn open_designated(&self) -> Result<Option<Repository>> {
        let Mode::Path(root) = self.mode else {
            return Ok(None);
        };
        super::guard_designated_open(root).map(Some)
    }

    /// Read-only inspection for review UI/CLI: classify the target before any
    /// push or initialization. Returns only header/manifest facts plus names
    /// (never contents) of user-added paths.
    pub fn inspect(&self, repo: &Repository, branch: &str) -> Result<Value> {
        let local_repo = self.open_designated()?;
        let head: Option<(RepositoryKind<'_>, Oid)> = match (&local_repo, self.mode) {
            (Some(dir_repo), _) => {
                branch_oid(dir_repo, branch)?.map(|oid| (RepositoryKind::Designated(dir_repo), oid))
            }
            (None, Mode::Path(_)) => unreachable!("open_designated returns repo for paths"),
            _ => match self.fetch_inner(repo, branch, "") {
                Ok(Some(oid)) => Some((RepositoryKind::Cache(repo), oid)),
                Ok(None) => None,
                Err(_) => {
                    return Ok(json!({
                        "kind": kind_name(self.mode), "state": "unavailable",
                        "hasBranch": false, "sshSupported": HAS_SSH,
                    }));
                }
            },
        };
        let Some((owner, oid)) = head else {
            return Ok(json!({
                "kind": kind_name(self.mode), "state": "empty-branch",
                "hasBranch": false, "sshSupported": HAS_SSH,
            }));
        };
        let summary = summarize(owner.repository(), oid)?;
        let mut state = if summary.ours { "ours" } else { "foreign" };
        // A local folder with commits in git but nothing in our manifest format
        // is flagged foreign even if it happens to carry unrelated files.
        if state == "foreign" && summary.manifest_format.is_some() {
            state = "unsupported";
        }
        let mut out = summary.json();
        out["kind"] = json!(kind_name(self.mode));
        out["state"] = json!(state);
        out["hasBranch"] = json!(true);
        out["sshSupported"] = json!(HAS_SSH);
        Ok(out)
    }

    fn fetch_inner(&self, repo: &Repository, branch: &str, token: &str) -> Result<Option<Oid>> {
        // For local paths, validate first (reject symlink targets, `.git`
        // pointer files, or gitdirs outside the chosen folder) and address the
        // validated gitdir directly instead of handing libgit2 an unchecked path.
        // A missing or empty chosen folder has nothing to fetch yet; treat it
        // as an unborn branch (mark below) without creating or touching it.
        // Writes still require explicit confirmation and path validation.
        let empty_folder = match self.mode {
            Mode::Path(root) => {
                !root.exists()
                    || fs::read_dir(root)
                        .map(|mut d| d.next().is_none())
                        .unwrap_or(false)
            }
            _ => false,
        };
        let fetched = if empty_folder {
            Ok(())
        } else {
            let url = match self.mode {
                Mode::Path(_) => self
                    .local_address()
                    .inspect_err(|e| trace_err("address", e.as_ref()))?,
                _ => self.url.clone(),
            };
            let mut remote = repo
                .remote_anonymous(&url)
                .inspect_err(|e| trace_err("remote-anonymous", e))?;
            let url_ok = remote.url()? == url && !remote.pushurl()?.is_some_and(|u| u != url);
            #[cfg(test)]
            debug_step(
                "url-check",
                &if url_ok {
                    Ok(())
                } else {
                    Err("url mismatch".into())
                },
            );
            if !url_ok {
                return Err(invalid());
            }
            let spec = format!("+refs/heads/{branch}:{TRACK}");
            let mut options = FetchOptions::new();
            options
                .download_tags(AutotagOption::None)
                .follow_redirects(RemoteRedirect::None)
                .remote_callbacks(self.callbacks(token))
                .update_fetchhead(false);
            let fresh = repo.refname_to_id(TRACK).is_err();
            if fresh && matches!(self.mode, Mode::Provider) {
                // Existing shallow bootstrap for provider endpoints is unchanged.
                options.depth(1);
            }
            let res = remote
                .fetch(&[spec.as_str()], Some(&mut options), None)
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error>);
            if let Err(e) = &res {
                trace_err("fetch", e.as_ref());
            }
            #[cfg(test)]
            debug_step("fetch", &res);
            res
        };
        fetched?;
        match (!empty_folder)
            .then(|| repo.refname_to_id(TRACK))
            .and_then(|r| r.ok())
        {
            Some(id) => Ok(Some(id)),
            None => {
                if !matches!(self.mode, Mode::Provider) {
                    if let Ok(mut marker) = repo.find_reference(TRACK) {
                        let _ = marker.delete();
                    }
                    // A valid tree object serves as the "branch absent" marker.
                    let marker_tree = repo
                        .treebuilder(None)?
                        .write()
                        .inspect_err(|e| trace_err("marker-tree", e))?;
                    repo.reference(EMPTY_MARK, marker_tree, true, "empty")
                        .inspect_err(|e| trace_err("marker-ref", e))?;
                    Ok(None)
                } else {
                    Err(invalid())
                }
            }
        }
    }

    pub fn fetch(&self, repo: &Repository, token: &str) -> Result<Value> {
        match self.fetch_inner(repo, &self.target.branch, token)? {
            Some(head) => {
                let _ = repo.find_reference(EMPTY_MARK).map(|mut r| r.delete());
                let commit = repo.find_commit(head)?;
                Ok(json!({
                    "head": head.to_string(),
                    "tree": commit.tree_id().to_string(),
                    "shallow": repo.is_shallow(),
                }))
            }
            None => Ok(json!({"empty": true})),
        }
    }

    /// Confirm-initialized bare repo only: stage a parentless commit when the
    /// designated branch currently has no commits. Refuses over any branch that
    /// already exists (checked again against the target before publishing).
    pub fn push(
        &self,
        repo: &Repository,
        token: &str,
        expected: Option<Oid>,
        batch: &str,
    ) -> Result<Value> {
        let initial = expected.is_none();
        if initial {
            if matches!(self.mode, Mode::Provider) || repo.find_reference(EMPTY_MARK).is_err() {
                return Err(invalid());
            }
        } else if repo.refname_to_id(TRACK)? != expected.unwrap() {
            return Ok(json!({"status":"stale"}));
        }
        let anchor = expected.unwrap_or_else(|| {
            repo.refname_to_id(EMPTY_MARK)
                .expect("marker checked above")
        });
        let pending = super::pending_ref(anchor, batch)?;
        let staged = repo.find_tree(repo.refname_to_id(&pending)?)?;
        let who = Signature::now("LifeLog", "sync@lifelog.invalid")?;
        let message = format!("LifeLog · 更新时间记录\n\nTimeFlow-Batch: {batch}\n");
        let parents: Vec<git2::Commit> = match expected {
            Some(head) => vec![repo.find_commit(head)?],
            None => vec![],
        };
        let parent_refs: Vec<&git2::Commit> = parents.iter().collect();
        let oid = repo.commit(None, &who, &who, &message, &staged, &parent_refs)?;
        repo.reference(OUTGOING, oid, true, "pending")?;
        let destination = format!("refs/heads/{}", self.target.branch);
        let local_repo = self.open_designated()?;
        // Re-check the live target for local repos (fast, offline).
        if let Some(dir_repo) = &local_repo {
            let current = branch_oid(dir_repo, &self.target.branch)?;
            let fresh = match (current, expected) {
                (Some(c), Some(e)) => c != e,
                (Some(_), None) => true,
                (None, Some(_)) => true,
                (None, None) => false,
            };
            if fresh {
                cleanup(repo, &pending);
                return Ok(json!({"status":"stale"}));
            }
        }
        // libgit2's local transport refuses pushing into non-bare targets
        // even before sending. Route those through a leased, hook-free system
        // git push when available; refuse cleanly (never touching worktrees).
        if let Some(dir_repo) = &local_repo {
            if !dir_repo.is_bare() {
                let status = match super::system_git::find_git() {
                    Some(git) => match super::system_git::publish_local(
                        &git,
                        repo.path(),
                        dir_repo,
                        &self.target.branch,
                        oid,
                        expected,
                    ) {
                        super::system_git::Outcome::Ok(_) => {
                            let _ = repo.reference(TRACK, oid, true, "confirmed");
                            let _ = repo.find_reference(EMPTY_MARK).map(|mut r| r.delete());
                            "ok"
                        }
                        super::system_git::Outcome::Stale => "stale",
                        super::system_git::Outcome::Rejected => "rejected",
                        super::system_git::Outcome::Unavailable => "unavailable",
                    },
                    None => return done_rejected(repo, &pending, oid, "git.nonBareUnsupported"),
                };
                cleanup(repo, &pending);
                return Ok(json!({"status":status,"oid":oid.to_string()}));
            }
        }
        let mut remote = self.connect(repo)?;
        let ack = Cell::new(false);
        let negotiated = Cell::new(false);
        let stale = Cell::new(false);
        let rejected = Cell::new(false);
        let result = {
            let mut cb = self.callbacks(token);
            cb.push_negotiation(|updates| {
                let ok = updates.len() == 1
                    && updates[0].dst() == oid
                    && match expected {
                        Some(e) => updates[0].src() == e,
                        None => updates[0].src().is_zero(),
                    };
                if !ok {
                    stale.set(true);
                    return Err(git2::Error::from_str("branch moved"));
                }
                negotiated.set(true);
                Ok(())
            });
            cb.push_update_reference(|name, reason| {
                if name == destination {
                    if reason.is_some() {
                        rejected.set(true);
                    } else {
                        ack.set(true);
                    }
                }
                Ok(())
            });
            let mut opts = PushOptions::new();
            opts.remote_callbacks(cb)
                .follow_redirects(RemoteRedirect::None);
            let spec = format!("{OUTGOING}:{destination}");
            remote.push(&[spec.as_str()], Some(&mut opts))
        };
        let confirmed_by_target = match (&local_repo, result.is_ok()) {
            (Some(dir_repo), true) => branch_oid(dir_repo, &self.target.branch)? == Some(oid),
            _ => false,
        };
        let status = if stale.get()
            || matches!(&result,Err(e) if e.code()==git2::ErrorCode::NotFastForward)
        {
            "stale"
        } else if rejected.get()
            || matches!(&result, Err(e) if e.code() == git2::ErrorCode::BareRepo)
        {
            "rejected"
        } else if (ack.get() && result.is_ok() && negotiated.get()) || confirmed_by_target {
            let _ = repo.reference(TRACK, oid, true, "confirmed");
            let _ = repo.find_reference(EMPTY_MARK).map(|mut r| r.delete());
            "ok"
        } else if negotiated.get() {
            "uncertain"
        } else {
            "unavailable"
        };
        cleanup(repo, &pending);
        Ok(json!({"status":status,"oid":oid.to_string()}))
    }

    /// Initialize an empty (or not-yet-created) chosen folder as a bare git
    /// repository only after the caller records explicit user confirmation.
    pub fn init_designated(root: &Path) -> Result<Value> {
        if root.exists() {
            if fs::read_dir(root)?.next().is_some() {
                return coded("git.targetNotEmpty");
            }
        } else {
            fs::create_dir_all(root)?;
        }
        let mut init = RepositoryInitOptions::new();
        init.bare(true)
            .external_template(false)
            .initial_head("main")?;
        let repo = Repository::init_opts(root, &init)?;
        if repo.path().canonicalize()? != root.canonicalize()? {
            return coded("git.unavailable");
        }
        Ok(json!({"initialized": true, "state": "empty-repo"}))
    }

    /// Classify a chosen folder without initializing or touching it.
    pub fn folder_state(root: &Path, branch: &str) -> Result<Value> {
        let exists = root.exists();
        if !exists || fs::read_dir(root)?.next().is_none() {
            return Ok(json!({
                "kind": "path", "state": "empty-dir", "hasBranch": false,
                "exists": exists, "sshSupported": HAS_SSH,
            }));
        }
        match super::guard_designated_open(root) {
            Err(e)
                if e.downcast_ref::<CodedError>()
                    .is_some_and(|c| c.0 == "git.notRepository") =>
            {
                Ok(json!({
                    "kind": "path", "state": "not-git", "hasBranch": false,
                    "exists": true, "sshSupported": HAS_SSH,
                }))
            }
            Err(e) => Err(e),
            Ok(dir_repo) => {
                let mut out = match branch_oid(&dir_repo, branch)? {
                    Some(oid) => summarize(&dir_repo, oid)?.json(),
                    None => json!({"format": Value::Null}),
                };
                let has = branch_oid(&dir_repo, branch)?.is_some();
                let state = if !has {
                    "empty-repo"
                } else if out["format"] == json!("timelog") {
                    "ours"
                } else if out["format"].is_string() {
                    "unsupported"
                } else {
                    "foreign"
                };
                out["kind"] = json!("path");
                out["state"] = json!(state);
                out["hasBranch"] = json!(has);
                out["exists"] = json!(true);
                out["isBare"] = json!(dir_repo.is_bare());
                out["sshSupported"] = json!(HAS_SSH);
                Ok(out)
            }
        }
    }
}

fn done_rejected(
    repo: &Repository,
    pending: &str,
    oid: Oid,
    detail: &'static str,
) -> Result<Value> {
    cleanup(repo, pending);
    Ok(json!({"status":"rejected","oid":oid.to_string(),"detail":detail}))
}

fn cleanup(repo: &Repository, pending: &str) {
    if let Ok(mut reference) = repo.find_reference(pending) {
        let _ = reference.delete();
    }
    if let Ok(mut reference) = repo.find_reference(OUTGOING) {
        let _ = reference.delete();
    }
}

enum RepositoryKind<'r> {
    Designated(&'r Repository),
    Cache(&'r Repository),
}
impl RepositoryKind<'_> {
    fn repository(&self) -> &Repository {
        match self {
            Self::Designated(r) | Self::Cache(r) => r,
        }
    }
}

fn kind_name(mode: Mode<'_>) -> &'static str {
    match mode {
        Mode::Provider => "provider",
        Mode::Path(_) => "path",
        Mode::Url(_) => "url",
    }
}

fn branch_oid(repo: &Repository, branch: &str) -> Result<Option<Oid>> {
    match repo.find_reference(&format!("refs/heads/{branch}")) {
        Ok(reference) => Ok(Some(reference.peel_to_commit()?.id())),
        Err(e) if e.code() == git2::ErrorCode::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub(crate) struct Summary {
    pub(crate) ours: bool,
    manifest_format: Option<String>,
    workspace_id: Option<String>,
    manifest: Option<String>,
    required_features: Vec<String>,
    head: Oid,
    tree: Oid,
    data_files: usize,
    has_preferences: bool,
    foreign_names: Vec<String>,
}
pub(crate) fn summary_repo(repo: &Repository, head: Oid) -> Result<Summary> {
    summarize(repo, head)
}
impl Summary {
    fn json(&self) -> Value {
        json!({
            "head": self.head.to_string(),
            "tree": self.tree.to_string(),
            "manifest": self.manifest,
            "format": self.manifest_format,
            "workspaceId": self.workspace_id,
            "requiredFeatures": self.required_features,
            "dataFiles": self.data_files,
            "hasPreferences": self.has_preferences,
            "foreignPaths": self.foreign_names,
        })
    }
}

fn summarize(repo: &Repository, head: Oid) -> Result<Summary> {
    let commit = repo.find_commit(head)?;
    let tree = commit.tree()?;
    let read_text = |path: &str| -> Result<Option<String>> {
        let Ok(entry) = tree.get_path(Path::new(path)) else {
            return Ok(None);
        };
        if entry.kind() != Some(git2::ObjectType::Blob) {
            return Ok(None);
        }
        let (size, _) = repo.odb()?.read_header(entry.id())?;
        if size > MAX_MANIFEST {
            return Ok(None);
        }
        let blob = repo.find_blob(entry.id())?;
        Ok(std::str::from_utf8(blob.content()).ok().map(str::to_owned))
    };
    let manifest = read_text("manifest.json")?;
    let parsed = manifest
        .as_deref()
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok());
    let manifest_format = parsed
        .as_ref()
        .and_then(|v| v.get("format"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let workspace_id = parsed
        .as_ref()
        .and_then(|v| v.get("workspaceId"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let required_features = parsed
        .as_ref()
        .and_then(|v| v.get("requiredFeatures"))
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .take(64)
                .collect()
        })
        .unwrap_or_default();
    let has_preferences = read_text("preferences.json")?.is_some();
    let mut data_files = 0usize;
    let mut foreign_names = Vec::new();
    // Names only, depth-capped: never read foreign blobs or untracked files.
    tree.walk(git2::TreeWalkMode::PreOrder, |dir, entry| {
        let name = entry.name().unwrap_or_default();
        let path = if dir.is_empty() {
            name.to_string()
        } else {
            format!("{dir}{name}")
        };
        if super::allowed(path.as_str(), true)
            && !matches!(path.as_str(), "manifest.json" | "preferences.json")
        {
            data_files += 1;
        } else if !matches!(path.as_str(), "manifest.json" | "preferences.json")
            && foreign_names.len() < 8
        {
            foreign_names.push(if dir.is_empty() {
                name.to_string()
            } else {
                dir.to_string()
            });
        }
        git2::TreeWalkResult::Ok
    })?;
    foreign_names.sort();
    foreign_names.dedup();
    let ours = manifest_format.as_deref() == Some("timelog");
    Ok(Summary {
        ours,
        manifest_format,
        workspace_id,
        manifest,
        required_features,
        head,
        tree: tree.id(),
        data_files,
        has_preferences,
        foreign_names: foreign_names.into_iter().take(8).collect(),
    })
}
