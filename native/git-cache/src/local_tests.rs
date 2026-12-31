//! Local-path and desktop custom-URL endpoint tests (all under temp dirs).
use super::*;
use git2::{build::TreeUpdateBuilder, FileMode, Repository, Signature};
use serde_json::{json, Value};

const MANIFEST: &str = r#"{"format":"timelog","schemaVersion":1,"workspaceId":"ws-1","requiredFeatures":["entries-v1","taxonomy-v1","entry-days-v1"]}"#;
const DAY: &str = "entries/2026/05/03.json";

fn run_ok(cache: &Path, target: Value, command: Value) -> Value {
    let op = command["op"].to_string();
    execute(cache, json!({"target": target, "command": command}), None)
        .unwrap_or_else(|e| panic!("{e} during {op}"))
}
fn run_err(cache: &Path, target: Value, command: Value) -> &'static str {
    execute(cache, json!({"target": target, "command": command}), None).unwrap_err()
}
fn local_target(dir: &Path, branch: &str) -> Value {
    json!({"kind":"path","path":dir.to_str().unwrap(),"branch":branch})
}
fn push_batch(
    cache: &Path,
    target: Value,
    head: Option<&str>,
    batch: &str,
    changes: Vec<Value>,
) -> Value {
    let init = head.is_none();
    let head_field = head.unwrap_or("");
    for (i, part) in changes.chunks(2).enumerate() {
        run_ok(
            cache,
            target.clone(),
            json!({"op":"stage","head":head_field,"batch":batch,"first":i==0,"changes":part,"init":init}),
        );
    }
    run_ok(
        cache,
        target,
        json!({"op":"push","head":head_field,"batch":batch,"init":init}),
    )
}
/// Append a synthetic commit built by updating the parent's tree in place (no
/// index/check-out work). `None` removes a path (only LifeLog-shaped trees are
/// expected in these fixtures, so removal of user files is only tested to prove
/// staging refuses it).
fn seed_commit(
    repo: &Repository,
    parent: Option<Oid>,
    branch: &str,
    upserts: &[(&str, &str)],
    removes: &[&str],
) -> Oid {
    let prior_commit = parent.map(|p| repo.find_commit(p).unwrap());
    let prior = match &prior_commit {
        Some(c) => c.tree().unwrap(),
        None => {
            let empty = repo.treebuilder(None).unwrap().write().unwrap();
            repo.find_tree(empty).unwrap()
        }
    };
    let mut builder = TreeUpdateBuilder::new();
    for (path, body) in upserts {
        let id = repo.blob(body.as_bytes()).unwrap();
        builder.upsert(*path, id, FileMode::Blob).unwrap();
    }
    for path in removes {
        builder.remove(path).unwrap();
    }
    let tree = builder.create_updated(repo, &prior).unwrap();
    let tree = repo.find_tree(tree).unwrap();
    let who = Signature::now("User", "u@example.invalid").unwrap();
    let parents: Vec<&git2::Commit<'_>> = prior_commit.iter().collect();
    repo.commit(
        Some(&format!("refs/heads/{branch}")),
        &who,
        &who,
        "seed",
        &tree,
        &parents,
    )
    .unwrap()
}
fn read_tree_path(repo: &Repository, branch: &str, path: &str) -> Option<String> {
    let commit = repo
        .find_reference(&format!("refs/heads/{branch}"))
        .ok()?
        .peel_to_commit()
        .ok()?;
    let tree = commit.tree().ok()?;
    let entry = tree.get_path(Path::new(path)).ok()?;
    let blob = repo.find_blob(entry.id()).ok()?;
    Some(String::from_utf8(blob.content().to_vec()).unwrap())
}
fn tip(repo: &Repository, branch: &str) -> Oid {
    repo.find_reference(&format!("refs/heads/{branch}"))
        .unwrap()
        .peel_to_commit()
        .unwrap()
        .id()
}

