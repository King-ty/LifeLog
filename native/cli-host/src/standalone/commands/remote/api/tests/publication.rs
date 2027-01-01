use super::{fake, response};
use crate::commands::{
    remote::{
        configure_step,
        sync::{direct, Session},
        transport::{self, Git},
        Target, Transfer,
    },
    store::Store,
    workspace, Args,
};
use serde_json::{json, Value};
use std::{cell::Cell, rc::Rc};

fn stage(first: bool, name: &str) -> Value {
    json!({"op":"stage","head":"a".repeat(40),"first":first,"batch":"synthetic-batch","changes":[{"path":name,"content":"[]\n"}]})
}
fn push() -> Value {
    json!({"op":"push","head":"a".repeat(40),"batch":"synthetic-batch"})
}
#[test]
fn large_github_changes_keep_pages_private_and_move_one_matching_ref() {
    let trees = Rc::new(Cell::new(0));
    let updates = Rc::new(Cell::new(0));
    let count = trees.clone();
    let published = updates.clone();
    let api = fake(false, move |req| {
        let body: Value = req
            .body
            .as_ref()
            .map(|text| serde_json::from_str(text).unwrap())
            .unwrap_or_default();
        if req.method == "GET" {
            if req.url.contains("/git/commits/") {
                return response(
                    json!({"tree":{"sha":"1".repeat(40)},"parents":[],"message":"fixture"}),
                );
            }
            assert!(req.url.ends_with("/repos/sample/notes"));
            return response(json!({"node_id":"project"}));
        }
        if req.url.ends_with("/git/trees") {
            let n = count.get();
            assert_eq!(body["base_tree"], (n + 1_u32).to_string().repeat(40));
            assert_eq!(body["tree"][0]["type"], "blob");
            assert_eq!(body["tree"][0]["mode"], "100644");
            assert_eq!(body["tree"][0]["content"], "[]\n");
            count.set(n + 1);
            return response(json!({"sha":(n+2).to_string().repeat(40)}));
        }
        if req.url.ends_with("/git/commits") {
            assert_eq!(body["parents"], json!(["a".repeat(40)]));
            assert_eq!(body["tree"], "3".repeat(40));
            assert!(body["message"]
                .as_str()
                .unwrap()
                .ends_with("TimeFlow-Batch: synthetic-batch"));
            return response(json!({"sha":"5".repeat(40)}));
        }
        assert_eq!(req.url, "https://api.github.com/graphql");
        let input = &body["variables"]["input"];
        assert_eq!(input["repositoryId"], "project");
        assert_eq!(
            input["refUpdates"],
            json!([{"name":"refs/heads/folder/日志","beforeOid":"a".repeat(40),"afterOid":"5".repeat(40),"force":false}])
        );
        published.set(published.get() + 1);
        response(json!({"data":{"updateRefs":{"clientMutationId":"synthetic-batch"}}}))
    });
    let client = api.connect("ephemeral", &|| Ok(()));
    client.write(stage(true, "manifest.json")).unwrap();
    client
        .write(stage(false, "entries/2026/04/30.json"))
        .unwrap();
    assert_eq!(updates.get(), 0);
    assert_eq!(trees.get(), 2);
    assert_eq!(client.write(push()).unwrap()["oid"], "5".repeat(40));
    assert_eq!(updates.get(), 1);
    assert!(client.write(push()).is_err());
    assert_eq!(updates.get(), 1);
}

#[test]
fn small_github_changes_never_retry_a_lost_acknowledgement() {
    let calls = Rc::new(Cell::new(0));
    let count = calls.clone();
    let api = fake(false, move |req| {
        count.set(count.get() + 1);
        assert_eq!(req.method, "POST");
        let data: Value = serde_json::from_str(req.body.as_deref().unwrap()).unwrap();
        let input = &data["variables"]["input"];
        assert_eq!(input["expectedHeadOid"], "a".repeat(40));
        assert_eq!(input["fileChanges"]["additions"][0]["contents"], "W10K");
        assert_eq!(
            input["fileChanges"]["deletions"][0]["path"],
            "entries/2025/02/02.json"
        );
        Err("sync.network".into())
    });
    let client = api.connect("ephemeral", &|| Ok(()));
    let mut request = stage(true, "preferences.json");
    request["changes"]
        .as_array_mut()
        .unwrap()
        .push(json!({"path":"entries/2025/02/02.json","content":null}));
    client.write(request).unwrap();
    assert_eq!(client.write(push()).unwrap_err(), "sync.publishUncertain");
    assert!(client.write(push()).is_err());
    assert_eq!(calls.get(), 1);
}

