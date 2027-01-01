//! Project only the protocol's public fields. Never serialize a storage row,
//! sync profile, device identity or an opaque extension into the response.
use super::super::read::info;
use super::{
    contract, digest, fields, need, text, valid, wire, Answer, Code, Selection, Session, Storage,
    View,
};
use jiff::{civil::Date, Timestamp};
use lifelog_core::{agent::windows, coverage::Sweep, day::valid_id};
use serde_json::{json, Value};
use std::collections::BTreeSet;

fn project(row: &Value, collection: &str) -> Answer {
    if collection == "entries" {
        return info(row).ok_or(Storage);
    }
    let mut record = json!({"id":row["id"],"version":digest(row)?});
    for key in [
        "name",
        "title",
        "date",
        "text",
        "plannedDate",
        "deadlineDate",
        "schedule",
        "completedAt",
        "kind",
        "unit",
        "habitId",
        "amount",
        "status",
    ] {
        if let Some(v) = row.get(key) {
            record[key] = v.clone();
        }
    }
    Ok(record)
}

struct Period {
    from: Date,
    to: Date,
    start: i64,
    end: i64,
}
fn period(s: &Session<'_>, input: &Value) -> Answer<Period> {
    let day = |key: &str, default: Date| -> Answer<Date> {
        if input[key].is_null() {
            return Ok(default);
        }
        let t = input[key].as_str().ok_or(Code("invalid_time"))?;
        let date = t.parse::<Date>().map_err(|_| Code("invalid_time"))?;
        need(date.to_string() == t, "invalid_time")?;
        Ok(date)
    };
    let today = Timestamp::from_millisecond(s.now)
        .map_err(|_| Storage)?
        .to_zoned(s.zone.clone())
        .date();
    let from = day("from", today)?;
    let to = day("to", from)?;
    need(
        from <= to && from.until(to).map_err(|_| Storage)?.get_days() < 366,
        "invalid_time",
    )?;
    let start = wire::boundary(from, &s.zone).ok_or(Storage)?;
    let end = wire::boundary(to.tomorrow().map_err(|_| Storage)?, &s.zone).ok_or(Storage)?;
    Ok(Period {
        from,
        to,
        start,
        end,
    })
}
fn conflicts<'a>(view: &'a View, collection: &str) -> Answer<BTreeSet<&'a str>> {
    Ok(view.meta["conflicts"]
        .as_array()
        .ok_or(Storage)?
        .iter()
        .filter(|c| c["collection"] == collection)
        .filter_map(|c| c["entityId"].as_str())
        .collect())
}
fn included(view: &View, row: &Value, input: &Value) -> bool {
    if let Some(wanted) = input["categoryId"].as_str() {
        let mut id = row["categoryId"].as_str();
        if wanted == "none" {
            if id.is_some() {
                return false;
            }
        } else {
            while let Some(key) = id {
                if key == wanted {
                    break;
                }
                id = view
                    .files
                    .get(&format!("categories/{key}.json"))
                    .and_then(|c| c["parentId"].as_str());
            }
            if id.is_none() {
                return false;
            }
        }
    }
    if input.get("tagId").is_some()
        && !row["tagIds"]
            .as_array()
            .is_some_and(|tags| tags.contains(&input["tagId"]))
    {
        return false;
    }
    input["search"].as_str().is_none_or(|term| {
        row["description"]
            .as_str()
            .is_some_and(|v| v.to_lowercase().contains(&term.to_lowercase()))
    })
}
fn spans(intervals: Vec<(i64, i64)>) -> Answer {
    let mut rows = vec![];
    for (a, b) in intervals {
        rows.push(
            json!({"from":wire::iso(a).ok_or(Storage)?,"to":wire::iso(b).ok_or(Storage)?,"ms":b-a}),
        );
    }
    Ok(Value::Array(rows))
}

