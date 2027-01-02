//! Workspace lifecycle. Only an empty initialization uses the complete
//! snapshot API. Never attach local state to an unverified checkout.
use super::{
    contract,
    entry::uid,
    store::{content_check, supported, validate_rows, Store},
    wire, Args, Reply,
};
use jiff::Timestamp;
use lifelog_core::{
    changes::Month,
    index::{Catalog, Selection},
    json::data_file,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

pub(super) fn initialize(args: &Args) -> Option<Reply> {
    let store = Store::for_command(args, args.root()?)?;
    if !store.call("workspace_manifest", json!({})).ok()?.is_null() {
        return Reply::invalid(args.locale(), "occupied");
    }
    let snapshot = store.call("workspace_read", json!({})).ok()?;
    if !snapshot["files"].as_object()?.is_empty() || !snapshot["meta"].is_null() {
        return Some(Reply::storage_error(args.locale(), "storage.journal"));
    }
    let now = wire::iso(Timestamp::now().as_millisecond())?;
    let mut files = BTreeMap::new();
    files.insert(
        "manifest.json".to_owned(),
        data_file(&json!({
            "format":"timelog","schemaVersion":1,"workspaceId":uid(),"createdAt":now,
            "requiredFeatures":["entries-v1","taxonomy-v1","entry-days-v1"]}))?,
    );
    files.insert(
        "preferences.json".to_owned(),
        data_file(&json!({
        "timezoneMode":"auto","weekStartsOn":1,"fixedTimeZone":wire::system_zone()}))?,
    );
    for default in contract()["defaults"].as_array()? {
        let mut item = default.clone();
        let id = uid();
        item["id"] = json!(id);
        item["createdAt"] = json!(now);
        item["updatedAt"] = json!(now);
        files.insert(format!("categories/{id}.json"), data_file(&item)?);
    }
    let meta = json!({"version":1,"revision":1,"localRevision":1,"dirty":true,
        "deviceId":uid(),"remote":null,"baseline":null,"baselineHead":null,"conflicts":[],
        "lastSyncedAt":null,"flight":null,"autoSync":true,"linkedRemote":null,"linkedRemoteKey":null});
    let reply = Reply::output(
        json!({"status":"initialized","path":store.root.to_str()?}),
        args.has("json"),
    )?;
    let commit = json!({"expected":snapshot["version"].as_str()?,"meta":meta,"files":files,
        "entryIndex":{"catalog":serde_json::to_string(&Catalog::empty()).ok()?,"monthCatalogs":{}}});
    Some(match store.call("workspace_commit", commit) {
        Ok(data) if data["version"].is_string() => reply,
        Ok(_) => Reply::storage_error(args.locale(), "entryEdit.changed"),
        Err(e) => Reply::storage_error(args.locale(), &e),
    })
}

fn scan_month(
    store: &Store,
    files: &BTreeMap<String, Value>,
    folder: &str,
    stamp: &str,
) -> Option<Month> {
    let mut month = Month::empty();
    let mut offset = 0usize;
    loop {
        let page = store
            .call(
                "workspace_index_page",
                json!({"month":folder,"stamp":stamp,"offset":offset}),
            )
            .ok()?;
        let batch = page["files"].as_object()?;
        let more = page["more"].as_bool()?;
        if more && batch.is_empty() {
            return None;
        }
        for (path, text) in batch {
            let day = path.strip_prefix("entries/")?.strip_suffix(".json")?;
            let rows: Vec<Value> = serde_json::from_str(text.as_str()?).ok()?;
            validate_rows(files, &rows)?;
            month.add_day(folder, day, &rows)?;
        }
        if !more {
            break;
        }
        offset = offset.checked_add(batch.len())?;
    }
    Some(month)
}

/// None rejects the projection. Some(None) means a changed stamp requires a
/// new catalog guard. Checkpoints are disposable and never authorize a write.
pub(super) fn recover_index(store: &Store, data: &Value) -> Option<Option<Catalog>> {
    let fresh = data["fresh"].as_bool()?;
    let repair = &data["repair"];
    let mut files = BTreeMap::new();
    for (key, raw) in repair["files"].as_object()? {
        files.insert(key.clone(), serde_json::from_str(raw.as_str()?).ok()?);
    }
    supported(files.get("manifest.json")?)?;
    content_check(&files)?;
    let mut seen = BTreeSet::new();
    let mut catalog = Catalog::empty();
    for (folder, checkpoint) in repair["months"].as_object()?.iter().rev() {
        let stamp = checkpoint["stamp"].as_str()?;
        let cached = checkpoint["body"]
            .as_str()
            .filter(|_| !fresh)
            .and_then(|raw| Month::parse(raw, folder));
        if let Some(part) = cached {
            part.append_to(folder, &mut catalog, &mut seen)?;
        } else {
            let part = scan_month(store, &files, folder, stamp)?;
            part.append_to(folder, &mut catalog, &mut seen)?;
            if store
                .call(
                    "workspace_index",
                    json!({"month":folder,"stamp":stamp,
                "body":serde_json::to_string(&part).ok()?}),
                )
                .ok()?
                != true
            {
                return Some(None);
            }
        }
    }
    catalog.check()?;
    let saved = store
        .call(
            "workspace_index",
            json!({"month":"","stamp":data["stamp"].as_str()?,
        "body":serde_json::to_string(&catalog).ok()?}),
        )
        .ok()?;
    Some((saved == true && !fresh).then_some(catalog))
}

fn git_bytes(store: &Store, op: &str) -> Option<u64> {
    store
        .call(
            "git_cache",
            json!({"operation":{"target":null,"command":{"op":op}}}),
        )
        .ok()?
        .as_u64()
        .filter(|n| *n < 1 << 53)
}
fn clear(store: &Store) -> Option<u64> {
    let token = store.call("sync_acquire", json!({})).ok()?;
    if token.as_str()?.is_empty() {
        return None;
    }
    let amount = git_bytes(store, "size")
        .filter(|_| git_bytes(store, "clear") == Some(0) && git_bytes(store, "size") == Some(0));
    store.call("sync_release", json!({"token":token})).ok()?;
    amount
}
pub(super) fn inspect(args: &Args) -> Option<Reply> {
    let store = Store::open(args)?;
    let index = store.index()?;
    let view = store.view(&index, &Selection::default())?;
    let body = if args.command() == "cache" {
        match args.subcommand() {
            "clear" => json!({"status":"cleared","bytes":clear(&store)}),
            "" | "info" | "status" => {
                let bytes = git_bytes(&store, "size");
                json!({"backend":"shared-host","sharedCacheBytes":bytes,"gitCacheBytes":bytes})
            }
            _ => return Some(Reply::storage_error(args.locale(), "cache.usage")),
        }
    } else {
        let mut ids = BTreeSet::new();
        for month in index.catalog.months.keys() {
            for row in store.month(&index, &view, month)? {
                if !ids.insert(row["id"].as_str()?.to_owned()) {
                    return None;
                }
            }
        }
        if ids.len() as u64 != index.catalog.count {
            return None;
        }
        json!({"valid":true,"workspaceId":view.files.get("manifest.json")?["workspaceId"],
            "entries":ids.len(),"totalEntries":index.catalog.count,"conflicts":view.meta["conflicts"].as_array()?.len(),
            "backend":"shared-host","gitCacheBytes":git_bytes(&store,"size"),
            "remoteConfigured":!view.meta["remote"].is_null(),"transactionRecovery":"ok","language":args.locale()})
    };
    Reply::output(body, args.has("json"))
}
