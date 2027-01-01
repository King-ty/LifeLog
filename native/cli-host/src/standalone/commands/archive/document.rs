//! The allowlist is also the only map from ZIP member names to JSON arrays.
//! No archive name is ever appended to a path on the local filesystem.
use super::transfer::{path_of, Files, Result, BASE, INVALID, TABLES};
use lifelog_core::remote::portable;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub fn folder(name: &str, row: &Value) -> Result<String> {
    let path = path_of(row).ok_or(INVALID)?;
    Ok(format!("{name}/{}", &path[8..15]))
}
pub fn bindings(doc: &Value) -> Result<Vec<(String, String)>> {
    let mut result = vec![(
        "recovery/conflicts".to_owned(),
        "/recovery/conflicts".to_owned(),
    )];
    let mut register = |name: &str, ptr: &str| {
        result.push((format!("{name}/entries"), format!("{ptr}/entries")));
        for (k, _) in TABLES {
            result.push((format!("{name}/{k}"), format!("{ptr}/{k}")));
        }
    };
    register("workspace", "/workspace");
    let r = &doc["recovery"];
    if !r["baseline"].is_null() {
        register("baseline", "/recovery/baseline");
    }
    if !r["flight"].is_null() {
        for key in ["captured", "sent"] {
            register(&format!("flight/{key}"), &format!("/recovery/flight/{key}"));
        }
    }
    for (i, snapshot) in r["joinBackups"]
        .as_array()
        .ok_or(INVALID)?
        .iter()
        .enumerate()
    {
        for k in ["workspace", "baseline"] {
            if k == "workspace" || !snapshot[k].is_null() {
                register(
                    &format!("joins/{i}/{k}"),
                    &format!("/recovery/joinBackups/{i}/{k}"),
                );
            }
        }
    }
    Ok(result)
}

pub fn catalog(files: &Files) -> Result<Value> {
    let mut obj = json!({"entries":[],"manifest":files["manifest.json"],"preferences":files["preferences.json"]});
    for (key, folder) in TABLES {
        let prefix = format!("{folder}/");
        obj[key] = Value::Array(
            files
                .range(prefix.clone()..)
                .take_while(|(k, _)| k.starts_with(&prefix))
                .map(|(_, row)| row.clone())
                .collect(),
        );
    }
    Ok(obj)
}

pub fn identity(remote: &Value) -> Option<String> {
    let branch = remote["branch"].as_str()?.trim();
    let path = remote["url"].as_str()?.trim();
    if remote["kind"] == "path" {
        return Some(format!("git-path:{}#{branch}", path.trim_end_matches('/')));
    }
    if remote["kind"] == "url" {
        return Some(format!("git-url:{path}#{branch}"));
    }
    if !remote["kind"].is_null() {
        return None;
    }
    let mut host = path.to_ascii_lowercase();
    if let Some(s) = host.strip_prefix("git@") {
        let (domain, repo) = s.split_once(':')?;
        host = format!("ssh://git@{domain}/{repo}");
    }
    let url = url::Url::parse(&host).ok()?;
    if url.query().is_some() || url.fragment().is_some() || url.password().is_some() {
        return None;
    }
    match url.scheme() {
        "https" if url.username().is_empty() && url.port().is_none() => (),
        "ssh" if url.username() == "git" && matches!(url.port(), None | Some(22)) => (),
        _ => return None,
    }
    let provider = match url.host_str()? {
        "github.com" => "github",
        "gitee.com" => "gitee",
        _ => return None,
    };
    let path = url.path().strip_prefix('/')?.trim_end_matches('/');
    let repo = path.strip_suffix(".git").unwrap_or(path);
    let key = format!("{provider}:{repo}:{branch}");
    portable(&key).then_some(key)
}
pub fn portable_id(value: &str) -> String {
    if portable(value) {
        return value.to_owned();
    }
    let mut h = Sha256::new();
    h.update(b"lifelog-portable-remote\n");
    h.update(value.as_bytes());
    format!("git-local:{:x}", h.finalize())
}
pub fn linked(meta: &Value) -> Option<String> {
    if let Some(s) = meta["linkedRemote"].as_str().filter(|v| !v.is_empty()) {
        if let Ok(remote) = serde_json::from_str(s) {
            if let Some(key) = identity(&remote) {
                return Some(key);
            }
        }
    }
    meta["linkedRemoteKey"]
        .as_str()
        .filter(|key| !key.is_empty())
        .map(str::to_owned)
}
fn recovery_key(meta: &Value) -> Option<String> {
    if let Some(key) = meta["flight"]["remoteKey"]
        .as_str()
        .filter(|s| !s.is_empty())
    {
        return portable(key).then(|| key.to_owned());
    }
    let key = linked(meta);
    if key.as_deref().is_some_and(portable) {
        return key;
    }
    if key.is_none() && meta["baseline"].is_null() && meta["flight"].is_null() {
        return None;
    }
    identity(&meta["remote"]).map(|k| portable_id(&k))
}

/// Rebuild portable metadata field by field. Do not copy local storage keys,
/// remote addresses, leases, agent receipts or pending publication plans.
pub fn build(workspace: Value, baseline: Value, meta: &Value, at: &str) -> Result<Value> {
    let list = |k: &str| -> Result<Vec<Value>> {
        if meta[k].is_null() {
            Ok(vec![])
        } else {
            meta[k].as_array().cloned().ok_or(INVALID.into())
        }
    };
    let mut joins = Vec::new();
    for mut v in list("joinBackups")? {
        if !v.is_object() {
            return Err(INVALID.into());
        }
        joins.push(json!({"id":v["id"],"createdAt":v["createdAt"],"targetWorkspaceId":v["targetWorkspaceId"],
        "workspace":v["workspace"].take(),"baseline":v["baseline"].take()}));
    }
    let f = &meta["flight"];
    let flight = if f.is_null() {
        Value::Null
    } else {
        if [&f["sent"], &f["captured"]]
            .iter()
            .any(|v| v["kind"] == "timeflow-base-v1")
        {
            return Err(BASE.into());
        }
        json!({"batchId":f["batchId"],"expectedHead":f["expectedHead"],"captured":f["captured"],"sent":f["sent"]})
    };
    let id = meta["linkedWorkspaceId"]
        .as_str()
        .or_else(|| baseline["manifest"]["workspaceId"].as_str());
    let recovery = json!({"conflicts":list("conflicts")?,"flight":flight,"joinBackups":joins,"baseline":baseline,
     "baselineHead":meta["baselineHead"],"linkedWorkspaceId":id,"linkedRemoteKey":recovery_key(meta)});
    Ok(
        json!({"format":"timeflow-backup","version":1,"exportedAt":at,"workspace":workspace,"recovery":recovery}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn endpoints_never_travel_as_plain_text() {
        let path = json!({"kind":"path","url":"/synthetic/example/","branch":"dev"});
        let key = identity(&path).unwrap();
        assert_eq!(key, "git-path:/synthetic/example#dev");
        assert!(portable(&portable_id(&key)));
        let meta =
            json!({"remote":path,"baseline":{},"linkedRemoteKey":key,"deviceId":"private-marker"});
        let doc = build(Value::Null, Value::Null, &meta, "")
            .unwrap()
            .to_string();
        assert!(!doc.contains("synthetic") && !doc.contains("private-marker"));
        assert_eq!(
            identity(&json!({"url":"git@github.com:TEAM/DEMO.git","branch":"a/b"})).as_deref(),
            Some("github:team/demo:a/b")
        );
        assert!(identity(&json!({"url":"https://example.invalid/guide","branch":"dev"})).is_none());
    }
}
