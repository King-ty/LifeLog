//! Resolve human input against one guarded projection. The core constructs
//! the rows and prepares their UTC day changes. A switch updates both rows
//! atomically and leaves the same local undo receipt as the graphical client.
use super::{
    read::cli_zone,
    store::{Store, View},
    transaction::Transaction,
    wire::{input, iso},
    Args, Reply,
};
use jiff::{tz::TimeZone, Timestamp};
use lifelog_core::{
    entry,
    index::utc_day,
    recording::{
        timer::{Change, Command},
        Action, ShortChoice,
    },
};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use uuid::Uuid;

pub(super) fn uid() -> String {
    Uuid::new_v4().to_string()
}
fn string_flag<'a>(a: &'a Args, key: &str) -> &'a str {
    a.get(key).unwrap_or("true")
}
pub(super) fn by_prefix<'a>(view: &'a View, folder: &str, term: &str) -> Option<&'a Value> {
    if term.is_empty() {
        return None;
    }
    let mut found = view.files.iter().filter(|(path, r)| {
        path.starts_with(folder) && r["id"].as_str().is_some_and(|s| s.starts_with(term))
    });
    let (_, one) = found.next()?;
    if found.next().is_some() {
        return None;
    }
    Some(one)
}
pub(super) fn category(view: &View, name: &str) -> Option<Value> {
    if name == "none" {
        return Some(Value::Null);
    }
    let mut rows = view
        .files
        .iter()
        .filter(|(p, v)| p.starts_with("categories/") && (v["id"] == name || v["name"] == name));
    let id = rows.next()?.1["id"].clone();
    rows.next().is_none().then_some(id)
}
pub(super) fn tag_ids(view: &mut View, list: &str, at: &str) -> Option<Value> {
    ensure_tags(view, list.split(','), at)
}
pub(super) fn ensure_tags<'a>(
    view: &mut View,
    names: impl Iterator<Item = &'a str>,
    at: &str,
) -> Option<Value> {
    let mut ids = BTreeSet::new();
    for text in names.map(str::trim).filter(|t| !t.is_empty()) {
        let known = view
            .files
            .iter()
            .find(|(path, row)| path.starts_with("tags/") && row["name"] == text);
        let id = if let Some((_, tag)) = known {
            tag["id"].as_str()?.to_owned()
        } else {
            let id = uid();
            view.files.insert(
                format!("tags/{id}.json"),
                json!({"id":id,"name":text,"createdAt":at,"updatedAt":at}),
            );
            id
        };
        ids.insert(id);
    }
    Some(json!(ids))
}
pub(super) fn links(
    view: &mut View,
    a: &Args,
    at: &str,
    creating: bool,
    timer: bool,
) -> Option<Value> {
    let mut fields = json!({});
    if creating {
        fields["tagIds"] = json!([]);
        if let Some(plan) = a.get("plan").filter(|s| *s != "none") {
            let p = super::occurrences::materialize(view, plan)?;
            if !p["deletedAt"].is_null() || (timer && !p["outcome"].is_null()) {
                return None;
            }
            fields["planId"] = p["id"].clone();
            fields["taskId"] = p["taskId"].clone();
            fields["description"] = p["title"].clone();
            fields["categoryId"] = p["categoryId"].clone();
            fields["tagIds"] = p["tagIds"].clone();
            if let Some(id) = p.get("projectId") {
                fields["planProject"] = id.clone();
            }
            if let Some(id) = p["habitId"].as_str() {
                fields["planHabit"] = json!(id);
                fields["duration"] =
                    json!(view.files.get(&format!("habits/{id}.json"))?["kind"] == "duration");
            }
        }
        if a.has("task") && a.get("task") == Some("none") && fields["planId"].is_null() {
            return None;
        }
    }
    for (key, folder, property) in [
        ("task", "tasks/", "taskId"),
        ("plan", "plans/", "planId"),
        ("project", "projects/", "projectId"),
        ("habit", "habits/", "habitId"),
    ] {
        if !a.has(key) {
            continue;
        }
        let text = a.get(key)?;
        if text == "none" {
            fields[property] = Value::Null;
            continue;
        }
        if key == "plan" {
            if !creating {
                let plan = super::occurrences::materialize(view, text)?;
                fields[property] = plan["id"].clone();
            }
            continue;
        }
        let row = by_prefix(view, folder, text)?;
        if key == "habit" && row["kind"] != "duration" {
            return None;
        }
        fields[property] = row["id"].clone();
        if creating && key == "task" && fields["planId"].is_null() {
            if !row["deletedAt"].is_null() || (timer && !row["completedAt"].is_null()) {
                return None;
            }
            fields["description"] = row["title"].clone();
            fields["categoryId"] = row["categoryId"].clone();
            fields["tagIds"] = row["tagIds"].clone();
        }
    }
    if creating {
        if let Some(id) = fields["taskId"].as_str() {
            let task = view.files.get(&format!("tasks/{id}.json"))?;
            fields["taskProject"] = task["projectId"].clone();
        }
        let tags = fields["tagIds"].as_array_mut()?;
        if tags.iter().any(|t| !t.is_string()) {
            return None;
        }
        tags.sort_by(|a, b| a.as_str().cmp(&b.as_str()));
        tags.dedup();
    }
    if a.has("category") {
        fields["categoryId"] = category(view, a.get("category")?)?;
    }
    if a.has("text") {
        fields["description"] = json!(string_flag(a, "text"));
    }
    if a.has("tag") {
        fields["tagIds"] = tag_ids(view, string_flag(a, "tag"), at)?;
    }
    Some(fields)
}

