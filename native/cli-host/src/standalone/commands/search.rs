//! Score one month at a time. Retain only the requested page and the
//! higher-ranked hits which precede it, never an array of all history.
use super::{
    contract, occurrences,
    store::{Store, View},
    Args, Reply,
};
use icu_normalizer::ComposingNormalizer;
use jiff::Timestamp;
use lifelog_core::index::Selection;
use serde_json::{json, Value};
use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};

fn normalize(text: &str) -> String {
    ComposingNormalizer::new_nfkc()
        .normalize(text)
        .to_lowercase()
}
type Rank = (Reverse<usize>, Reverse<String>, String, String);
struct Query<'a> {
    view: &'a View,
    terms: Vec<String>,
    kind: Option<&'a str>,
    deleted: bool,
    conflicts: BTreeSet<(&'a str, &'a str)>,
    hits: BTreeMap<Rank, Value>,
    total: usize,
    keep: usize,
    now: Timestamp,
}
fn labels<'a>(view: &'a View, folder: &str, id: &Value, key: &str) -> Option<&'a str> {
    view.files.get(&format!("{folder}/{}.json", id.as_str()?))?[key].as_str()
}
fn linked_category(view: &View, row: &Value) -> Option<String> {
    let mut ids = BTreeSet::new();
    let mut names = Vec::new();
    let mut parent = &row["categoryId"];
    while let Some(id) = parent.as_str() {
        if !ids.insert(id) {
            break;
        }
        let item = view.files.get(&format!("categories/{id}.json"))?;
        names.push(item["name"].as_str()?);
        parent = &item["parentId"];
    }
    names.reverse();
    Some(names.join(" / "))
}
fn event_day(row: &Value) -> Option<&str> {
    let schedule = &row["schedule"];
    schedule[if schedule["kind"] == "timed" {
        "start"
    } else {
        "startDate"
    }]
    .as_str()
}
impl Query<'_> {
    fn add(&mut self, folder: &str, row: &Value) -> Option<()> {
        let (kind, collection) = match folder {
            "entries" => ("entry", "entries"),
            "tasks" => ("task", "tasks"),
            "plans" => ("plan", "plans"),
            "plan-series" => ("plan", "planSeries"),
            "notes" => ("note", "notes"),
            "projects" => ("project", "projects"),
            "habits" => ("habit", "habits"),
            _ => return Some(()),
        };
        if self.kind.is_some_and(|name| name != kind) {
            return Some(());
        }
        let id = row["id"].as_str()?;
        let mut deleted = !row["deletedAt"].is_null();
        let mut conflict = self.conflicts.contains(&(collection, id));
        if let Some(parent) = row["occurrence"]["seriesId"].as_str() {
            deleted |=
                !self.view.files.get(&format!("plan-series/{parent}.json"))?["deletedAt"].is_null();
            conflict |= self.conflicts.contains(&("planSeries", parent));
        }
        if deleted && !self.deleted {
            return Some(());
        }
        let mut target = row["id"].clone();
        let mut text = row["notes"].as_str().unwrap_or("").to_owned();
        let mut recurring = false;
        let (title, date) = match folder {
            "entries" => (row["description"].as_str()?, row["startedAt"].clone()),
            "tasks" => {
                recurring = !row["recurrence"].is_null();
                (
                    row["title"].as_str()?,
                    json!(row["plannedDate"]
                        .as_str()
                        .or_else(|| row["deadlineDate"].as_str())
                        .unwrap_or("")),
                )
            }
            "plans" => {
                recurring = !row["occurrence"].is_null();
                (row["title"].as_str()?, json!(event_day(row)?))
            }
            "plan-series" => {
                recurring = true;
                let date = if let Some(plan) = occurrences::next(self.view, row, self.now) {
                    target = plan["id"].clone();
                    conflict |= self.conflicts.contains(&("plans", target.as_str()?));
                    json!(event_day(&plan)?)
                } else {
                    target = Value::Null;
                    json!(occurrences::anchor(&row["schedule"])?.to_string())
                };
                (row["title"].as_str()?, date)
            }
            "notes" => {
                let content = row["text"].as_str()?;
                text = content.to_owned();
                (content.split('\n').next()?, row["date"].clone())
            }
            "projects" => (row["name"].as_str()?, row["createdAt"].clone()),
            "habits" => {
                for (path, log) in &self.view.files {
                    if path.starts_with("habit-logs/")
                        && log["habitId"] == id
                        && log["deletedAt"].is_null()
                    {
                        if let Some(note) = log["note"].as_str().filter(|s| !s.is_empty()) {
                            text.push_str(&format!("\n{} {note}", log["date"].as_str()?));
                        }
                    }
                }
                (row["name"].as_str()?, row["startDate"].clone())
            }
            _ => return None,
        };
        let category = linked_category(self.view, row)?;
        let tags = row["tagIds"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|tag| labels(self.view, "tags", tag, "name"))
            .collect::<Vec<_>>();
        let mut fields = vec![title, &text, &category];
        fields.extend(tags.iter().copied());
        fields.push(labels(self.view, "tasks", &row["taskId"], "title").unwrap_or(""));
        fields.push(labels(self.view, "projects", &row["projectId"], "name").unwrap_or(""));
        let searchable = normalize(&fields.join("\n"));
        if !self.terms.iter().all(|term| searchable.contains(term)) {
            return Some(());
        }
        self.total += 1;
        let normalized = normalize(title);
        let score = self
            .terms
            .iter()
            .filter(|term| normalized.contains(term.as_str()))
            .count();
        let key = (
            Reverse(score),
            Reverse(row["updatedAt"].as_str()?.into()),
            kind.to_owned(),
            id.to_owned(),
        );
        if self.hits.len() == self.keep && self.hits.last_key_value()?.0 < &key {
            return Some(());
        }
        self.hits.insert(key,json!({"kind":kind,"id":id,"targetId":target,"title":title,
            "text":text,"date":date,"updatedAt":row["updatedAt"],"deleted":deleted,"recurring":recurring,
            "category":category,"tags":tags,"conflict":conflict}));
        if self.hits.len() > self.keep {
            self.hits.pop_last();
        }
        Some(())
    }
}

