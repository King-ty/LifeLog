//! Validation shared by the explicit old-JSON converter and the ZIP reader.
use super::{
    document,
    transfer::{check_files, Files, Result, INVALID, TABLES},
};
use lifelog_core::remote::portable;
use serde_json::{json, Value};

/// Only the explicit converter may upgrade an old feature declaration.
/// The entry body is validated by its stream, separately for every table.
pub fn workspace(value: &mut Value, legacy: bool) -> Result<Files> {
    if !value.is_object()
        || !value["entries"].as_array().is_some_and(Vec::is_empty)
        || !value["entryWindow"].is_null()
    {
        return Err(INVALID.into());
    }
    if legacy {
        let features = value
            .get_mut("manifest")
            .and_then(|m| m.get_mut("requiredFeatures"))
            .and_then(Value::as_array_mut)
            .ok_or(INVALID)?;
        if !features.iter().any(|v| v == "entry-days-v1") {
            features.push(json!("entry-days-v1"));
        }
    }
    let mut files = Files::from([
        ("manifest.json".to_owned(), value["manifest"].clone()),
        ("preferences.json".to_owned(), value["preferences"].clone()),
    ]);
    for (name, folder) in TABLES {
        if legacy && value.get(name).is_none() && !matches!(name, "tags" | "categories") {
            value[name] = json!([]);
        }
        for row in value[name].as_array().ok_or(INVALID)? {
            let id = row["id"].as_str().ok_or(INVALID)?;
            if files
                .insert(format!("{folder}/{id}.json"), row.clone())
                .is_some()
            {
                return Err(INVALID.into());
            }
        }
    }
    check_files(&files)?;
    value.as_object_mut().ok_or(INVALID)?.retain(|key, _| {
        matches!(key.as_str(), "manifest" | "preferences" | "entries")
            || TABLES.iter().any(|(k, _)| k == key)
    });
    Ok(files)
}
pub fn token(val: &Value) -> bool {
    val.as_str().is_some_and(|s| {
        (1..=128).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
    })
}
pub fn metadata(current: &Value, mut r: Value, at: &str) -> Result<Value> {
    if !r.is_object() {
        return Err(INVALID.into());
    }
    for name in ["linkedRemoteKey", "linkedWorkspaceId", "baselineHead"] {
        if !r[name].is_null() && !r[name].is_string() {
            return Err(INVALID.into());
        }
    }
    for name in ["conflicts", "joinBackups"] {
        if r.get(name).is_none() {
            r[name] = json!([]);
        }
        if !r[name].is_array() {
            return Err(INVALID.into());
        }
    }
    for item in r["conflicts"].as_array_mut().ok_or(INVALID)? {
        let k = item["collection"].as_str().ok_or(INVALID)?;
        if !item["id"].is_string()
            || !(matches!(k, "entries" | "preferences") || TABLES.iter().any(|t| t.0 == k))
            || ["local", "remote", "base"]
                .iter()
                .any(|v| item.get(*v).is_none())
        {
            return Err(INVALID.into());
        }
        item.as_object_mut().ok_or(INVALID)?.retain(|key, _| {
            matches!(
                key.as_str(),
                "id" | "collection"
                    | "entityId"
                    | "local"
                    | "remote"
                    | "base"
                    | "previousLocal"
                    | "groupId"
            )
        });
    }
    let same = |v: &Value| v["manifest"]["workspaceId"] == current["manifest"]["workspaceId"];
    if !r["baseline"].is_null() && !same(&r["baseline"]) {
        return Err(INVALID.into());
    }
    let f = &r["flight"];
    if !f.is_null()
        && (!token(&f["expectedHead"])
            || !token(&f["batchId"])
            || !same(&f["sent"])
            || !same(&f["captured"]))
    {
        return Err(INVALID.into());
    }
    for join in r["joinBackups"].as_array().ok_or(INVALID)? {
        if !join["id"].is_string() || !join["workspace"].is_object() {
            return Err(INVALID.into());
        }
    }
    // Imported links are identities only. Never reconstruct them from a
    // serialized URL or runtime settings supplied by the input document.
    let key = f["remoteKey"]
        .as_str()
        .or_else(|| r["linkedRemoteKey"].as_str())
        .filter(|s| portable(s))
        .map(str::to_owned);
    let baseline = r["baseline"].take();
    let safe = json!({"baselineHead":r["baselineHead"],"linkedWorkspaceId":r["linkedWorkspaceId"],
      "linkedRemoteKey":key,"conflicts":r["conflicts"].take(),"joinBackups":r["joinBackups"].take(),"flight":r["flight"].take()});
    document::build(current.clone(), baseline, &safe, at)
}
