fn draft_entry(store: &Store, path: &str, label: &str) -> EntryPatch {
    let header = store.catalog(false).unwrap().unwrap();
    let selection = FileSelection {
        folders: vec![],
        ids: vec![],
        days: vec![path[8..18].to_owned()],
        write: true,
    };
    let snapshot = store
        .select_entries(&header.stamp, &selection)
        .unwrap()
        .unwrap();
    let mut row: Value = serde_json::from_str(&snapshot.files[path]).unwrap();
    row[0]["description"] = json!(label);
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
        month_catalogs: BTreeMap::new(),
        catalog: header.body.unwrap_or_else(|| "{}".to_owned()),
        force_backup: false,
    }
}

#[test]
fn full_import_publishes_only_committed_indexes_and_preserves_healthy_months() {
    let root = TestRoot::new();
    let store = root.store();
    let empty = store.read().unwrap();
    let idx = |body: &str| ImportIndex {
        catalog: body.into(),
        month_catalogs: BTreeMap::from([("2026/09".into(), body.into())]),
    };
    let input = files();
    let saved = store
        .commit_indexed(
            &empty.version,
            input.clone(),
            json!({"revision":1}),
            false,
            Some(idx("first")),
        )
        .unwrap()
        .unwrap();
    let catalog = store.catalog(false).unwrap().unwrap();
    assert!(catalog.repair.is_none());
    assert_eq!(catalog.body.as_deref(), Some("first"));
    let month = store.local().join("entry-months/2026-09.json");
    let stamp = fs::metadata(&month).unwrap().modified().unwrap();
    assert!(store
        .commit_indexed(
            &empty.version,
            input.clone(),
            json!({}),
            false,
            Some(idx("stale"))
        )
        .unwrap()
        .is_none());
    assert_eq!(
        store.catalog(false).unwrap().unwrap().body.as_deref(),
        Some("first")
    );
    let next = store
        .commit_indexed(
            &saved.version,
            input.clone(),
            json!({"revision":2}),
            false,
            Some(idx("first")),
        )
        .unwrap()
        .unwrap();
    assert_eq!(fs::metadata(&month).unwrap().modified().unwrap(), stamp);
    assert_ne!(next.version, saved.version);
    fs::remove_file(store.local().join("entry-catalog.json")).unwrap();
    let repaired = store.catalog(false).unwrap().unwrap().repair.unwrap();
    assert_eq!(repaired.months["2026/09"].body.as_deref(), Some("first"));
    assert_eq!(store.read().unwrap().files, input);
    assert_eq!(store.read().unwrap().meta, json!({"revision":2}));
}

#[test]
fn imported_data_survives_unwritable_optional_month_and_summary_cache() {
    let root = TestRoot::new();
    let store = root.store();
    let empty = store.read().unwrap();
    fs::create_dir(store.local().join("entry-catalog.json")).unwrap();
    fs::write(store.local().join("entry-months"), "blocked").unwrap();
    let idx = ImportIndex {
        catalog: "summary".into(),
        month_catalogs: BTreeMap::from([("2026/09".into(), "month".into())]),
    };
    let written = store
        .commit_indexed(
            &empty.version,
            files(),
            json!({"revision":1}),
            false,
            Some(idx),
        )
        .unwrap()
        .unwrap();
    let current = root.store().read().unwrap();
    assert_eq!(current.version, written.version);
    assert_eq!(current.files, files());
    assert!(store.catalog(false).unwrap().unwrap().repair.is_some());
}

