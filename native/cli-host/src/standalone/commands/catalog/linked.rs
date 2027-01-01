//! Monthly reads feed running totals. Only the detail command retains
//! matching entry bodies. Plans can be listed from the catalog alone.
use super::super::store::Index;
use super::*;
use lifelog_core::agenda;
use std::collections::{BTreeMap, BTreeSet};

fn plans(c: &Input<'_>, v: &View) -> Option<Value> {
    let limits = |key: &str| {
        if c.a.has(key) {
            Some(Some(date(c.a.get(key)?)?))
        } else {
            Some(None)
        }
    };
    let (lower, upper) = (limits("from")?, limits("to")?);
    let from = lower.unwrap_or(match upper {
        Some(d) => shift(d, -30)?,
        None => c.today,
    });
    let to = upper.unwrap_or(shift(from, 30)?);
    let zone = TimeZone::get(&c.label).ok()?;
    let term = c.string("search", "").trim().to_lowercase();
    let mut rows = Vec::new();
    series::each(v, from, to, |p, saved| {
        if c.a.has("deleted") == p["deletedAt"].is_null() {
            return Some(());
        }
        let s = &p["schedule"];
        let (start, end, key) = if s["kind"] == "timed" {
            (
                local_day(wire::instant(&s["start"])?, &zone)?,
                local_day(wire::instant(&s["end"])? - 1, &zone)?,
                s["start"].as_str()?,
            )
        } else {
            (
                date(s["startDate"].as_str()?)?,
                date(s["endDate"].as_str()?)?.yesterday().ok()?,
                s["startDate"].as_str()?,
            )
        };
        if (!saved && (end < from || start > to))
            || lower.is_some_and(|d| end < d)
            || upper.is_some_and(|d| start > d)
        {
            return Some(());
        }
        if term.is_empty()
            || format!("{}\n{}", p["title"].as_str()?, p["notes"].as_str()?)
                .to_lowercase()
                .contains(&term)
        {
            rows.push(((key.to_owned(), p["id"].as_str()?.to_owned()), p.clone()));
        }
        Some(())
    })?;
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    Some(Value::Array(rows.into_iter().map(|(_, r)| r).collect()))
}
fn below(v: &View, parent: &Value, child: &Value) -> bool {
    if parent.is_null() {
        return child.is_null();
    }
    let mut id = child;
    let mut seen = BTreeSet::new();
    while let Some(key) = id.as_str() {
        if id == parent {
            return true;
        }
        if !seen.insert(key) {
            return false;
        }
        let Some(row) = v.files.get(&format!("categories/{key}.json")) else {
            return false;
        };
        id = &row["parentId"];
    }
    false
}
fn tasks(c: &Input<'_>, v: &View) -> Option<Vec<Value>> {
    let name = c.string("view", "all");
    let view = ["today", "inbox", "upcoming", "all", "completed", "deleted"]
        .iter()
        .position(|k| *k == name)? as u32;
    let zone = TimeZone::get(&c.label).ok()?;
    let term = c.string("search", "").to_lowercase();
    let cat = if c.a.has("category") {
        Some(entry::category(v, c.a.get("category")?)?)
    } else {
        None
    };
    let day = |instant: &Value, d: &Value| -> Option<String> {
        if instant.is_null() {
            Some(d.as_str().unwrap_or("9999").to_owned())
        } else {
            Some(local_day(wire::instant(&instant["at"])?, &zone)?.to_string())
        }
    };
    let num = |s: &str| date(s).map(occurrences::date_number).unwrap_or(0);
    let mut rows = Vec::new();
    for (path, t) in &v.files {
        if !path.starts_with("tasks/") {
            continue;
        }
        if cat
            .as_ref()
            .is_some_and(|id| !below(v, id, &t["categoryId"]))
        {
            continue;
        }
        if !term.is_empty()
            && !format!("{} {}", t["title"].as_str()?, t["notes"].as_str()?)
                .to_lowercase()
                .contains(&term)
        {
            continue;
        }
        let point = task::point(v, t);
        let local = task::slot(v, t)
            .filter(|p| p["schedule"]["kind"] == "all-day")
            .map(|p| &p["schedule"]["startDate"])
            .unwrap_or(&t["plannedDate"]);
        let start = day(&point, local)?;
        let end = day(&t["deadlineAt"], &t["deadlineDate"])?;
        if !agenda::task_visible(
            view,
            !t["deletedAt"].is_null(),
            !t["completedAt"].is_null(),
            num(&start),
            num(&end),
            occurrences::date_number(c.today),
        ) {
            continue;
        }
        let key = if view >= 4 {
            let stamp = ["deletedAt", "completedAt", "updatedAt"]
                .iter()
                .find_map(|k| t[*k].as_str())?;
            (
                stamp.to_string(),
                String::new(),
                String::new(),
                String::new(),
                String::new(),
            )
        } else {
            (
                end,
                start,
                point["at"].as_str().unwrap_or("").to_owned(),
                t["createdAt"].as_str()?.to_owned(),
                t["id"].as_str()?.to_owned(),
            )
        };
        rows.push((key, t.clone()));
    }
    rows.sort_by(|a, b| {
        if view >= 4 {
            b.0.cmp(&a.0)
        } else {
            a.0.cmp(&b.0)
        }
    });
    Some(rows.into_iter().map(|(_, r)| r).collect())
}
#[derive(Default)]
struct Effort {
    actual: i64,
    running: i64,
    sessions: usize,
    count: usize,
    entries: Vec<Value>,
}
impl Effort {
    fn add(&mut self, row: Value, now: i64, detail: bool) -> Option<()> {
        let start = wire::instant(&row["startedAt"])?;
        if row["endedAt"].is_null() {
            self.count += 1;
            self.running = self.running.checked_add((now - start).max(0))?;
        } else {
            self.sessions += 1;
            self.actual = self
                .actual
                .checked_add(wire::instant(&row["endedAt"])?.checked_sub(start)?)?;
        }
        if detail {
            self.entries.push(row);
        }
        Some(())
    }
    fn summary(&self) -> Value {
        json!({"actualMs":self.actual,"runningMs":self.running,"sessions":self.sessions})
    }
}
pub(super) fn read(c: &Input<'_>, v: &View, store: &Store, index: &Index) -> Option<Value> {
    let plan = c.a.command() == "plan";
    let list = c.op == "list";
    if plan && list {
        return plans(c, v);
    }
    let mut rows = if list {
        tasks(c, v)?
    } else if plan {
        vec![occurrences::resolve(v, c.arg?)?]
    } else {
        vec![entry::by_prefix(v, "tasks/", c.arg?)?.clone()]
    };
    if rows.is_empty() {
        return Some(json!([]));
    }
    let mut stats = BTreeMap::new();
    for row in &rows {
        stats.insert(row["id"].as_str()?.to_owned(), Effort::default());
    }
    let blocked = v.meta["conflicts"]
        .as_array()?
        .iter()
        .filter(|r| r["collection"] == "entries")
        .filter_map(|r| r["entityId"].as_str())
        .collect::<BTreeSet<_>>();
    let field = if plan { "planId" } else { "taskId" };
    let now = wire::instant(&json!(c.at))?;
    for folder in index.catalog.months.keys() {
        for row in store.month(index, v, folder)? {
            if !row["deletedAt"].is_null() || blocked.contains(row["id"].as_str()?) {
                continue;
            }
            if let Some(group) = row[field].as_str().and_then(|s| stats.get_mut(s)) {
                group.add(row, now, !list)?;
            }
        }
    }
    if list {
        for t in &mut rows {
            let group = stats.get(t["id"].as_str()?)?;
            merge(t, group.summary())?;
            t["runningCount"] = json!(group.count);
        }
        return Some(Value::Array(rows));
    }
    let row = rows.pop()?;
    let mut effort = stats.remove(row["id"].as_str()?)?;
    effort
        .entries
        .sort_by(|a, b| b["startedAt"].as_str().cmp(&a["startedAt"].as_str()));
    let mut reply = effort.summary();
    if plan {
        let s = &row["schedule"];
        if s["kind"] == "timed" {
            reply["plannedMs"] = json!(wire::instant(&s["end"])? - wire::instant(&s["start"])?);
        } else {
            reply["plannedMs"] = Value::Null;
        }
        reply.as_object_mut()?.remove("sessions");
        reply["plan"] = row;
    } else {
        reply["task"] = row;
        reply["running"] = Value::Array(
            effort
                .entries
                .iter()
                .filter(|e| e["endedAt"].is_null())
                .cloned()
                .collect(),
        );
    }
    reply["entries"] = Value::Array(effort.entries);
    Some(reply)
}
