//! Normalize input and derive the exact read set before evaluating a change.
//! Preview and confirmation evaluate the same immutable proposal separately.
use super::super::{entry::uid, transaction::Transaction};
use super::{
    contract, digest, instant, ledger, need, text, trial, valid, window, wire, Answer, Code, Error,
    Session, Storage,
};
use jiff::{tz::TimeZone, Timestamp};
use lifelog_core::{
    agent::append,
    calendar::is_future,
    content::date,
    index::{utc_day, Selection},
};
use serde_json::{json, Value};

fn prepare(s: &Session<'_>, source: &Value, now: i64) -> Answer<(Value, Selection)> {
    let items = source.as_array().ok_or(Code("invalid_request"))?;
    valid(!items.is_empty())?;
    let mut normalized = vec![];
    let mut running = false;
    let mut ranges = vec![];
    let links = contract()["links"].as_object().ok_or(Storage)?;
    let operations = &contract()["operations"];
    for value in items {
        let op = value["op"].as_str().ok_or(Code("invalid_request"))?;
        let keys = operations[op].as_array().ok_or(Code("invalid_request"))?;
        valid(items.len() == 1 || op == "add")?;
        valid(
            value
                .as_object()
                .ok_or(Code("invalid_request"))?
                .keys()
                .all(|k| k == "op" || keys.iter().any(|v| v == k)),
        )?;
        let mut item = value.clone();
        if let Some(v) = item.get("text") {
            valid(v.is_string())?;
        }
        if op.ends_with(".add") {
            valid(text(&item["text"]))?;
        }
        if let Some(tags) = item.get("tags") {
            valid(
                tags.as_array()
                    .is_some_and(|values| values.iter().all(text)),
            )?;
        }
        for key in links.keys() {
            valid(item[key].is_null() || text(&item[key]))?;
        }
        if let Some(v) = item.get("parallel") {
            valid(v.is_boolean())?;
        }
        if let Some(v) = item.get("short") {
            valid(matches!(v.as_str(), Some("keep" | "discard")))?;
        }
        if item.get("id").is_some()
            || item.get("version").is_some()
            || matches!(op, "edit" | "switch" | "task.done" | "habit.check")
        {
            valid(text(&item["id"]) && text(&item["version"]))?;
        }
        if let Some(v) = item.get("amount") {
            valid(v.as_f64().is_some_and(|n| n > 0.))?;
        }
        for key in ["date", "deadline"] {
            if item.get(key).is_some()
                || (key == "date" && matches!(op, "note.add" | "habit.add" | "habit.check"))
            {
                need(date(&item[key]).is_some(), "invalid_time")?;
            }
        }
        running |= matches!(op, "start" | "stop" | "switch");
        for k in ["from", "to"] {
            if let Some(v) = item.get(k) {
                item[k] = json!(wire::iso(instant(v, &s.zone)?).ok_or(Storage)?);
            }
        }
        if matches!(op, "add" | "plan.add") {
            let a = instant(&item["from"], &s.zone)?;
            let b = instant(&item["to"], &s.zone)?;
            need(a < b, "invalid_time")?;
            if op == "add" {
                need(!is_future(b as f64, now as f64), "invalid_time")?;
                ranges.push((a, b));
            }
        }
        if op == "edit" {
            valid(
                links.keys().any(|k| item.get(k).is_some())
                    || ["text", "tags", "from", "to"]
                        .iter()
                        .any(|k| item.get(*k).is_some()),
            )?;
            let old = instant(&item["startedAt"], &s.zone)?;
            item["startedAt"] = json!(wire::iso(old).ok_or(Storage)?);
            if !item.get("endedAt").is_some_and(Value::is_null) {
                item["endedAt"] =
                    json!(wire::iso(instant(&item["endedAt"], &s.zone)?).ok_or(Storage)?);
            }
            ranges.push((old, old + 1));
            let a = wire::instant(&item["from"]).unwrap_or(old);
            let b = wire::instant(&item["to"]).or_else(|| wire::instant(&item["endedAt"]));
            need(
                !is_future(b.unwrap_or(a) as f64, now as f64),
                "invalid_time",
            )?;
            if item.get("from").is_some() || item.get("to").is_some() {
                if let Some(b) = b {
                    need(a < b, "invalid_time")?;
                    ranges.push((a, b));
                } else {
                    ranges.push((a, a + 1));
                }
            }
        }
        normalized.push(item);
    }
    let mut scope = s.index.catalog.select(None, running).ok_or(Storage)?;
    if running {
        scope.days.insert(utc_day(now).ok_or(Storage)?);
    }
    for range in ranges {
        // The overlap reader selects existing files only. A new UTC day
        // inside a populated month still needs the destination checkpoint
        // so that the sparse transaction preserves all unselected siblings.
        scope.days.insert(utc_day(range.0).ok_or(Storage)?);
        let part = s.index.catalog.select(Some(range), false).ok_or(Storage)?;
        scope.days.extend(part.days);
        scope.folders.extend(part.folders);
    }
    Ok((Value::Array(normalized), scope))
}