fn snippet(text: &str, query: &str) -> String {
    let lower = text.to_lowercase();
    let offset = query
        .to_lowercase()
        .split_whitespace()
        .filter_map(|term| lower.find(term))
        .min()
        .unwrap_or(0);
    let start = lower[..offset].encode_utf16().count().saturating_sub(35);
    let units = text.encode_utf16().collect::<Vec<_>>();
    let start = start.min(units.len());
    let end = (start + 100).min(units.len());
    let slice = String::from_utf16_lossy(&units[start..end]);
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    let mut blank = false;
    for ch in slice.chars() {
        if !ch.is_whitespace() {
            out.push(ch);
            blank = false;
        } else if !blank {
            out.push(' ');
            blank = true;
        }
    }
    if end < units.len() {
        out.push('…');
    }
    out
}
pub(super) fn run(args: &Args) -> Option<Reply> {
    let query = args.pos[1..].join(" ");
    let terms = normalize(&query)
        .split_whitespace()
        .map(str::to_owned)
        .collect::<Vec<_>>();
    let number = |key: &str, default: usize| {
        if args.has(key) {
            args.get(key)?.parse::<usize>().ok()
        } else {
            Some(default)
        }
    };
    if terms.is_empty() {
        return Reply::invalid(args.locale(), "query");
    }
    let kind = args.get("type");
    if args.has("type")
        && !matches!(
            kind,
            Some("entry" | "task" | "plan" | "habit" | "note" | "project")
        )
    {
        return Reply::invalid(args.locale(), "searchType");
    }
    let (Some(limit @ 1..=1000), Some(offset @ 0..=9_007_199_254_740_991)) =
        (number("limit", 50), number("offset", 0))
    else {
        return Reply::invalid(args.locale(), "searchRange");
    };
    let store = Store::open(args)?;
    let index = store.index()?;
    let view = store.view(&index, &Selection::default())?;
    let conflicts = view.meta["conflicts"]
        .as_array()?
        .iter()
        .map(|r| Some((r["collection"].as_str()?, r["entityId"].as_str()?)))
        .collect::<Option<_>>()?;
    let mut search = Query {
        view: &view,
        terms,
        kind,
        deleted: args.has("deleted"),
        conflicts,
        hits: BTreeMap::new(),
        total: 0,
        keep: offset.checked_add(limit)?,
        now: Timestamp::now(),
    };
    for (path, row) in &view.files {
        if let Some((folder, _)) = path.split_once('/') {
            search.add(folder, row)?;
        }
    }
    if kind.is_none_or(|k| k == "entry") {
        for folder in index.catalog.months.keys() {
            for row in store.month(&index, &view, folder)? {
                search.add("entries", &row)?;
            }
        }
    }
    let items = search.hits.into_values().skip(offset).collect::<Vec<_>>();
    if args.has("json") {
        return Reply::output(json!({"total":search.total,"items":items}), true);
    }
    let words = &contract()["search"][args.locale()];
    let mut text = words[if search.total == 1 { "one" } else { "other" }]
        .as_str()?
        .replace("{n}", &search.total.to_string());
    for hit in items {
        text.push_str(&format!(
            "\n{} · {}",
            words[hit["kind"].as_str()?].as_str()?,
            hit["id"].as_str()?
        ));
        for flag in ["deleted", "conflict"] {
            if hit[flag] == true {
                text.push_str(&format!(" · {}", words[flag].as_str()?));
            }
        }
        let content = hit["title"]
            .as_str()?
            .is_empty()
            .then(|| hit["text"].as_str())
            .flatten()
            .unwrap_or(hit["title"].as_str()?);
        text.push_str(&format!("\n  {}", snippet(content, &query)));
    }
    Reply::output(json!(text), false)
}
