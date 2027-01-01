//! Civil-time adapter for shared recurrence rules. Preserve the elapsed
//! duration across DST, omit gaps, and choose the earlier repeated minute.
use super::{store::View, wire};
use jiff::{civil::Date, tz::TimeZone, Timestamp};
use lifelog_core::agenda;
use serde_json::{json, Value};

pub fn date_number(day: Date) -> u32 {
    u32::try_from(day.year()).unwrap_or(0) * 10_000 + day.month() as u32 * 100 + day.day() as u32
}
pub fn anchor(schedule: &Value) -> Option<Date> {
    if schedule["kind"] == "timed" {
        let tz = TimeZone::get(schedule["timeZone"].as_str()?).ok()?;
        Some(
            Timestamp::from_millisecond(wire::instant(&schedule["start"])?)
                .ok()?
                .to_zoned(tz)
                .date(),
        )
    } else {
        schedule["startDate"].as_str()?.parse().ok()
    }
}

pub fn on_day(schedule: &Value, day: Date) -> Option<Value> {
    let mut result = schedule.clone();
    if schedule["kind"] == "all-day" {
        let end = schedule["endDate"].as_str()?.parse::<Date>().ok()?;
        let span = anchor(schedule)?.until(end).ok()?;
        result["startDate"] = json!(day.to_string());
        result["endDate"] = json!(day.checked_add(span).ok()?.to_string());
    } else {
        let tz = TimeZone::get(schedule["timeZone"].as_str()?).ok()?;
        let start = wire::instant(&schedule["start"])?;
        let end = wire::instant(&schedule["end"])?;
        let clock = Timestamp::from_millisecond(start)
            .ok()?
            .to_zoned(tz.clone())
            .time();
        let local = day.to_datetime(clock);
        let instant = tz.to_ambiguous_timestamp(local).earlier().ok()?;
        if instant.to_zoned(tz).datetime() != local {
            return None;
        }
        result["start"] = json!(wire::iso(instant.as_millisecond())?);
        result["end"] = json!(wire::iso(
            instant
                .as_millisecond()
                .checked_add(end.checked_sub(start)?)?
        )?);
    }
    Some(result)
}

pub fn matches(rule: &Value, first: Date, day: Date) -> Option<bool> {
    let frequency = match rule["frequency"].as_str()? {
        "daily" => 0,
        "weekdays" => 1,
        "weekly" => 2,
        "monthly" => 3,
        _ => return None,
    };
    Some(agenda::matches(
        frequency,
        date_number(first),
        date_number(day),
    ))
}

pub fn occurrence(series: &Value, day: Date) -> Option<Value> {
    let first = anchor(&series["schedule"])?;
    let rule = &series["recurrence"];
    let date = day.to_string();
    if day < first
        || rule["until"].as_str().is_some_and(|v| v < date.as_str())
        || !matches(rule, first, day)?
    {
        return None;
    }
    let mut row = series.clone();
    row.as_object_mut()?.remove("recurrence");
    row["schedule"] = on_day(&series["schedule"], day)?;
    row["id"] = json!(format!("{}-on-{date}", series["id"].as_str()?));
    row["occurrence"] = json!({"seriesId":series["id"],"date":date});
    Some(row)
}

pub fn effective(view: &View, row: &Value) -> Option<Value> {
    let mut result = row.clone();
    if result["deletedAt"].is_null() {
        if row["extensions"]["taskSchedule"] == true && row["taskId"].is_string() {
            let task = view
                .files
                .get(&format!("tasks/{}.json", row["taskId"].as_str()?))?;
            if task["scheduledPlanId"] != row["id"] {
                result["deletedAt"] = row["updatedAt"].clone();
            }
        }
        if let Some(id) = row["occurrence"]["seriesId"].as_str() {
            let parent = view.files.get(&format!("plan-series/{id}.json"))?;
            if result["deletedAt"].is_null() && !parent["deletedAt"].is_null() {
                result["deletedAt"] = parent["deletedAt"].clone();
            }
        }
    }
    Some(result)
}

/// Persist a generated occurrence only when the same transaction also
/// stores its first linked entry. Never overwrite an existing exception.
pub fn materialize(view: &mut View, term: &str) -> Option<Value> {
    let plan = resolve(view, term)?;
    if plan["occurrence"].is_object()
        && !view
            .files
            .contains_key(&format!("plans/{}.json", plan["id"].as_str()?))
    {
        super::subjects::put(view, "plans", plan.clone())?;
    }
    Some(plan)
}

pub fn resolve(view: &View, term: &str) -> Option<Value> {
    get(view, term).or_else(|| super::entry::by_prefix(view, "plans/", term).cloned())
}

pub fn get(view: &View, id: &str) -> Option<Value> {
    if let Some(row) = view.files.get(&format!("plans/{id}.json")) {
        return effective(view, row);
    }
    let (parent, date) = id.rsplit_once("-on-")?;
    let series = view.files.get(&format!("plan-series/{parent}.json"))?;
    if let Some((_, row)) = view.files.iter().find(|(path, row)| {
        path.starts_with("plans/")
            && row["occurrence"]["seriesId"] == parent
            && row["occurrence"]["date"] == date
    }) {
        return effective(view, row);
    }
    occurrence(series, date.parse().ok()?)
}

pub fn next(view: &View, series: &Value, now: Timestamp) -> Option<Value> {
    let schedule = &series["schedule"];
    let first = anchor(schedule)?;
    let today = now
        .to_zoned(TimeZone::get(schedule["timeZone"].as_str().unwrap_or("UTC")).ok()?)
        .date();
    let skipped = view
        .files
        .iter()
        .filter(|(p, r)| {
            p.starts_with("plans/")
                && r["occurrence"]["seriesId"] == series["id"]
                && !r["deletedAt"].is_null()
        })
        .count();
    for start in [first.max(today), first] {
        let mut day = start;
        for _ in 0..64 * (skipped + 1) {
            if series["recurrence"]["until"]
                .as_str()
                .is_some_and(|v| v < day.to_string().as_str())
            {
                break;
            }
            if let Some(candidate) = occurrence(series, day) {
                if let Some(row) = get(view, candidate["id"].as_str()?) {
                    if !series["deletedAt"].is_null() || row["deletedAt"].is_null() {
                        return Some(row);
                    }
                }
            }
            day = day.tomorrow().ok()?;
        }
    }
    None
}
