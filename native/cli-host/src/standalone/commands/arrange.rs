//! Review, organize, and undo only the selected records, preserving siblings.
use super::{
    entry::{category, tag_ids, uid},
    read::cli_zone,
    store::{Store, View},
    transaction::Transaction,
    wire::{input, instant, iso},
    Args, Reply,
};
use jiff::{tz::TimeZone, Timestamp};
use lifelog_core::{
    entry::valid_time,
    index::{utc_day, Selection},
    organize::{self, Arrange},
};
use serde_json::{json, Value};

fn replace(view: &mut View, rows: &[Value], now: i64) -> Option<()> {
    for row in rows {
        valid_time(row, now)?;
        if let Some(current) = view.entries.iter_mut().find(|e| e["id"] == row["id"]) {
            *current = row.clone();
        } else {
            view.entries.push(row.clone());
        }
    }
    Some(())
}
fn undo(store: &Store, args: &Args, now: i64, at: &str) -> Option<Reply> {
    let index = store.index()?;
    let first = store.view(&index, &Selection::default())?;
    let receipt = &first.meta["entryUndo"];
    if receipt["workspaceId"] != first.files.get("manifest.json")?["workspaceId"] {
        return None;
    }
    let expected = receipt["after"].as_array()?;
    let originals = receipt["before"].as_array()?;
    let mut scope = Selection::default();
    for row in expected {
        scope.ids.insert(row["id"].as_str()?.to_owned());
    }
    for row in originals {
        scope.days.insert(utc_day(instant(&row["startedAt"])?)?);
    }
    let mut tx = Transaction::open(store, index, scope)?;
    let v = &mut tx.draft;
    if v.meta["entryUndo"] != *receipt || expected.is_empty() {
        return None;
    }
    let mut restored = Vec::new();
    for entry in expected {
        let id = &entry["id"];
        if !v.entries.contains(entry)
            || v.meta["conflicts"]
                .as_array()?
                .iter()
                .any(|c| c["collection"] == "entries" && c["entityId"] == *id)
        {
            return None;
        }
        let mut row = if let Some(old) = originals.iter().find(|e| e["id"] == *id) {
            old.clone()
        } else {
            let mut cleared = entry.clone();
            cleared["deletedAt"] = json!(at);
            cleared
        };
        row["updatedAt"] = json!(at);
        restored.push(row);
    }
    replace(v, &restored, now)?;
    v.meta["entryUndo"] = Value::Null;
    tx.save(args, json!({"undone":true}))
}

fn modify(view: &mut View, rows: &[Value], request: &Value, at: &str) -> Option<Vec<Value>> {
    let tags = &request["tags"];
    let mode = tags["mode"].as_str();
    let names = if mode.is_some() {
        tags["names"]
            .as_array()?
            .iter()
            .map(|v| v.as_str().map(str::trim))
            .filter(|s| *s != Some(""))
            .collect::<Option<Vec<_>>>()?
    } else {
        vec![]
    };
    let selected: Vec<String> = if mode == Some("remove") {
        view.files
            .iter()
            .filter(|(path, t)| {
                path.starts_with("tags/") && t["name"].as_str().is_some_and(|s| names.contains(&s))
            })
            .map(|(_, t)| t["id"].as_str().map(str::to_string))
            .collect::<Option<_>>()?
    } else {
        serde_json::from_value(tag_ids(view, &names.join(","), at)?).ok()?
    };
    let mut changed = false;
    let mut next = rows.to_vec();
    for row in &mut next {
        let previous = row.clone();
        if let Some(category) = request.get("categoryId") {
            row["categoryId"] = category.clone();
        }
        if let Some(mode) = mode {
            let current = serde_json::from_value(row["tagIds"].clone()).ok()?;
            row["tagIds"] = organize::tags(mode, current, selected.clone())?;
        }
        changed |= previous != *row;
        row["updatedAt"] = json!(at);
    }
    changed.then_some(next)
}

