//! Human-facing catalog commands. Resolve input before mutating the draft.
//! All persisted edits share the entry journal and its conflict guard.
pub(super) mod habit;
mod linked;
mod notes;
mod plan;
mod project;
mod reports;
mod series;
mod task;
use super::{
    contract, entry, occurrences,
    read::cli_zone,
    store::{Store, View},
    subjects,
    transaction::Transaction,
    wire, Args, Reply,
};
use jiff::{civil::Date, tz::TimeZone, Timestamp};
use lifelog_core::index::Selection;
use serde_json::{json, Value};

struct Input<'a> {
    a: &'a Args,
    op: &'a str,
    arg: Option<&'a str>,
    label: String,
    at: String,
    today: Date,
    /// A nested validator can attach a specific localized reason to a
    /// rejected draft. A successful command never consults this value.
    error: std::cell::Cell<Option<&'static str>>,
}
impl<'a> Input<'a> {
    fn new(a: &'a Args) -> Option<Self> {
        let label = cli_zone(a)?;
        let zone = TimeZone::get(&label).ok()?;
        let now = Timestamp::now();
        Some(Self {
            a,
            op: a.subcommand(),
            arg: a.pos.get(2).map(String::as_str),
            label,
            at: wire::iso(now.as_millisecond())?,
            today: now.to_zoned(zone).date(),
            error: std::cell::Cell::new(None),
        })
    }
    fn reject<T>(&self, key: &'static str) -> Option<T> {
        self.error.set(Some(key));
        None
    }
    fn day(&self) -> Option<Date> {
        if self.a.has("date") {
            date(self.a.get("date")?)
        } else {
            Some(self.today)
        }
    }
    fn string(&self, key: &str, default: &str) -> String {
        if self.a.has(key) {
            self.a.get(key).unwrap_or("true").into()
        } else {
            default.into()
        }
    }
    fn strings(&self, obj: &mut Value, keys: &[&str]) {
        for key in keys {
            if self.a.has(key) {
                obj[*key] = json!(self.string(key, ""));
            }
        }
    }
    fn links(&self, view: &mut View, obj: &mut Value) -> Option<()> {
        if self.a.has("tag") {
            obj["tagIds"] = entry::tag_ids(view, self.a.get("tag")?, &self.at)?;
        }
        if self.a.has("category") {
            obj["categoryId"] = entry::category(view, self.a.get("category")?)?;
        }
        if self.a.has("project") {
            obj["projectId"] = reference(view, "projects/", self.a.get("project")?)?;
        }
        Some(())
    }
}
fn local_day(ms: i64, zone: &TimeZone) -> Option<Date> {
    Some(
        Timestamp::from_millisecond(ms)
            .ok()?
            .to_zoned(zone.clone())
            .date(),
    )
}
fn shift(d: Date, days: i64) -> Option<Date> {
    d.checked_add(jiff::Span::new().try_days(days).ok()?).ok()
}
fn diff(from: Date, to: Date) -> Option<i64> {
    Some(i64::from(from.until(to).ok()?.get_days()))
}
fn rule(c: &Input<'_>, previous: &Value, creating: bool) -> Option<Value> {
    let frequency =
        c.a.get("repeat")
            .or_else(|| previous["frequency"].as_str())?;
    if !matches!(frequency, "daily" | "weekdays" | "weekly" | "monthly") {
        return None;
    }
    let until = if c.a.has("until") {
        match c.a.get("until")? {
            "none" if !creating => Value::Null,
            d => json!(date(d)?.to_string()),
        }
    } else {
        previous["until"].clone()
    };
    Some(json!({"frequency":frequency,"until":until}))
}
fn date(text: &str) -> Option<Date> {
    let day = text.parse::<Date>().ok()?;
    (day.to_string() == text).then_some(day)
}
fn week(day: Date) -> Option<Date> {
    day.checked_sub(jiff::Span::new().days(i64::from(day.weekday().to_monday_zero_offset())))
        .ok()
}
fn reference(view: &View, folder: &str, term: &str) -> Option<Value> {
    if term == "none" {
        Some(Value::Null)
    } else {
        Some(entry::by_prefix(view, folder, term)?["id"].clone())
    }
}
fn number(s: &str) -> Option<Value> {
    let value = s.trim().parse::<f64>().ok()?;
    if !value.is_finite() {
        return None;
    }
    Some(if value.fract() == 0. && value.abs() <= 9007199254740991. {
        json!(value as i64)
    } else {
        json!(value)
    })
}
fn optional_number(s: &str) -> Option<Value> {
    if s == "none" {
        Some(Value::Null)
    } else {
        number(s)
    }
}
fn merge(row: &mut Value, fields: Value) -> Option<()> {
    row.as_object_mut()?.extend(fields.as_object()?.clone());
    Some(())
}
fn finish(view: &mut View, folder: &str, mut row: Value, at: &str) -> Option<Value> {
    for field in ["title", "name"] {
        if let Some(s) = row[field].as_str() {
            row[field] = json!(s.trim());
        }
    }
    row["updatedAt"] = json!(at);
    subjects::put(view, folder, row)
}
fn category(c: &Input<'_>, v: &mut View) -> Option<Value> {
    let name = c.arg?;
    if c.op != "add"
        || name.is_empty()
        || v.files
            .iter()
            .any(|(p, r)| p.starts_with("categories/") && r["name"] == name)
    {
        return None;
    }
    let defaults = &contract()["defaults"][0];
    subjects::put(
        v,
        "categories",
        json!({"id":entry::uid(),"name":name,
        "color":c.string("color",defaults["color"].as_str()?),"icon":c.string("icon",defaults["icon"].as_str()?),
        "style":"soft","parentId":null,"createdAt":c.at,"updatedAt":c.at,"archivedAt":null}),
    )
}

