//! Leased publish into a local non-bare repository via the user's system git.
//!
//! libgit2's local transport refuses pushing into non-bare repositories, while
//! invoking `git receive-pack` (via push) runs target-side hooks even with
//! forwarded `-c core.hooksPath` settings (verified in local repro). Instead:
//!  1. import objects into the target's own `.git` with `git fetch` from our
//!     private bare cache (writes only object storage and a scratch ref; the
//!     working tree and user branches are never checked out or moved), and
//!
//! 2. move `refs/heads/<branch>` with an atomic compare-and-swap
//!     `git update-ref <ref> <new> <expected-old|zero>` — refusing checked-out
//!     branches (never rewrites files on disk).
//! No receive-pack runs, no shell interpolation is used, tokens are never
//! placed in argv/env (local file transport only), and hooks are additionally
//! pointed at an empty directory in our cache.

use git2::{Oid, Repository};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const SCRATCH: &str = "refs/lifelog/incoming";
const SOURCE: &str = "refs/heads/lifelog-pending";
const ZERO: &str = "0000000000000000000000000000000000000000";

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Outcome {
    Ok(Oid),
    Stale,
    Rejected,
    Unavailable,
}

pub(super) fn find_git() -> Option<PathBuf> {
    let paths = env::var_os("PATH")?;
    for dir in env::split_paths(&paths) {
        for name in ["git", "git.exe"] {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn branch_ref(branch: &str) -> String {
    format!("refs/heads/{branch}")
}

fn run_git(git: &Path, gitdir: &Path, hooks: &Path, args: &[&str]) -> Option<std::process::Output> {
    Command::new(git)
        .arg("--git-dir")
        .arg(gitdir)
        .arg("-c")
        .arg(format!("core.hooksPath={}", hooks.display()))
        .arg("-c")
        .arg("protocol.file.allow=always")
        .arg("-c")
        .arg("core.fsmonitor=false")
        .arg("-c")
        .arg("submodule.recurse=false")
        .arg("-c")
        .arg("gc.auto=0")
        .arg("-c")
        .arg("fetch.fsckObjects=true")
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .output()
        .ok()
}

fn current_ref(git: &Path, gitdir: &Path, hooks: &Path, refname: &str) -> Option<Option<Oid>> {
    let out = run_git(
        git,
        gitdir,
        hooks,
        &["rev-parse", "--verify", "--quiet", refname],
    )?;
    if !out.status.success() {
        return Some(None);
    }
    let text = String::from_utf8(out.stdout).ok()?;
    let id = text.trim();
    if id.len() == 40 && id.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(Oid::from_str(id).ok())
    } else {
        None
    }
}

fn checked_out_ref(repo: &Repository, branch: &str) -> bool {
    let wanted = branch_ref(branch);
    match repo.head() {
        Ok(head) => head.is_branch() && head.name().ok() == Some(wanted.as_str()),
        Err(_) => {
            repo.find_reference("HEAD")
                .ok()
                .and_then(|r| r.symbolic_target().ok().flatten().map(str::to_owned))
                == Some(wanted)
        }
    }
}

/// Publish a locally committed oid (referenced by SOURCE inside `cache_repo`)
/// into a non-bare `designated` repo under compare-and-swap against `expected`
/// (None requires the branch not to exist yet). Never updates a checked-out
/// branch or any working-tree file.
pub(super) fn publish_local(
    git: &Path,
    cache_repo: &Path,
    designated: &Repository,
    branch: &str,
    oid: Oid,
    expected: Option<Oid>,
) -> Outcome {
    let hooks = match cache_repo
        .parent()
        .map(|p| p.join("empty-hooks"))
        .ok_or(())
        .and_then(|h| fs::create_dir_all(&h).map(|_| h).map_err(|_| ()))
    {
        Ok(h) => h,
        Err(_) => return Outcome::Unavailable,
    };
    let gitdir = designated.path();
    let refname = branch_ref(branch);
    let matches_expected = |now: Option<Oid>| -> Option<bool> {
        Some(match (now, expected) {
            (Some(c), Some(e)) => c == e,
            (None, None) => true,
            _ => false,
        })
    };
    // Pre-check before object import; the swap below is the atomic authority.
    let now = match current_ref(git, gitdir, &hooks, &refname) {
        Some(now) => now,
        None => return Outcome::Unavailable,
    };
    match matches_expected(now) {
        Some(true) => {}
        Some(false) => return Outcome::Stale,
        None => return Outcome::Unavailable,
    }
    if checked_out_ref(designated, branch) {
        return Outcome::Rejected;
    }
    let cache_str = match cache_repo.to_str() {
        Some(s) => s.to_owned(),
        None => return Outcome::Unavailable,
    };
    let refspec = format!("+{SOURCE}:{SCRATCH}");
    let fetched = run_git(
        git,
        gitdir,
        &hooks,
        &[
            "fetch",
            "--no-tags",
            "--no-recurse-submodules",
            "--no-write-fetch-head",
            "--no-auto-maintenance",
            "--no-show-forced-updates",
            "--force",
            "--",
            &cache_str,
            &refspec,
        ],
    );
    let imported = fetched.is_some_and(|o| o.status.success());
    // Re-read right before the swap (the update-ref compare-and-swap below is
    // the atomic authority against concurrent writers).
    let moved_before_swap = imported
        && match current_ref(git, gitdir, &hooks, &refname) {
            Some(now) => matches_expected(now) != Some(true),
            None => true,
        };
    // Re-read HEAD (via fresh repo state) right before the swap.
    let expected_raw = expected
        .map(|e| e.to_string())
        .unwrap_or_else(|| ZERO.to_owned());
    let oid_str = oid.to_string();
    let outcome = if !imported {
        Outcome::Unavailable
    } else if checked_out_ref(designated, branch) {
        Outcome::Rejected
    } else if moved_before_swap {
        Outcome::Stale
    } else {
        let swapped = run_git(
            git,
            gitdir,
            &hooks,
            &["update-ref", &refname, &oid_str, &expected_raw],
        );
        match swapped {
            Some(o) if o.status.success() => Outcome::Ok(oid),
            _ => match current_ref(git, gitdir, &hooks, &refname) {
                Some(Some(now)) if now == oid => Outcome::Ok(oid),
                Some(now) if matches_expected(now) == Some(false) => Outcome::Stale,
                _ => Outcome::Rejected,
            },
        }
    };
    // Remove our scratch ref only while it still points at this oid.
    let _ = run_git(
        git,
        gitdir,
        &hooks,
        &["update-ref", "-d", SCRATCH, &oid_str],
    );
    // Never claim success unless the branch now reads back as our commit.
    if outcome == Outcome::Ok(oid) && current_ref(git, gitdir, &hooks, &refname) != Some(Some(oid))
    {
        return Outcome::Unavailable;
    }
    outcome
}