#[test]
fn local_bare_roundtrip_confirm_init_and_concurrent_stale() {
    let cache = tempfile::tempdir().unwrap();
    let holder = tempfile::tempdir().unwrap();
    let folder = holder.path().join("data-repo");
    let target = local_target(&folder, "main");
    assert_eq!(
        run_ok(cache.path(), target.clone(), json!({"op":"inspect"}))["state"],
        "empty-dir"
    );
    assert_eq!(
        run_err(
            cache.path(),
            target.clone(),
            json!({"op":"initTarget","confirmedEmpty":false})
        ),
        "git.confirmationRequired"
    );
    assert_eq!(
        run_ok(
            cache.path(),
            target.clone(),
            json!({"op":"initTarget","confirmedEmpty":true})
        )["state"],
        "empty-repo"
    );
    assert_eq!(
        fs::read_dir(holder.path()).unwrap().count(),
        1,
        "nothing created beside the chosen folder"
    );

    assert_eq!(
        run_ok(cache.path(), target.clone(), json!({"op":"fetch"}))["empty"],
        true
    );
    let first = push_batch(
        cache.path(),
        target.clone(),
        None,
        "b1",
        vec![
            json!({"path":"manifest.json","content":MANIFEST}),
            json!({"path":"preferences.json","content":"{\"theme\":\"auto\"}"}),
            json!({"path":DAY,"content":"[{\"id\":\"e1\"}]"}),
        ],
    );
    assert_eq!(first["status"], "ok", "{first}");
    let info = run_ok(cache.path(), target.clone(), json!({"op":"inspect"}));
    assert_eq!(info["state"], "ours");
    assert_eq!(info["format"], "timelog");
    assert_eq!(info["workspaceId"], "ws-1");
    assert_eq!(info["dataFiles"], 1);
    assert_eq!(info["hasPreferences"], true);
    assert_eq!(info["head"], first["oid"]);
    let bare = Repository::open(&folder).unwrap();

    // Regular update (multi-batch stage + push) after fetch.
    let head1 = run_ok(cache.path(), target.clone(), json!({"op":"fetch"}))["head"]
        .as_str()
        .unwrap()
        .to_owned();
    let second = push_batch(
        cache.path(),
        target.clone(),
        Some(&head1),
        "b2",
        vec![
            json!({"path":DAY,"content":"[{\"id\":\"e1\"},{\"id\":\"e2\"}]"}),
            json!({"path":"entries/2026/05/04.json","content":"[]"}),
            json!({"path":"categories/c-00000001.json","content":"{\"id\":\"c-00000001\"}"}),
        ],
    );
    assert_eq!(second["status"], "ok", "{second}");
    assert_eq!(
        read_tree_path(&bare, "main", DAY).as_deref(),
        Some("[{\"id\":\"e1\"},{\"id\":\"e2\"}]")
    );

    // Fetch head, stage our batch against it, then another writer advances the
    // branch first -> push must report stale instead of clobbering their work.
    let head2 = run_ok(cache.path(), target.clone(), json!({"op":"fetch"}))["head"]
        .as_str()
        .unwrap()
        .to_owned();
    run_ok(
        cache.path(),
        target.clone(),
        json!({"op":"stage","head":head2,"batch":"b3","first":true,"changes":[{"path":"entries/2026/05/06.json","content":"[\"mine\"]"}]}),
    );
    seed_commit(
        &bare,
        Some(tip(&bare, "main")),
        "main",
        &[("categories/c-00000002.json", "{}")],
        &[],
    );
    let other_tip = tip(&bare, "main");
    let pushed = run_ok(
        cache.path(),
        target.clone(),
        json!({"op":"push","head":head2,"batch":"b3"}),
    );
    assert_eq!(pushed["status"], "stale", "{pushed}");
    assert_eq!(tip(&bare, "main"), other_tip, "foreign tip untouched");
    assert!(read_tree_path(&bare, "main", "manifest.json").is_some());
}