pub(super) fn resolve(store: &Store, prefix: &str) -> Option<String> {
    if prefix.is_empty() {
        return None;
    }
    let found = store
        .call("workspace_resolve_ids", json!({"prefixes":[prefix]}))
        .ok()?;
    let [id] = found.as_array()?.as_slice() else {
        return None;
    };
    let id = id.as_str()?;
    id.starts_with(prefix).then(|| id.to_owned())
}

fn choice(a: &Args) -> Option<Option<ShortChoice>> {
    match (a.has("keep"), a.has("discard")) {
        (true, true) => None,
        (true, false) => Some(Some(ShortChoice::Keep)),
        (false, true) => Some(Some(ShortChoice::Discard)),
        _ => Some(None),
    }
}

/// The shell resolves flags and the Agent binds its approved proposal to a
/// snapshot. Both submit the same intent and stage a single returned patch.
pub(super) fn timer_command(
    view: &View,
    before: Option<&Value>,
    fields: Option<Value>,
    at: &str,
    zone: &str,
) -> Option<Command> {
    let action = match (before.is_some(), fields.is_some()) {
        (false, true) => Action::Start,
        (true, true) => Action::Switch,
        (true, false) => Action::Stop,
        (false, false) => return None,
    };
    let target_id = before.and_then(|row| row["id"].as_str()).map(str::to_owned);
    let conflict = target_id.as_ref().is_some_and(|id| {
        view.meta["conflicts"].as_array().is_some_and(|items| {
            items
                .iter()
                .any(|item| item["collection"] == "entries" && item["entityId"] == id.as_str())
        })
    });
    Some(Command {
        action,
        id: uid(),
        workspace_id: view.files.get("manifest.json")?["workspaceId"]
            .as_str()?
            .to_owned(),
        device_id: view.meta["deviceId"].as_str()?.to_owned(),
        at: at.to_owned(),
        saved_at: at.to_owned(),
        time_zone: zone.to_owned(),
        target_id,
        target: before.cloned(),
        fields,
        expected_start: None,
        short_choice: None,
        replay: false,
        expected_idle: false,
        running: false,
        conflict,
    })
}

pub(super) fn stage_timer(view: &mut View, edit: Change) -> Option<Value> {
    if !edit.changed {
        return None;
    }
    let answer = edit.created.as_ref().or(edit.stopped.as_ref())?.clone();
    if let Some(row) = edit.stopped {
        let old = view
            .entries
            .iter_mut()
            .find(|entry| entry["id"] == row["id"])?;
        *old = row;
    }
    if let Some(row) = edit.created {
        view.entries.push(row);
    }
    if let Some(receipt) = edit.undo {
        view.meta["entryUndo"] = receipt;
    }
    Some(answer)
}

