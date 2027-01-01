//! A fresh device can install a complete remote snapshot without uploading
//! anything. Hold no record lock during fetch, validation or staging.
use super::{
    super::{archive::install, contract, store, transfer::Files},
    sync::{receipt, Session, CHANGED},
    transport::INVALID,
    tree, Header, Result, Transfer,
};
use serde_json::{json, Value};

fn shape(value: &Value) -> Value {
    let mut v = value.clone();
    if let Some(obj) = v.as_object_mut() {
        for key in ["id", "createdAt", "updatedAt"] {
            obj.remove(key);
        }
    }
    v
}

pub fn empty(files: &Files) -> bool {
    let prefs = &files["preferences.json"];
    let Some(defaults) = contract()["defaults"].as_array() else {
        return false;
    };
    if prefs["timezoneMode"] != "auto"
        || prefs["weekStartsOn"] != 1
        || files.len() != defaults.len() + 2
    {
        return false;
    }
    defaults.iter().all(|item| {
        files
            .iter()
            .filter(|(path, _)| path.starts_with("categories/"))
            .filter(|(_, v)| shape(v) == *item)
            .count()
            == 1
    })
}
// Do not silently discard even one unmatched default category. The regular
// join handles those cases, including duplicate semantic matches.
fn adopt(local: &Files, remote: &Files) -> bool {
    let features = &remote["manifest.json"]["requiredFeatures"];
    local["manifest.json"]["workspaceId"] != remote["manifest.json"]["workspaceId"]
        && local["manifest.json"]["requiredFeatures"]
            .as_array()
            .is_some_and(|list| {
                list.iter()
                    .all(|f| features.as_array().is_some_and(|v| v.contains(f)))
            })
        && local
            .iter()
            .filter(|(path, _)| path.starts_with("categories/"))
            .all(|(key, cat)| {
                let expected = shape(cat);
                !remote.contains_key(key)
                    && remote
                        .iter()
                        .filter(|(k, _)| k.starts_with("categories/"))
                        .filter(|(_, v)| shape(v) == expected)
                        .take(2)
                        .count()
                        == 1
            })
}

pub fn download(s: &Session<'_>, h: Header, info: &Value) -> Result<Option<Value>> {
    let manifest: Value =
        serde_json::from_str(info["manifest"].as_str().ok_or(INVALID)?).map_err(|_| INVALID)?;
    if store::supported(&manifest).is_none() {
        return Ok(None);
    }
    let source = Transfer::inspect(s.store)?;
    if h.meta != source.meta {
        return Err(CHANGED.into());
    }
    if !source.days.is_empty() || !empty(&source.files) {
        return Ok(None);
    }
    let (head, root) = s.git.fetch()?.ok_or(CHANGED)?;
    let remote = tree::snapshot(&s.git, &root)?;
    if !adopt(&source.files, &remote.files) {
        return Ok(None);
    }
    let packed = json!({"kind":"timeflow-base-v1","id":remote.files["manifest.json"]["workspaceId"],"originals":{}});
    let mut m = s.linked(&source, packed, &head)?;
    m["syncOwner"] = Value::Null;
    let out = receipt(&m, &s.target);
    install::guarded(&source, &remote.files, &remote.rows, m, true, || {
        if s.git.fetch()?.as_ref().map(|v| &v.0) != Some(&head) {
            return Err(CHANGED.into());
        }
        Ok(())
    })?;
    Ok(Some(out))
}
