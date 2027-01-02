//! Adapt catalog positions and local midnight boundaries to the same paged
//! accumulators that power the application report.
use super::{
    store::{Store, View},
    wire, Args, Reply,
};
use jiff::{civil::Date, tz::TimeZone, Timestamp};
use lifelog_core::{analytics::Breakdown, coverage::Sweep};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

fn range(args: &Args, zone: &TimeZone) -> Option<(Date, Date)> {
    if args.has("from") && args.has("to") {
        return Some((date_arg(args, "from")?, date_arg(args, "to")?));
    }
    if args.has("date") {
        let day = date_arg(args, "date")?;
        return Some((day, day));
    }
    let today = Timestamp::now().to_zoned(zone.clone()).date();
    let first = if args.has("month") {
        today.first_of_month()
    } else if args.has("week") {
        let mut value = today;
        while value.weekday() != jiff::civil::Weekday::Monday {
            value = value.yesterday().ok()?;
        }
        value
    } else {
        today
    };
    Some((first, today))
}
fn date_arg(args: &Args, key: &str) -> Option<Date> {
    let text = args.get(key)?;
    let date = text.parse::<Date>().ok()?;
    (date.to_string() == text).then_some(date)
}
fn rows<'a>(view: &'a View, prefix: &str) -> Vec<&'a Value> {
    view.files
        .iter()
        .filter(|(path, _)| path.starts_with(prefix))
        .map(|(_, item)| item)
        .collect()
}
fn positions<'a>(rows: &[&'a Value]) -> Option<BTreeMap<&'a str, usize>> {
    rows.iter()
        .enumerate()
        .map(|(index, row)| Some((row["id"].as_str()?, index)))
        .collect()
}
fn totals(list: &[&Value], sums: Vec<i64>, tasks: bool) -> Vec<Value> {
    let mut data = Vec::new();
    for (row, ms) in list.iter().zip(sums) {
        if tasks && ms == 0 {
            continue;
        }
        let mut item = if tasks {
            let mut r = json!({});
            for k in ["id", "title", "deletedAt", "completedAt", "estimateMinutes"] {
                if let Some(v) = row.get(k) {
                    r[k] = v.clone();
                }
            }
            r
        } else {
            (*row).clone()
        };
        item["totalMs"] = json!(ms);
        data.push(item);
    }
    data.sort_by_key(|row| std::cmp::Reverse(row["totalMs"].as_i64()));
    data
}
pub(super) fn report(args: &Args) -> Option<Reply> {
    let label = super::read::cli_zone(args)?;
    let zone = TimeZone::get(&label).ok()?;
    let Some((first, last)) = range(args, &zone) else {
        return Reply::invalid(args.locale(), "date");
    };
    let mut days = Vec::new();
    let mut daily = Vec::new();
    let mut date = first;
    let start = wire::boundary(first, &zone)?;
    let mut end = start;
    while date <= last {
        if days.len() >= 366 {
            return None;
        }
        daily.push(json!({"date":date.to_string(),"totalMs":0,"categoryTotals":{}}));
        date = date.tomorrow().ok()?;
        let next = wire::boundary(date, &zone)?;
        days.push([end as f64, next as f64]);
        end = next;
    }
    let store = Store::open(args)?;
    let index = store.index()?;
    let view = store.view(&index, &index.catalog.select(Some((start, end)), false)?)?;
    let categories = rows(&view, "categories/");
    let tags = rows(&view, "tags/");
    let tasks = rows(&view, "tasks/");
    let cats = positions(&categories)?;
    let tag_ids = positions(&tags)?;
    let task_ids = positions(&tasks)?;
    let category = |id: &Value| {
        id.as_str()
            .and_then(|s| cats.get(s))
            .map_or(-1, |v| *v as i32)
    };
    let parents = categories
        .iter()
        .map(|row| category(&row["parentId"]))
        .collect::<Vec<_>>();
    let wanted = if let Some(name) = args.get("category").filter(|name| *name != "none") {
        let mut found = categories
            .iter()
            .filter(|c| c["name"] == name || c["id"] == name);
        let code = category(&found.next()?["id"]);
        if found.next().is_some() {
            return None;
        }
        Some(code)
    } else if args.has("category") && args.get("category").is_none() {
        return None;
    } else {
        None
    };
    let conflicts = view.meta["conflicts"]
        .as_array()?
        .iter()
        .filter(|c| c["collection"] == "entries")
        .filter_map(|c| c["entityId"].as_str())
        .collect::<BTreeSet<_>>();
    let mut intervals = Vec::new();
    let mut excluded = 0;
    let mut running = 0;
    let mut uncategorized = 0;
    let mut category_ms = vec![0i64; categories.len()];
    let mut tag_ms = vec![0i64; tags.len()];
    let mut task_ms = vec![0i64; tasks.len()];
    for chunk in view.entries.chunks(256) {
        let mut items = Vec::new();
        for entry in chunk {
            if !entry["deletedAt"].is_null() {
                continue;
            }
            let a = wire::instant(&entry["startedAt"])?.max(start);
            if a >= end {
                continue;
            }
            let b = if entry["endedAt"].is_null() {
                None
            } else {
                Some(wire::instant(&entry["endedAt"])?.min(end))
            };
            if b.is_some_and(|b| b <= start) {
                continue;
            }
            let cat = category(&entry["categoryId"]);
            if let Some(wanted) = wanted {
                let mut cursor = cat;
                for _ in 0..parents.len() {
                    if cursor == wanted || cursor < 0 {
                        break;
                    }
                    cursor = *parents.get(cursor as usize)?;
                }
                if cursor != wanted {
                    continue;
                }
            }
            if conflicts.contains(entry["id"].as_str()?) {
                excluded += 1;
                continue;
            }
            let Some(b) = b else {
                running += 1;
                continue;
            };
            let tag_list = entry["tagIds"]
                .as_array()?
                .iter()
                .filter_map(|t| tag_ids.get(t.as_str()?).copied())
                .collect();
            let task = entry["taskId"]
                .as_str()
                .and_then(|s| task_ids.get(s))
                .map_or(-1, |n| *n as i32);
            items.push((a as f64, b as f64, cat, tag_list, task));
            intervals.push((a, b));
        }
        let result = Breakdown {
            days: days.clone(),
            parents: parents.clone(),
            rows: items,
        }
        .aggregate()?;
        for (i, ms) in result.categories {
            category_ms[i] += ms as i64;
        }
        for (i, ms) in result.tags {
            tag_ms[i] += ms as i64;
        }
        for (i, ms) in result.tasks {
            task_ms[i] += ms as i64;
        }
        for (day, root, ms) in result.daily {
            let key = if root < 0 {
                "none"
            } else {
                categories.get(root as usize)?["id"].as_str()?
            };
            let item = daily.get_mut(day)?;
            item["totalMs"] = json!(item["totalMs"].as_i64()? + ms as i64);
            let bucket = &mut item["categoryTotals"];
            bucket[key] = json!(bucket[key].as_i64().unwrap_or(0) + ms as i64);
        }
        uncategorized += result.unassigned as i64;
    }
    intervals.sort_unstable();
    let mut coverage = Sweep::new(f64::INFINITY);
    for &(a, b) in &intervals {
        coverage.add(a as f64, b as f64);
    }
    let stats = coverage.finish(end as f64);
    let elapsed = end - start;
    Reply::output(
        json!({
            "from":first.to_string(),"to":last.to_string(),"timeZone":label,"startAt":start,"endAt":end,
            "excludedCount":excluded,"runningCount":running,"totalMs":stats.total_ms as i64,
            "coveredMs":stats.covered_ms as i64,"overlapMs":stats.overlap_ms as i64,
            "occupiedMs":stats.occupied_ms as i64,"elapsedMs":elapsed,"calendarMs":elapsed,
            "unrecordedMs":(elapsed-stats.occupied_ms as i64).max(0),"remainingMs":0,
            "count":intervals.len(),"categories":totals(&categories,category_ms,false),
            "tags":totals(&tags,tag_ms,false),"uncategorizedMs":uncategorized,"daily":daily,
            "tasks":totals(&tasks,task_ms,true)
        }),
        args.has("json"),
    )
}
