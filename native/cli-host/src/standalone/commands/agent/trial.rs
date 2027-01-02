//! Compute a proposed change on a detached draft. Bind review to the exact
//! proposal and existing dependencies, never to freshly allocated IDs.
use super::super::entry::{ensure_tags, stage_timer, timer_command, uid};
use super::super::subjects;
use super::{contract, digest, need, valid, wire, Answer, Code, Error, Storage, View};
use jiff::{tz::TimeZone, Timestamp};
use lifelog_core::{entry, recording::ShortChoice};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub(super) struct Trial {
    pub review: String,
    pub results: Vec<Value>,
    pub overlaps: Vec<Value>,
}
struct Check<'a> {
    source: &'a View,
    draft: &'a mut View,
    items: &'a [Value],
    deps: BTreeMap<String, String>,
    overlaps: Vec<Value>,
    at: &'a str,
    zone: &'a str,
    saved: String,
}
fn folder(c: &str) -> &str {
    if c == "habitLogs" {
        "habit-logs"
    } else {
        c
    }
}
fn time(t: &Value) -> Answer<i64> {
    wire::instant(t).ok_or(Storage)
}
fn calendar(ms: &str) -> Answer<i64> {
    lifelog_core::calendar::parse_instant(ms.as_bytes()).ok_or(Storage)
}
impl<'a> Check<'a> {
    fn row(&self, collection: &str, id: &Value) -> Option<&'a Value> {
        if collection == "entries" {
            return self.source.entries.iter().find(|r| r["id"] == *id);
        }
        let key = id.as_str()?;
        let path = format!("{}/{}.json", folder(collection), key);
        self.source.files.get(&path).filter(|r| r["id"] == key)
    }
    fn depend(&mut self, collection: &str, r: &Value, reference: bool) -> Answer<()> {
        if !reference {
            need(
                r["deletedAt"].is_null() && r["archivedAt"].is_null(),
                "not_found",
            )?;
        }
        let key = format!("{}/{}", collection, r["id"].as_str().ok_or(Storage)?);
        if self.deps.contains_key(&key) {
            return Ok(());
        }
        let conflicts = self.source.meta["conflicts"].as_array().ok_or(Storage)?;
        need(
            !conflicts
                .iter()
                .any(|c| c["collection"] == collection && c["entityId"] == r["id"]),
            "conflict",
        )?;
        self.deps.insert(key, digest(r)?);
        for (field, name) in contract()["links"].as_object().ok_or(Storage)? {
            let related = name.as_str().ok_or(Storage)?;
            if let Some(row) = self.row(related, &r[field]) {
                self.depend(related, row, true)?;
            }
        }
        if let Some(tags) = r["tagIds"].as_array() {
            for tag in tags {
                if let Some(row) = self.row("tags", tag) {
                    self.depend("tags", row, true)?;
                }
            }
        }
        Ok(())
    }
    fn lookup(&mut self, collection: &str, id: &Value) -> Answer<&'a Value> {
        let r = self.row(collection, id).ok_or(
            if collection == "plans" && id.as_str().is_some_and(|v| v.contains("-on-")) {
                Storage
            } else {
                Code("not_found")
            },
        )?;
        self.depend(collection, r, false)?;
        Ok(r)
    }
    fn current(&mut self, collection: &str, item: &Value) -> Answer<&'a Value> {
        let r = self.lookup(collection, &item["id"])?;
        need(digest(r)? == item["version"], "stale")?;
        Ok(r)
    }
    fn inspect(&mut self, i: usize, from: i64, to: i64, exclude: Option<&Value>) -> Answer<()> {
        need(from < to, "invalid_time")?;
        for row in &self.source.entries {
            if !row["deletedAt"].is_null()
                || exclude == Some(&row["id"])
                || time(&row["startedAt"])? >= to
            {
                continue;
            }
            let end = if row["endedAt"].is_null() {
                calendar(self.at)?
            } else {
                time(&row["endedAt"])?
            };
            if end <= from {
                continue;
            }
            self.depend("entries", row, false)?;
            self.overlaps
                .push(json!({"item":i,"id":row["id"],"from":row["startedAt"],"to":row["endedAt"]}));
        }
        for (j, other) in self.items[..i].iter().enumerate() {
            if time(&other["from"])? < to && time(&other["to"])? > from {
                self.overlaps.push(json!({"item":i,"otherItem":j}));
            }
        }
        Ok(())
    }
    fn fields(&mut self, item: &Value) -> Answer {
        let mut fields = json!({});
        if let Some(description) = item.get("text") {
            fields["description"] = description.clone();
        }
        for (key, collection) in contract()["links"].as_object().ok_or(Storage)? {
            if let Some(id) = item.get(key) {
                if !id.is_null() {
                    self.lookup(collection.as_str().ok_or(Storage)?, id)?;
                }
                fields[key] = id.clone();
            }
        }
        if let Some(tags) = item["tags"].as_array() {
            let names = tags
                .iter()
                .map(Value::as_str)
                .collect::<Option<Vec<_>>>()
                .ok_or(Storage)?;
            for name in &names {
                let mut matches = self
                    .source
                    .files
                    .iter()
                    .filter(|(k, t)| k.starts_with("tags/") && t["name"] == name.trim());
                if let Some((_, row)) = matches.next() {
                    need(matches.next().is_none(), "ambiguous")?;
                    self.depend("tags", row, false)?;
                }
            }
            fields["tagIds"] =
                ensure_tags(self.draft, names.into_iter(), &self.saved).ok_or(Storage)?;
        }
        Ok(fields)
    }
    fn creation_fields(&mut self, mut fields: Value, from: &str, to: Option<&str>) -> Answer {
        let plan = self.row("plans", &fields["planId"]);
        let task = self.row("tasks", &fields["taskId"]);
        if let Some(parent) = plan.or(task) {
            if to.is_none() {
                valid(if plan.is_some() {
                    parent["outcome"].is_null()
                } else {
                    parent["completedAt"].is_null()
                })?;
            }
            if fields.get("description").is_none() {
                fields["description"] = parent["title"].clone();
            }
            if fields.get("categoryId").is_none() {
                fields["categoryId"] = parent["categoryId"].clone();
            }
            if fields.get("tagIds").is_none() {
                let mut names = vec![];
                for tag in parent["tagIds"].as_array().ok_or(Storage)? {
                    let known = self.row("tags", tag).ok_or(Storage)?;
                    names.push(known["name"].as_str().ok_or(Storage)?);
                }
                fields["tagIds"] =
                    ensure_tags(self.draft, names.into_iter(), &self.saved).ok_or(Storage)?;
            }
        }
        if let Some(p) = plan {
            if fields.get("taskId").is_none() {
                fields["taskId"] = p["taskId"].clone();
            }
            if let Some(v) = p.get("projectId") {
                fields["planProject"] = v.clone();
            }
            if let Some(h) = self.row("habits", &p["habitId"]) {
                fields["planHabit"] = h["id"].clone();
                fields["duration"] = json!(h["kind"] == "duration");
            }
        }
        if let Some(t) = self.row("tasks", &fields["taskId"]) {
            fields["taskProject"] = t["projectId"].clone();
        }
        if let Some(h) = self.row("habits", &fields["habitId"]) {
            valid(h["kind"] == "duration")?;
        }
        if fields.get("tagIds").is_none() {
            fields["tagIds"] = json!([]);
        }
        fields["timeZone"] = json!(self.zone);
        fields["startedAt"] = json!(from);
        fields["endedAt"] = json!(to);
        fields["source"] = json!(if to.is_some() { "manual" } else { "timer" });
        Ok(fields)
    }
    fn timer(&mut self, item: &Value, fields: Value) -> Answer {
        let op = item["op"].as_str().ok_or(Storage)?;
        let mut running = self
            .source
            .entries
            .iter()
            .filter(|r| r["endedAt"].is_null() && r["deletedAt"].is_null())
            .collect::<Vec<_>>();
        running.sort_by(|a, b| {
            wire::instant(&b["startedAt"])
                .cmp(&wire::instant(&a["startedAt"]))
                .then_with(|| a["id"].as_str().cmp(&b["id"].as_str()))
        });
        let target = if op != "start" {
            let timer = if item.get("id").is_some() {
                self.current("entries", item)?
            } else {
                if running.len() > 1 {
                    let ids = running.iter().map(|row| &row["id"]).collect::<Vec<_>>();
                    return Err(Error::Details("ambiguous", json!({"candidates":ids})));
                }
                let row = *running.first().ok_or(Code("not_found"))?;
                self.depend("entries", row, false)?;
                row
            };
            need(timer["endedAt"].is_null(), "stale")?;
            Some(timer)
        } else {
            None
        };
        if op != "stop" {
            for row in &running {
                self.depend("entries", row, false)?;
            }
        }
        let fields = if op == "stop" {
            None
        } else {
            Some(self.creation_fields(fields, self.at, None)?)
        };
        let mut command =
            timer_command(self.source, target, fields, self.at, self.zone).ok_or(Storage)?;
        command.saved_at.clone_from(&self.saved);
        command.expected_idle = op == "start" && item["parallel"] != true;
        command.running = !running.is_empty();
        command.short_choice = match item["short"].as_str() {
            Some("discard") => Some(ShortChoice::Discard),
            Some("keep") => Some(ShortChoice::Keep),
            _ => None,
        };
        let result = command.apply();
        let edit = match result {
            Ok(edit) => edit,
            Err("timer.stale") if op == "start" => return Err(Code("running")),
            Err("timer.short" | "timer.reversed") => {
                let timer = target.ok_or(Storage)?;
                let elapsed = calendar(self.at)? - time(&timer["startedAt"])?;
                if elapsed < 0 {
                    return Err(Code("invalid_time"));
                }
                let choices = if elapsed == 0 {
                    json!(["discard", "continue"])
                } else {
                    json!(["keep", "discard", "continue"])
                };
                return Err(Error::Details(
                    "short_timer",
                    json!({"id":timer["id"],"choices":choices}),
                ));
            }
            Err("invalid") => return Err(Code("invalid_request")),
            Err(_) => return Err(Code("stale")),
        };
        // A preview authorizing a discard cannot silently confirm a save.
        if item["short"] == "discard"
            && edit
                .stopped
                .as_ref()
                .is_some_and(|row| row["deletedAt"].is_null())
        {
            return Err(Code("stale"));
        }
        stage_timer(self.draft, edit).ok_or(Storage)
    }
    fn subject(&mut self, item: &Value, fields: Value, i: usize) -> Answer {
        let op = item["op"].as_str().ok_or(Storage)?;
        let text = &item["text"];
        let mut label =
            json!({"title":text,"categoryId":fields["categoryId"],"projectId":fields["projectId"]});
        if let Some(tags) = fields.get("tagIds") {
            label["tagIds"] = tags.clone();
        }
        let (collection, data) = match op {
            "note.add" => ("notes", json!({"text":text,"date":item["date"]})),
            "project.add" => ("projects", json!({"name":text})),
            "habit.add" => ("habits", json!({"name":text,"startDate":item["date"]})),
            "task.add" => {
                label["plannedDate"] = item["date"].clone();
                label["deadlineDate"] = item["deadline"].clone();
                ("tasks", label)
            }
            "task.done" => {
                let task = self.current("tasks", item)?;
                need(task["completedAt"].is_null(), "stale")?;
                if !task["recurrence"].is_null() {
                    return Err(Storage);
                }
                let mut row = task.clone();
                row["completedAt"] = json!(self.at);
                row["updatedAt"] = json!(self.saved);
                return subjects::put(self.draft, "tasks", row).ok_or(Storage);
            }
            "plan.add" => {
                let a = time(&item["from"])?;
                let b = time(&item["to"])?;
                for (path, plan) in &self.source.files {
                    if path.starts_with("plan-series/") {
                        return Err(Storage);
                    }
                    if !path.starts_with("plans/") || !plan["deletedAt"].is_null() {
                        continue;
                    }
                    let schedule = &plan["schedule"];
                    if schedule["kind"] == "timed"
                        && time(&schedule["start"])? < b
                        && time(&schedule["end"])? > a
                    {
                        self.depend("plans", plan, false)?;
                        self.overlaps.push(json!({"item":i,"id":plan["id"],"from":schedule["start"],"to":schedule["end"]}));
                    }
                }
                if fields.get("projectId").is_none() {
                    if let Some(task) = self.row("tasks", &item["taskId"]) {
                        label["projectId"] = task["projectId"].clone();
                    }
                }
                label["taskId"] = item["taskId"].clone();
                label["schedule"] = json!({"kind":"timed","start":item["from"],"end":item["to"],"timeZone":self.zone});
                ("plans", label)
            }
            "habit.check" => {
                let habit = self.current("habits", item)?;
                for (path, log) in &self.source.files {
                    if path.starts_with("habit-logs/")
                        && log["habitId"] == item["id"]
                        && log["date"] == item["date"]
                        && log["deletedAt"].is_null()
                    {
                        self.depend("habitLogs", log, false)?;
                    }
                }
                let zone = TimeZone::get(self.zone).map_err(|_| Storage)?;
                let today = Timestamp::from_millisecond(calendar(&self.saved)?)
                    .map_err(|_| Storage)?
                    .to_zoned(zone)
                    .date();
                if item["date"].as_str().ok_or(Storage)? > today.to_string().as_str() {
                    return Err(Error::Details("invalid_request", json!({"item":i})));
                }
                let mut input = json!({"date":item["date"],"timeZone":self.zone});
                if let Some(v) = item.get("amount") {
                    input["amount"] = v.clone();
                }
                return subjects::habit_log(self.draft, habit, &input, &uid(), &self.saved)
                    .ok_or(Storage);
            }
            _ => return Err(Storage),
        };
        subjects::new(self.draft, collection, data, &uid(), &self.saved).ok_or(Storage)
    }
    fn apply(&mut self, i: usize, item: &Value) -> Answer {
        let mut fields = self.fields(item)?;
        match item["op"].as_str().ok_or(Storage)? {
            "add" => {
                self.inspect(i, time(&item["from"])?, time(&item["to"])?, None)?;
                let values = self.creation_fields(
                    fields,
                    item["from"].as_str().ok_or(Storage)?,
                    item["to"].as_str(),
                )?;
                let row = entry::create(
                    &values,
                    &uid(),
                    self.source.meta["deviceId"].as_str().ok_or(Storage)?,
                    &self.saved,
                )
                .ok_or(Code("invalid_request"))?;
                self.draft.entries.push(row.clone());
                Ok(row)
            }
            "edit" => {
                let old = self.current("entries", item)?;
                need(
                    time(&old["startedAt"])? == time(&item["startedAt"])?
                        && wire::instant(&old["endedAt"]) == wire::instant(&item["endedAt"]),
                    "stale",
                )?;
                if let Some(h) = self.row("habits", &fields["habitId"]) {
                    valid(h["kind"] == "duration")?;
                }
                if let Some(v) = item.get("from") {
                    fields["startedAt"] = v.clone();
                    fields["startTimeZone"] = json!(self.zone);
                }
                if let Some(v) = item.get("to") {
                    fields["endedAt"] = v.clone();
                    fields["endTimeZone"] = json!(self.zone);
                }
                let next =
                    entry::update(old, &fields, &self.saved).ok_or(Code("invalid_request"))?;
                if (item.get("from").is_some() || item.get("to").is_some())
                    && !next["endedAt"].is_null()
                {
                    self.inspect(
                        i,
                        time(&next["startedAt"])?,
                        time(&next["endedAt"])?,
                        Some(&next["id"]),
                    )?;
                }
                *self
                    .draft
                    .entries
                    .iter_mut()
                    .find(|r| r["id"] == old["id"])
                    .ok_or(Storage)? = next.clone();
                Ok(next)
            }
            "start" | "stop" | "switch" => self.timer(item, fields),
            _ => self.subject(item, fields, i),
        }
    }
}