#[test]
fn foreign_and_untracked_files_survive_and_never_enter_staging() {
    let cache = tempfile::tempdir().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("work");
    let repo = Repository::init(&root).unwrap();
    let base = seed_commit(
        &repo,
        None,
        "main",
        &[
            ("manifest.json", MANIFEST),
            ("preferences.json", "{}"),
            ("docs/user-plan.md", "KEEP ME"),
            ("docs/nested/todo.md", "T"),
            (DAY, "[]"),
        ],
        &[],
    );
    seed_commit(&repo, Some(base), "main", &[("random.bin", "BYTES")], &[]);
    repo.set_head("refs/heads/main").ok();
    let parent_commit = repo.find_commit(tip(&repo, "main")).unwrap();
    repo.branch("sync", &parent_commit, false).unwrap();
    fs::create_dir_all(root.join("docs")).unwrap();
    fs::write(root.join("notes.txt"), "scratch").unwrap();
    fs::write(root.join("docs/user-plan.md"), "DIRTY").unwrap();
    let before_docs = fs::read_to_string(root.join("docs/user-plan.md")).unwrap();

    let target = local_target(&root, "sync");
    let info_before = run_ok(cache.path(), target.clone(), json!({"op":"inspect"}));
    assert_eq!(info_before["isBare"], json!(false));
    // Plant hooks that would create marker files if ever executed during our push.
    let hooks_dir = root.join(".git/hooks");
    fs::create_dir_all(&hooks_dir).unwrap();
    for hook in [
        "pre-receive",
        "post-receive",
        "pre-push",
        "update",
        "post-update",
    ] {
        let path = hooks_dir.join(hook);
        let marker = dir.path().join(format!("ran-{hook}"));
        fs::write(
            &path,
            format!(
                "#!/bin/sh\necho ran >> \"{}\"\ncat >/dev/null 2>&1 || true\n",
                marker.display()
            ),
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
    let head = run_ok(cache.path(), target.clone(), json!({"op":"fetch"}))["head"]
        .as_str()
        .unwrap()
        .to_owned();
    let info = run_ok(cache.path(), target.clone(), json!({"op":"inspect"}));
    assert_eq!(info["state"], "ours", "{info}");
    assert!(info["foreignPaths"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v.as_str() == Some("docs/")));

    // Attempting to stage or remove a non-data path fails the whole batch.
    for change in [
        json!({"path":"docs/user-plan.md","content":null}),
        json!({"path":"docs/user-plan.md","content":"overwritten"}),
        json!({"path":"random.bin","content":null}),
    ] {
        assert_eq!(
            run_err(
                cache.path(),
                target.clone(),
                json!({"op":"stage","head":head,"batch":"bad","first":true,"changes":[change]})
            ),
            "git.unavailable"
        );
    }
    let pushed = push_batch(
        cache.path(),
        target.clone(),
        Some(&head),
        "b1",
        vec![json!({"path":"entries/2026/05/04.json","content":"[{\"id\":\"x\"}]"})],
    );
    assert_eq!(pushed["status"], "ok", "{pushed}");
    for hook in [
        "pre-receive",
        "post-receive",
        "pre-push",
        "update",
        "post-update",
    ] {
        assert!(
            !dir.path().join(format!("ran-{hook}")).exists(),
            "hook {hook} must never run during push"
        );
    }
    // Tracked user files persist verbatim across our commit on sync branch.
    assert_eq!(
        read_tree_path(&repo, "sync", "docs/user-plan.md").as_deref(),
        Some("KEEP ME")
    );
    assert_eq!(
        read_tree_path(&repo, "sync", "docs/nested/todo.md").as_deref(),
        Some("T")
    );
    assert_eq!(
        read_tree_path(&repo, "sync", "random.bin").as_deref(),
        Some("BYTES")
    );
    // Working tree / untracked files were never opened or touched.
    assert_eq!(before_docs, "DIRTY");
    assert_eq!(
        fs::read_to_string(root.join("docs/user-plan.md")).unwrap(),
        "DIRTY"
    );
    assert_eq!(
        fs::read_to_string(root.join("notes.txt")).unwrap(),
        "scratch"
    );
    assert_eq!(
        repo.statuses(None)
            .unwrap()
            .iter()
            .filter(|s| s.path().ok() == Some("notes.txt"))
            .count(),
        1
    );

    // Checked-out branch: our commit never rewrites files on disk even when
    // libgit2 refuses updating a checked-out branch.
    let main_before = tip(&repo, "main");
    let to_main = local_target(&root, "main");
    let head_main = run_ok(cache.path(), to_main.clone(), json!({"op":"fetch"}))["head"]
        .as_str()
        .unwrap()
        .to_owned();
    let rejected = push_batch(
        cache.path(),
        to_main,
        Some(&head_main),
        "b2",
        vec![json!({"path":"entries/2026/05/05.json","content":"[]"})],
    );
    assert_ne!(rejected["status"], "ok", "{rejected}");
    assert_eq!(tip(&repo, "main"), main_before);
    assert_eq!(
        fs::read_to_string(root.join("docs/user-plan.md")).unwrap(),
        "DIRTY"
    );

    // `.git` pointer files (linked worktrees) and symlinked targets are refused.
    let linked = dir.path().join("linked");
    fs::create_dir(&linked).unwrap();
    fs::write(
        linked.join(".git"),
        format!("gitdir: {}", root.join(".git").display()),
    )
    .unwrap();
    assert!(execute(
        cache.path(),
        json!({"target":local_target(&linked,"main"),"command":{"op":"fetch"}}),
        None
    )
    .is_err());
    #[cfg(unix)]
    {
        let link = dir.path().join("sym");
        std::os::unix::fs::symlink(&root, &link).unwrap();
        assert!(execute(
            cache.path(),
            json!({"target":local_target(&link,"main"),"command":{"op":"fetch"}}),
            None
        )
        .is_err());
        // Chosen folder reached through a user-created symlinked parent.
        let parent_link = dir.path().join("outer-link");
        std::os::unix::fs::symlink(dir.path(), &parent_link).unwrap();
        assert!(execute(
            cache.path(),
            json!({"target":local_target(&parent_link.join("work"),"main"),"command":{"op":"fetch"}}),
            None
        )
        .is_err());
    }
}

#[test]
fn non_empty_foreign_and_validation_guards() {
    let cache = tempfile::tempdir().unwrap();
    let holder = tempfile::tempdir().unwrap();
    let plain = holder.path().join("plain");
    fs::create_dir(&plain).unwrap();
    fs::write(plain.join("diary.txt"), "mine").unwrap();
    let t = local_target(&plain, "main");
    assert_eq!(
        run_ok(cache.path(), t.clone(), json!({"op":"inspect"}))["state"],
        "not-git"
    );
    assert_eq!(
        run_err(
            cache.path(),
            t.clone(),
            json!({"op":"initTarget","confirmedEmpty":true})
        ),
        "git.targetNotEmpty"
    );
    assert_eq!(fs::read_to_string(plain.join("diary.txt")).unwrap(), "mine");
    assert_eq!(fs::read_dir(&plain).unwrap().count(), 1);

    // A git repo holding someone else's project (no LifeLog manifest).
    let foreign = holder.path().join("foreign.git");
    let frepo = Repository::init_bare(&foreign).unwrap();
    seed_commit(&frepo, None, "main", &[("README.md", "hi")], &[]);
    let ft = local_target(&foreign, "main");
    let finfo = run_ok(cache.path(), ft.clone(), json!({"op":"inspect"}));
    assert_eq!(finfo["state"], "foreign");
    assert_eq!(finfo["manifest"], Value::Null);
    assert_eq!(
        run_err(
            cache.path(),
            ft.clone(),
            json!({"op":"initTarget","confirmedEmpty":true})
        ),
        "git.targetNotEmpty"
    );
    let head = run_ok(cache.path(), ft.clone(), json!({"op":"fetch"}))["head"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        run_err(
            cache.path(),
            ft.clone(),
            json!({"op":"push","head":head,"batch":"x"})
        ),
        "git.foreignRepository"
    );
    assert_eq!(
        read_tree_path(&frepo, "main", "README.md").as_deref(),
        Some("hi")
    );

    // Present manifest with an unknown format is "unsupported" and not writable.
    let odd = holder.path().join("odd.git");
    let orepo = Repository::init_bare(&odd).unwrap();
    seed_commit(
        &orepo,
        None,
        "main",
        &[("manifest.json", "{\"format\":\"other\"}")],
        &[],
    );
    let odd_t = local_target(&odd, "main");
    assert_eq!(
        run_ok(cache.path(), odd_t.clone(), json!({"op":"inspect"}))["state"],
        "unsupported"
    );
    let odd_head = run_ok(cache.path(), odd_t.clone(), json!({"op":"fetch"}))["head"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        run_err(
            cache.path(),
            odd_t,
            json!({"op":"push","head":odd_head,"batch":"x"})
        ),
        "git.foreignRepository"
    );

    // Explicit init refuses over an already-populated branch (even ours).
    let ours = holder.path().join("ours.git");
    let ours_repo = Repository::init_bare(&ours).unwrap();
    seed_commit(
        &ours_repo,
        None,
        "main",
        &[("manifest.json", MANIFEST)],
        &[],
    );
    let ot = local_target(&ours, "main");
    let _ = run_ok(cache.path(), ot.clone(), json!({"op":"fetch"}));
    assert_eq!(
        run_err(
            cache.path(),
            ot.clone(),
            json!({"op":"stage","head":"","batch":"i","first":true,"changes":[{"path":DAY,"content":"[]"}],"init":true})
        ),
        "git.branchExists"
    );

    let bad_fetch = |target: Value| {
        execute(
            cache.path(),
            json!({"target":target,"command":{"op":"fetch"}}),
            None,
        )
        .is_err()
    };
    let local_ok_path = holder.path().join("r.git");
    let local = local_ok_path.to_str().unwrap();
    let https_with_userinfo = ["https", "://", "u", ":", "p", "@example.invalid/o/r.git"].concat();
    let ssh_with_userinfo = ["ssh", "://", "git", ":", "x", "@example.invalid/o/r.git"].concat();
    for bad in [
        json!({"kind":"path","path":"relative/repo","branch":"main"}),
        json!({"kind":"path","path":"/","branch":"main"}),
        json!({"kind":"path","path":"/tmp/x\u{7}y","branch":"main"}),
        json!({"kind":"path","path":local,"branch":"bad branch"}),
        json!({"kind":"path","path":local,"branch":"main","url":"https://h/a"}),
        json!({"kind":"path","path":local,"branch":"main","provider":"github","owner":"o","repo":"r"}),
        json!({"kind":"url","url":"http://example.invalid/o/r.git","branch":"main"}),
        json!({"kind":"url","url":(https_with_userinfo.as_str()),"branch":"main"}),
        json!({"kind":"url","url":"https://github.com/o/r.git","branch":"main"}),
        json!({"kind":"url","url":"https://gitee.com/o/r.git","branch":"main"}),
        json!({"kind":"url","url":"file:///tmp/r.git","branch":"main"}),
        json!({"kind":"url","url":(ssh_with_userinfo.as_str()),"branch":"main"}),
        json!({"kind":"url","url":"git://example.invalid/o/r.git","branch":"main"}),
        json!({"kind":"path","path":local,"branch":"main","extra":1}),
        json!({"provider":"github","owner":"o","repo":"r","branch":"main","path":"/tmp/x"}),
        json!({"provider":"github","owner":"o","repo":"r","branch":"main","kind":"url","url":"ssh://git@h/r.git"}),
    ] {
        assert!(bad_fetch(bad.clone()), "expected refusal: {bad}");
    }
    assert_eq!(
        validate_git_url("git@example.invalid:team/data.git").unwrap(),
        "ssh://git@example.invalid/team/data.git"
    );
    assert!(validate_git_url("ssh://git@example.invalid:2222/team/data.git").is_ok());
    assert!(validate_git_url("https://git.example.invalid/team/data.git").is_ok());
    // Provider mode rejects explicit initialization.
    let provider_ep = Target {
        provider: "github".into(),
        owner: "o".into(),
        repo: "r".into(),
        branch: "main".into(),
        ..Target::default()
    };
    assert!(matches!(
        provider_ep.validate(),
        Ok(Validated::Provider { .. })
    ));
}

#[test]
fn local_file_url_shapes_and_special_chars_folder_roundtrip() {
    use crate::transport::local_file_url;
    assert_eq!(
        local_file_url("/tmp/repo.git").as_deref(),
        Some("file:///tmp/repo.git")
    );
    assert_eq!(
        local_file_url("D:/a/repo.git").as_deref(),
        Some("file:///D:/a/repo.git")
    );
    assert_eq!(
        local_file_url("//server/share/r.git").as_deref(),
        Some("file://server/share/r.git")
    );
    for bad in [
        "relative/r.git",
        "",
        "D:relative",
        "/tmp/a?b",
        "/tmp/a#b",
        "/tmp/a%20b",
        "//onlyhost",
    ] {
        assert!(local_file_url(bad).is_none(), "{bad}");
    }
    // Spaces and Unicode folder names round-trip fetch/push through file:// URLs.
    let tmp = tempfile::tempdir().unwrap();
    let repo_dir = tmp.path().join("带 空格 repo.git");
    let cache = tempfile::tempdir().unwrap();
    let target = local_target(&repo_dir, "main");
    assert_eq!(
        run_ok(cache.path(), target.clone(), json!({"op":"inspect"}))["state"],
        "empty-dir"
    );
    run_ok(
        cache.path(),
        target.clone(),
        json!({"op":"initTarget","confirmedEmpty":true}),
    );
    assert_eq!(
        run_ok(cache.path(), target.clone(), json!({"op":"fetch"}))["empty"],
        true
    );
    let pushed = push_batch(
        cache.path(),
        target.clone(),
        None,
        "b1",
        vec![
            json!({"path":"manifest.json","content":MANIFEST}),
            json!({"path":"preferences.json","content":"{\"theme\":\"auto\"}"}),
        ],
    );
    assert_eq!(pushed["status"], "ok");
    let tip = run_ok(cache.path(), target, json!({"op":"fetch"}));
    assert!(tip["head"].is_string());
}

#[test]
fn system_git_bare_repo_inspect_fetch_init_push_fetch_roundtrip() {
    // Mirrors smoke-cli: a bare repo created by system git (possibly no
    // commits and default HEAD), then inspect -> fetch -> init push -> fetch.
    if std::process::Command::new("git")
        .arg("--version")
        .output()
        .is_err()
    {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let repo_dir = tmp.path().join("bare.git");
    assert!(std::process::Command::new("git")
        .args(["init", "--bare", repo_dir.to_str().unwrap()])
        .output()
        .unwrap()
        .status
        .success());
    let cache_parent = tmp.path().join("中文 path A").join(".timeflow-local/cache");
    let cache = cache_parent.join("lifelog-git");
    let target = local_target(&repo_dir, "main");
    let st = run_ok(&cache, target.clone(), json!({"op":"inspect"}));
    assert_eq!(st["state"], "empty-repo");
    let fetched = run_ok(&cache, target.clone(), json!({"op":"fetch"}));
    assert_eq!(fetched["empty"], true);
    let pushed = push_batch(
        &cache,
        target.clone(),
        None,
        "b1",
        vec![
            json!({"path":"manifest.json","content":MANIFEST}),
            json!({"path":"preferences.json","content":"{\"theme\":\"auto\"}"}),
        ],
    );
    assert_eq!(pushed["status"], "ok");
    let tip = run_ok(&cache, target, json!({"op":"fetch"}));
    assert!(tip["head"].is_string());
}
