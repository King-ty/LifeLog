//! Recurring plans are generated only for the requested interval. A stored
//! exception shadows the corresponding civil date even if its own ID predates
//! a split. Moving it to a new series never rewrites links in time entries.
use super::*;
use lifelog_core::agenda::series::{Change, Decision};
use std::collections::BTreeSet;

pub(super) fn each(
    v: &View,
    from: Date,
    to: Date,
    mut visit: impl FnMut(&Value, bool) -> Option<()>,
) -> Option<()> {
    if !(0..=3660).contains(&diff(from, to)?) {
        return None;
    }
    let mut overrides = BTreeSet::new();
    for (path, p) in &v.files {
        if !path.starts_with("plans/") {
            continue;
        }
        if let Some(parent) = p["occurrence"]["seriesId"].as_str() {
            overrides.insert((parent, p["occurrence"]["date"].as_str()?));
        }
        if p["extensions"]["taskSchedule"] == true {
            let id = p["taskId"].as_str()?;
            if v.files
                .get(&format!("tasks/{id}.json"))
                .is_none_or(|t| t["scheduledPlanId"] != p["id"])
            {
                continue;
            }
        }
        visit(&occurrences::effective(v, p)?, true)?;
    }
    for (path, s) in &v.files {
        if !path.starts_with("plan-series/") || !s["deletedAt"].is_null() {
            continue;
        }
        let id = s["id"].as_str()?;
        let spec = &s["schedule"];
        let anchor = occurrences::anchor(spec)?;
        let span = if spec["kind"] == "all-day" {
            diff(anchor, date(spec["endDate"].as_str()?)?)?
        } else {
            (wire::instant(&spec["end"])? - wire::instant(&spec["start"])? + 86_399_999)
                / 86_400_000
        };
        let mut d = shift(from, -span.min(3660) - 2)?.max(anchor);
        let end = shift(to, 2)?;
        while d <= end {
            let key = d.to_string();
            if s["recurrence"]["until"]
                .as_str()
                .is_some_and(|last| key.as_str() > last)
            {
                break;
            }
            if !overrides.contains(&(id, key.as_str())) {
                if let Some(p) = occurrences::occurrence(s, d) {
                    visit(&p, false)?;
                }
            }
            if d == end {
                break;
            }
            d = d.tomorrow().ok()?;
        }
    }
    Some(())
}
fn check_until(s: &Value, rule: &Value) -> Option<()> {
    let schedule = &s["schedule"];
    let bounds = lifelog_core::agenda::series::Template {
        slot: s["extensions"]["taskSchedule"] == true,
        first: occurrences::date_number(occurrences::anchor(schedule)?),
        until: match rule["until"].as_str() {
            Some(raw) => Some(occurrences::date_number(date(raw)?)),
            None => None,
        },
        duration: if schedule["kind"] == "timed" {
            Some(wire::instant(&schedule["end"])?.checked_sub(wire::instant(&schedule["start"])?)?)
        } else {
            None
        },
    };
    (bounds.check() == "ok").then_some(())
}
pub(super) fn create(v: &mut View, mut template: Value, rule: Value) -> Option<Value> {
    check_until(&template, &rule)?;
    let map = template.as_object_mut()?;
    map.remove("occurrence");
    map.remove("outcome");
    template["id"] = json!(entry::uid());
    template["recurrence"] = rule;
    plan::declare(v, &template)?;
    subjects::put(v, "planSeries", template)
}
fn update(before: &Value, patch: &Value, c: &Input<'_>) -> Option<Value> {
    let mut p = before.clone();
    merge(&mut p, patch.clone())?;
    p["updatedAt"] = json!(c.at);
    Some(p)
}
fn stop_series(
    v: &mut View,
    p: Value,
    mut s: Value,
    c: &Input<'_>,
    effect: Decision,
    cut: Date,
) -> Option<Value> {
    let id = p["id"].as_str()?;
    s["updatedAt"] = json!(c.at);
    match effect {
        Decision::Cancel => s["deletedAt"] = json!(c.at),
        Decision::Restore => s["deletedAt"] = Value::Null,
        Decision::Shorten => {
            s["recurrence"]["until"] = json!(cut.yesterday().ok()?.to_string());
            for (path, item) in &mut v.files {
                if path.starts_with("plans/")
                    && item["occurrence"]["seriesId"] == s["id"]
                    && date(item["occurrence"]["date"].as_str()?)? >= cut
                {
                    item["updatedAt"] = json!(c.at);
                    item["deletedAt"] = json!(c.at);
                }
            }
        }
        _ => return None,
    }
    subjects::put(v, "planSeries", s)?;
    Some(occurrences::get(v, id).unwrap_or(p))
}
fn split(
    v: &mut View,
    next: Value,
    mut old: Value,
    c: &Input<'_>,
    rule: Value,
    cut: Date,
    delta: i64,
) -> Option<Value> {
    let start = occurrences::anchor(&next["schedule"])?;
    let replacement = create(v, next.clone(), rule)?;
    old["recurrence"]["until"] = json!(cut.yesterday().ok()?.to_string());
    old["updatedAt"] = json!(c.at);
    for (path, item) in &mut v.files {
        if !path.starts_with("plans/") || item["occurrence"]["seriesId"] != old["id"] {
            continue;
        }
        let on = date(item["occurrence"]["date"].as_str()?)?;
        if on >= cut {
            if item["id"] == next["id"] {
                *item = next.clone();
            }
            item["occurrence"] =
                json!({"seriesId":replacement["id"],"date":shift(on,delta)?.to_string()});
            item["updatedAt"] = json!(c.at);
        }
    }
    subjects::put(v, "planSeries", old)?;
    Some(occurrences::occurrence(&replacement, start).unwrap_or(Value::Null))
}
pub(super) fn change(
    c: &Input<'_>,
    v: &mut View,
    p: Value,
    patch: Value,
    scope: &str,
) -> Option<Value> {
    let recurrence = c.op == "edit" || c.op == "delete" || c.op == "restore";
    let new_rule = recurrence && (c.a.has("repeat") || c.a.has("until"));
    let parent = p["occurrence"]["seriesId"]
        .as_str()
        .and_then(|id| v.files.get(&format!("plan-series/{id}.json")))
        .cloned();
    if scope == "this" || parent.is_none() {
        if new_rule || (c.op == "restore" && parent.is_some_and(|v| !v["deletedAt"].is_null())) {
            return None;
        }
        let next = update(&p, &patch, c)?;
        plan::declare(v, &next)?;
        return subjects::put(v, "plans", next);
    }
    let s = parent?;
    let cut = date(p["occurrence"]["date"].as_str()?)?;
    let next_rule = if new_rule {
        rule(c, &s["recurrence"], false)?
    } else {
        s["recurrence"].clone()
    };
    let next = update(&p, &patch, c)?;
    let start = occurrences::anchor(&s["schedule"])?;
    let effect = Change {
        action: c.op.to_owned(),
        scope: scope.to_owned(),
        first: occurrences::date_number(start),
        cut: occurrences::date_number(cut),
        start: occurrences::date_number(occurrences::anchor(&next["schedule"])?),
        frequency: serde_json::from_value(s["recurrence"]["frequency"].clone()).ok()?,
    }
    .apply()?;
    let shift_days = match effect {
        Decision::Split { days } => return split(v, next, s, c, next_rule, cut, days),
        Decision::Revise { days } => days,
        other => return stop_series(v, p, s, c, other, cut),
    };
    let mut changed = update(&s, &patch, c)?;
    changed["schedule"] = occurrences::on_day(&next["schedule"], shift(start, shift_days)?)?;
    check_until(&changed, &next_rule)?;
    changed["recurrence"] = next_rule;
    plan::declare(v, &changed)?;
    subjects::put(v, "planSeries", changed)?;
    let id = p["id"].as_str()?;
    if v.files.contains_key(&format!("plans/{id}.json")) {
        subjects::put(v, "plans", next)?;
    }
    Some(occurrences::get(v, id).unwrap_or(Value::Null))
}