pub(super) fn simulate(
    source: &View,
    draft: &mut View,
    proposal: &Value,
    now: i64,
) -> Answer<Trial> {
    let items = proposal["items"].as_array().ok_or(Storage)?;
    let mut check = Check {
        source,
        draft,
        items,
        deps: BTreeMap::new(),
        overlaps: vec![],
        at: proposal["at"].as_str().ok_or(Storage)?,
        zone: proposal["timeZone"].as_str().ok_or(Storage)?,
        saved: wire::iso(now).ok_or(Storage)?,
    };
    let mut results = vec![];
    for (i, item) in items.iter().enumerate() {
        let row = check.apply(i, item)?;
        if item["op"].as_str().is_some_and(|v| v.contains('.'))
            && super::super::store::content_check(&check.draft.files).is_none()
        {
            return Err(Storage);
        }
        let mut result = json!({"op":item["op"],"id":row["id"]});
        if !row["startedAt"].is_null() {
            result["startedAt"] = row["startedAt"].clone();
            result["endedAt"] = row["endedAt"].clone();
        }
        if item["op"] == "switch" {
            result["stoppedId"] = item["id"].clone();
        }
        if !row["deletedAt"].is_null() {
            result["discarded"] = Value::Bool(true);
        }
        results.push(result);
    }
    let sorted = check.deps.into_iter().collect::<Vec<_>>();
    Ok(Trial {
        review: digest(&json!([proposal, sorted]))?,
        results,
        overlaps: check.overlaps,
    })
}
