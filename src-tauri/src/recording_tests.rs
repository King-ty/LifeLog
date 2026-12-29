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

// Construct a synthetic, already verified base; the shared TS client tests
// cover calculation of the per-month summaries themselves.
fn upload_fixture(root: &TestRoot) -> (Store, Value, Value, String) {
    let store = root.store();
    let empty = store.read().unwrap();
    let mut data = files();
    let path = "entries/2026/09/test-record.json";
    let body = json!({"id":"test-record","description":"current"});
    data.insert(path.into(), body.to_string());
    data.insert(
        "entries/2001/01/cold-data.json".into(),
        json!({"id":"cold-data"}).to_string(),
    );
    let key = "github:example/synthetic:main";
    let before = json!({"kind":"timeflow-base-v1","id":"test-workspace","checksum":"file-months-v1:before","originals":{"entries/test-record":null}});
    let after = json!({"kind":"timeflow-base-v1","id":"test-workspace","checksum":"file-months-v1:after","originals":{}});
    let meta = json!({"revision":7,"dirty":true,"baseline":before,"baselineLocations":{},
        "conflicts":[],"baselineHead":"head-0","linkedRemoteKey":key,
        "linkedWorkspaceId":"test-workspace","pendingEntries":{"test-record":7},
        "unknownField":"keep","joinBackups":[{"private":"local only"}]});
    let saved = store.commit(&empty.version, data, meta).unwrap().unwrap();
    let stamp = store.catalog(false).unwrap().unwrap().stamp;
    assert!(store
        .cache_catalog(&stamp, &saved.version, "catalog")
        .unwrap());
    let selection = json!({"ids":[],"folders":["2026/09"]});
    let read = store
        .entry_sync(json!({"action":"read","stamp":stamp,"selection":selection}))
        .unwrap();
    assert!(read["snapshot"]["meta"].get("joinBackups").is_none());
    assert!(read["snapshot"]["files"]
        .get("entries/2001/01/cold-data.json")
        .is_none());
    let mut sent = after.clone();
    sent["originals"]["entries/test-record"] = body;
    let flight = json!({"batchId":"batch","expectedHead":"head-0","remoteKey":key,"sentLocations":{},"sent":sent,"captured":after});
    let claim = json!({"action":"claim","owner":"owner","batchId":"batch","stamp":stamp,"selection":selection,"expected":read["expected"],"flight":flight});
    let confirm = json!({"action":"confirm","owner":"owner","batchId":"batch","stamp":stamp,"selection":selection,"expected":read["expected"],"head":"head-1","at":"2026-09-02T12:00:00Z"});
    (store, claim, confirm, path.to_string())
}

#[test]
fn entry_sync_preserves_unread_bodies_and_rebinds_a_verified_catalog() {
    let root = TestRoot::new();
    let (store, claim, mut receipt, path) = upload_fixture(&root);
    // In-place change of an untouched file does not alter the directory
    // stamp. Reading this body as UTF-8 on this path would fail the test.
    let cold = root.0.join("entries/2001/01/cold-data.json");
    let saved = fs::read(&cold).unwrap();
    fs::write(&cold, [0xff]).unwrap();
    let old = fs::read(root.0.join(&path)).unwrap();
    let next = store.entry_sync(claim.clone()).unwrap();
    assert!(next.is_string());
    assert!(store.entry_sync(claim).unwrap().is_null());
    assert!(store.entry_sync(receipt.clone()).unwrap().is_null());
    receipt["stamp"] = next;
    let mut wrong = receipt.clone();
    wrong["owner"] = json!("different");
    assert!(store.entry_sync(wrong).unwrap().is_null());
    let reopened = root.store();
    let final_stamp = reopened.entry_sync(receipt.clone()).unwrap();
    assert!(final_stamp.is_string());
    assert!(reopened.entry_sync(receipt).unwrap().is_null());
    let catalog = reopened.catalog(false).unwrap().unwrap();
    assert_eq!(catalog.body.as_deref(), Some("catalog"));
    assert_eq!(final_stamp, catalog.stamp);
    assert_eq!(fs::read(&cold).unwrap(), [0xff]);
    fs::write(&cold, saved).unwrap();
    assert_eq!(fs::read(root.0.join(path)).unwrap(), old);
    let state = reopened.read().unwrap().meta;
    assert_eq!(state["revision"], 7);
    assert_eq!(state["baselineHead"], "head-1");
    assert_eq!(state["unknownField"], "keep");
    assert_eq!(state["joinBackups"][0]["private"], "local only");
    assert_eq!(state["dirty"], false);
    assert!(state.get("pendingEntries").is_none());
    assert!(state["flight"].is_null());
}

#[test]
fn entry_sync_stops_on_external_content_edits_before_claim_and_before_receipt() {
    let root = TestRoot::new();
    let (store, claim, mut confirm, path) = upload_fixture(&root);
    let file = root.0.join(path);
    let original = fs::read(&file).unwrap();
    let edited = json!({"id":"test-record","description":"other tool"}).to_string();
    fs::write(&file, &edited).unwrap();
    assert!(store.entry_sync(claim.clone()).unwrap().is_null());
    assert!(store.read().unwrap().meta["flight"].is_null());
    fs::write(&file, original).unwrap();
    confirm["stamp"] = store.entry_sync(claim).unwrap();
    assert!(confirm["stamp"].is_string());
    fs::write(&file, &edited).unwrap();
    assert!(store.entry_sync(confirm).unwrap().is_null());
    assert_eq!(fs::read_to_string(file).unwrap(), edited);
    let state = store.read().unwrap().meta;
    assert_eq!(state["baselineHead"], "head-0");
    assert_eq!(state["flight"]["batchId"], "batch");
    assert_eq!(state["pendingEntries"]["test-record"], 7);
}

#[test]
fn entry_sync_never_acknowledges_over_a_later_recording() {
    let root = TestRoot::new();
    let (store, claim, mut confirm, path) = upload_fixture(&root);
    confirm["stamp"] = store.entry_sync(claim).unwrap();
    let mut patch = draft_entry(&store, &path, "edited during upload");
    patch.meta["originals"] = json!({"entries/test-record":{"id":"test-record"}});
    assert!(store.record(patch).unwrap().is_some());
    assert!(store.entry_sync(confirm).unwrap().is_null());
    let record = root.store().read().unwrap();
    assert!(record.files[&path].contains("edited during upload"));
    assert_eq!(record.meta["pendingEntries"]["test-record"], 8);
    assert_eq!(record.meta["flight"]["batchId"], "batch");
    assert_eq!(record.meta["baselineHead"], "head-0");
}