#[test]
fn gitee_uses_file_history_and_checks_the_commit_parent() {
    for moved in [false, true] {
        let api = fake(true, move |req| {
            if req.method == "POST" {
                assert!(req.url.ends_with("/commits"));
                let body: Value = serde_json::from_str(req.body.as_deref().unwrap()).unwrap();
                assert_eq!(body["actions"][0]["last_commit_id"], "d".repeat(40));
                assert_eq!(body["actions"][0]["action"], "update");
                assert_eq!(body["actions"][1]["action"], "create");
                assert!(body["actions"][1].get("last_commit_id").is_none());
                return response(json!({"sha":"c".repeat(40)}));
            }
            if req.url.contains("/commits?") {
                assert!(req.url.ends_with(&format!(
                    "sha={}&path=manifest.json&per_page=1",
                    "a".repeat(40)
                )));
                return response(json!([{"sha":"d".repeat(40)}]));
            }
            if req.url.contains("/commits/") {
                let parent = if moved { "e" } else { "a" };
                return response(
                    json!({"commit":{"tree":{"sha":"b".repeat(40)},"message":"fixture"},"parents":[{"sha":parent.repeat(40)}]}),
                );
            }
            if req.url.contains("/branches/") {
                return response(json!({"commit":{"sha":"a".repeat(40)}}));
            }
            assert!(req.url.contains("/git/trees/"));
            response(json!({"tree":[{"path":"manifest.json","type":"blob","sha":"d".repeat(40)}]}))
        });
        let client = api.connect("ephemeral", &|| Ok(()));
        client.write(stage(true, "manifest.json")).unwrap();
        client
            .write(stage(false, "entries/2026/04/30.json"))
            .unwrap();
        client.prepare().unwrap();
        if moved {
            assert_eq!(client.write(push()).unwrap()["status"], "concurrent");
        } else {
            assert_eq!(client.write(push()).unwrap()["oid"], "c".repeat(40));
        }
    }
}

#[test]
fn no_gitee_conversion_or_partial_large_commit() {
    let api = fake(true, |_| panic!("unexpected publication"));
    let client = api.connect("ephemeral", &|| Ok(()));
    let mut change = stage(true, "manifest.json");
    change["upgrade"] = json!(true);
    assert_eq!(client.write(change).unwrap_err(), "migration.gitRequired");
    for page in 0..=10 {
        let mut command = stage(page == 0, "manifest.json");
        command["changes"] = Value::Array(
            (0..100)
                .map(|i| json!({"path":format!("tasks/task-{page:02}-{i:02}.json"),"content":"{}"}))
                .collect(),
        );
        if page == 10 {
            assert_eq!(client.write(command).unwrap_err(), "sync.giteeCapacity");
        } else {
            client.write(command).unwrap();
        }
    }
    assert!(client.write(push()).is_err());
}

#[test]
fn first_hosted_upload_uses_the_parent_and_reviews_public_visibility() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("source");
    let args = Args::parse(
        [
            "sync",
            "--path",
            path.to_str().unwrap(),
            "--yes",
            "--json",
            "--lang",
            "en",
        ]
        .map(str::to_owned),
    );
    assert_eq!(workspace::initialize(&args).unwrap().code, 0);
    let store = Store::open(&args).unwrap();
    let target =
        Target::read(&json!({"url":"https://github.com/sample/notes.git","branch":"folder/日志"}))
            .unwrap();
    let step = configure_step(&Transfer::header(&store).unwrap(), &target).unwrap();
    assert_eq!(
        store
            .call("workspace_transfer", json!({"step":step}))
            .unwrap(),
        true
    );
    let count = Rc::new(Cell::new(0));
    let writes = count.clone();
    let api = fake(false, move |req| {
        if req.method == "POST" {
            assert_eq!(req.url, "https://api.github.com/graphql");
            let body: Value = serde_json::from_str(req.body.as_deref().unwrap()).unwrap();
            let input = &body["variables"]["input"];
            assert_eq!(input["expectedHeadOid"], "a".repeat(40));
            assert_eq!(input["branch"]["repositoryNameWithOwner"], "sample/notes");
            assert!(input["fileChanges"]["additions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|c| c["path"] == "manifest.json"));
            writes.set(writes.get() + 1);
            return response(
                json!({"data":{"createCommitOnBranch":{"commit":{"oid":"c".repeat(40)}}}}),
            );
        }
        if req.url.contains("/git/commits/") {
            return response(
                json!({"tree":{"sha":"b".repeat(40)},"parents":[],"message":"fixture"}),
            );
        }
        if req.url.contains("/git/ref/heads/") {
            return response(json!({"object":{"sha":"a".repeat(40)}}));
        }
        if req.url.contains("/git/trees/") {
            return response(
                json!({"tree":[{"path":"README.md","type":"blob","sha":"d".repeat(40)}]}),
            );
        }
        response(json!({"private":false}))
    });
    let session = Session {
        store: &store,
        target,
        git: Git::simulated(&store, api),
    };
    let old = json!({"approvedTarget":{"visibility":"private","key":session.target.key}});
    assert!(session.review_needed(&old).unwrap());
    let result = transport::locked(&store, || {
        direct(&session, Transfer::header(&store)?, &args)
    })
    .unwrap()
    .unwrap();
    assert!(result["reviewed"][0].as_str().unwrap().contains("public"));
    assert_eq!(count.get(), 1);
    let meta = Transfer::header(&store).unwrap().meta;
    assert_eq!(meta["approvedTarget"]["visibility"], "public");
    assert_eq!(meta["baselineHead"], "c".repeat(40));
    assert!(meta["initialUpload"].is_null());
    assert!(!session.review_needed(&meta).unwrap());
}