pub(super) fn organize(args: &Args) -> Option<Reply> {
    if args.has("backup") {
        return None;
    }
    let store = Store::open(args)?;
    let now = Timestamp::now().as_millisecond();
    let at = iso(now)?;
    if args.command() == "undo-entry-edit" {
        return undo(&store, args, now, &at);
    }
    let index = store.index()?;
    let prefixes = args.pos.get(1)?.split(',').collect::<Vec<_>>();
    if prefixes.len() > 100 || prefixes.iter().any(|v| v.is_empty()) {
        return None;
    }
    let resolved = store
        .call("workspace_resolve_ids", json!({"prefixes":prefixes}))
        .ok()?;
    let mut scope = Selection::default();
    let mut ids = Vec::new();
    for prefix in prefixes {
        let mut matching = resolved
            .as_array()?
            .iter()
            .filter_map(Value::as_str)
            .filter(|s| s.starts_with(prefix));
        let id = matching.next()?;
        if matching.next().is_some() || !scope.ids.insert(id.to_owned()) {
            return None;
        }
        ids.push(id);
    }
    let mode = match args.command() {
        "split" => "split",
        "merge" => "merge",
        "bulk-edit" => "bulk",
        _ => return None,
    };
    let mut request = json!({"kind":mode,"ids":ids});
    let cut = if mode == "split" {
        let zone = cli_zone(args)?;
        let t = input(args.get("at")?, &TimeZone::get(&zone).ok()?)?;
        scope.days.insert(utc_day(t)?);
        request["at"] = json!(iso(t)?);
        request["timeZone"] = json!(zone);
        Some(t)
    } else {
        None
    };
    let mut tx = Transaction::open(&store, index, scope)?;
    let view = &mut tx.draft;
    let mut rows = Vec::new();
    let mut intervals = Vec::new();
    let mut category_valid = true;
    if mode == "bulk" {
        if args.has("category") {
            let id = category(view, args.get("category")?)?;
            if let Some(key) = id.as_str() {
                category_valid =
                    view.files.get(&format!("categories/{key}.json"))?["archivedAt"].is_null();
            }
            request["categoryId"] = id;
        }
        if args.has("tag-mode") {
            let names = args
                .get("tags")
                .unwrap_or("")
                .split(',')
                .collect::<Vec<_>>();
            request["tags"] = json!({"mode":args.get("tag-mode")?,"names":names});
        }
    }
    for id in ids {
        let row = view.entries.iter().find(|e| e["id"] == id)?;
        if !row["deletedAt"].is_null()
            || view.meta["conflicts"]
                .as_array()?
                .iter()
                .any(|c| c["collection"] == "entries" && c["entityId"] == id)
        {
            return None;
        }
        intervals.push([instant(&row["startedAt"])?, instant(&row["endedAt"])?]);
        rows.push(row.clone());
    }
    let attr = organize::attributes(rows.first()?)?;
    let same = mode != "merge"
        || rows
            .iter()
            .all(|r| organize::attributes(r).as_ref() == Some(&attr));
    let plan: Arrange = serde_json::from_value(json!({
        "mode":mode,"intervals":intervals,"at":cut,"same":same,
        "hasCategory":request.get("categoryId").is_some(),"categoryValid":category_valid,
        "tags":request["tags"]["mode"],"validNames":request["tags"]["names"].is_array(),
        "hasName":args.get("tags").is_some_and(|s|s.split(',').any(|name|!name.trim().is_empty()))
    }))
    .ok()?;
    let preview = plan.preview();
    let before = preview["order"]
        .as_array()?
        .iter()
        .map(|i| rows.get(i.as_u64()? as usize).cloned())
        .collect::<Option<Vec<_>>>()?;
    let manifest = view.files.get("manifest.json")?;
    let workspace = manifest["workspaceId"].clone();
    let upgrade = mode != "bulk"
        && !manifest["requiredFeatures"]
            .as_array()?
            .iter()
            .any(|v| v == "entry-organization-v1");
    if !args.has("apply") {
        return Reply::output(
            json!({"preview":true,"rows":before,"totalMs":preview["totalMs"].as_f64()? as i64,"request":request,"requiresClientUpgrade":upgrade}),
            args.has("json"),
        );
    }
    let after = if mode == "bulk" {
        modify(view, &before, &request, &at)?
    } else {
        let split = if cut.is_some() {
            Some((request["at"].as_str()?, request["timeZone"].as_str()?))
        } else {
            None
        };
        let outputs = (0..if split.is_some() { 2 } else { 1 })
            .map(|_| uid())
            .collect::<Vec<_>>();
        organize::replace(
            &before,
            split,
            view.meta["deviceId"].as_str()?,
            &at,
            &uid(),
            &outputs,
        )?
    };
    replace(view, &after, now)?;
    if upgrade {
        view.files.get_mut("manifest.json")?["requiredFeatures"]
            .as_array_mut()?
            .push(json!("entry-organization-v1"));
    }
    view.meta["entryUndo"] =
        json!({"kind":mode,"workspaceId":workspace,"at":at,"before":before,"after":after});
    let live = after
        .into_iter()
        .filter(|row| row["deletedAt"].is_null())
        .collect();
    tx.save(args, Value::Array(live))
}
