//! Tasks keep their own civil dates, even when a linked plan supplies the
//! displayed instant. Completing one never changes its recorded time.
use super::*;

pub(super) fn slot<'a>(v: &'a View, t: &Value) -> Option<&'a Value> {
    let id = t["scheduledPlanId"].as_str()?;
    let plan = v.files.get(&format!("plans/{id}.json"))?;
    (plan["taskId"] == t["id"] && plan["deletedAt"].is_null()).then_some(plan)
}
pub(super) fn point(v: &View, t: &Value) -> Value {
    if let Some(p) = slot(v, t) {
        let s = &p["schedule"];
        if s["kind"] == "timed" {
            return json!({"at":s["start"],"timeZone":s["timeZone"]});
        }
    }
    t["plannedAt"].clone()
}
fn input(c: &Input<'_>, v: &mut View, t: &mut Value, creating: bool) -> Option<()> {
    let a = c.a;
    let zone = TimeZone::get(&c.label).ok()?;
    c.strings(t, &["title", "notes"]);
    c.links(v, t)?;
    if a.has("estimate") {
        t["estimateMinutes"] = optional_number(a.get("estimate")?)?;
    }
    for (key, day, when) in [
        ("plan", "plannedDate", "plannedAt"),
        ("deadline", "deadlineDate", "deadlineAt"),
    ] {
        if !a.has(key) {
            continue;
        }
        let raw = a.get(key)?;
        let (next, instant) = if raw.contains('T') {
            let ms = wire::input(raw, &zone)?;
            (
                json!(local_day(ms, &zone)?.to_string()),
                json!({"at":wire::iso(ms)?,"timeZone":c.label}),
            )
        } else if raw == "none" {
            (Value::Null, Value::Null)
        } else {
            (json!(date(raw)?.to_string()), Value::Null)
        };
        if key == "plan" && !creating {
            if slot(v, t).is_some() {
                if !instant.is_null() || t[day] != next {
                    return None;
                }
            } else if t["scheduledPlanId"].is_string() {
                t["scheduledPlanId"] = Value::Null;
            }
        }
        t[day] = next;
        if !creating || !instant.is_null() {
            t[when] = instant;
        }
    }
    let mut changes = ["remind", "remind-at", "remind-deadline"]
        .into_iter()
        .filter(|k| a.has(k));
    if let Some(key) = changes.next() {
        if changes.next().is_some() {
            return c.reject("reminder");
        }
        let value = a.get(key)?;
        let next = match (key, value) {
            ("remind", "none") => Value::Null,
            ("remind-at", _) => {
                json!({"basis":"custom","at":wire::iso(wire::input(value,&zone)?)?,"timeZone":c.label})
            }
            _ => {
                json!({"basis":if key=="remind"{"planned"}else{"deadline"},"minutesBefore":number(value)?})
            }
        };
        if !creating || !next.is_null() {
            t["reminder"] = next;
        }
    } else if (t["reminder"]["basis"] == "planned" && t["plannedAt"].is_null())
        || (t["reminder"]["basis"] == "deadline" && t["deadlineAt"].is_null())
    {
        t["reminder"] = Value::Null;
    }
    if (a.has("repeat") && (!creating || a.get("repeat") != Some("none")))
        || (!creating && a.has("until"))
    {
        if !t["nextTaskId"].is_null() {
            return None;
        }
        if a.get("repeat") == Some("none") {
            t["recurrence"] = Value::Null;
        } else {
            let mut rule = rule(c, &t["recurrence"], creating)?;
            merge(
                &mut rule,
                json!({"seriesId":entry::uid(),"index":0,"anchorDate":t["plannedDate"].as_str()?,"timeZone":c.label}),
            )?;
            t["recurrence"] = rule;
        }
    }
    Some(())
}
pub(super) fn declare(v: &mut View, t: &Value) -> Option<()> {
    if ["plannedAt", "deadlineAt", "reminder", "scheduledPlanId"]
        .iter()
        .any(|k| !t[*k].is_null())
    {
        subjects::enable(v, "task-times-v1")?;
    }
    if t["recurrence"].is_object() || t["nextTaskId"].is_string() {
        subjects::enable(v, "recurring-tasks-v1")?;
    }
    Some(())
}
fn shifted(incoming: &Value, day: Date) -> Option<Value> {
    let zone = TimeZone::get(incoming["timeZone"].as_str()?).ok()?;
    let old = Timestamp::from_millisecond(wire::instant(&incoming["at"])?)
        .ok()?
        .to_zoned(zone.clone());
    let local = day.at(old.hour(), old.minute(), 0, 0);
    let next = zone.to_ambiguous_timestamp(local).earlier().ok()?;
    if next.to_zoned(zone).datetime() != local {
        return None;
    }
    Some(json!({"at":wire::iso(next.as_millisecond())?,"timeZone":incoming["timeZone"]}))
}
fn following(t: &Value, instant: &Value, on: Date, reminder: &Value) -> Option<Value> {
    let mut next = t.clone();
    let offset = date(t["plannedDate"].as_str()?)?.until(on).ok()?;
    next["plannedDate"] = json!(on.to_string());
    if !instant.is_null() {
        next["plannedAt"] = shifted(instant, on)?;
    }
    if !t["scheduledPlanId"].is_null() {
        next["scheduledPlanId"] = Value::Null;
    }
    if let Some(text) = t["deadlineDate"].as_str() {
        let day = date(text)?.checked_add(offset).ok()?;
        next["deadlineDate"] = json!(day.to_string());
        if !t["deadlineAt"].is_null() {
            next["deadlineAt"] = shifted(&t["deadlineAt"], day)?;
        }
    }
    if t["reminder"]["basis"] == "custom" {
        let before = &t["reminder"];
        let zone = TimeZone::get(before["timeZone"].as_str()?).ok()?;
        let day = local_day(wire::instant(&before["at"])?, &zone)?
            .checked_add(offset)
            .ok()?;
        next["reminder"] = shifted(before, day)?;
        next["reminder"]["basis"] = json!("custom");
    } else if t["reminder"].is_null() && !reminder.is_null() && !instant.is_null() {
        next["reminder"] = json!({"basis":"planned","minutesBefore":reminder["minutesBefore"]});
    }
    Some(next)
}
fn complete(c: &Input<'_>, v: &mut View, t: &mut Value) -> Option<()> {
    t["completedAt"] = json!(c.at);
    let r = &t["recurrence"];
    if r.is_null() || !t["nextTaskId"].is_null() {
        return Some(());
    }
    let zone = TimeZone::get(r["timeZone"].as_str()?).ok()?;
    let anchor = date(r["anchorDate"].as_str()?)?;
    let instant = point(v, t);
    let mut after =
        local_day(wire::instant(&t["completedAt"])?, &zone)?.max(date(t["plannedDate"].as_str()?)?);
    if !instant.is_null() {
        after = after.max(local_day(wire::instant(&instant["at"])?, &zone)?);
    }
    let reminder = slot(v, t)
        .map(|p| p["reminder"].clone())
        .unwrap_or_default();
    let index = r["index"].as_u64()?.checked_add(1)?;
    let id = format!("{}-n-{index}", r["seriesId"].as_str()?);
    let mut day = after;
    for _ in 0..366 {
        day = day.tomorrow().ok()?;
        if r["until"]
            .as_str()
            .is_some_and(|last| day.to_string().as_str() > last)
        {
            break;
        }
        if !occurrences::matches(r, anchor, day)? {
            continue;
        }
        let Some(mut next) = following(t, &instant, day, &reminder) else {
            continue;
        };
        if !v.files.contains_key(&format!("tasks/{id}.json")) {
            next["recurrence"]["index"] = json!(index);
            merge(
                &mut next,
                json!({"id":id,"createdAt":c.at,"updatedAt":c.at,"nextTaskId":null,"completedAt":null}),
            )?;
            subjects::put(v, "tasks", next)?;
        }
        t["nextTaskId"] = json!(id);
        break;
    }
    Some(())
}
pub(super) fn write(c: &Input<'_>, v: &mut View) -> Option<Value> {
    if c.op == "add" {
        let mut t = json!({"title":c.arg?});
        input(c, v, &mut t, true)?;
        declare(v, &t)?;
        return subjects::new(v, "tasks", t, &entry::uid(), &c.at);
    }
    let mut t = entry::by_prefix(v, "tasks/", c.arg?)?.clone();
    if !t["deletedAt"].is_null() && c.op != "restore" {
        return None;
    }
    match c.op {
        "edit" => input(c, v, &mut t, false)?,
        "done" if !t["completedAt"].is_null() => return Some(t),
        "done" => complete(c, v, &mut t)?,
        "reopen" => t["completedAt"] = Value::Null,
        "delete" => t["deletedAt"] = json!(c.at),
        "restore" => t["deletedAt"] = Value::Null,
        "arrange" => return plan::arrange(c, v, t),
        _ => return None,
    }
    declare(v, &t)?;
    finish(v, "tasks", t, &c.at)
}
