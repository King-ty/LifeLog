//! Portable validation of the catalog associated with a scoped view. This
//! never asks the host to read historical day files. A rejected projection
//! must go to the full diagnostic path before any transaction is submitted.
use crate::{calendar::parse_instant, day::valid_id};
use chrono::{Datelike, NaiveDate, Weekday};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

type Files = BTreeMap<String, Value>;
type Check = Option<()>;
pub type ZoneCheck<'a> = dyn Fn(&str, Option<i64>) -> Option<String> + 'a;

fn check(v: bool) -> Check {
    v.then_some(())
}
pub fn date(val: &Value) -> Option<NaiveDate> {
    let s = val.as_str()?;
    let d = s.parse::<NaiveDate>().ok()?;
    (s.len() == 10 && d.to_string() == s).then_some(d)
}
fn time(val: &Value) -> Option<i64> {
    parse_instant(val.as_str()?.as_bytes())
}
fn timestamp(v: &Value) -> Check {
    if !v.is_null() {
        time(v)?;
    }
    Some(())
}
fn nonempty(v: &Value) -> Check {
    check(!v.as_str()?.trim().is_empty())
}
fn name(v: &Value) -> Check {
    nonempty(v)?;
    check(v.as_str()?.encode_utf16().count() <= 200)
}
fn color(v: &Value) -> Check {
    let hex = v.as_str()?.strip_prefix('#')?;
    check(hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
}
fn common(v: &Value) -> Check {
    check(v["schemaVersion"] == 1)?;
    time(&v["createdAt"])?;
    time(&v["updatedAt"])?;
    nonempty(&v["createdOnDeviceId"])?;
    timestamp(v.get("deletedAt")?)
}
fn budget(v: &Value) -> Check {
    check(v.as_u64()? <= 9_007_199_254_740_991 / 60_000)
}
fn reference<'a>(files: &'a Files, kind: &str, id: &Value) -> Option<&'a Value> {
    let key = id.as_str()?;
    if !valid_id(key) {
        return None;
    }
    files.get(&format!("{kind}/{key}.json"))
}
fn link(files: &Files, folder: &str, id: &Value) -> Check {
    if !id.is_null() {
        reference(files, folder, id)?;
    }
    Some(())
}
fn tags(files: &Files, v: &Value, unique: bool) -> Check {
    let mut ids = BTreeSet::new();
    for id in v["tagIds"].as_array()? {
        reference(files, "tags", id)?;
        if unique && !ids.insert(id.as_str()?) {
            return None;
        }
    }
    Some(())
}
fn repeat(v: &Value) -> Check {
    check(matches!(
        v["frequency"].as_str()?,
        "daily" | "weekdays" | "weekly" | "monthly"
    ))?;
    if !v.get("until")?.is_null() {
        date(&v["until"])?;
    }
    Some(())
}
fn task(files: &Files, t: &Value, zone: &ZoneCheck<'_>) -> Check {
    let reminder = &t["reminder"];
    if !reminder.is_null() {
        match reminder["basis"].as_str()? {
            "custom" => {
                zone(reminder["timeZone"].as_str()?, Some(time(&reminder["at"])?))?;
            }
            key @ ("planned" | "deadline") => {
                check(
                    reminder["minutesBefore"].as_u64()? <= 10080
                        && !t[format!("{key}At")].is_null(),
                )?;
            }
            _ => return None,
        }
    }
    for (field, day) in [("plannedAt", "plannedDate"), ("deadlineAt", "deadlineDate")] {
        if !t.get(day)?.is_null() {
            date(&t[day])?;
        }
        if !t[field].is_null() {
            let local = zone(t[field]["timeZone"].as_str()?, Some(time(&t[field]["at"])?))?;
            check(t[day] == local.as_str())?;
        }
    }
    if !t["scheduledPlanId"].is_null() {
        check(
            t["plannedAt"].is_null()
                && reference(files, "plans", &t["scheduledPlanId"])?["taskId"] == t["id"],
        )?;
    }
    let r = &t["recurrence"];
    if !r.is_null() {
        repeat(r)?;
        let anchor = date(&r["anchorDate"])?;
        zone(r["timeZone"].as_str()?, None)?;
        let id = r["seriesId"].as_str()?;
        check(
            !t["plannedDate"].is_null()
                && valid_id(id)
                && id.len() <= 50
                && r["index"].as_u64()? <= 9_007_199_254_740_991,
        )?;
        if !r["until"].is_null() {
            check(date(&r["until"])? >= anchor)?;
        }
    }
    link(files, "tasks", &t["nextTaskId"])?;
    check(t["nextTaskId"] != t["id"])?;
    timestamp(t.get("completedAt")?)?;
    if !t.get("estimateMinutes")?.is_null() {
        check((1..=9_007_199_254_740_991).contains(&t["estimateMinutes"].as_u64()?))?;
    }
    Some(())
}
fn plan(files: &Files, p: &Value, series: bool, zone: &ZoneCheck<'_>) -> Check {
    let schedule = &p["schedule"];
    match schedule["kind"].as_str()? {
        "timed" => {
            let start = time(&schedule["start"])?;
            let end = time(&schedule["end"])?;
            check(end > start && (!series || end - start <= 366 * 86400000))?;
            zone(schedule["timeZone"].as_str()?, None)?;
        }
        "all-day" => check(date(&schedule["endDate"])? > date(&schedule["startDate"])?)?,
        _ => return None,
    }
    link(files, "tasks", p.get("taskId")?)?;
    link(files, "habits", &p["habitId"])?;
    if series {
        repeat(&p["recurrence"])?;
    }
    if !p["reminder"].is_null() {
        check(p["reminder"]["minutesBefore"].as_u64()? <= 10080)?;
        zone(p["reminder"]["timeZone"].as_str()?, None)?;
    }
    if let Some(v) = p.get("occurrence") {
        date(&v["date"])?;
        reference(files, "plan-series", &v["seriesId"])?;
    }
    if !p["outcome"].is_null() {
        check(!series && matches!(p["outcome"]["status"].as_str()?, "completed" | "skipped"))?;
        time(&p["outcome"]["at"])?;
    }
    Some(())
}
fn goal(files: &Files, g: &Value, kind: &str) -> Check {
    let count = &g["daysPerWeek"];
    let amount = g["target"].as_f64()?;
    check(matches!(g["period"].as_str()?, "day" | "week") && amount > 0. && amount <= 1e9)?;
    if let Some(bound) = g.get("bound") {
        check(kind == "duration" && matches!(bound.as_str()?, "max" | "range"))?;
        if bound == "max" {
            check(count.is_null())?;
        }
    }
    if g["bound"] == "range" {
        let upper = g["upper"].as_f64()?;
        check(upper > amount && upper <= 1e9)?;
    } else {
        check(g.get("upper").is_none())?;
    }
    if let Some(rule) = g.get("match") {
        check(kind == "duration")?;
        let folder = match rule["by"].as_str()? {
            "category" => "categories",
            "tag" => "tags",
            _ => return None,
        };
        reference(files, folder, &rule["id"])?;
    }
    let mut selected = BTreeSet::new();
    for day in g["weekdays"].as_array()? {
        let n = day.as_u64()?;
        check((1..=7).contains(&n) && selected.insert(n))?;
    }
    check(!selected.is_empty())?;
    if !g.get("daysPerWeek")?.is_null() {
        check(g["period"] == "week" && (1..=7).contains(&count.as_u64()?))?;
    }
    check(kind != "check" || (amount == 1. && (g["period"] != "week" || !count.is_null())))
}