#[cfg(unix)]
#[test]
fn index_rejects_symlink_entries_and_cached_parent_replacements() {
    let root = TestRoot::new();
    let store = root.store();
    let dir = root.0.join("entries/2001/01");
    fs::create_dir_all(&dir).unwrap();
    let manifest = root.0.join("manifest.json");
    fs::write(&manifest, r#"{"workspaceId":"test-workspace"}"#).unwrap();
    std::os::unix::fs::symlink(&manifest, dir.join("02.json")).unwrap();
    let repair = store.catalog(false).unwrap().unwrap().repair.unwrap();
    let key = &repair.months["2001/01"].stamp;
    assert!(store.index_page(key, "2001/01", 0).is_err());
    let retired = root.0.join("retired");
    fs::rename(&dir, &retired).unwrap();
    std::os::unix::fs::symlink(retired, dir).unwrap();
    assert!(store.index_page(key, "2001/01", 0).is_err());
    assert!(store.cache_catalog(key, "2001/01", "ignored").is_err());
    assert!(!store.local().join("entry-months").exists());
}

#[test]
fn recording_checks_selected_bodies_and_cli_revision_before_journaling() {
    let root = TestRoot::new();
    let store = root.store();
    let empty = store.read().unwrap();
    let mut input = files();
    let path = "entries/2026/09/01.json";
    input.insert(
        path.into(),
        json!([{"id":"test-record","startedAt":"2026-09-01T04:05:06Z","description":"before"}])
            .to_string(),
    );
    let other = "entries/1998/05/01.json";
    input.insert(
        other.into(),
        json!([{"id":"cold-entry","startedAt":"1998-05-01T09:00:00Z","description":"cold"}])
            .to_string(),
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
    assert!(store.cache_catalog(&guard.stamp, "", "{}").unwrap());
    let draft = draft_entry(&store, path, "discarded");
    let selected = store
        .select_entries(&draft.stamp, &draft.selection)
        .unwrap()
        .unwrap();
    assert!(!selected.files.contains_key(other));
    assert!(selected.meta.get("baseline").is_none());
    fs::write(
        root.0.join(path),
        json!([{"id":"test-record","startedAt":"2026-09-01T04:05:06Z","description":"external"}])
            .to_string(),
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
    assert!(store.list_backups().unwrap().is_empty());
    let invalid = FileSelection {
        folders: vec!["../../x".into()],
        days: vec![],
        write: false,
        ids: vec![],
    };
    let guard = store.catalog(false).unwrap().unwrap();
    assert!(store.select_entries(&guard.stamp, &invalid).is_err());
    assert!(guard.repair.is_none());
    fs::write(store.local().join("entry-catalog.json"), "corrupt").unwrap();
    assert!(store.catalog(false).unwrap().unwrap().repair.is_some());
}

#[test]
fn checkout_pages_are_bounded_guarded_and_resumable_without_a_workspace_snapshot() {
    let root = TestRoot::new();
    let store = root.store();
    let dir = root.0.join("entries/2023/12");
    let old = root.0.join("entries/2001/02");
    fs::create_dir_all(&dir).unwrap();
    fs::create_dir_all(&old).unwrap();
    fs::write(
        root.0.join("manifest.json"),
        r#"{"workspaceId":"test-workspace"}"#,
    )
    .unwrap();
    fs::write(root.0.join("preferences.json"), "{}").unwrap();
    // An invalid body outside the requested page would fail any eager read.
    fs::write(old.join("01.json"), [0xff]).unwrap();
    for n in 1..=10 {
        fs::write(dir.join(format!("{n:02}.json")), "{}").unwrap();
    }
    let data = store.catalog(false).unwrap().unwrap();
    assert!(data.fresh);
    let repair = data.repair.unwrap();
    let key = &repair.months["2023/12"].stamp;
    let page = store.index_page(key, "2023/12", 0).unwrap().unwrap();
    assert!(page.more);
    assert_eq!(page.files.len(), 8);
    let tail = store.index_page(key, "2023/12", 8).unwrap().unwrap();
    assert!(!tail.more);
    assert_eq!(tail.files.len(), 2);
    assert!(tail.files.keys().all(|p| !page.files.contains_key(p)));
    assert!(store.index_page(key, "../../x", 0).is_err());
    assert!(store.index_page(key, "2023/13", 0).is_err());
    assert!(store.cache_catalog(key, "2023/12", "newer").unwrap());
    assert!(!store.local().join("state.json").exists());
    let again = root
        .store()
        .catalog(false)
        .unwrap()
        .unwrap()
        .repair
        .unwrap();
    assert_eq!(again.months["2023/12"].body.as_deref(), Some("newer"));
    assert!(again.months["2001/02"].body.is_none());
    assert!(store
        .index_page(&again.months["2001/02"].stamp, "2001/02", 0)
        .is_err());

    // A concurrent rename invalidates only the touched month. Neither a
    // stale checkpoint nor a final cache from the old checkout may win.
    fs::write(old.join("02.json"), "{}").unwrap();
    fs::remove_file(old.join("01.json")).unwrap();
    let stale = &again.months["2001/02"].stamp;
    assert!(store.index_page(stale, "2001/02", 0).unwrap().is_none());
    assert!(!store.cache_catalog(stale, "2001/02", "stale").unwrap());
    assert!(!store.cache_catalog(&data.stamp, "", "old").unwrap());
    assert!(!store.local().join("state.json").exists());
    let updated = store.catalog(false).unwrap().unwrap();
    let parts = updated.repair.unwrap().months;
    assert_eq!(parts["2023/12"].body.as_deref(), Some("newer"));
    assert!(store
        .cache_catalog(&parts["2001/02"].stamp, "2001/02", "older")
        .unwrap());
    assert!(store.cache_catalog(&updated.stamp, "", "complete").unwrap());
    let ready = root.store().catalog(false).unwrap().unwrap();
    assert!(!ready.fresh);
    assert_ne!(ready.stamp, updated.stamp);
    assert_eq!(ready.body.as_deref(), Some("complete"));
    assert!(ready.repair.is_none());
    assert!(!store.cache_catalog(&updated.stamp, "", "stale").unwrap());
    fs::write(store.local().join("entry-catalog.json"), [0xff]).unwrap();
    fs::write(store.local().join("entry-months/2001-02.json"), "bad").unwrap();
    // Even re-publishing an aggregate must not reopen unrelated bodies.
    fs::write(dir.join("01.json"), [0xff]).unwrap();
    let damaged = store.catalog(false).unwrap().unwrap();
    let months = damaged.repair.unwrap().months;
    assert!(months["2001/02"].body.is_none());
    assert_eq!(months["2023/12"].body.as_deref(), Some("newer"));
    assert!(store.cache_catalog(&damaged.stamp, "", "restored").unwrap());
}

#[test]
fn resumed_checkout_allows_repeated_day_names_across_months() {
    let root = TestRoot::new();
    let store = root.store();
    for month in ["2001/02", "2023/12"] {
        let dir = root.0.join("entries").join(month);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("01.json"), "{}").unwrap();
    }
    fs::write(
        root.0.join("manifest.json"),
        r#"{"workspaceId":"test-workspace"}"#,
    )
    .unwrap();
    let repair = store.catalog(false).unwrap().unwrap().repair.unwrap();
    let key = &repair.months["2023/12"].stamp;
    assert!(store.cache_catalog(key, "2023/12", "checkpoint").unwrap());
    let resumed = root
        .store()
        .catalog(false)
        .unwrap()
        .unwrap()
        .repair
        .unwrap();
    assert_eq!(
        resumed.months["2023/12"].body.as_deref(),
        Some("checkpoint")
    );
    assert!(resumed.months["2001/02"].body.is_none());
    assert!(!store.local().join("state.json").exists());
    assert!(!store.local().join("entry-catalog.json").exists());
}

#[test]
fn index_pages_follow_byte_budget_and_allow_one_large_entry() {
    let root = TestRoot::new();
    let store = root.store();
    let dir = root.0.join("entries/1999/02");
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        root.0.join("manifest.json"),
        r#"{"workspaceId":"test-workspace"}"#,
    )
    .unwrap();
    for (i, size) in [600_000, 600_000, 1_100_000, 4].into_iter().enumerate() {
        fs::write(dir.join(format!("{:02}.json", i + 1)), "x".repeat(size)).unwrap();
    }
    let repair = store.catalog(false).unwrap().unwrap().repair.unwrap();
    let key = &repair.months["1999/02"].stamp;
    for offset in 0..4 {
        let page = store.index_page(key, "1999/02", offset).unwrap().unwrap();
        assert_eq!(page.more, offset < 3);
        assert_eq!(page.files.len(), 1);
    }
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
    let path = "entries/2020/03/01.json".to_owned();
    let index = store.catalog(false).unwrap().unwrap();
    assert!(
        index.body.is_some(),
        "CLI and Rust should reuse the same derived index"
    );
    let parts = store.catalog(true).unwrap().unwrap().repair.unwrap().months;
    let from_cli: Value = serde_json::from_str(parts["2020/03"].body.as_ref().unwrap()).unwrap();
    assert_eq!(from_cli["count"], 1);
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
    assert!(after.files.contains_key("entries/2020/02/29.json"));
    assert!(store.catalog(false).unwrap().unwrap().body.is_some());
    assert!(after.meta["pendingEntries"].get(id).is_some());
    let months = store.catalog(true).unwrap().unwrap().repair.unwrap().months;
    let moved: Value = serde_json::from_str(months["2020/02"].body.as_ref().unwrap()).unwrap();
    assert_eq!(moved["count"], 1);
    assert_eq!(moved["exceptions"][id][0], "2020/02");
    if let Some(empty) = months.get("2020/03") {
        let old: Value = serde_json::from_str(empty.body.as_ref().unwrap()).unwrap();
        assert_eq!(old["count"], 0);
    }
}

// Construct a synthetic, already verified base; the shared TS client tests
// cover calculation of the per-month summaries themselves.
fn upload_fixture(root: &TestRoot) -> (Store, Value, Value, String) {
    let store = root.store();
    let empty = store.read().unwrap();
    let mut data = files();
    let path = "entries/2026/09/01.json";
    let body =
        json!({"id":"test-record","startedAt":"2026-09-01T04:05:06Z","description":"current"});
    data.insert(path.into(), json!([body]).to_string());
    data.insert(
        "entries/2001/01/01.json".into(),
        json!([{"id":"cold-data","startedAt":"2001-01-01T06:00:00Z"}]).to_string(),
    );
    let key = "github:example/synthetic:main";
    let before = json!({"kind":"timeflow-base-v1","id":"test-workspace","checksum":"file-months-v2:before","originals":{"entries/test-record":null}});
    let after = json!({"kind":"timeflow-base-v1","id":"test-workspace","checksum":"file-months-v2:after","originals":{}});
    let meta = json!({"revision":7,"dirty":true,"baseline":before,
        "conflicts":[],"baselineHead":"head-0","linkedRemoteKey":key,
        "linkedWorkspaceId":"test-workspace","pendingEntries":{"test-record":7},
        "unknownField":"keep","joinBackups":[{"private":"local only"}]});
    store.commit(&empty.version, data, meta).unwrap().unwrap();
    let stamp = store.catalog(false).unwrap().unwrap().stamp;
    assert!(store.cache_catalog(&stamp, "", "catalog").unwrap());
    let selection = json!({"ids":[],"folders":["2026/09"]});
    let read = store
        .entry_sync(json!({"action":"read","stamp":stamp,"selection":selection}))
        .unwrap();
    assert!(read["snapshot"]["meta"].get("joinBackups").is_none());
    assert!(read["snapshot"]["files"]
        .get("entries/2001/01/01.json")
        .is_none());
    let mut sent = after.clone();
    sent["originals"]["entries/test-record"] = body;
    let flight = json!({"batchId":"batch","expectedHead":"head-0","remoteKey":key,"sent":sent,"captured":after});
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
    let cold = root.0.join("entries/2001/01/01.json");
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
    let edited =
        json!([{"id":"test-record","startedAt":"2026-09-01T04:05:06Z","description":"other tool"}])
            .to_string();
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

#[test]
fn record_commits_non_entry_collections_with_guards_and_resolves_id_prefixes() {
    let root = TestRoot::new();
    let store = root.store();
    let empty = store.read().unwrap();
    let mut input = files();
    let path = "entries/2026/09/01.json";
    input.insert(
        path.into(),
        json!([{"id":"abcdef12-0000-4000-8000-000000000001","startedAt":"2026-09-01T04:05:06Z","description":"entry"}]).to_string(),
    );
    input.insert(
        "categories/cat-a.json".into(),
        json!({"id":"cat-a","name":"before"}).to_string(),
    );
    input.insert(
        "notes/note-1.json".into(),
        json!({"id":"note-1","text":"keep"}).to_string(),
    );
    store.commit(&empty.version, input, json!({"revision":1})).unwrap().unwrap();
    let header = store.catalog(false).unwrap().unwrap();
    let selection = FileSelection { folders: vec![], ids: vec![], days: vec!["2026/09/01".into()], write: true };
    let snap = store.select_entries(&header.stamp, &selection).unwrap().unwrap();
    let patch = |rev: u64, modify: fn(&mut BTreeMap<String, String>) -> Vec<String>, expected: &str| {
        let mut fs_map = BTreeMap::from([
            ("manifest.json".into(), snap.files["manifest.json"].clone()),
            ("preferences.json".into(), snap.files["preferences.json"].clone()),
        ]);
        let removed = modify(&mut fs_map);
        EntryPatch { stamp: header.stamp.clone(), expected: expected.into(), selection: selection.clone(),
            files: fs_map, removed, meta: json!({"revision":rev,"dirty":true}),
            month_catalogs: BTreeMap::new(), catalog: header.body.clone().unwrap_or_else(|| "{}".into()), force_backup: false }
    };
    // Removing identity files or unknown paths stays refused.
    assert!(store.record(patch(2, |_| vec!["manifest.json".into()], &snap.version)).is_err());
    assert!(store.record(patch(2, |f| { f.insert("../escape.json".into(), "{}".into()); vec![] }, &snap.version)).is_err());
    // Updating a category and removing a note in one journaled commit succeeds.
    let stamp = store.record(patch(2, |f| {
        f.insert("categories/cat-a.json".into(), json!({"id":"cat-a","name":"after"}).to_string());
        vec!["notes/note-1.json".into()]
    }, &snap.version)).unwrap().unwrap();
    assert!(!stamp.is_empty());
    let after = store.read().unwrap();
    assert!(after.files["categories/cat-a.json"].contains("after"));
    assert!(!after.files.contains_key("notes/note-1.json"));
    // Prefix resolution (both indexed months and missing index shards fall back per-month).
    assert_eq!(store.resolve_id_prefixes(&["abcdef12".into()]).unwrap(), vec!["abcdef12-0000-4000-8000-000000000001"]);
    fs::remove_dir_all(store.local().join("entry-months")).ok();
    assert_eq!(store.resolve_id_prefixes(&["abcd".into()]).unwrap(), vec!["abcdef12-0000-4000-8000-000000000001"]);
    assert!(store.resolve_id_prefixes(&["missing".into()]).unwrap().is_empty());
    assert!(store.resolve_id_prefixes(&["../bad".into()]).is_err());
}