pub(super) fn handle(a: &Args) -> Option<Reply> {
    let c = Input::new(a)?;
    let cmd = a.command();
    if c.op == "start" && matches!(cmd, "plan" | "task" | "habit") {
        return entry::record_for(&a.timer()?, Some(cmd));
    }
    let store = Store::open(a)?;
    let index = store.index()?;
    if matches!(
        (cmd, c.op),
        ("habit" | "project", "report") | ("plan", "review" | "reminders")
    ) {
        return reports::handle(&c, &store, &index);
    }
    if matches!(
        c.op,
        "list" | "show" | "report" | "export" | "review" | "reminders"
    ) {
        let view = store.view(&index, &Selection::default())?;
        let result = match (cmd, c.op) {
            ("plan" | "task", "list" | "show" | "report") => {
                linked::read(&c, &view, &store, &index)?
            }
            ("note", _) => return notes::read(&c, &view),
            ("project" | "habit", "show") => entry::by_prefix(
                &view,
                if cmd == "project" {
                    "projects/"
                } else {
                    "habits/"
                },
                c.arg?,
            )?
            .clone(),
            ("project" | "habit", "list") => {
                let prefix = if cmd == "project" {
                    "projects/"
                } else {
                    "habits/"
                };
                let trash = cmd == "project" && a.has("deleted");
                Value::Array(
                    view.files
                        .iter()
                        .filter(|(path, row)| {
                            path.starts_with(prefix) && row["deletedAt"].is_null() != trash
                        })
                        .map(|(_, row)| row.clone())
                        .collect(),
                )
            }
            _ => return None,
        };
        return Reply::output(result, a.has("json"));
    }
    let scope = if cmd == "habit" && c.op == "set" {
        // A linked entry uses its own start zone. Include the neighboring
        // UTC days before clipping each row to its local date.
        let day = c.day()?;
        let start = wire::boundary(day.yesterday().ok()?, &TimeZone::UTC)?;
        let end = wire::boundary(day.tomorrow().ok()?.tomorrow().ok()?, &TimeZone::UTC)?;
        index.catalog.select(Some((start, end)), false)?
    } else {
        Selection::default()
    };
    let mut tx = Transaction::open(&store, index, scope)?;
    let v = &mut tx.draft;
    let result = match cmd {
        "plan" => plan::write(&c, v),
        "task" => task::write(&c, v),
        "category" => category(&c, v),
        "project" => project::write(&c, v),
        "note" => notes::write(&c, v),
        "habit" if c.op == "set" => match habit::set(&c, v)? {
            Ok(changes) => Some(changes),
            Err(rejection) => return Some(rejection),
        },
        "habit" => habit::write(&c, v),
        _ => return None,
    };
    let Some(result) = result else {
        return Reply::invalid(
            a.locale(),
            c.error
                .get()
                .unwrap_or_else(|| super::diagnostics::catalog(a)),
        );
    };
    tx.save(a, result)
}