fn habit(files: &Files, v: &Value, zone: &ZoneCheck<'_>) -> Check {
    name(&v["name"])?;
    v["notes"].as_str()?;
    let kind = v["kind"].as_str()?;
    check(matches!(kind, "check" | "quantity" | "duration"))?;
    nonempty(&v["unit"])?;
    let step = v["step"].as_f64()?;
    check(v["unit"].as_str()?.encode_utf16().count() <= 30 && step > 0. && step <= 1e9)?;
    color(&v["color"])?;
    v["icon"].as_str()?;
    check(matches!(
        v["timeOfDay"].as_str()?,
        "any" | "morning" | "daytime" | "evening"
    ))?;
    v["order"].as_f64()?;
    date(&v["startDate"])?;
    if let Some(r) = v.get("progressReminder") {
        check(kind == "duration" && r.is_boolean())?;
    }
    let goals = v["goals"].as_array()?;
    check(goals.first()?["effectiveFrom"] == v["startDate"])?;
    let mut previous = None;
    for g in goals {
        let from = date(&g["effectiveFrom"])?;
        check(previous.is_none_or(|d| d < from))?;
        previous = Some(from);
        goal(files, g, kind)?;
    }
    let mut prior = None;
    for (i, p) in v["pauses"].as_array()?.iter().enumerate() {
        let from = date(&p["from"])?;
        check(i == 0 || prior.is_some_and(|d| d < from))?;
        prior = if p.get("to")?.is_null() {
            None
        } else {
            let to = date(&p["to"])?;
            check(to >= from)?;
            Some(to)
        };
    }
    let r = &v["reminder"];
    if !r.is_null() {
        let t = r["time"].as_str()?;
        check(
            t.len() == 5
                && t.is_ascii()
                && t.as_bytes()[2] == b':'
                && t[..2].parse::<u8>().ok()? < 24
                && t[3..].parse::<u8>().ok()? < 60,
        )?;
        check(matches!(r["mode"].as_str()?, "local" | "fixed"))?;
        zone(r["timeZone"].as_str()?, None)?;
    }
    timestamp(v.get("archivedAt")?)?;
    link(files, "categories", v.get("categoryId")?)?;
    link(files, "projects", v.get("projectId")?)?;
    tags(files, v, false)
}
fn log(files: &Files, v: &Value, zone: &ZoneCheck<'_>) -> Check {
    let h = reference(files, "habits", &v["habitId"])?;
    let day = date(&v["date"])?;
    check(day >= date(&h["startDate"])?)?;
    zone(v["timeZone"].as_str()?, None)?;
    let n = v["amount"].as_f64()?;
    check((0.0..=1e9).contains(&n))?;
    let key = |kind: &str| format!("{}-{kind}-{day}", h["id"].as_str().unwrap_or_default());
    let id = v["id"].as_str()?;
    let daily = h["kind"] == "check";
    match v["status"].as_str()? {
        "skipped" => check(n == 0. && id == key(if daily { "day" } else { "skip" }))?,
        "progress" => {
            check(n != 0. || id == key("total"))?;
            if daily {
                check(n == 1. && id == key("day"))?;
            }
        }
        _ => return None,
    };
    v["note"].as_str()?;
    Some(())
}

