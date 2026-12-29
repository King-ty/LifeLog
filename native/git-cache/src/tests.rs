use super::*;
#[test]
fn boundaries() {
    assert!(allowed("entries/2026/01/entry-0001.json", true));
    assert!(!allowed("entries/2026/13/entry-0001.json", false));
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
                body["parentPresent"] =
                    json!(commit.parent_ids().any(|id| repo.find_commit(id).is_ok()));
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
