use super::{
    store::{present, Store, View},
    wire, Args, Reply,
};
use jiff::{tz::TimeZone, Timestamp};
use lifelog_core::index::Selection;
use serde_json::{json, Value};

fn active(row: &Value) -> bool {
    row["deletedAt"].is_null() && row["endedAt"].is_null()
}

pub(super) fn info(row: &Value) -> Option<Value> {
    let mut result = json!({"id":row["id"],"version":wire::digest(row)?,"text":row["description"],
     "startedAt":row["startedAt"],"endedAt":row["endedAt"]});
    for field in ["categoryId", "taskId", "planId", "projectId", "habitId"] {
        if !row[field].is_null() {
            result[field] = row[field].clone();
        }
    }
    if !row["tagIds"].as_array()?.is_empty() {
        result["tagIds"] = row["tagIds"].clone();
    }
    Some(result)
}

fn describe(args: &Args, store: &Store) -> Option<Reply> {
    let now = Timestamp::now();
    let index = store.index()?;
    let view = store.view(&index, &index.catalog.select(None, true)?)?;
    let preferences = &view.files.get("preferences.json")?;
    let zone = if args.has("timezone") {
        let Some(v) = args.get("timezone") else {
            return Reply::failure(args.locale(), "invalid_time");
        };
        v.to_owned()
    } else if preferences["timezoneMode"] == "fixed" {
        preferences["fixedTimeZone"].as_str()?.to_owned()
    } else {
        wire::system_zone()
    };
    let Ok(tz) = TimeZone::get(&zone) else {
        return Reply::failure(args.locale(), "invalid_time");
    };
    if view.meta["historyRemaining"].as_u64().unwrap_or(0) > 0 {
        return Reply::failure(args.locale(), "incomplete");
    }
    let workspace = wire::digest(&json!([
        view.files.get("manifest.json")?["workspaceId"],
        view.meta["deviceId"]
    ]))?;
    let mut rows = view
        .entries
        .iter()
        .filter(|row| active(row))
        .collect::<Vec<_>>();
    rows.sort_by(|a, b| {
        wire::instant(&b["startedAt"])
            .cmp(&wire::instant(&a["startedAt"]))
            .then_with(|| a["id"].as_str().cmp(&b["id"].as_str()))
    });
    let running = rows.into_iter().map(info).collect::<Option<Vec<_>>>()?;
    Reply::agent(
        json!({"workspace":&workspace[..24],"now":wire::iso(now.as_millisecond())?,
        "timeZone":zone,"today":now.to_zoned(tz).date().to_string(),"running":running}),
    )
}

pub(super) fn context(args: &Args) -> Option<Reply> {
    if !present(&args.root()?) {
        return Reply::failure(args.locale(), "uninitialized");
    }
    let store = Store::open(args)?;
    // The agent uses the same lease as apply and receipt. Release the lease
    // even if an incomplete index requires the normal repair path.
    let token = match store.agent_lease() {
        Ok(token) => token,
        Err(code) => return Reply::failure(args.locale(), code),
    };
    let result = describe(args, &store);
    store.call("sync_release", json!({"token":token})).ok()?;
    result
}

pub(super) fn cli_zone(args: &Args) -> Option<String> {
    if args.has("timezone") {
        Some(args.get("timezone")?.to_owned())
    } else {
        Some(wire::system_zone())
    }
}

pub(super) fn status(args: &Args) -> Option<Reply> {
    let store = Store::open(args)?;
    store
        .call("workspace_manifest", Value::Null)
        .ok()?
        .as_str()?;
    let index = store.index()?;
    let view = store.view(&index, &index.catalog.select(None, true)?)?;
    // Tombstones are part of the physical count. Never confuse this with
    // the count of live entries. Dispose of each month before the next.
    let mut count = 0;
    for folder in index.catalog.months.keys() {
        let batch = store.month(&index, &view, folder)?;
        count += batch
            .iter()
            .filter(|row| row["deletedAt"].is_null())
            .count();
    }
    let View { meta, entries, .. } = view;
    let dirty = meta["dirty"] != false
        || !meta["initialUpload"].is_null()
        || meta["historyRemaining"].as_u64().unwrap_or(0) > 0;
    let running = entries.into_iter().filter(active).collect::<Vec<_>>();
    Reply::output(
        json!({"path":store.root,"timeZone":cli_zone(args)?,
        "entryCount":count,"running":running,"conflicts":meta["conflicts"].as_array()?.len(),
        "lastSyncedAt":meta["lastSyncedAt"],"dirty":dirty}),
        args.has("json"),
    )
}

pub(super) fn list(args: &Args) -> Option<Reply> {
    let store = Store::open(args)?;
    let index = store.index()?;
    let mut output = Vec::new();
    let mut filters = Vec::new();
    let mut catalog_view = None;
    if args.has("task") || args.has("plan") || !args.has("date") {
        let catalog = catalog_view.insert(store.view(&index, &Selection::default())?);
        for (option, folder, field) in [("task", "tasks/", "taskId"), ("plan", "plans/", "planId")]
        {
            if !args.has(option) {
                continue;
            }
            let Some(id) = args
                .get(option)
                .and_then(|prefix| super::entry::by_prefix(catalog, folder, prefix))
                .and_then(|v| v["id"].as_str())
            else {
                return Reply::invalid(args.locale(), option);
            };
            filters.push((field, id.to_owned()));
        }
    }
    if args.has("date") {
        let label = cli_zone(args)?;
        if TimeZone::get(&label).is_err() {
            return Reply::invalid(args.locale(), "zone");
        }
        let Some((start, end)) = args
            .get("date")
            .and_then(|day| wire::dates(day, day, &label))
        else {
            return Reply::invalid(args.locale(), "date");
        };
        let scope = index.catalog.select(Some((start, end)), false)?;
        let view = store.view(&index, &scope)?;
        // Dated lists use the same completed-entry membership as reports.
        for row in view.entries {
            if args.has("deleted") || !row["deletedAt"].is_null() || row["endedAt"].is_null() {
                continue;
            }
            if wire::instant(&row["startedAt"])? < end && wire::instant(&row["endedAt"])? > start {
                output.push(row);
            }
        }
    } else {
        for folder in index.catalog.months.keys() {
            let page = store.month(&index, catalog_view.as_ref()?, folder)?;
            output.extend(
                page.into_iter()
                    .filter(|row| row["deletedAt"].is_null() != args.has("deleted")),
            );
        }
    }
    output.retain(|row| filters.iter().all(|(field, id)| row[*field] == id.as_str()));
    Reply::output(Value::Array(output), args.has("json"))
}
