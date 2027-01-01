//! Project a reminder queue without sending notifications or updating a
//! delivery ledger. A task and its slot share one acknowledgement key.
use super::*;
use progress::History;

fn local_at(d: Date, clock: &str, label: &str) -> Option<i64> {
    let zone = TimeZone::get(label).ok()?;
    let dt = d.to_datetime(clock.parse().ok()?);
    let at = zone.to_ambiguous_timestamp(dt).earlier().ok()?;
    (at.to_zoned(zone).datetime() == dt).then_some(at.as_millisecond())
}
fn tasks(v: &View, p: &Period, locked: &Blocked<'_>) -> Option<Vec<Value>> {
    let mut out = Vec::new();
    for (key, t) in &v.files {
        let r = &t["reminder"];
        if !key.starts_with("tasks/")
            || r.is_null()
            || !t["deletedAt"].is_null()
            || !t["completedAt"].is_null()
            || locked.has("tasks", &t["id"])
        {
            continue;
        }
        let (time, due) = if r["basis"] == "custom" {
            let at = wire::instant(&r["at"])?;
            (at, at)
        } else {
            let field = if r["basis"] == "planned" {
                "plannedAt"
            } else {
                "deadlineAt"
            };
            let at = wire::instant(&t[field]["at"])?;
            (at, at - r["minutesBefore"].as_i64()? * 60000)
        };
        if due < p.now - 30 * 86400000 || due > p.now + 8 * 86400000 {
            continue;
        }
        let id = t["id"].as_str()?;
        out.push(json!({"key":format!("task:{id}:{due}"),"taskId":id,"planId":"","title":t["title"],"startsAt":time,"due":due,"basis":r["basis"]}));
    }
    Some(out)
}
fn schedules(c: &Input<'_>, v: &View, locked: &Blocked<'_>, out: &mut Vec<Value>) -> Option<()> {
    let mut seen = BTreeMap::new();
    for (index, r) in out.iter().enumerate() {
        seen.insert(
            (r["taskId"].as_str()?.to_owned(), r["due"].as_i64()?),
            Some(index),
        );
    }
    series::each(v, shift(c.today, -31)?, shift(c.today, 16)?, |p, _| {
        let r = &p["reminder"];
        if r.is_null() || !p["outcome"].is_null() || !p["deletedAt"].is_null() || locked.plan(p) {
            return Some(());
        }
        let s = &p["schedule"];
        let time = if s["kind"] == "timed" {
            wire::instant(&s["start"])?
        } else {
            let Some(start) = local_at(
                date(s["startDate"].as_str()?)?,
                "09:00",
                r["timeZone"].as_str()?,
            ) else {
                return Some(());
            };
            start
        };
        let due = time - r["minutesBefore"].as_i64()? * 60000;
        let id = p["id"].as_str()?;
        let mut key = format!("{id}:{due}");
        let mut item =
            json!({"planId":id,"title":p["title"],"due":due,"startsAt":time,"basis":"schedule"});
        if let Some(task) = p["taskId"].as_str() {
            let t = v.files.get(&format!("tasks/{task}.json"))?;
            if locked.has("tasks", &t["id"])
                || !t["completedAt"].is_null()
                || !t["deletedAt"].is_null()
            {
                return Some(());
            }
            let pair = (task.to_owned(), due);
            if let Some(prior) = seen.get(&pair) {
                if let Some(i) = prior {
                    out[*i]["sharedSchedule"] = json!(true);
                }
                return Some(());
            }
            seen.insert(pair, None);
            if p["extensions"]["taskSchedule"] == true {
                key = format!("task:{task}:{due}");
            }
            item["taskId"] = json!(task);
        }
        item["key"] = json!(key);
        if let Some(id) = p["occurrence"]["seriesId"].as_str() {
            item["seriesId"] = json!(id);
        }
        if s["kind"] == "all-day" {
            item["allDayDate"] = s["startDate"].clone();
        }
        out.push(item);
        Some(())
    })
}
fn habits(v: &View, p: &Period, locked: &Blocked<'_>, out: &mut Vec<Value>) -> Option<()> {
    let device = wire::system_zone();
    let mut groups = BTreeMap::<&str, Vec<&Value>>::new();
    for (path, h) in &v.files {
        let r = &h["reminder"];
        if !path.starts_with("habits/")
            || r.is_null()
            || !h["deletedAt"].is_null()
            || !h["archivedAt"].is_null()
        {
            continue;
        }
        let label = if r["mode"] == "fixed" {
            r["timeZone"].as_str()?
        } else {
            &device
        };
        groups.entry(label).or_default().push(h);
    }
    for (label, rows) in groups {
        let from = local_day(p.now, &TimeZone::get(label).ok()?)?;
        let history = History::build(v, week(from)?, shift(from, 14)?, locked, None)?;
        for h in rows {
            let id = h["id"].as_str()?;
            if history.blocked.contains(id) {
                continue;
            }
            for i in 0..=8 {
                let date = shift(from, i)?;
                let progress = history.day(h, date)?;
                if !progress.due || progress.skipped() {
                    continue;
                }
                let goal = progress.goal?;
                if goal["period"] == "week" {
                    if history.period(h, date)?["complete"] == true
                        || (!goal["daysPerWeek"].is_null() && progress.complete)
                    {
                        continue;
                    }
                } else if progress.complete {
                    continue;
                }
                let Some(due) = local_at(date, h["reminder"]["time"].as_str()?, label) else {
                    continue;
                };
                out.push(json!({"key":format!("habit:{id}:{due}"),"habitId":id,"planId":"","title":h["name"],"due":due,"startsAt":due,"basis":"habit"}));
            }
        }
    }
    Some(())
}
struct Point {
    at: i64,
    rate: i64,
    manual: f64,
}
fn crossing(events: &[Point], threshold: f64) -> Option<i64> {
    let (mut previous, mut amount, mut rate) = (0, 0., 0i64);
    for e in events {
        let progress = rate as f64 * (e.at - previous) as f64;
        if rate > 0 && amount + progress >= threshold {
            return Some(previous + ((threshold - amount) / rate as f64).ceil() as i64);
        }
        amount += progress + e.manual;
        if amount >= threshold {
            return Some(e.at);
        }
        rate += e.rate;
        previous = e.at;
    }
    None
}
fn goals(
    c: &Input<'_>,
    v: &View,
    p: &Period,
    locked: &Blocked<'_>,
    out: &mut Vec<Value>,
) -> Option<()> {
    let targets = v
        .files
        .iter()
        .filter(|(path, h)| {
            path.starts_with("habits/")
                && h["kind"] == "duration"
                && h["progressReminder"] == true
                && h["deletedAt"].is_null()
                && h["archivedAt"].is_null()
        })
        .map(|(_, h)| h)
        .collect::<Vec<_>>();
    if targets.is_empty() {
        return Some(());
    }
    let monday = week(c.today)?;
    let history = History::build(v, monday, c.today, locked, Some(p.now + 1))?;
    let end = wire::boundary(c.today.tomorrow().ok()?, &p.zone)?;
    for h in targets {
        let id = h["id"].as_str()?;
        let today = history.day(h, c.today)?;
        if !today.due || today.skipped() || history.blocked.contains(id) {
            continue;
        }
        let g = today.goal?;
        let first = if g["period"] == "week" && g["daysPerWeek"].is_null() {
            monday
        } else {
            c.today
        };
        let mut events = Vec::new();
        for i in 0..=diff(first, c.today)? {
            let d = shift(first, i)?;
            let day = history.day(h, d)?;
            if day
                .goal
                .is_none_or(|inner| inner["effectiveFrom"] != g["effectiveFrom"])
            {
                continue;
            }
            let text = d.to_string();
            for log in &day.raw.logs {
                if log["status"] != "progress" {
                    continue;
                }
                let (lo, hi) = wire::dates(&text, &text, &c.label)?;
                let at = wire::instant(&log["createdAt"])?.min(hi - 1).max(lo);
                events.push(Point {
                    at,
                    rate: 0,
                    manual: log["amount"].as_f64()? * 60000.,
                });
            }
            for entry in &day.raw.entries {
                let (lo, hi) = wire::dates(&text, &text, entry["startTimeZone"].as_str()?)?;
                let left = lo.max(wire::instant(&entry["startedAt"])?);
                let right = hi.min(wire::instant(&entry["endedAt"]).unwrap_or(end));
                if left < right {
                    events.push(Point {
                        at: left,
                        rate: 1,
                        manual: 0.,
                    });
                    events.push(Point {
                        at: right,
                        rate: -1,
                        manual: 0.,
                    });
                }
            }
        }
        events.sort_by_key(|e| e.at);
        let mut add = |kind: &str, minutes: f64| {
            let extra = if kind == "limit" { 1. } else { 0. };
            if let Some(due) =
                crossing(&events, (minutes * 60000.).round() + extra).filter(|t| *t < end)
            {
                out.push(json!({"basis":kind,"habitId":id,"key":format!("{kind}:{id}:{first}"),"planId":"","title":h["name"],"due":due,"startsAt":due}));
            }
        };
        add(
            if g["bound"] == "max" { "limit" } else { "goal" },
            g["target"].as_f64()?,
        );
        if g["bound"] == "range" {
            add("limit", g["upper"].as_f64()?);
        }
    }
    Some(())
}
pub(super) fn items(c: &Input<'_>, v: &View, p: &Period, locked: &Blocked<'_>) -> Option<Value> {
    let mut out = tasks(v, p, locked)?;
    schedules(c, v, locked, &mut out)?;
    habits(v, p, locked, &mut out)?;
    goals(c, v, p, locked, &mut out)?;
    out.sort_by(|a, b| {
        a["due"]
            .as_i64()
            .cmp(&b["due"].as_i64())
            .then_with(|| a["key"].as_str().cmp(&b["key"].as_str()))
    });
    Some(Value::Array(out))
}