fn entries(s: &Session<'_>, input: &Value, p: Period) -> Answer {
    let include = |key: &str| {
        input["include"]
            .as_array()
            .is_some_and(|array| array.iter().any(|v| v == key))
    };
    let scope = s
        .index
        .catalog
        .select(Some((p.start, p.end)), false)
        .ok_or(Storage)?;
    let view = s.store.view(&s.index, &scope).ok_or(Storage)?;
    let blocked = conflicts(&view, "entries")?;
    let end = p.end.min(s.now).max(p.start);
    let mut rows = vec![];
    let mut intervals = Vec::new();
    let mut occupied = Vec::new();
    let mut excluded = 0;
    let mut running = 0;
    let mut running_from = f64::INFINITY;
    for r in &view.entries {
        if !r["deletedAt"].is_null() || !included(&view, r, input) {
            continue;
        }
        let start = wire::instant(&r["startedAt"]).ok_or(Storage)?;
        let a = start.max(p.start);
        let b = if r["endedAt"].is_null() {
            end
        } else {
            wire::instant(&r["endedAt"]).ok_or(Storage)?.min(end)
        };
        if b <= a {
            continue;
        }
        let id = r["id"].as_str().ok_or(Storage)?;
        if blocked.contains(id) {
            excluded += 1;
            continue;
        }
        if r["endedAt"].is_null() {
            running += 1;
            running_from = running_from.min(a as f64);
        } else {
            intervals.push((a, b));
        }
        if include("entries") {
            rows.push((start, id, r, b - a));
        }
        if include("gaps") {
            occupied.push((a, b));
        }
    }
    intervals.sort_unstable();
    let mut sweep = Sweep::new(running_from);
    for &(a, b) in &intervals {
        sweep.add(a as f64, b as f64);
    }
    let stats = sweep.finish(end as f64);
    let mut result = json!({"from":p.from.to_string(),"to":p.to.to_string(),"totalMs":stats.total_ms as i64,
        "coveredMs":stats.covered_ms as i64,"occupiedMs":stats.occupied_ms as i64,"overlapMs":stats.overlap_ms as i64,
        "unrecordedMs":(end-p.start-stats.occupied_ms as i64).max(0),"runningCount":running,"excludedCount":excluded,"count":intervals.len()});
    if include("gaps") {
        result["gaps"] = spans(windows(&occupied, p.start, end, 0))?;
    }
    if include("overlaps") {
        result["overlaps"] = spans(windows(&intervals, p.start, end, 2))?;
    }
    if include("entries") {
        rows.sort_unstable_by_key(|r| (r.0, r.1));
        let mut out = vec![];
        for (_, _, row, ms) in rows {
            let mut item = info(row).ok_or(Storage)?;
            item["ms"] = json!(ms);
            out.push(item);
        }
        result["entries"] = Value::Array(out);
    }
    if include("daily") {
        let mut date = p.from;
        let mut a = p.start;
        let mut daily = Vec::new();
        let mut days = vec![];
        while date <= p.to {
            let next = date.tomorrow().map_err(|_| Storage)?;
            let b = wire::boundary(next, &s.zone).ok_or(Storage)?;
            days.push([a as f64, b as f64]);
            daily.push(json!({"date":date.to_string(),"totalMs":0}));
            a = b;
            date = next;
        }
        let mut totals = vec![0i64; daily.len()];
        for page in intervals.chunks(256) {
            let metrics = lifelog_core::analytics::Breakdown {
                days: days.clone(),
                parents: vec![],
                rows: page
                    .iter()
                    .map(|&(start, end)| (start as f64, end as f64, -1, vec![], -1))
                    .collect(),
            };
            for (day, _, ms) in metrics.aggregate().ok_or(Storage)?.daily {
                totals[day] += ms as i64;
            }
        }
        for (item, ms) in daily.iter_mut().zip(totals) {
            item["totalMs"] = json!(ms);
        }
        result["daily"] = Value::Array(daily);
    }
    Ok(result)
}
fn plan_key(row: &Value) -> (&str, &str) {
    let item = &row["schedule"];
    (
        item["start"]
            .as_str()
            .or_else(|| item["startDate"].as_str())
            .unwrap_or_default(),
        row["id"].as_str().unwrap_or_default(),
    )
}
fn records(
    s: &Session<'_>,
    input: &Value,
    collection: &str,
    folder: &str,
    date: Option<Period>,
) -> Answer {
    let view = &s.basic;
    let blocked = conflicts(view, collection)?;
    if collection == "plans" && view.files.keys().any(|k| k.starts_with("plan-series/")) {
        return Err(Storage);
    }
    let mut rows = vec![];
    let prefix = format!("{folder}/");
    for (path, row) in &view.files {
        if !path.starts_with(&prefix)
            || !row["deletedAt"].is_null()
            || !row["archivedAt"].is_null()
            || blocked.contains(row["id"].as_str().ok_or(Storage)?)
        {
            continue;
        }
        if let Some(ref p) = date {
            if collection == "plans" {
                let item = &row["schedule"];
                if item["kind"] == "timed" {
                    if wire::instant(&item["start"]).ok_or(Storage)? >= p.end
                        || wire::instant(&item["end"]).ok_or(Storage)? <= p.start
                    {
                        continue;
                    }
                } else if item["startDate"].as_str().ok_or(Storage)? > p.to.to_string().as_str()
                    || item["endDate"].as_str().ok_or(Storage)? <= p.from.to_string().as_str()
                {
                    continue;
                }
            } else {
                let day = row["date"].as_str().ok_or(Storage)?;
                if day < p.from.to_string().as_str() || day > p.to.to_string().as_str() {
                    continue;
                }
            }
        }
        if let Some(term) = input["search"].as_str() {
            let name = ["name", "title", "text"]
                .iter()
                .find_map(|k| row[*k].as_str())
                .unwrap_or_default();
            if !name.to_lowercase().contains(&term.to_lowercase()) {
                continue;
            }
        }
        rows.push(row);
    }
    if collection == "plans" {
        rows.sort_by(|a, b| plan_key(a).cmp(&plan_key(b)));
    }
    let data = rows
        .into_iter()
        .map(|r| project(r, collection))
        .collect::<Answer<Vec<_>>>()?;
    Ok(json!({"collection":collection,"records":data}))
}
fn query(s: &Session<'_>, input: &Value) -> Answer {
    let collection = if let Some(c) = input.get("collection") {
        c.as_str().ok_or(Code("invalid_request"))?
    } else {
        "entries"
    };
    valid(
        contract()["agent"]["en"]["collections"]
            .as_array()
            .ok_or(Storage)?
            .iter()
            .any(|c| c == collection),
    )?;
    let folder = if collection == "habitLogs" {
        "habit-logs"
    } else {
        collection
    };
    let mut keys = vec!["workspace", "collection"];
    if let Some(id) = input.get("id") {
        valid(text(id))?;
        let id = id.as_str().ok_or(Storage)?;
        keys.push("id");
        if collection == "entries" {
            keys.push("startedAt");
            valid(valid_id(id))?;
        }
        valid(fields(input, &keys))?;
        let selected;
        let row = if collection == "entries" {
            let mut scope = Selection::default();
            if let Some(hint) = input.get("startedAt") {
                let t = super::instant(hint, &s.zone)?;
                scope = s
                    .index
                    .catalog
                    .select(Some((t, t + 1)), false)
                    .ok_or(Storage)?;
            } else {
                scope.ids.insert(id.to_owned());
            }
            selected = s.store.view(&s.index, &scope).ok_or(Storage)?;
            selected.entries.iter().find(|e| e["id"] == id)
        } else {
            s.basic
                .files
                .get(&format!("{folder}/{id}.json"))
                .filter(|r| r["id"] == id)
        };
        let found = row
            .filter(|r| r["deletedAt"].is_null())
            .ok_or(Code("not_found"))?;
        need(!conflicts(&s.basic, collection)?.contains(id), "conflict")?;
        return Ok(json!({"collection":collection,"record":project(found,collection)?}));
    }
    keys.push("search");
    if let Some(search) = input.get("search") {
        valid(text(search))?;
    }
    if collection == "entries" {
        keys.extend(["include", "categoryId", "tagId"]);
        for k in ["categoryId", "tagId"] {
            if let Some(v) = input.get(k) {
                valid(text(v))?;
            }
        }
        if let Some(include) = input.get("include") {
            for k in include.as_array().ok_or(Code("invalid_request"))? {
                valid(matches!(
                    k.as_str(),
                    Some("entries" | "overlaps" | "daily" | "gaps")
                ))?;
                if k == "gaps" {
                    valid(
                        ["categoryId", "tagId", "search"]
                            .iter()
                            .all(|key| input.get(*key).is_none()),
                    )?;
                }
            }
        }
    }
    let dated = matches!(collection, "entries" | "plans" | "notes" | "habitLogs");
    if dated {
        keys.extend(["from", "to"]);
    }
    valid(fields(input, &keys))?;
    let dates = if dated { Some(period(s, input)?) } else { None };
    if collection == "entries" {
        return entries(s, input, dates.ok_or(Storage)?);
    }
    records(s, input, collection, folder, dates)
}
pub(super) fn run(s: &Session<'_>, input: &Value) -> Answer {
    let mut out = query(s, input)?;
    out["timeZone"] = json!(s.name);
    Ok(out)
}
