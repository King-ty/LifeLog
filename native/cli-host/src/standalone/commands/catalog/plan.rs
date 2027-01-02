//! Single plans and the stable task slot. A slot and its owner must be
//! published together so offline edits to one task converge on one ID.
use super::*;

pub(super) fn declare(v: &mut View, p: &Value) -> Option<()> {
    subjects::enable(v, "plans-v1")?;
    if p["recurrence"].is_object() {
        subjects::enable(v, "recurring-plans-v1")?;
    }
    if p["outcome"].is_object() {
        subjects::enable(v, "plan-outcomes-v1")?;
    }
    if p["reminder"].is_object() {
        subjects::enable(v, "reminders-v1")?;
    }
    Some(())
}
fn schedule(c: &Input<'_>, v: &View, old: &Value) -> Option<Value> {
    let a = c.a;
    let s = if a.has("date") {
        if a.has("from") || a.has("to") {
            return None;
        }
        let from = c.day()?;
        let last = if a.has("through") {
            date(a.get("through")?)?
        } else {
            from
        };
        if last < from {
            return None;
        }
        json!({"kind":"all-day","startDate":from.to_string(),"endDate":last.tomorrow().ok()?.to_string()})
    } else if a.has("from") || a.has("to") {
        let zone = TimeZone::get(&c.label).ok()?;
        let from = wire::input(a.get("from")?, &zone)?;
        let to = wire::input(a.get("to")?, &zone)?;
        if to <= from {
            return c.reject("badPlan");
        }
        json!({"kind":"timed","start":wire::iso(from)?,"end":wire::iso(to)?,"timeZone":c.label})
    } else if a.has("through") || old["schedule"].is_null() {
        return None;
    } else {
        old["schedule"].clone()
    };
    if s != old["schedule"] && s["kind"] == "timed" && !a.has("allow-overlap") {
        let from = wire::instant(&s["start"])?;
        let end = wire::instant(&s["end"])?;
        let zone = TimeZone::get(&c.label).ok()?;
        let mut overlap = false;
        series::each(
            v,
            local_day(from, &zone)?,
            local_day(end, &zone)?,
            |other, _| {
                let other_s = &other["schedule"];
                overlap |= other["id"] != old["id"]
                    && other["deletedAt"].is_null()
                    && other_s["kind"] == "timed"
                    && wire::instant(&other_s["start"])? < end
                    && wire::instant(&other_s["end"])? > from;
                Some(())
            },
        )?;
        if overlap {
            return c.reject("overlap");
        }
    }
    Some(s)
}
fn input(c: &Input<'_>, v: &mut View, old: &Value, mut patch: Value) -> Option<Value> {
    patch["schedule"] = schedule(c, v, old)?;
    c.strings(&mut patch, &["title", "notes"]);
    c.links(v, &mut patch)?;
    if c.a.has("task") {
        patch["taskId"] = reference(v, "tasks/", c.a.get("task")?)?;
    }
    if c.a.has("remind") {
        let raw = c.a.get("remind")?;
        patch["reminder"] = if raw == "none" {
            Value::Null
        } else {
            json!({"minutesBefore":number(raw)?,"timeZone":c.label})
        };
    }
    Some(patch)
}
fn create(c: &Input<'_>, v: &mut View, mut fields: Value, id: &str) -> Option<Value> {
    if !c.a.has("project") {
        if let Some(task) = fields["taskId"].as_str() {
            fields["projectId"] = v.files.get(&format!("tasks/{task}.json"))?["projectId"].clone();
        }
    }
    if fields["reminder"].is_null() {
        fields.as_object_mut()?.remove("reminder");
    }
    let p = subjects::new(v, "plans", fields, id, &c.at)?;
    declare(v, &p)?;
    Some(p)
}
pub(super) fn arrange(c: &Input<'_>, v: &mut View, mut t: Value) -> Option<Value> {
    if !t["completedAt"].is_null() || task::slot(v, &t).is_some() {
        return None;
    }
    let id = format!("task-slot-{}", t["id"].as_str()?)
        .chars()
        .take(80)
        .collect::<String>();
    let mut patch = input(
        c,
        v,
        &Value::Null,
        json!({"title":t["title"],"categoryId":t["categoryId"],"tagIds":t["tagIds"],"notes":t["notes"]}),
    )?;
    patch["taskId"] = t["id"].clone();
    if !c.a.has("remind") {
        patch["reminder"] = if t["reminder"]["basis"] == "planned" {
            let label = if patch["schedule"]["kind"] == "timed" {
                &patch["schedule"]["timeZone"]
            } else {
                &t["plannedAt"]["timeZone"]
            };
            json!({"timeZone":label,"minutesBefore":t["reminder"]["minutesBefore"]})
        } else {
            Value::Null
        };
    }
    let p = if let Some(mut p) = v.files.get(&format!("plans/{id}.json")).cloned() {
        if p["taskId"] != t["id"] || p["extensions"]["taskSchedule"] != true {
            return None;
        }
        patch["deletedAt"] = Value::Null;
        patch["outcome"] = Value::Null;
        merge(&mut p, patch)?;
        declare(v, &p)?;
        finish(v, "plans", p, &c.at)?
    } else {
        patch["extensions"] = json!({"taskSchedule":true});
        create(c, v, patch, &id)?
    };
    t["plannedAt"] = Value::Null;
    t["plannedDate"] = json!(occurrences::anchor(&p["schedule"])?.to_string());
    t["scheduledPlanId"] = json!(id);
    if t["reminder"]["basis"] == "planned" {
        t["reminder"] = Value::Null;
    }
    task::declare(v, &t)?;
    finish(v, "tasks", t, &c.at)?;
    Some(p)
}
pub(super) fn write(c: &Input<'_>, v: &mut View) -> Option<Value> {
    if c.op == "add" {
        let fields = input(c, v, &Value::Null, json!({"title":c.arg?}))?;
        let id = entry::uid();
        let p = create(c, v, fields, &id)?;
        if !c.a.has("repeat") || c.a.get("repeat") == Some("none") {
            return Some(p);
        }
        v.files.remove(&format!("plans/{id}.json"))?;
        return series::create(v, p, rule(c, &Value::Null, true)?);
    }
    let p = occurrences::resolve(v, c.arg?)?;
    if !p["deletedAt"].is_null() && c.op != "restore" {
        return None;
    }
    let scope = c.string("scope", "this");
    if !matches!(scope.as_str(), "this" | "future" | "all") {
        return None;
    }
    let patch = match c.op {
        "edit" => input(c, v, &p, json!({}))?,
        "delete" => json!({"deletedAt":c.at}),
        "restore" => json!({"deletedAt":null}),
        "done" | "skip" | "reopen" if scope == "this" => {
            let outcome = if c.op == "reopen" {
                Value::Null
            } else {
                json!({"status":if c.op=="done"{"completed"}else{"skipped"},"at":c.at})
            };
            return series::change(c, v, p, json!({"outcome":outcome}), "this");
        }
        _ => return None,
    };
    series::change(c, v, p, patch, &scope)
}
