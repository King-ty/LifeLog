//! Replace only the reviewed workspace. An imported link is evidence for a
//! later sync. It must never configure an endpoint or authorize a credential.
use super::{
    install,
    reader::Input,
    schema,
    transfer::{Result, Transfer, INVALID, STALE},
    Args,
};
use serde_json::{json, Value};
use std::{collections::HashMap, path::Path};

pub(super) fn increment(meta: &Value, k: &str, default: u64) -> Result<u64> {
    meta[k]
        .as_u64()
        .unwrap_or(default)
        .checked_add(1)
        .filter(|n| *n <= 9_007_199_254_740_991)
        .ok_or(INVALID.into())
}
fn retain_copies(prior: &Value, incoming: &Value) -> Result<Value> {
    let mut positions = HashMap::<&str, usize>::new();
    let mut rows = Vec::new();
    for row in [prior, incoming]
        .into_iter()
        .filter_map(Value::as_array)
        .flatten()
    {
        let id = row["id"].as_str().ok_or(INVALID)?;
        match positions.get(id) {
            Some(i) => rows[*i] = row.clone(),
            None => {
                positions.insert(id, rows.len());
                rows.push(row.clone());
            }
        }
    }
    Ok(Value::Array(rows))
}
fn hosted(key: &str) -> Option<String> {
    let (provider, rest) = key.split_once(':')?;
    if !matches!(provider, "github" | "gitee") || !lifelog_core::remote::portable(key) {
        return None;
    }
    let (repo, branch) = rest.split_once(':')?;
    // Keep the established URL-before-branch spelling of linkedRemote.
    let url = format!("https://{provider}.com/{repo}.git");
    Some(format!(
        r#"{{"url":{},"branch":{}}}"#,
        json!(url),
        json!(branch)
    ))
}
pub fn apply(
    args: &Args,
    source: &Transfer<'_>,
    mut input: Input,
    reviewed: Value,
) -> Result<Value> {
    if args.get("expect-review") != reviewed["version"].as_str() {
        return Err(STALE.into());
    }
    let workspace = &mut input.doc["workspace"];
    let files = schema::workspace(workspace, false)?;
    let workspace_id = &files["manifest.json"]["workspaceId"];
    let mut meta = source.meta.clone();
    let existing = meta.as_object_mut().ok_or(INVALID)?;
    for field in [
        "historyRemaining",
        "historyProgress",
        "initialUpload",
        "approvedTarget",
        "entryMonths",
        "pendingEntries",
    ] {
        existing.remove(field);
    }
    let recovery = &mut input.doc["recovery"];
    let id = recovery["linkedWorkspaceId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or_else(|| recovery["baseline"]["manifest"]["workspaceId"].as_str())
        .or_else(|| recovery["flight"]["captured"]["manifest"]["workspaceId"].as_str())
        .map(str::to_owned);
    let key = recovery["linkedRemoteKey"]
        .as_str()
        .filter(|s| lifelog_core::remote::portable(s));
    let scoped = key.is_some() && workspace_id.as_str() == id.as_deref();
    let headed = scoped && input.base.is_some() && schema::token(&recovery["baselineHead"]);
    meta["linkedWorkspaceId"] = json!(id);
    meta["linkedRemoteKey"] = json!(key);
    meta["linkedRemote"] = json!(key.and_then(hosted));
    meta["baseline"] = Value::Null;
    meta["baselineHead"] = Value::Null;
    let mut base = None;
    if headed {
        let confirmed = schema::workspace(&mut recovery["baseline"], false)?;
        meta["baseline"] = install::pack(
            &files,
            &input.entries,
            &confirmed,
            input.base.as_ref().ok_or(INVALID)?,
        )?;
        meta["baselineHead"] = recovery["baselineHead"].take();
        base = Some(super::rows::Snapshot {
            files: confirmed,
            rows: input.base.take().ok_or(INVALID)?,
        });
    }
    meta["flight"] = if scoped && !recovery["flight"].is_null() {
        super::receipt::repack(
            &mut recovery["flight"],
            base,
            input.flight.take(),
            meta["linkedRemoteKey"].as_str().ok_or(INVALID)?,
        )?
    } else {
        Value::Null
    };
    meta["recoveryPending"] = json!(headed || !meta["flight"].is_null());
    meta["joinBackups"] = retain_copies(&source.meta["joinBackups"], &recovery["joinBackups"])?;
    meta["conflicts"] = recovery["conflicts"].take();
    for key in [
        "remote",
        "entryUndo",
        "lastSyncedAt",
        "autoBlocked",
        "autoBlockedError",
    ] {
        meta[key] = Value::Null;
    }
    meta["nextAutoAttemptAt"] = json!(0);
    meta["dirty"] = json!(true);
    meta["revision"] = json!(increment(&source.meta, "revision", 0)?);
    meta["localRevision"] = json!(increment(
        &source.meta,
        "localRevision",
        source.meta["revision"].as_u64().unwrap_or_default()
    )?);
    meta["connectionRevision"] = json!(increment(&source.meta, "connectionRevision", 0)?);
    install::pending(&mut meta)?;
    let result = json!({"status":"restored","version":reviewed["version"],"counts":reviewed["counts"],"revision":meta["revision"]});
    source.check()?;
    if args.has("backup") {
        let dest = args.get("backup").ok_or(super::DEST)?;
        super::save(source, Path::new(dest))?;
    }
    install::commit(source, &files, &input.entries, meta)?;
    Ok(result)
}
