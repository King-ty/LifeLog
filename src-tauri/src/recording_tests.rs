fn draft_entry(store: &Store, path: &str, label: &str) -> EntryPatch {
    let header = store.catalog(false).unwrap().unwrap();
    let selection = FileSelection {
        folders: vec![],
        ids: vec![path
            .rsplit('/')
            .next()
            .unwrap()
            .trim_end_matches(".json")
            .to_owned()],
    };
    let snapshot = store
        .select_entries(&header.stamp, &selection)
        .unwrap()
        .unwrap();
    let mut row: Value = serde_json::from_str(&snapshot.files[path]).unwrap();
    row["description"] = json!(label);
    let files = BTreeMap::from([
        (
            "manifest.json".into(),
            snapshot.files["manifest.json"].clone(),
        ),
        (
            "preferences.json".into(),
            snapshot.files["preferences.json"].clone(),
        ),
        (
            path.into(),
            serde_json::to_string_pretty(&row).unwrap() + "\n",
        ),
    ]);
    EntryPatch {
        stamp: header.stamp,
        expected: snapshot.version,
        selection,
        files,
        removed: vec![],
        meta: json!({"revision":snapshot.meta["revision"].as_u64().unwrap()+1,"dirty":true}),
        catalog: header.body.unwrap_or_else(|| "{}".to_owned()),
        force_backup: false,
    }
}

#[test]
fn recording_checks_selected_bodies_and_cli_revision_before_journaling() {
    let root = TestRoot::new();
    let store = root.store();
    let empty = store.read().unwrap();
    let mut input = files();
    let path = "entries/2026/09/test-record.json";
    input.insert(
        path.into(),
        json!({"id":"test-record","description":"before"}).to_string(),
    );
    let other = "entries/1998/05/cold-entry.json";
    input.insert(
        other.into(),
        json!({"id":"cold-entry","description":"cold"}).to_string(),
    );
    let saved = store
        .commit(
            &empty.version,
            input,
            json!({"revision":2,"baseline":{"preserved":true},"unknownField":42}),
        )
        .unwrap()
        .unwrap();
    let guard = store.catalog(false).unwrap().unwrap();
    assert!(store
        .cache_catalog(&guard.stamp, &saved.version, "{}")
        .unwrap());
    let draft = draft_entry(&store, path, "discarded");
    let selected = store
        .select_entries(&draft.stamp, &draft.selection)
        .unwrap()
        .unwrap();
    assert!(!selected.files.contains_key(other));
    assert!(selected.meta.get("baseline").is_none());
    fs::write(
        root.0.join(path),
        json!({"id":"test-record","description":"external"}).to_string(),
    )
    .unwrap();
    assert!(store.record(draft).unwrap().is_none());
    assert!(fs::read_to_string(root.0.join(path))
        .unwrap()
        .contains("external"));
    let mut invalid = draft_entry(&store, path, "invalid");
    invalid.removed.push(other.into());
    assert!(store.record(invalid).is_err());
    assert!(!store.local().join("transaction.json").exists());
    let stale = draft_entry(&store, path, "stale");
    let valid = draft_entry(&store, path, "saved");
    store.record(valid).unwrap().unwrap();
    assert!(store.record(stale).unwrap().is_none());
    let current = root.store().read().unwrap();
    assert!(current.files[path].contains("saved"));
    assert_eq!(current.files[other], saved.files[other]);
    assert_eq!(current.meta["pendingEntries"]["test-record"], json!(3));
    assert_eq!(current.meta["unknownField"], json!(42));
    assert_eq!(current.meta["baseline"], saved.meta["baseline"]);
    let backup = store.list_backups().unwrap();
    assert_eq!(backup.len(), 1);
    assert!(store
        .read_backup(&backup[0].id)
        .unwrap()
        .contains("external"));
    let invalid = FileSelection {
        folders: vec!["../../x".into()],
        ids: vec![],
    };
    let guard = store.catalog(false).unwrap().unwrap();
    assert!(store.select_entries(&guard.stamp, &invalid).is_err());
    assert!(guard.snapshot.is_none());
    fs::write(store.local().join("entry-catalog.json"), "corrupt").unwrap();
    assert!(store.catalog(false).unwrap().unwrap().snapshot.is_some());
}

#[test]
#[ignore = "uses the repository CLI and Node with type stripping"]
fn recording_interop_cli_native() {
    let root = TestRoot::new();
    let store = root.store();
    let cli = |args: &[&str]| -> Value {
        let output = std::process::Command::new("node")
            .args([
                "--experimental-strip-types",
                "../cli/timeflow.mjs",
                "--json",
                "--timezone",
                "UTC",
                "--path",
            ])
            .arg(&root.0)
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice(&output.stdout).unwrap()
    };
    cli(&["init"]);
    let added = cli(&[
        "add",
        "--from",
        "2020-03-01T12:30",
        "--to",
        "2020-03-01T13:45",
        "--text",
        "Synthetic",
    ]);
    let id = added["id"].as_str().unwrap();
    let path = format!("entries/2020/03/{id}.json");
    let index = store.catalog(false).unwrap().unwrap();
    assert!(
        index.body.is_some(),
        "CLI and Rust should reuse the same derived index"
    );
    let old = draft_entry(&store, &path, "stale");
    cli(&["edit", &id[..8], "--text", "CLI edited"]);
    assert!(store.record(old).unwrap().is_none());
    store
        .record(draft_entry(&store, &path, "Native edited"))
        .unwrap()
        .unwrap();
    assert_eq!(
        cli(&["list", "--date", "2020-03-01"])[0]["description"],
        "Native edited"
    );
    let moved = cli(&["edit", id, "--from", "2020-02-29T23:59"]);
    assert_eq!(moved["id"], id);
    let after = store.read().unwrap();
    assert!(!after.files.contains_key(&path));
    assert!(after
        .files
        .contains_key(&format!("entries/2020/02/{id}.json")));
    assert!(store.catalog(false).unwrap().unwrap().body.is_some());
    assert!(after.meta["pendingEntries"].get(id).is_some());
}
