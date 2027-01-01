//! Project, plan and habit reports use the same bounded read and locked
//! entity set. CSV is an existing wire format: no extra trailing newline.
use super::super::store::Index;
use super::*;
use std::collections::{BTreeMap, BTreeSet};
mod effort;
mod progress;
mod reminders;
mod review;

struct Period {
    from: Date,
    to: Date,
    start: i64,
    end: i64,
    now: i64,
    zone: TimeZone,
    label: String,
}
impl Period {
    fn new(c: &Input<'_>) -> Option<Self> {
        let zone = TimeZone::get(&c.label).ok()?;
        let (lo, hi, max) = match (c.a.command(), c.op) {
            ("project", _) if c.a.has("month") => {
                (c.today.first_of_month(), c.today.last_of_month(), 365)
            }
            ("project", _) => (week(c.today)?, shift(week(c.today)?, 6)?, 365),
            ("habit", _) => (shift(c.today, -27)?, c.today, 380),
            ("plan", "reminders") => (shift(c.today, -9)?, shift(c.today, 16)?, 30),
            _ => (week(c.today)?, c.today, 3660),
        };
        let param = |key: &str, default| {
            if c.op != "reminders" && c.a.has(key) {
                date(c.a.get(key)?)
            } else {
                Some(default)
            }
        };
        let from = param("from", lo)?;
        let to = param("to", hi)?;
        if !(0..=max).contains(&diff(from, to)?) {
            return None;
        }
        let start = wire::boundary(from, &zone)?;
        let end = wire::boundary(to.tomorrow().ok()?, &zone)?;
        Some(Self {
            from,
            to,
            start,
            end,
            now: wire::instant(&json!(c.at))?,
            zone,
            label: c.label.clone(),
        })
    }
}
struct Blocked<'a>(BTreeSet<(&'a str, &'a str)>);
impl<'a> Blocked<'a> {
    fn new(view: &'a View) -> Option<Self> {
        let mut set = BTreeSet::new();
        for item in view.meta["conflicts"].as_array()? {
            set.insert((item["collection"].as_str()?, item["entityId"].as_str()?));
        }
        Some(Self(set))
    }
    fn has(&self, kind: &str, id: &Value) -> bool {
        id.as_str().is_some_and(|i| self.0.contains(&(kind, i)))
    }
    fn plan(&self, p: &Value) -> bool {
        self.has("plans", &p["id"]) || self.has("planSeries", &p["occurrence"]["seriesId"])
    }
}
fn handle_json(value: Value, c: &Input<'_>) -> Option<Reply> {
    Reply::output(value, c.a.has("json"))
}
pub(super) fn handle(c: &Input<'_>, store: &Store, idx: &Index) -> Option<Reply> {
    let p = Period::new(c)?;
    let (start, end) = if c.a.command() == "habit" {
        (
            wire::boundary(p.from.yesterday().ok()?, &p.zone)?,
            wire::boundary(shift(p.to, 2)?, &p.zone)?,
        )
    } else {
        (p.start, p.end)
    };
    let scope = idx.catalog.select(Some((start, end)), true)?;
    let mut v = store.view(idx, &scope)?;
    v.entries.retain(|e| {
        e["endedAt"].is_null()
            || (wire::instant(&e["endedAt"]).is_some_and(|t| t > start)
                && wire::instant(&e["startedAt"]).is_some_and(|t| t < end))
    });
    let locked = Blocked::new(&v)?;
    let csv = c.a.get("format") == Some("csv");
    match (c.a.command(), c.op) {
        ("project", "report") => effort::run(c, &v, &p, &locked, csv),
        ("habit", "report") => progress::run(c, &v, &p, &locked, csv),
        ("plan", "review") => review::run(c, &v, &p, &locked, csv),
        ("plan", "reminders") => handle_json(reminders::items(c, &v, &p, &locked)?, c),
        _ => None,
    }
}
fn minutes(ms: &Value) -> Option<Value> {
    if ms.is_null() {
        Some(Value::Null)
    } else {
        Some(json!(ms.as_f64()? / 60_000.))
    }
}
struct Csv {
    body: String,
    trim_formula: bool,
}
impl Csv {
    fn new(head: &[&str], trim_formula: bool) -> Option<Self> {
        let mut result = Self {
            body: "\u{feff}".to_owned(),
            trim_formula,
        };
        result.row(json!(head))?;
        Some(result)
    }
    fn row(&mut self, fields: Value) -> Option<()> {
        for (i, v) in fields.as_array()?.iter().enumerate() {
            if i != 0 {
                self.body.push(',');
            }
            let text = match v {
                Value::Null => String::new(),
                Value::String(s) => s.clone(),
                _ => lifelog_core::json::canonical(v)?,
            };
            self.body.push('"');
            let check = if self.trim_formula {
                text.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
            } else {
                &text
            };
            if check.starts_with(['=', '+', '-', '@']) || text.starts_with(['\t', '\r']) {
                self.body.push('\'');
            }
            self.body.push_str(&text.replace('"', "\"\""));
            self.body.push('"');
        }
        self.body.push_str("\r\n");
        Some(())
    }
    fn done(self) -> Reply {
        Reply::raw(self.body)
    }
}
