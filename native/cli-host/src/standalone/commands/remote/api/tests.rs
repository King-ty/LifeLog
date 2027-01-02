use super::*;
use std::rc::Rc;

fn fake(gitee: bool, respond: impl Fn(http::Request) -> Result<http::Response> + 'static) -> Api {
    let service = if gitee { "gitee" } else { "github" };
    let mut api = Api::new(
        &json!({"provider":service,"owner":"sample","repo":"notes","branch":"folder/日志"}),
    )
    .unwrap();
    api.send = Box::new(respond);
    api
}
fn response(body: Value) -> Result<http::Response> {
    Ok(http::Response {
        status: 200,
        headers: BTreeMap::new(),
        body: body.to_string(),
    })
}

#[test]
fn provider_objects_are_bound_to_the_branch_and_their_content() {
    for gitee in [false, true] {
        let origin = if gitee {
            "https://gitee.com/api/v5"
        } else {
            "https://api.github.com"
        };
        let token = "ephemeral";
        let root = "a".repeat(40);
        let head = "b".repeat(40);
        let hash = super::super::tree::blob_oid("备份\n".as_bytes());
        let blob = hash.clone();
        let api = fake(gitee, move |req| {
            assert_eq!(req.method, "GET");
            assert_eq!(req.headers["Authorization"], format!("Bearer {token}"));
            assert_eq!(req.headers["Cache-Control"], "no-store");
            let path = req
                .url
                .strip_prefix(&format!("{origin}/repos/sample/notes/"))
                .unwrap();
            let reference = if gitee { "branches/" } else { "git/ref/heads/" };
            let commit = if gitee { "commits/" } else { "git/commits/" };
            if let Some(branch) = path.strip_prefix(reference) {
                assert_eq!(branch, "folder%2F%E6%97%A5%E5%BF%97");
                return response(if gitee {
                    json!({"commit":{"sha":"b".repeat(40)}})
                } else {
                    json!({"object":{"sha":"b".repeat(40)}})
                });
            }
            if let Some(id) = path.strip_prefix(commit) {
                assert_eq!(id, "b".repeat(40));
                let data = json!({"tree":{"sha":"a".repeat(40)},"message":"fixture"});
                return response(if gitee {
                    json!({"commit":data,"parents":[]})
                } else {
                    json!({"tree":data["tree"],"message":"fixture","parents":[]})
                });
            }
            if let Some(id) = path.strip_prefix("git/trees/") {
                assert_eq!(id, "a".repeat(40));
                return response(
                    json!({"tree":[{"type":"blob","sha":blob,"path":"preferences.json"}]}),
                );
            }
            assert_eq!(path, format!("git/blobs/{blob}"));
            response(
                json!({"encoding":"base64","content":format!("{}\n",STANDARD.encode("备份\n"))}),
            )
        });
        let client = api.connect(token, &|| Ok(()));
        assert_eq!(
            client.read(&json!({"op":"fetch"})).unwrap(),
            json!({"head":head,"tree":root})
        );
        assert_eq!(
            client
                .read(&json!({"op":"tree","oid":root,"offset":0}))
                .unwrap()["tree"][0]["sha"],
            hash
        );
        assert_eq!(
            client.read(&json!({"op":"blobs","oids":[hash]})).unwrap(),
            json!(["备份\n"])
        );
    }
}
#[test]
fn reject_untrusted_paths_and_never_use_partial_or_wrong_objects() {
    for owner in ["a/b:inject", "..", "https://example.invalid"] {
        assert!(Api::new(
            &json!({"provider":"github","owner":owner,"repo":"notes","branch":"main"})
        )
        .is_err());
    }
    let api = fake(false, |_| {
        response(json!({"truncated":true,"tree":[],"encoding":"base64","content":"eA=="}))
    });
    let client = api.connect("ephemeral", &|| Ok(()));
    assert_eq!(
        client
            .read(&json!({"op":"tree","oid":"a".repeat(40),"offset":0}))
            .unwrap_err(),
        "sync.capacity"
    );
    assert_eq!(
        client
            .read(&json!({"op":"blobs","oids":["c".repeat(40)]}))
            .unwrap_err(),
        INVALID
    );
    assert_eq!(
        client
            .read(&json!({"op":"commit","oid":"../../x"}))
            .unwrap_err(),
        INVALID
    );
}
#[test]
fn revocation_stops_the_next_request_and_provider_errors_are_redacted() {
    let calls = Rc::new(Cell::new(0));
    let record = calls.clone();
    let api = fake(false, move |_| {
        record.set(record.get() + 1);
        response(json!({"object":{"sha":"d".repeat(40)}}))
    });
    let check = || {
        if calls.get() > 0 {
            Err("sync.revoked".to_owned())
        } else {
            Ok(())
        }
    };
    assert_eq!(
        api.connect("ephemeral", &check)
            .read(&json!({"op":"fetch"}))
            .unwrap_err(),
        "sync.revoked"
    );
    assert_eq!(calls.get(), 1);
    for (status, code) in [
        (401, "sync.unauthorized"),
        (403, "sync.forbidden"),
        (404, "sync.notFound"),
        (429, "sync.rateLimited"),
        (503, "sync.http#503"),
    ] {
        let api = fake(false, move |_| {
            Ok(http::Response {
                status,
                headers: BTreeMap::new(),
                body: "private error contents".into(),
            })
        });
        assert_eq!(
            api.connect("ephemeral", &|| Ok(())).head().unwrap_err(),
            code
        );
    }
    for lang in ["en", "zh-CN"] {
        let error = crate::commands::Reply::storage_error(lang, "sync.http#503");
        assert!(error.body.contains("503"));
        assert!(!error.body.contains("{status}"));
    }
}

#[test]
fn an_old_head_outside_the_local_cache_reads_its_own_tree() {
    use super::super::{transport::Git, Store};
    let tmp = tempfile::tempdir().unwrap();
    let store = Store::at(tmp.path().join("source")).unwrap();
    let provider = fake(false, |req| {
        assert!(req
            .url
            .ends_with(&format!("/git/commits/{}", "1".repeat(40))));
        response(json!({"tree":{"sha":"2".repeat(40)},"parents":[],"message":"prior"}))
    });
    let git = Git::simulated(&store, provider);
    assert_eq!(git.root(&"1".repeat(40)).unwrap(), "2".repeat(40));
}
mod divergence;
mod publication;
