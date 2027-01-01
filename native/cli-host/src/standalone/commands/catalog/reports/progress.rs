//! Index linked effort once per window. An entry can count for more than
//! one goal, and each civil day may have a different effective matching rule.
use super::*;
use lifelog_core::goals;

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
}
fn within(g: &Value, amount: f64) -> Option<bool> {
    let target = g["target"].as_f64()?;
    let maximum = g["bound"] == "max";
    let limit = if maximum {
        target
    } else {
        g["upper"].as_f64().unwrap_or(f64::INFINITY)
    };
    Some(goals::level(amount, target, limit, maximum) == 0)
}
impl Day<'_> {
    pub fn skipped(&self) -> bool {
        self.raw.skipped
    }
    fn amount(&self) -> f64 {
        self.raw.manual + self.raw.recorded
    }
    fn state(&self) -> &'static str {
        if self.skipped() {
            "skipped"
        } else if !self.due {
            "rest"
        } else if self.complete {
            "complete"
        } else if self.amount() > 0. {
            "partial"
        } else {
            "empty"
        }
    }
    fn value(&self, d: Date) -> Value {
        let mut value = json!({"manual":self.raw.manual,"recorded":self.raw.recorded,"logs":self.raw.logs,
     "entries":self.raw.entries,"skipped":self.skipped(),"date":d.to_string(),"amount":self.amount(),
     "due":self.due,"complete":self.complete,"paused":self.paused,"state":self.state()});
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
    pub fn day<'b>(&'b self, h: &'b Value, d: Date) -> Option<Day<'b>> {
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
        let weekday = json!(d.weekday().to_monday_one_offset());
        let due = !paused
            && goal.is_some_and(|g| {
                g["weekdays"]
                    .as_array()
                    .is_some_and(|days| days.contains(&weekday))
            });
        let complete = match goal {
            Some(g) if !raw.skipped => within(g, raw.manual + raw.recorded)?,
            _ => false,
        };
        Some(Day {
            raw,
            goal,
            due,
            complete,
            paused,
        })
    }
    pub fn period(&self, h: &Value, d: Date) -> Option<Value> {
        let Some(g) = habit::goal(h, &d.to_string()) else {
            return Some(
                json!({"from":d.to_string(),"to":d.to_string(),"value":0,"target":1,"complete":false,"days":0,"eligible":0}),
            );
        };
        let weekly = g["period"] == "week";
        let start = if weekly { week(d)? } else { d };
        let n = if weekly { 6 } else { 0 };
        let (mut amount, mut eligible, mut days) = (0., 0, 0);
        for off in 0..=n {
            let item = self.day(h, shift(start, off)?)?;
            if item
                .goal
                .is_none_or(|inner| inner["effectiveFrom"] != g["effectiveFrom"])
            {
                continue;
            }
            amount += item.amount();
            if item.due {
                eligible += 1;
                if item.complete {
                    days += 1;
                }
            }
        }
        let (target, value, passed) = if let Some(goal) = g["daysPerWeek"].as_f64() {
            (goal, f64::from(days), f64::from(days) >= goal)
        } else {
            (
                g["target"].as_f64()?,
                amount,
                if weekly { within(g, amount)? } else { days > 0 },
            )
        };
        Some(
            json!({"from":start.to_string(),"to":shift(start,n)?.to_string(),"value":value,"target":target,"days":days,"eligible":eligible,"complete":eligible>0&&passed}),
        )
    }
    fn stats(&self, h: &Value, p: &Period, today: Date) -> Option<Value> {
        let mut days = Vec::new();
        let mut periods = BTreeMap::new();
        let (mut total, mut completed, mut skipped, mut missing) = (0., 0, 0, 0);
        let mut d = p.from;
        let first = p.from.to_string();
        let last = p.to.to_string();
        let now = today.to_string();
        while d <= p.to && d <= today {
            let item = self.day(h, d)?;
            total += item.amount();
            if item.due {
                if item.complete {
                    completed += 1;
                }
                if item.skipped() {
                    skipped += 1;
                } else if item.amount() == 0. && d < today {
                    missing += 1;
                }
            }
            days.push(item.value(d));
            let r = self.period(h, d)?;
            let key = r["from"].as_str()?;
            let end = r["to"].as_str()?;
            if r["eligible"].as_i64()? > 0
                && key >= first.as_str()
                && end <= last.as_str()
                && end < now.as_str()
            {
                periods.insert(key.to_owned(), r["complete"] == true);
            }
            d = d.tomorrow().ok()?;
        }
        let (mut count, mut streak, mut longest) = (0, 0, 0);
        for ok in periods.values() {
            if *ok {
                streak += 1;
                longest = longest.max(streak);
                count += 1;
            } else {
                streak = 0;
            }
        }
        Some(
            json!({"habit":h,"rows":days,"total":total,"completedDays":completed,"skippedDays":skipped,"unrecordedDays":missing,
      "periods":periods.len(),"completed":count,"rate":(!periods.is_empty()).then(||f64::from(count)/periods.len() as f64),
      "streak":streak,"longest":longest,"current":self.period(h,p.to)?,"conflict":self.blocked.contains(h["id"].as_str()?)}),
        )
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
                    item.state(),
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
