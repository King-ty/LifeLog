//! The server accepted our edit and another file changed in the meantime.
//! Checking the receipt must merge the actual snapshot without a second POST.
use super::{fake, response};
use crate::commands::{
    archive::{install, rows::Builder},
    remote::{
        recovery,
        sync::Session,
        transport::{self, Git},
        tree, Target, Transfer,
    },
    store::Store,
    workspace, Args,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use lifelog_core::json::data_file;
use serde_json::{json, Value};
use std::collections::BTreeMap;

#[test]
fn gitee_receipt_retains_an_unrelated_edit_while_publishing() {
    for changed_same_row in [false, true] {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("journal");
        let args = Args::parse(
            [
                "sync",
                "--path",
                path.to_str().unwrap(),
                "--lang",
                "en",
                "--json",
            ]
            .map(str::to_owned),
        );
        assert_eq!(workspace::initialize(&args).unwrap().code, 0);
        let store = Store::open(&args).unwrap();
        let current = Transfer::inspect(&store).unwrap();
        let target = Target::read(
            &json!({"url":"https://gitee.com/sample/notes.git","branch":"folder/日志"}),
        )
        .unwrap();
        let local = current.files;
        let keys = local
            .keys()
            .filter(|name| name.starts_with("categories/"))
            .cloned()
            .collect::<Vec<_>>();
        let mut base = local.clone();
        base.get_mut(&keys[0]).unwrap()["name"] = json!("before local edit");
        let mut remote = local.clone();
        remote.get_mut(&keys[1]).unwrap()["name"] = json!("unrelated edit");
        if changed_same_row {
            remote.get_mut(&keys[0]).unwrap()["name"] = json!("not what was sent");
        }
        let empty = Builder::new().unwrap().finish().unwrap();
        let mut meta = current.meta;
        meta["baseline"] = install::pack(&local, &empty, &base, &empty).unwrap();
        meta["baselineHead"] = json!("a".repeat(40));
        meta["linkedRemoteKey"] = json!(target.key);
        meta["linkedWorkspaceId"] = meta["baseline"]["id"].clone();
        meta["remote"] = target.stored.clone();
        let sent = install::pack(&base, &empty, &local, &empty).unwrap();
        let mut captured = sent.clone();
        captured["originals"] = json!({});
        meta["flight"] = json!({"batchId":"synthetic-batch","remoteKey":target.key,"expectedHead":meta["baselineHead"],"sent":sent,"captured":captured});
        std::fs::write(path.join(".timeflow-local/state.json"), meta.to_string()).unwrap();
        let mut root = vec![json!({"type":"tree","path":"categories","sha":"e".repeat(40)})];
        let mut children = Vec::new();
        let mut objects = BTreeMap::new();
        for (key, row) in &remote {
            let content = data_file(row).unwrap();
            let hash = tree::blob_oid(content.as_bytes());
            let item = json!({"type":"blob","sha":hash,"size":content.len(),"path":key.rsplit('/').next().unwrap()});
            if key.starts_with("categories/") {
                children.push(item);
            } else {
                root.push(item);
            }
            objects.insert(hash, STANDARD.encode(content));
        }
        let api = fake(true, move |req| {
            assert_eq!(req.method, "GET");
            let id = req.url.rsplit('/').next().unwrap();
            let data: Value = if req.url.contains("/branches/") {
                json!({"commit":{"sha":"c".repeat(40)}})
            } else if req.url.contains("/commits/") {
                let (parent, message) = if id == "c".repeat(40) {
                    ("b", "update\n\nTimeFlow-Batch: synthetic-batch")
                } else {
                    assert_eq!(id, "b".repeat(40));
                    ("a", "unrelated")
                };
                json!({"commit":{"tree":{"sha":"d".repeat(40)},"message":message},"parents":[{"sha":parent.repeat(40)}]})
            } else if req.url.contains("/git/trees/") {
                if id == "d".repeat(40) {
                    json!({"tree":root})
                } else {
                    assert_eq!(id, "e".repeat(40));
                    json!({"tree":children})
                }
            } else {
                assert!(req.url.contains("/git/blobs/"));
                json!({"encoding":"base64","content":objects[id]})
            };
            response(data)
        });
        let s = Session {
            store: &store,
            target,
            git: Git::simulated(&store, api),
        };
        let result = transport::locked(&store, || recovery::resume(&s, Transfer::header(&store)?));
        let after = Transfer::inspect(&store).unwrap();
        if changed_same_row {
            assert_eq!(result.err().as_deref(), Some("sync.publishUncertain"));
            assert_eq!(after.meta["flight"], meta["flight"]);
            assert_eq!(after.files, local);
        } else {
            assert!(result.unwrap().unwrap().1);
            assert_eq!(after.meta["baselineHead"], "c".repeat(40));
            assert!(after.meta["flight"].is_null());
            assert_eq!(after.files, remote);
        }
    }
}