pub(super) fn record(a: &Args) -> Option<Reply> {
    record_for(a, None)
}

pub(super) fn record_for(a: &Args, origin: Option<&str>) -> Option<Reply> {
    let cmd = a.command();
    if cmd == "add" && (a.get("from").is_none() || a.get("to").is_none()) {
        return Reply::invalid(a.locale(), "addRange");
    }
    let label = cli_zone(a)?;
    let zone = TimeZone::get(&label).ok()?;
    let now = Timestamp::now().as_millisecond();
    let at = iso(now)?;
    let from = if cmd == "add" || (cmd == "edit" && a.has("from")) {
        Some(input(a.get("from")?, &zone)?)
    } else {
        None
    };
    let to = if cmd == "add" || (cmd == "edit" && a.has("to")) {
        Some(input(a.get("to")?, &zone)?)
    } else {
        None
    };
    let store = Store::open(a)?;
    let index = store.index()?;
    let mut scope = index
        .catalog
        .select(None, matches!(cmd, "stop" | "start" | "repeat"))?;
    let target = match cmd {
        "edit" | "delete" | "restore" => Some(resolve(&store, a.pos.get(1)?)?),
        "start" | "repeat" if a.has("switch") => Some(resolve(&store, a.get("switch")?)?),
        "stop" if a.has("id") => Some(resolve(&store, a.get("id")?)?),
        _ => None,
    };
    let repeat = if cmd == "repeat" {
        let id = resolve(&store, a.pos.get(1)?)?;
        scope.ids.insert(id.clone());
        Some(id)
    } else {
        None
    };
    if let Some(id) = &target {
        if let Some((_, t, _, _)) = index.catalog.exceptions.get(id) {
            scope.days.insert(utc_day(*t)?);
        } else {
            scope.ids.insert(id.clone());
        }
    }
    if let Some(t) = from.or_else(|| matches!(cmd, "start" | "repeat").then_some(now)) {
        scope.days.insert(utc_day(t)?);
    }
    let mut tx = Transaction::open(&store, index, scope)?;
    let v = &mut tx.draft;
    let active = v
        .entries
        .iter()
        .enumerate()
        .filter(|(_, r)| r["deletedAt"].is_null() && r["endedAt"].is_null())
        .map(|(i, _)| i)
        .collect::<Vec<_>>();
    let position = match &target {
        Some(id) => Some(v.entries.iter().position(|e| e["id"] == id.as_str())?),
        None if cmd == "stop" && active.len() == 1 => Some(active[0]),
        _ => None,
    };
    if cmd == "stop" && position.is_none() {
        return Reply::invalid(a.locale(), "stop");
    }
    if let Some(i) = position.filter(|_| cmd == "stop" || matches!(cmd, "start" | "repeat")) {
        let before = &v.entries[i];
        if !before["deletedAt"].is_null() || !before["endedAt"].is_null() {
            return Reply::invalid(a.locale(), "ended");
        }
        if a.has("keep") && a.has("discard") {
            return Reply::invalid(a.locale(), "shortChoice");
        }
    }
    let answer = match cmd {
        "start" | "add" | "repeat" => {
            let timer = cmd != "add";
            if timer
                && ((a.has("switch") && a.has("parallel"))
                    || (!active.is_empty() && !a.has("parallel") && !a.has("switch")))
            {
                return Reply::invalid(
                    a.locale(),
                    if a.has("switch") {
                        "switchChoice"
                    } else {
                        "running"
                    },
                );
            }
            let mut fields = if let Some(id) = repeat {
                reusable(v, &id)?
            } else if timer && origin == Some("habit") {
                let day = Timestamp::from_millisecond(now)
                    .ok()?
                    .to_zoned(zone)
                    .date()
                    .to_string();
                super::catalog::habit::timer(v, a.get("habit")?, &day)?
            } else {
                let Some(fields) = links(v, a, &at, true, timer) else {
                    let key = origin
                        .or_else(|| {
                            ["task", "plan", "category", "project", "habit"]
                                .into_iter()
                                .find(|key| a.has(key))
                        })
                        .unwrap_or("badEntry");
                    return Reply::invalid(a.locale(), key);
                };
                fields
            };
            fields["timeZone"] = json!(label);
            fields["source"] = json!(if timer { "timer" } else { "manual" });
            fields["startedAt"] = json!(iso(from.unwrap_or(now))?);
            fields["endedAt"] = if timer { Value::Null } else { json!(iso(to?)?) };
            if timer {
                let mut command = timer_command(
                    v,
                    position.map(|i| &v.entries[i]),
                    Some(fields),
                    &at,
                    &label,
                )?;
                command.short_choice = choice(a)?;
                match command.apply() {
                    Ok(edit) => stage_timer(v, edit)?,
                    Err("timer.short") => return Reply::invalid(a.locale(), "shortTimer"),
                    Err("timer.reversed") => {
                        return Some(Reply::storage_error(a.locale(), "timer.reversed"))
                    }
                    Err(_) => return None,
                }
            } else {
                let row = entry::create(&fields, &uid(), v.meta["deviceId"].as_str()?, &at)?;
                v.entries.push(row.clone());
                row
            }
        }
        "stop" => {
            let mut command = timer_command(v, Some(&v.entries[position?]), None, &at, &label)?;
            command.short_choice = choice(a)?;
            let mut edit = match command.apply() {
                Ok(edit) => edit,
                Err("timer.short") => return Reply::invalid(a.locale(), "shortTimer"),
                Err("timer.reversed") => {
                    return Some(Reply::storage_error(a.locale(), "timer.reversed"))
                }
                Err(_) => return None,
            };
            if let Some(row) = &mut edit.stopped {
                if row["deletedAt"].is_null() && a.has("text") {
                    row["description"] = json!(string_flag(a, "text"));
                }
            }
            stage_timer(v, edit)?
        }
        "edit" | "delete" | "restore" => {
            let i = position?;
            let mut patch = match cmd {
                "delete" => json!({"deletedAt":at}),
                "restore" => json!({"deletedAt":null}),
                _ => links(v, a, &at, false, false)?,
            };
            if let Some(start) = from {
                patch["startedAt"] = json!(iso(start)?);
                patch["startTimeZone"] = json!(label);
            }
            if let Some(end) = to {
                patch["endedAt"] = json!(iso(end)?);
                patch["endTimeZone"] = json!(label);
            }
            let row = entry::update(&v.entries[i], &patch, &at)?;
            v.entries[i] = row.clone();
            row
        }
        _ => return None,
    };
    tx.save(a, answer)
}

