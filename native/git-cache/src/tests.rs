use super::*;
#[test]
fn boundaries() {
    let old = "entries/2026/01/entry-0001.json";
    assert!(legacy_removal(old, true, true));
    assert!(!legacy_removal(old, true, false));
    assert!(!legacy_removal(old, false, true));
    assert!(!legacy_removal(
        "entries/2026/13/entry-0001.json",
        true,
        true
    ));
    assert!(!legacy_removal(
        "entries/2026/01/../entry-0001.json",
        true,
        true
    ));
    assert!(allowed("entries/2026/01/01.json", true));
    assert!(allowed("entries/2024/02/29.json", false));
    for path in [
        "entries/2026/01/entry-0001.json",
        "entries/2026/13/01.json",
        "entries/2026/02/29.json",
        "entries/2026/04/31.json",
        "entries/2026/04/00.json",
    ] {
        assert!(!allowed(path, false));
        assert!(!allowed(path, true));
    }
    assert!(!allowed("entries/2026/01/../../a.json", false));
    assert!(!allowed(".git/config", false));
    assert!(!allowed("manifest.json", true));
    assert!(!allowed(".timeflow-local/state.json", false));
    assert!(pending_ref(Oid::from_str(&"a".repeat(40)).unwrap(), "batch-1").is_ok());
}

#[test]
fn no_config_paths_or_tokens_from_the_caller() {
    let root = tempfile::tempdir().unwrap();
    for (owner, repo, branch) in [
        ("../a", "repo", "main"),
        ("a", "x.git?query", "main"),
        ("a", ".", "main"),
        ("a", "x", "main:other"),
        ("a", "x", "a/../b"),
        ("a", "x", "bad\0name"),
    ] {
        let value = json!({"target":{"provider":"github","owner":owner,"repo":repo,"branch":branch},"command":{"op":"fetch","token":"placeholder"}});
        assert_eq!(execute(root.path(), value, None), Err("git.unavailable"));
    }
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
}
#[test]
fn clearing_never_follows_links_or_removes_adjacent_files() {
    let root = tempfile::tempdir().unwrap();
    let cache = root.path().join(format!("{}.git", "a".repeat(64)));
    fs::create_dir_all(&cache).unwrap();
    fs::write(cache.join("index"), b"synthetic").unwrap();
    fs::write(root.path().join("workspace"), b"local").unwrap();
    assert_eq!(caches(root.path(), false).unwrap(), 9);
    assert_eq!(caches(root.path(), true).unwrap(), 0);
    assert_eq!(fs::read(root.path().join("workspace")).unwrap(), b"local");
}

#[test]
fn shallow_commit_reports_stored_parents_without_fetching_them() {
    let root = tempfile::tempdir().unwrap();
    let target = Target {
        provider: "github".into(),
        owner: "example".into(),
        repo: "synthetic".into(),
        branch: "main".into(),
        ..Target::default()
    };
    let endpoint = target.endpoint().unwrap();
    let path = location(root.path(), &endpoint);
    let first = "1".repeat(40);
    let second = "2".repeat(40);
    let author = "Test <test@example.invalid> 1700000000 +0000";
    let make_commit = |parents: &str| {
        let repo = Repository::init_bare(&path).unwrap();
        let tree = repo.treebuilder(None).unwrap().write().unwrap();
        let raw = format!(
            "tree {tree}\n{parents}author {author}\ncommitter {author}\n\nparent {first}\n"
        );
        let id = repo
            .odb()
            .unwrap()
            .write(ObjectType::Commit, raw.as_bytes())
            .unwrap();
        fs::write(path.join("shallow"), format!("{id}\n")).unwrap();
        run(
            root.path(),
            &endpoint,
            Operation::Commit {
                oid: id.to_string(),
            },
        )
        .unwrap()
    };
    assert_eq!(make_commit("")["parents"], json!([]));
    let merge = make_commit(&format!("parent {first}\nparent {second}\n"));
    assert_eq!(merge["parents"], json!([{"sha":first},{"sha":second}]));
    let repo = Repository::open(path).unwrap();
    assert!(repo.is_shallow());
    for id in [&first, &second] {
        assert!(repo.find_commit(oid(id).unwrap()).is_err());
    }
}

// Opt-in loopback harness for scripts/verify-native-git.mjs. No local endpoint
// override or stdin command interpreter is compiled into the application.
#[test]
#[ignore]
fn bridge() {
    use std::io::{BufRead, Write};
    let port = std::env::var("LIFELOG_TEST_HTTP_PORT")
        .unwrap()
        .parse::<u16>()
        .unwrap();
    let root = tempfile::tempdir().unwrap();
    let _lock = SERIAL.lock().unwrap();
    trust::initialize(root.path(), None).unwrap();
    for line in std::io::stdin().lock().lines() {
        let message: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let result = (|| -> Result<Value> {
            let request: Request = serde_json::from_value(message)?;
            match request.command {
                Operation::Clear => return caches(root.path(), true),
                Operation::Size => return caches(root.path(), false),
                _ => {}
            }
            let target = request.target.unwrap();
            let mut endpoint = target.endpoint()?;
            endpoint.url = format!("http://127.0.0.1:{port}/fixture.git");
            let value = run(root.path(), &endpoint, request.command)?;
            if let Some(head) = value.get("head").and_then(Value::as_str) {
                let repo = Repository::open(location(root.path(), &endpoint))?;
                let commit = repo.find_commit(oid(head)?)?;
                let mut body = value;
                let parents = stored_parents(&commit)?;
                body["parentPresent"] =
                    json!(parents.iter().any(|id| repo.find_commit(*id).is_ok()));
                body["parentCount"] = json!(parents.len());
                return Ok(body);
            }
            Ok(value)
        })();
        let response = match result {
            Ok(value) => json!({"data":value}),
            Err(error) => json!({"failure":error.to_string()}),
        };
        println!("REPLY {response}");
        std::io::stdout().flush().unwrap();
    }
}
