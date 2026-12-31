#[test]
fn interrupted_bulk_replay_keeps_original_state_until_the_last_group_succeeds() {
    let root = TestRoot::new();
    let store = root.store();
    let old = files();
    let initial = store.read().unwrap();
    store
        .commit(&initial.version, old.clone(), json!({"revision":1}))
        .unwrap();
    let mut writes: BTreeMap<_, _> = old
        .iter()
        .filter(|(name, _)| !name.contains('/'))
        .map(|(name, body)| (name.clone(), body.clone()))
        .collect();
    for i in 0..270 {
        let id = format!("bulk-{i:03}");
        let tombstone = (i == 5).then_some("2025-02-07T00:00:00Z");
        writes.insert(
            format!("entries/2025/{:02}/{:02}.json", 1 + i / 27, 1 + i % 27),
            json!([{"id":id,"description":"合成记录","deletedAt":tombstone}]).to_string(),
        );
    }
    let tail = "entries/2025/11/01.json";
    writes.insert(tail.into(), json!([{"id":"last-record"}]).to_string());
    let retired = "entries/2026/09/01.json";
    let tx = Transaction {
        files: writes.clone(),
        migration: None,
        removed: vec![retired.into(), "notes/removed.json".into()],
        meta: json!({"revision":2}),
    };
    let journal = store.local().join("transaction.json");
    let raw = serde_json::to_string(&tx).unwrap();
    fs::write(&journal, &raw).unwrap();
    let token = format!("{:x}", Sha256::digest(raw.as_bytes()));
    let temporary = |name: &str| root.0.join(format!("{name}.tmp-ll-{}", &token[..32]));
    let first = "entries/2025/01/01.json";
    let other = root.0.join(format!("{first}.tmp-ll-unrelated"));
    fs::create_dir_all(root.0.join("entries/2025/01")).unwrap();
    fs::create_dir_all(root.0.join("entries/2025/11")).unwrap();
    fs::write(temporary(first), "partial write").unwrap();
    fs::write(&other, "keep").unwrap();
    fs::create_dir(temporary(tail)).unwrap();

    assert!(store.read().is_err());
    assert!(temporary(tail).is_dir());
    assert_eq!(fs::read_to_string(&journal).unwrap(), raw);
    assert_eq!(
        fs::read_to_string(root.0.join(first)).unwrap(),
        writes[first]
    );
    assert!(!temporary(first).exists());
    assert!(root.0.join(retired).exists());
    assert_eq!(
        serde_json::from_str::<Value>(
            &fs::read_to_string(store.local().join("state.json")).unwrap()
        )
        .unwrap(),
        json!({"revision":1})
    );

    fs::remove_dir(temporary(tail)).unwrap();
    let recovered = root.store().read().unwrap();
    let mut expected = old;
    expected.remove(retired);
    expected.extend(writes);
    assert_eq!(recovered.files, expected);
    assert_eq!(recovered.meta, tx.meta);
    assert_eq!(fs::read_to_string(other).unwrap(), "keep");
    assert!(!journal.exists());
    assert_eq!(root.store().read().unwrap().version, recovered.version);
}

#[test]
fn bulk_replay_syncs_each_affected_directory_even_after_rename_and_removal() {
    let root = TestRoot::new();
    let store = root.store();
    store.prepare().unwrap();
    let mut writes = files();
    writes.retain(|name, _| !name.contains('/'));
    let current = "entries/2026/03";
    let removed = "entries/2025/08";
    fs::create_dir_all(root.0.join(removed)).unwrap();
    fs::write(root.0.join(removed).join("a.json"), "{}").unwrap();
    for id in 0..8 {
        writes.insert(format!("{current}/{id}.json"), json!({"id":id}).to_string());
    }
    let tx = Transaction {
        migration: None,
        files: writes,
        removed: vec![
            format!("{removed}/a.json"),
            format!("{removed}/b.json"),
            "entries/1999/01/absent.json".into(),
        ],
        meta: json!({"revision":2}),
    };
    let journal = serde_json::to_string(&tx).unwrap();
    let expected = [
        "",
        "entries",
        "entries/2025",
        removed,
        "entries/2026",
        current,
    ]
    .into_iter()
    .map(|name| root.0.join(name))
    .collect::<std::collections::BTreeSet<_>>();
    // Simulate a crash after the renames and removals, before the directory flush.
    for _ in 0..2 {
        assert_eq!(
            store.replace_journal_files(&tx, &journal).unwrap(),
            expected
        );
        assert!(!root.0.join(removed).join("a.json").exists());
    }
}

#[test]
fn isolated_edit_and_single_move_have_no_deferred_directory_syncs() {
    let root = TestRoot::new();
    let store = root.store();
    store.prepare().unwrap();
    let mut writes = files();
    writes.retain(|name, _| !name.contains('/') || name.starts_with("entries/"));
    let mut tx = Transaction {
        migration: None,
        files: writes,
        removed: vec![],
        meta: json!({}),
    };
    let from = "entries/2026/09/01.json";
    let to = "entries/2026/10/01.json";
    for path in [from, to] {
        if path == to {
            let body = tx.files.remove(from).unwrap();
            tx.files.insert(to.into(), body);
            tx.removed.push(from.into());
        }
        let journal = serde_json::to_string(&tx).unwrap();
        assert!(store
            .replace_journal_files(&tx, &journal)
            .unwrap()
            .is_empty());
        assert_eq!(
            fs::read_to_string(root.0.join(path)).unwrap(),
            tx.files[path]
        );
    }
    assert!(!root.0.join(from).exists());
}

#[test]
fn upgrade_recovery_never_removes_an_entry_changed_after_interruption() {
    let root = TestRoot::new();
    let store = root.store();
    let path = "entries/2026/09/test-record.json";
    let mut old = files();
    let day = "entries/2026/09/01.json";
    let original = r#"{"id":"test-record","description":"中文记录"}"#;
    old.remove(day);
    old.insert(path.into(), original.into());
    store
        .commit(
            &store.read().unwrap().version,
            old.clone(),
            json!({"revision":1}),
        )
        .unwrap()
        .unwrap();
    let mut writes = files();
    writes.retain(|key, _| !key.contains('/') || key == day);
    let mut hashes: BTreeMap<String, String> = writes
        .keys()
        .map(|key| {
            let hash = old
                .get(key)
                .map(|s| format!("{:x}", Sha256::digest(s.as_bytes())))
                .unwrap_or_default();
            (key.clone(), hash)
        })
        .collect();
    hashes.insert(
        path.into(),
        format!("{:x}", Sha256::digest(original.as_bytes())),
    );
    let tx = Transaction {
        migration: Some(hashes),
        files: writes,
        removed: vec![path.into()],
        meta: json!({"revision":2}),
    };
    let journal = store.local().join("transaction.json");
    fs::write(&journal, serde_json::to_string(&tx).unwrap()).unwrap();
    // The new day was written. Another program then edited the legacy file.
    fs::write(root.0.join(day), &tx.files[day]).unwrap();
    fs::write(root.0.join(path), "concurrent").unwrap();
    assert!(root.store().manifest().is_err());
    assert_eq!(fs::read_to_string(root.0.join(path)).unwrap(), "concurrent");
    assert!(journal.exists());
    fs::write(root.0.join(path), original).unwrap();
    assert!(root.store().manifest().unwrap().is_some());
    assert_eq!(root.store().read().unwrap().files, files());
    assert!(!journal.exists());
}
