//! Index linked effort once per window. An entry can count for more than
//! one goal, and each civil day may have a different effective matching rule.
use super::*;
use lifelog_core::habit::progress::{Observation, Range, Review, Series};

#[derive(Default)]
struct Lookup<'a> {
    by_id: BTreeMap<&'a str, &'a Value>,
    by_key: BTreeMap<String, BTreeSet<&'a str>>,
}
impl<'a> Lookup<'a> {
    fn new(v: &'a View) -> Option<Self> {
        let mut lookup = Self::default();
        for (path, h) in &v.files {
            if !path.starts_with("habits/") || !h["deletedAt"].is_null() {
                continue;
            }
            let id = h["id"].as_str()?;
            lookup.by_id.insert(id, h);
            if h["kind"] != "duration" {
                continue;
            }
            for g in h["goals"].as_array()? {
                if let Some(by) = g["match"]["by"].as_str() {
                    let key = format!("{by}:{}", g["match"]["id"].as_str()?);
                    lookup.by_key.entry(key).or_default().insert(id);
                }
            }
        }
        Some(lookup)
    }
    fn candidates(&self, v: &View, e: &Value) -> BTreeSet<&'a str> {
        let mut list = BTreeSet::new();
        if let Some((id, _)) = e["habitId"]
            .as_str()
            .and_then(|id| self.by_id.get_key_value(id))
        {
            list.insert(*id);
        }
        if self.by_key.is_empty() {
            return list;
        }
        let mut seen = BTreeSet::new();
        let mut category = e["categoryId"].as_str();
        while let Some(key) = category {
            if !seen.insert(key) {
                break;
            }
            if let Some(hits) = self.by_key.get(&format!("category:{key}")) {
                list.extend(hits);
            }
            category = v
                .files
                .get(&format!("categories/{key}.json"))
                .and_then(|p| p["parentId"].as_str());
        }
        for tag in e["tagIds"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            if let Some(hits) = self.by_key.get(&format!("tag:{tag}")) {
                list.extend(hits);
            }
        }
        list
    }
}
#[derive(Default)]
pub(super) struct Raw<'a> {
    manual: f64,
    recorded: f64,
    skipped: bool,
    pub logs: Vec<&'a Value>,
    pub entries: Vec<&'a Value>,
}
pub(super) struct History<'a> {
    rows: BTreeMap<&'a str, BTreeMap<Date, Raw<'a>>>,
    pub blocked: BTreeSet<&'a str>,
    empty: Raw<'a>,
}
pub(super) struct Day<'a> {
    pub raw: &'a Raw<'a>,
    pub goal: Option<&'a Value>,
    pub due: bool,
    pub complete: bool,
    paused: bool,
    state: &'static str,
}
impl Day<'_> {
    pub fn skipped(&self) -> bool {
        self.raw.skipped
    }
    fn amount(&self) -> f64 {
        self.raw.manual + self.raw.recorded
    }
    fn value(&self, d: Date) -> Value {
        let mut value = json!({"manual":self.raw.manual,"recorded":self.raw.recorded,"logs":self.raw.logs,
     "entries":self.raw.entries,"skipped":self.skipped(),"date":d.to_string(),"amount":self.amount(),
     "due":self.due,"complete":self.complete,"paused":self.paused,"state":self.state});
        if let Some(g) = self.goal {
            value["goal"] = g.clone();
        }
        value
    }
}
impl<'a> History<'a> {
    pub fn build(
        v: &'a View,
        from: Date,
        to: Date,
        locked: &Blocked<'_>,
        live: Option<i64>,
    ) -> Option<Self> {
        if !(0..=380).contains(&diff(from, to)?) {
            return None;
        }
        let lookup = Lookup::new(v)?;
        let mut out = Self {
            rows: BTreeMap::new(),
            blocked: BTreeSet::new(),
            empty: Raw::default(),
        };
        for conflict in v.meta["conflicts"].as_array()? {
            match conflict["collection"].as_str()? {
                "habits" => {
                    out.blocked.insert(conflict["entityId"].as_str()?);
                }
                "entries" | "habitLogs" => {
                    for field in ["base", "remote", "local"] {
                        let item = &conflict[field];
                        if let Some(id) = item["habitId"].as_str() {
                            out.blocked.insert(id);
                        }
                        if conflict["collection"] == "entries" {
                            out.blocked.extend(lookup.candidates(v, item));
                        }
                    }
                }
                _ => {}
            }
        }
        for (path, log) in &v.files {
            if !path.starts_with("habit-logs/")
                || !log["deletedAt"].is_null()
                || locked.has("habitLogs", &log["id"])
            {
                continue;
            }
            let d = date(log["date"].as_str()?)?;
            if d < from || d > to {
                continue;
            }
            let item = out
                .rows
                .entry(log["habitId"].as_str()?)
                .or_default()
                .entry(d)
                .or_default();
            item.logs.push(log);
            if log["status"] == "skipped" {
                item.skipped = true;
            } else {
                item.manual += log["amount"].as_f64()?;
            }
        }
        let mut bounds = BTreeMap::new();
        for e in &v.entries {
            if !e["deletedAt"].is_null() || locked.has("entries", &e["id"]) {
                continue;
            }
            let Some(end) = wire::instant(&e["endedAt"]).or(live) else {
                continue;
            };
            let start = wire::instant(&e["startedAt"])?;
            if end <= start {
                continue;
            }
            let ids = lookup.candidates(v, e);
            if ids.is_empty() {
                continue;
            }
            let label = e["startTimeZone"].as_str()?;
            let zone = TimeZone::get(label).ok()?;
            let mut d = local_day(start, &zone)?.max(from);
            let last = local_day(end - 1, &zone)?.min(to);
            while d <= last {
                let day = d.to_string();
                let (left, right) = *match bounds.entry((label, d)) {
                    std::collections::btree_map::Entry::Occupied(x) => x.into_mut(),
                    std::collections::btree_map::Entry::Vacant(x) => {
                        x.insert(wire::dates(&day, &day, label)?)
                    }
                };
                let delta = end.min(right) - start.max(left);
                if delta > 0 {
                    for id in &ids {
                        let h = *lookup.by_id.get(id)?;
                        if habit::goal(h, &day).is_some_and(|g| habit::matches(v, e, h, g)) {
                            let item = out.rows.entry(id).or_default().entry(d).or_default();
                            item.recorded += delta as f64 / 60000.;
                            item.entries.push(e);
                        }
                    }
                }
                if d == last {
                    break;
                }
                d = d.tomorrow().ok()?;
            }
        }
        Some(out)
    }
    fn observation<'b>(
        &'b self,
        h: &'b Value,
        d: Date,
    ) -> Option<(&'b Raw<'a>, Option<&'b Value>, Observation)> {
        let raw = self
            .rows
            .get(h["id"].as_str()?)
            .and_then(|m| m.get(&d))
            .unwrap_or(&self.empty);
        let day = d.to_string();
        let paused = h["pauses"].as_array()?.iter().any(|p| {
            p["from"]
                .as_str()
                .is_some_and(|start| start <= day.as_str())
                && p["to"].as_str().is_none_or(|end| end >= day.as_str())
        });
        let goal = habit::goal(h, &day);
        Some((
            raw,
            goal,
            Observation {
                manual: raw.manual,
                recorded: raw.recorded,
                skipped: raw.skipped,
                paused,
                goal: goal
                    .map(|g| serde_json::from_value(g.clone()))
                    .transpose()
                    .ok()?,
            },
        ))
    }
    pub fn day<'b>(&'b self, h: &'b Value, d: Date) -> Option<Day<'b>> {
        let (raw, goal, observation) = self.observation(h, d)?;
        let out = observation.resolve(d.weekday().to_monday_one_offset() as u8);
        Some(Day {
            raw,
            goal,
            due: out.due,
            complete: out.complete,
            paused: observation.paused,
            state: out.state,
        })
    }
    fn analyze(&self, h: &Value, from: Date, to: Date, range: Option<Range>) -> Option<Review> {
        let monday = week(from)?;
        let last = shift(week(to)?, 6)?;
        let mut days = Vec::new();
        let mut d = monday;
        loop {
            days.push(self.observation(h, d)?.2);
            if d == last {
                break;
            }
            d = d.tomorrow().ok()?;
        }
        Series {
            monday: monday.to_string(),
            days,
            range,
        }
        .analyze()
    }
    pub fn period(&self, h: &Value, d: Date) -> Option<Value> {
        let r = self.analyze(h, d, d, None)?;
        Some(json!(
            r.rows
                .get(d.weekday().to_monday_zero_offset() as usize)?
                .period
        ))
    }
    fn stats(&self, h: &Value, p: &Period, today: Date) -> Option<Value> {
        let range = Range {
            from: p.from.to_string(),
            to: p.to.to_string(),
            today: today.to_string(),
        };
        let report = self.analyze(h, p.from, p.to, Some(range))?;
        let first = week(p.from)?;
        let mut days = Vec::new();
        let mut d = p.from;
        while d <= p.to && d <= today {
            let (raw, goal, observation) = self.observation(h, d)?;
            let out = &report.rows.get(diff(first, d)? as usize)?.day;
            let day = Day {
                raw,
                goal,
                due: out.due,
                complete: out.complete,
                paused: observation.paused,
                state: out.state,
            };
            days.push(day.value(d));
            d = d.tomorrow().ok()?;
        }
        let mut result = json!(report.stats?);
        result["habit"] = h.clone();
        result["rows"] = Value::Array(days);
        result["current"] = json!(report.rows.get(diff(first, p.to)? as usize)?.period);
        result["conflict"] = json!(self.blocked.contains(h["id"].as_str()?));
        Some(result)
    }
}
pub(super) fn run(
    c: &Input<'_>,
    v: &View,
    p: &Period,
    locked: &Blocked<'_>,
    csv: bool,
) -> Option<Reply> {
    let chosen = if let Some(id) = c.arg {
        vec![entry::by_prefix(v, "habits/", id)?]
    } else {
        v.files
            .iter()
            .filter(|(key, h)| key.starts_with("habits/") && h["deletedAt"].is_null())
            .map(|(_, h)| h)
            .collect()
    };
    let (from, to) = if csv {
        (p.from, p.to)
    } else {
        (week(p.from)?, shift(week(p.to)?, 6)?)
    };
    let history = History::build(v, from, to, locked, None)?;
    if !csv {
        let data = chosen
            .into_iter()
            .map(|h| history.stats(h, p, c.today))
            .collect::<Option<Vec<_>>>()?;
        return handle_json(Value::Array(data), c);
    }
    let mut file = Csv::new(
        &[
            "habit_id",
            "habit",
            "date",
            "unit",
            "manual",
            "recorded_minutes",
            "total",
            "target",
            "period",
            "days_per_week",
            "status",
            "notes",
            "bound",
            "upper",
            "source",
            "source_id",
        ],
        true,
    )?;
    for h in chosen {
        if !h["deletedAt"].is_null() || history.blocked.contains(h["id"].as_str()?) {
            continue;
        }
        let mut d = from;
        while d <= to {
            let item = history.day(h, d)?;
            if let Some(g) = item.goal {
                let notes = item
                    .raw
                    .logs
                    .iter()
                    .filter_map(|r| r["note"].as_str())
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n");
                file.row(json!([
                    h["id"],
                    h["name"],
                    d.to_string(),
                    h["unit"],
                    item.raw.manual,
                    item.raw.recorded,
                    item.amount(),
                    g["target"],
                    g["period"],
                    g["daysPerWeek"],
                    item.state,
                    notes,
                    g["bound"].as_str().unwrap_or("min"),
                    g["upper"],
                    g["match"]["by"].as_str().unwrap_or("direct"),
                    g["match"]["id"]
                ]))?;
            }
            d = d.tomorrow().ok()?;
        }
    }
    Some(file.done())
}