fn template(files: &Files, v: &Value) -> Check {
    name(&v["name"])?;
    v["description"].as_str()?;
    v["extensions"].as_object()?;
    check(v.as_object()?.keys().all(|k| {
        matches!(
            k.as_str(),
            "schemaVersion"
                | "id"
                | "name"
                | "description"
                | "categoryId"
                | "tagIds"
                | "taskId"
                | "projectId"
                | "habitId"
                | "createdAt"
                | "updatedAt"
                | "createdOnDeviceId"
                | "deletedAt"
                | "extensions"
        )
    }))?;
    for (key, folder) in [
        ("categoryId", "categories"),
        ("taskId", "tasks"),
        ("projectId", "projects"),
    ] {
        link(files, folder, v.get(key)?)?;
    }
    if !v.get("habitId")?.is_null() {
        check(reference(files, "habits", &v["habitId"])?["kind"] == "duration")?;
    }
    tags(files, v, true)
}

pub fn validate(files: &Files, zone: &ZoneCheck<'_>) -> Check {
    let features = files.get("manifest.json")?["requiredFeatures"].as_array()?;
    let has = |s: &str| check(features.iter().any(|f| f == s));
    let prefs = files.get("preferences.json")?;
    check(matches!(prefs["timezoneMode"].as_str()?, "auto" | "fixed"))?;
    zone(prefs["fixedTimeZone"].as_str()?, None)?;
    let mut overrides = BTreeSet::new();
    for (path, v) in files {
        if matches!(path.as_str(), "manifest.json" | "preferences.json") {
            continue;
        }
        let (folder, file) = path.split_once('/')?;
        let id = v["id"].as_str()?;
        check(valid_id(id) && file.strip_suffix(".json")? == id)?;
        if !matches!(folder, "categories" | "tags") {
            common(v)?;
        }
        match folder {
            "categories" => {
                v["name"].as_str()?;
                color(&v["color"])?;
                check(matches!(v["style"].as_str()?, "soft" | "outline" | "solid"))?;
                let mut seen = BTreeSet::from([id]);
                let mut cursor = v;
                while !cursor["parentId"].is_null() {
                    check(seen.insert(cursor["parentId"].as_str()?))?;
                    cursor = reference(files, "categories", &cursor["parentId"])?;
                }
            }
            "tags" => {
                v["name"].as_str()?;
            }
            "notes" => {
                has("daily-notes-v1")?;
                date(&v["date"])?;
                nonempty(&v["text"])?;
            }
            "projects" => {
                has("projects-v1")?;
                name(&v["name"])?;
                color(&v["color"])?;
                v["notes"].as_str()?;
                for k in ["completedAt", "archivedAt"] {
                    timestamp(v.get(k)?)?;
                }
                for k in ["totalBudgetMinutes", "defaultWeeklyBudgetMinutes"] {
                    if !v.get(k)?.is_null() {
                        budget(&v[k])?;
                    }
                }
            }
            "project-budgets" => {
                has("projects-v1")?;
                let day = date(&v["weekStart"])?;
                reference(files, "projects", &v["projectId"])?;
                check(
                    day.weekday() == Weekday::Mon
                        && id == format!("{}-week-{day}", v["projectId"].as_str()?),
                )?;
                budget(&v["minutes"])?;
            }
            "habits" => {
                has("habits-v1")?;
                if v["progressReminder"] == true
                    || v["goals"]
                        .as_array()?
                        .iter()
                        .any(|g| g.get("match").is_some() || g.get("bound").is_some())
                {
                    has("time-goals-v1")?;
                }
                habit(files, v, zone)?;
            }
            "habit-logs" => {
                has("habits-v1")?;
                log(files, v, zone)?;
            }
            "templates" => {
                has("activity-templates-v1")?;
                template(files, v)?;
            }
            "plans" | "plan-series" | "tasks" => {
                nonempty(&v["title"])?;
                v["notes"].as_str()?;
                v["extensions"].as_object()?;
                link(files, "categories", v.get("categoryId")?)?;
                link(files, "projects", &v["projectId"])?;
                tags(files, v, true)?;
                if folder == "tasks" {
                    has("tasks-v1")?;
                    if ["plannedAt", "deadlineAt", "reminder", "scheduledPlanId"]
                        .iter()
                        .any(|k| !v[*k].is_null())
                    {
                        has("task-times-v1")?;
                    }
                    if !v["recurrence"].is_null() || !v["nextTaskId"].is_null() {
                        has("recurring-tasks-v1")?;
                    }
                    task(files, v, zone)?;
                } else {
                    has("plans-v1")?;
                    let series = folder == "plan-series";
                    if series || !v["occurrence"].is_null() {
                        has("recurring-plans-v1")?;
                    }
                    if !v["reminder"].is_null() {
                        has("reminders-v1")?;
                    }
                    if !v["outcome"].is_null() {
                        has("plan-outcomes-v1")?;
                    }
                    if v["extensions"]["taskSchedule"] == true {
                        has("task-times-v1")?;
                    }
                    plan(files, v, series, zone)?;
                    if let Some(o) = v.get("occurrence") {
                        check(overrides.insert((o["seriesId"].as_str()?, o["date"].as_str()?)))?;
                    }
                }
            }
            _ => return None,
        }
    }
    Some(())
}
