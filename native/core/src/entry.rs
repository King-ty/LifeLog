//! Entry mutations use an injected operation ID and clock. Resolving user
//! input and persisting the resulting rows are the adapter's responsibility.
use crate::{
    calendar::{is_future, parse_instant},
    day::valid_id,
    recording::{links, Transition},
};
use serde_json::{json, Value};

pub fn valid_time(row: &Value, now: i64) -> Option<()> {
    let start = parse_instant(row["startedAt"].as_str()?.as_bytes())?;
    let last = match row.get("endedAt")? {
        Value::Null => start,
        v => {
            let end = parse_instant(v.as_str()?.as_bytes())?;
            if end <= start {
                return None;
            }
            end
        }
    };
    (!is_future(last as f64, now as f64)).then_some(())
}

pub fn create(fields: &Value, id: &str, device: &str, at: &str) -> Option<Value> {
    if !valid_id(id) {
        return None;
    }
    let zone = fields["timeZone"].as_str()?;
    let ended = fields.get("endedAt")?;
    let assigned = links(fields);
    let mut row = json!({
        "schemaVersion":1,"id":id,"createdAt":at,"updatedAt":at,
        "startedAt":fields["startedAt"].as_str()?,"endedAt":ended,
        "startTimeZone":zone,"endTimeZone":(!ended.is_null()).then_some(zone),
        "description":fields["description"].as_str().unwrap_or("").trim(),
        "categoryId":fields["categoryId"],"tagIds":fields["tagIds"].as_array()?,
        "taskId":fields["taskId"],"planId":fields["planId"],"projectId":assigned["projectId"],
        "source":fields["source"].as_str().unwrap_or("manual"),
        "createdOnDeviceId":device,"deletedAt":null,"extensions":{}
    });
    if let Some(habit) = assigned.get("habitId") {
        row["habitId"] = habit.clone();
    }
    valid_time(&row, parse_instant(at.as_bytes())?)?;
    Some(row)
}

pub fn update(row: &Value, patch: &Value, at: &str) -> Option<Value> {
    let mut next = row.clone();
    for (key, value) in patch.as_object()? {
        if !matches!(key.as_str(), "id" | "createdAt" | "updatedAt") {
            next[key] = value.clone();
        }
    }
    next["updatedAt"] = json!(at);
    if !row["extensions"]["lifelog.timerStop"].is_null()
        && ["startedAt", "endedAt", "endTimeZone", "deletedAt"]
            .iter()
            .any(|k| row[*k] != next[*k])
    {
        next["extensions"]
            .as_object_mut()?
            .remove("lifelog.timerStop");
    }
    valid_time(&next, parse_instant(at.as_bytes())?)?;
    Some(next)
}

pub fn stop_timer(
    row: &Value,
    at: &str,
    operation: &str,
    zone: &str,
    switch: bool,
    choice: Option<&str>,
) -> Option<Value> {
    let elapsed = parse_instant(at.as_bytes())?
        .checked_sub(parse_instant(row["startedAt"].as_str()?.as_bytes())?)?;
    let rule: Transition = serde_json::from_value(json!({
        "action":if switch{"switch"}else{"stop"},"replay":false,
        "expectedIdle":false,"running":true,"hasTarget":true,"conflict":false,
        "present":row["deletedAt"].is_null(),"finished":!row["endedAt"].is_null(),
        "startChanged":false,"elapsed":elapsed,"shortChoice":choice,
    }))
    .ok()?;
    apply_stop(row, at, operation, zone, at, rule.plan())
}

pub(crate) fn apply_stop(
    row: &Value,
    at: &str,
    operation: &str,
    zone: &str,
    saved: &str,
    effect: &str,
) -> Option<Value> {
    match effect {
        "finish" => {
            let mut ext = row.get("extensions").cloned().unwrap_or_else(|| json!({}));
            ext.as_object_mut()?.insert("lifelog.timerStop".to_string(),json!({
                "operation":operation,"entry":row["id"],"start":row["startedAt"],"end":at,"zone":zone
            }));
            update(
                row,
                &json!({"endedAt":at,"endTimeZone":zone,"extensions":ext}),
                saved,
            )
        }
        "discard" => update(row, &json!({"deletedAt":at}), saved),
        _ => None,
    }
}

pub fn switched(new_entry: &mut Value, before: &Value, stopped: &Value, workspace: &str) -> Value {
    new_entry["extensions"]["lifelog.switchedFrom"] = json!({
        "entry":before["id"],"operation":new_entry["id"],"at":new_entry["startedAt"]
    });
    json!({"kind":"switch","workspaceId":workspace,"at":new_entry["startedAt"],
        "before":[before],"after":[stopped,new_entry]})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stop_keeps_real_seconds_and_edit_clears_only_its_proof() {
        let at = "2026-01-01T00:00:00.000Z";
        let until = "2026-01-01T00:00:45.123Z";
        let mut v = create(
            &json!({"startedAt":at,"timeZone":"UTC","tagIds":[],"source":"timer","endedAt":null}),
            "record-01",
            "device-test",
            at,
        )
        .unwrap();
        v["extensions"]["opaque"] = json!([1, 2, 3]);
        assert!(stop_timer(&v, until, "stop-0001", "UTC", false, None).is_none());
        let result = stop_timer(&v, until, "stop-0001", "UTC", false, Some("keep")).unwrap();
        assert_eq!(result["extensions"]["lifelog.timerStop"]["end"], until);
        assert_eq!(result["endedAt"], until);
        let changed = update(
            &result,
            &json!({"deletedAt":until,"id":"never-change"}),
            until,
        )
        .unwrap();
        assert_eq!(changed["id"], "record-01");
        assert_eq!(changed["extensions"], json!({"opaque":[1,2,3]}));
    }
}