fn reusable(view: &View, id: &str) -> Option<Value> {
    let row = view.entries.iter().find(|r| r["id"] == id)?;
    let conflicts = view.meta["conflicts"].as_array()?;
    let allowed = |collection: &str, key: &Value| {
        !conflicts
            .iter()
            .any(|c| c["collection"] == collection && c["entityId"] == *key)
    };
    if !row["deletedAt"].is_null() || row["endedAt"].is_null() || !allowed("entries", &row["id"]) {
        return None;
    }
    let mut fields =
        json!({"description":row["description"],"categoryId":null,"projectId":null,"taskId":null});
    for (field, collection) in [
        ("categoryId", "categories"),
        ("projectId", "projects"),
        ("taskId", "tasks"),
        ("habitId", "habits"),
    ] {
        if let Some(key) = row[field].as_str() {
            let v = view.files.get(&format!("{collection}/{key}.json"))?;
            if !allowed(collection, &row[field]) {
                continue;
            }
            let ready = match collection {
                "categories" => v["archivedAt"].is_null(),
                "habits" => {
                    v["deletedAt"].is_null() && v["archivedAt"].is_null() && v["kind"] == "duration"
                }
                "projects" => {
                    v["deletedAt"].is_null()
                        && v["archivedAt"].is_null()
                        && v["completedAt"].is_null()
                }
                _ => v["deletedAt"].is_null() && v["completedAt"].is_null(),
            };
            if ready {
                fields[field] = row[field].clone();
            }
        }
    }
    let tags = row["tagIds"]
        .as_array()?
        .iter()
        .filter(|tag| allowed("tags", tag))
        .map(|t| t.as_str())
        .collect::<Option<BTreeSet<_>>>()?;
    fields["tagIds"] = json!(tags);
    Some(fields)
}