fn local(ms: i64, zone: &TimeZone) -> Answer<String> {
    let time = Timestamp::from_millisecond(ms)
        .map_err(|_| Storage)?
        .to_zoned(zone.clone());
    let fraction = if ms.rem_euclid(1000) == 0 {
        String::new()
    } else {
        format!(".{:03}", ms.rem_euclid(1000))
    };
    Ok(format!(
        "{}{}{}",
        time.strftime("%Y-%m-%dT%H:%M:%S"),
        fraction,
        time.strftime("%:z")
    ))
}
fn local_times(zone: &TimeZone, items: &Value, results: &[Value]) -> Answer {
    let mut times = vec![];
    for (i, row) in results.iter().enumerate() {
        let Some(start) =
            wire::instant(&row["startedAt"]).or_else(|| wire::instant(&items[i]["from"]))
        else {
            return Ok(Value::Null);
        };
        let end = wire::instant(&row["endedAt"]).or_else(|| wire::instant(&items[i]["to"]));
        let mut interval = json!({"from":local(start,zone)?,"to":null});
        if let Some(end) = end {
            interval["to"] = json!(local(end, zone)?);
            interval["durationMs"] = json!(end - start);
        }
        times.push(interval);
    }
    Ok(Value::Array(times))
}

pub(super) fn process(s: Session<'_>, request: &Value) -> Answer {
    let apply = s.args.subcommand() == "apply";
    let at = if apply {
        instant(&request["at"], &s.zone)?
    } else {
        s.now
    };
    let (items, scope) = prepare(&s, &request["items"], at)?;
    let book = ledger(&s.basic.meta);
    let seq = book["sequence"].as_u64().ok_or(Storage)?;
    let mut proposal = if apply {
        need(items == request["items"], "stale")?;
        let mut v = request.clone();
        v.as_object_mut().ok_or(Storage)?.remove("review");
        v
    } else {
        json!({"workspace":request["workspace"],"requestId":format!("{seq}.{}",uid()),
            "timeZone":s.name,"at":wire::iso(at).ok_or(Storage)?,"items":items})
    };
    let mut tx = Transaction::open(s.store, s.index, scope).ok_or(Storage)?;
    let (source, draft) = tx.pair();
    need(
        source.meta["revision"] == s.basic.meta["revision"] && ledger(&source.meta) == book,
        "stale",
    )?;
    let outcome = trial::simulate(source, draft, &proposal, s.now);
    let trial = match outcome {
        Err(Code("conflict")) => return Err(Code("conflict")),
        Err(Storage) => return Err(Storage),
        Err(_) if apply => return Err(Code("stale")),
        other => other?,
    };
    if !apply {
        let times = local_times(&s.zone, &proposal["items"], &trial.results)?;
        let stop = proposal["items"][0]["op"] == "stop";
        proposal["review"] = json!(trial.review);
        let mut out = json!({"applied":false,"message":contract()["previewMessage"][s.args.locale()],
            "commit":proposal,"overlaps":trial.overlaps});
        if !times.is_null() {
            out["localTimes"] = times;
        }
        if stop {
            out["targetId"] = trial.results[0]["id"].clone();
        }
        return Ok(out);
    }
    need(request["review"] == trial.review, "stale")?;
    let receipt =
        json!({"requestId":request["requestId"],"hash":digest(request)?,"results":trial.results});
    draft.meta["agentReceipts"] = append(book, receipt, window() as usize).ok_or(Storage)?;
    let patch = tx.prepare().ok_or(Storage)?;
    // From this point, an uncertain outcome must only be checked through the
    // original receipt. Never fall through and execute the request twice.
    match tx.submit(patch) {
        Ok(()) => Ok(
            json!({"applied":true,"requestId":request["requestId"],"results":trial.results,"replayed":false}),
        ),
        Err(code) if code == "entryEdit.changed" => Err(Code("stale")),
        Err(_) => Err(Error::Code("unknown_result")),
    }
}
