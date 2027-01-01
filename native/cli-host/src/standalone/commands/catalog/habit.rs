//! Date-effective targets, pauses and log edits. Changes to a day's
//! progress and its skipped marker must share a single transaction.
use super::*;
use lifelog_core::goals::Total;
use std::collections::{BTreeMap, BTreeSet};
const GOAL_KEYS: [&str; 8] = [
    "target",
    "frequency",
    "days",
    "weekdays",
    "match",
    "match-id",
    "bound",
    "upper",
];

pub(super) fn goal<'a>(habit: &'a Value, day: &str) -> Option<&'a Value> {
    habit["goals"]
        .as_array()?
        .iter()
        .rev()
        .find(|g| g["effectiveFrom"].as_str().is_some_and(|d| d <= day))
}
fn declare(view: &mut View, h: &Value) -> Option<()> {
    if h["progressReminder"] == true
        || h["goals"]
            .as_array()?
            .iter()
            .any(|g| g.get("match").is_some() || g.get("bound").is_some())
    {
        subjects::enable(view, "time-goals-v1")?;
    }
    Some(())
}
fn proposed(c: &Input<'_>, previous: &Value) -> Option<Value> {
    let a = c.a;
    let prior = if previous["period"] == "week" {
        if previous["daysPerWeek"].is_null() {
            "weekly-total"
        } else {
            "weekly-days"
        }
    } else if previous["weekdays"]
        .as_array()
        .is_some_and(|days| days.len() < 7)
    {
        "weekdays"
    } else {
        "daily"
    };
    let frequency = c.string("frequency", prior);
    let bound = c.string("bound", previous["bound"].as_str().unwrap_or("min"));
    let rule = c.string(
        "match",
        previous["match"]["by"].as_str().unwrap_or("direct"),
    );
    if !matches!(
        frequency.as_str(),
        "daily" | "weekdays" | "weekly-total" | "weekly-days"
    ) || !matches!(bound.as_str(), "min" | "max" | "range")
        || (bound != "range" && a.has("upper"))
        || !matches!(rule.as_str(), "direct" | "category" | "tag")
        || (rule == "direct" && a.has("match-id"))
    {
        return None;
    }
    let amount = |key: &str, prop: &str, default: Value| {
        if a.has(key) {
            number(a.get(key)?)
        } else {
            Some(
                previous
                    .get(prop)
                    .filter(|v| !v.is_null())
                    .cloned()
                    .unwrap_or(default),
            )
        }
    };
    let days = if frequency == "weekdays" {
        if a.has("weekdays") {
            Value::Array(
                a.get("weekdays")?
                    .split(',')
                    .map(number)
                    .collect::<Option<Vec<_>>>()?,
            )
        } else {
            previous
                .get("weekdays")
                .cloned()
                .unwrap_or_else(|| json!([1, 2, 3, 4, 5]))
        }
    } else {
        json!([1, 2, 3, 4, 5, 6, 7])
    };
    let mut result = json!({"period":if frequency.starts_with("weekly"){"week"}else{"day"},
        "target":amount("target","target",json!(1))?,"weekdays":days,
        "daysPerWeek":if frequency=="weekly-days"{amount("days","daysPerWeek",json!(3))?}else{Value::Null}});
    if rule != "direct" {
        let id = if a.has("match-id") {
            a.get("match-id")?
        } else if previous["match"]["by"] == rule {
            previous["match"]["id"].as_str()?
        } else {
            return None;
        };
        result["match"] = json!({"by":rule,"id":id});
    }
    if bound != "min" {
        result["bound"] = json!(bound);
    }
    if bound == "range" {
        result["upper"] = amount("upper", "upper", Value::Null)?;
    }
    Some(result)
}
fn edit_goal(c: &Input<'_>, h: &mut Value) -> Option<()> {
    let mut old = h["goals"].as_array()?.last()?.clone();
    let mut next = proposed(c, &old)?;
    old.as_object_mut()?.remove("effectiveFrom");
    if next == old {
        return Some(());
    }
    let day = c.day()?;
    let start = date(h["startDate"].as_str()?)?;
    let effective = if day < start {
        start
    } else if goal(h, &day.to_string())?["period"] == "week" {
        week(day)?.checked_add(jiff::Span::new().days(7)).ok()?
    } else {
        day.tomorrow().ok()?
    }
    .to_string();
    next["effectiveFrom"] = json!(effective);
    let goals = h["goals"].as_array_mut()?;
    goals.retain(|g| {
        g["effectiveFrom"]
            .as_str()
            .is_some_and(|d| d < effective.as_str())
    });
    goals.push(next);
    Some(())
}
fn input(c: &Input<'_>, v: &mut View, fields: &mut Value) -> Option<()> {
    c.strings(fields, &["notes", "color", "icon"]);
    let a = c.a;
    if a.has("step") {
        fields["step"] = number(a.get("step")?)?;
    }
    if a.has("group") {
        fields["timeOfDay"] = json!(a.get("group")?);
    }
    if a.has("goal-alert") {
        fields["progressReminder"] = match a.get("goal-alert")? {
            "on" => json!(true),
            "off" => json!(false),
            _ => return None,
        };
    }
    c.links(v, fields)?;
    if a.has("remind") {
        let t = a.get("remind")?;
        fields["reminder"] = if t == "none" {
            Value::Null
        } else {
            json!({"time":t,"mode":if a.has("fixed-zone"){"fixed"}else{"local"},"timeZone":c.label})
        };
    }
    Some(())
}
fn create(c: &Input<'_>, v: &mut View) -> Option<Value> {
    let day = c.day()?.to_string();
    let mut target = proposed(c, &Value::Null)?;
    target["effectiveFrom"] = json!(day);
    let kind = c.string("kind", "check");
    let unit = match kind.as_str() {
        "duration" => "minutes".into(),
        "check" => "times".into(),
        "quantity" => c.string("unit", "times"),
        _ => return None,
    };
    let mut fields =
        json!({"goals":[target],"startDate":day,"kind":kind,"unit":unit,"name":c.arg?});
    input(c, v, &mut fields)?;
    let h = subjects::new(v, "habits", fields, &entry::uid(), &c.at)?;
    declare(v, &h)?;
    Some(h)
}
fn editable(v: &View, h: &Value) -> Option<()> {
    let id = &h["id"];
    if !h["deletedAt"].is_null()
        || v.meta["conflicts"].as_array()?.iter().any(|conflict| {
            (conflict["collection"] == "habits" && conflict["entityId"] == *id)
                || (matches!(
                    conflict["collection"].as_str(),
                    Some("habitLogs" | "entries")
                ) && ["local", "remote", "base"]
                    .iter()
                    .any(|side| conflict[*side]["habitId"] == *id))
        })
    {
        return None;
    }
    Some(())
}
fn pause(h: &mut Value, day: Date, enable: bool) -> Option<()> {
    let periods = h["pauses"].as_array_mut()?;
    let position = periods.iter().position(|p| p["to"].is_null());
    match (enable, position) {
        (true, None) => periods.push(json!({"from":day.to_string(),"to":null})),
        (false, Some(i)) if day <= date(periods[i]["from"].as_str()?)? => {
            periods.remove(i);
        }
        (false, Some(i)) => periods[i]["to"] = json!(day.yesterday().ok()?.to_string()),
        _ => {}
    }
    Some(())
}
pub(super) fn matches(v: &View, row: &Value, h: &Value, target: &Value) -> bool {
    let rule = &target["match"];
    match rule["by"].as_str() {
        Some("category") => {
            let mut parent = &row["categoryId"];
            let mut visited = BTreeSet::new();
            while let Some(id) = parent.as_str() {
                if rule["id"] == id {
                    return true;
                }
                if !visited.insert(id) {
                    return false;
                }
                let Some(item) = v.files.get(&format!("categories/{id}.json")) else {
                    return false;
                };
                parent = &item["parentId"];
            }
            false
        }
        Some("tag") => row["tagIds"]
            .as_array()
            .is_some_and(|ids| ids.contains(&rule["id"])),
        _ => row["habitId"] == h["id"],
    }
}
fn recorded(v: &View, h: &Value, day: &str) -> Option<f64> {
    let mut total = 0.;
    let target = goal(h, day)?;
    let mut ranges = BTreeMap::new();
    for row in &v.entries {
        if row["endedAt"].is_null() || !row["deletedAt"].is_null() || !matches(v, row, h, target) {
            continue;
        }
        let zone = row["startTimeZone"].as_str()?;
        let (from, to) = *match ranges.entry(zone) {
            std::collections::btree_map::Entry::Vacant(item) => {
                item.insert(wire::dates(day, day, zone)?)
            }
            std::collections::btree_map::Entry::Occupied(item) => item.into_mut(),
        };
        let start = wire::instant(&row["startedAt"])?.max(from);
        let end = wire::instant(&row["endedAt"])?.min(to);
        total += (end - start).max(0) as f64 / 60000.;
    }
    Some(total)
}
fn erase(v: &mut View, id: &str, at: &str) -> Option<Value> {
    let log = v.files.get_mut(&format!("habit-logs/{id}.json"))?;
    let before = log.clone();
    log["deletedAt"] = json!(at);
    log["updatedAt"] = json!(at);
    Some(json!({"before":before,"after":log}))
}
pub(super) fn set(c: &Input<'_>, v: &mut View) -> Option<Result<Value, Reply>> {
    let h = entry::by_prefix(v, "habits/", c.arg?)?.clone();
    editable(v, &h)?;
    let day = c.day()?.to_string();
    let plan: Total = serde_json::from_value(json!({
        "check": h["kind"] == "check",
        "amount": number(c.a.get("amount")?)?,
        "recorded": recorded(v, &h, &day)?,
    }))
    .ok()?;
    let action = plan.plan();
    if let Some(key) = action["error"].as_str() {
        return Some(Err(Reply::invalid(c.a.locale(), key)?));
    }
    Some(Ok(logs(c, v, &h, Some(action))?))
}
fn logs(c: &Input<'_>, v: &mut View, h: &Value, total: Option<Value>) -> Option<Value> {
    let date = c.day()?;
    let day = date.to_string();
    if date > c.today || day.as_str() < h["startDate"].as_str()? {
        return None;
    }
    let mut fields = json!({"date":day,"timeZone":c.label,"note":c.string("note",""),
        "status":if c.op=="skip"{"skipped"}else{"progress"}});
    if c.a.has("amount") {
        fields["amount"] = number(c.a.get("amount")?)?;
    }
    let mut changes = Vec::new();
    let active = v
        .files
        .iter()
        .filter(|(p, r)| {
            p.starts_with("habit-logs/") && r["habitId"] == h["id"] && r["date"] == day
        })
        .map(|(_, r)| r.clone())
        .collect::<Vec<_>>();
    if let Some(action) = total {
        let mut notes = Vec::new();
        for old in active.iter().filter(|r| r["deletedAt"].is_null()) {
            let note = old["note"].as_str()?;
            if !note.is_empty() && !notes.contains(&note) {
                notes.push(note);
            }
            changes.push(erase(v, old["id"].as_str()?, &c.at)?);
        }
        if action["create"] == false {
            return Some(Value::Array(changes));
        }
        fields["amount"] = action["manual"].clone();
        fields["total"] = json!(true);
        if !c.a.has("note") {
            fields["note"] = json!(notes.join("\n"));
        }
    }
    let saved = subjects::habit_log(v, h, &fields, &entry::uid(), &c.at)?;
    if let Some(change) = changes
        .iter_mut()
        .find(|item| item["after"]["id"] == saved["id"])
    {
        change["after"] = saved;
    } else {
        // A total already collected all removals. Only a regular check-in
        // can additionally clear a skipped marker at this point.
        for row in active.iter().filter(|_| c.op == "check") {
            let current = v
                .files
                .get(&format!("habit-logs/{}.json", row["id"].as_str()?))?;
            if row["id"] != saved["id"] && row != current {
                changes.push(json!({"before":row,"after":current}));
            }
        }
        let before = active.iter().find(|old| old["id"] == saved["id"]);
        changes.push(json!({"before":before,"after":saved}));
    }
    Some(Value::Array(changes))
}
pub(crate) fn timer(v: &View, id: &str, day: &str) -> Option<Value> {
    let h = entry::by_prefix(v, "habits/", id)?;
    editable(v, h)?;
    if h["kind"] != "duration" {
        return None;
    }
    let rule = goal(h, day).map(|g| &g["match"]).unwrap_or(&Value::Null);
    let mut tags = h["tagIds"]
        .as_array()?
        .iter()
        .map(|v| v.as_str())
        .collect::<Option<BTreeSet<_>>>()?;
    if rule["by"] == "tag" {
        tags.insert(rule["id"].as_str()?);
    }
    Some(
        json!({"description":h["name"],"habitId":h["id"],"projectId":h["projectId"],"tagIds":tags,
        "categoryId":if rule["by"]=="category"{&rule["id"]}else{&h["categoryId"]}}),
    )
}
pub(super) fn write(c: &Input<'_>, v: &mut View) -> Option<Value> {
    if c.op == "add" {
        return create(c, v);
    }
    if c.op == "uncheck" {
        let log = entry::by_prefix(v, "habit-logs/", c.arg?)?;
        let id = log["id"].as_str()?.to_owned();
        editable(
            v,
            v.files
                .get(&format!("habits/{}.json", log["habitId"].as_str()?))?,
        )?;
        return Some(json!([erase(v, &id, &c.at)?]));
    }
    let mut h = entry::by_prefix(v, "habits/", c.arg?)?.clone();
    editable(v, &h)?;
    match c.op {
        "check" | "skip" => return logs(c, v, &h, None),
        "edit" => {
            c.strings(&mut h, &["name"]);
            input(c, v, &mut h)?;
            if GOAL_KEYS.iter().any(|k| c.a.has(k)) {
                edit_goal(c, &mut h)?;
            }
        }
        "pause" | "resume" | "archive" | "unarchive" => {
            pause(&mut h, c.day()?, matches!(c.op, "pause" | "archive"))?;
            if matches!(c.op, "archive" | "unarchive") {
                h["archivedAt"] = if c.op == "archive" {
                    json!(c.at)
                } else {
                    Value::Null
                };
            }
        }
        _ => return None,
    }
    declare(v, &h)?;
    finish(v, "habits", h, &c.at)
}
