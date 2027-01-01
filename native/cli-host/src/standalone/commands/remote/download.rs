//! A fresh device can install a complete remote snapshot without uploading
//! anything. Hold no record lock during fetch, validation or staging.
use super::{
    super::{archive::install, contract, transfer::Files},
    sync::{receipt, Session, CHANGED},
    tree, Args, Header, Result, Transfer,
};
use serde_json::{json, Value};

use lifelog_core::join::shape;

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

pub fn download(s: &Session<'_>, h: Header, args: &Args) -> Result<Option<Value>> {
    let source = Transfer::inspect(s.store)?;
    if h.meta != source.meta {
        return Err(CHANGED.into());
    }
    let (head, root) = s.git.fetch()?.ok_or(CHANGED)?;
    let layout = tree::inspect_layout(&s.git, &root)?;
    if source.meta["linkedWorkspaceId"].is_string()
        && source.meta["linkedWorkspaceId"] != layout.data.files["manifest.json"]["workspaceId"]
        && !args.has("merge-workspace")
    {
        return Err("cli.mergeWorkspaceRequired".into());
    }
    let result = super::upgrade::ensure(s, &source, args, &head, &layout)?;
    let head = &result.head;
    let remote = layout.data;
    if !source.days.is_empty() || !empty(&source.files) || !adopt(&source.files, &remote.files) {
        let merged = super::integrate::join(s, &source, args, head, remote)?;
        return result.reviewed(merged).map(Some);
    }
    let packed = json!({"kind":"timeflow-base-v1","id":remote.files["manifest.json"]["workspaceId"],"originals":{}});
    let mut m = s.linked(&source, packed, head)?;
    m["syncOwner"] = Value::Null;
    let out = receipt(&m, &s.target);
    install::guarded(&source, &remote.files, &remote.rows, m, true, || {
        if s.git.fetch()?.as_ref().map(|v| &v.0) != Some(head) {
            return Err(CHANGED.into());
        }
        Ok(())
    })?;
    result.reviewed(out).map(Some)
}
