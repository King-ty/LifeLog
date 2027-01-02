//! Calendar arrangement is a paired edit. Independent devices assigning a
//! slot to one task must update the same ID even while offline.
use serde_json::{json, Value};

pub fn slot(task: &Value, schedule: &Value, day: &str) -> Option<Value> {
    let id = format!("task-slot-{}", task["id"].as_str()?)
        .chars()
        .take(80)
        .collect::<String>();
    let mut patch = json!({"scheduledPlanId":id,"plannedAt":null,"plannedDate":day});
    let mut reminder = Value::Null;
    if task["reminder"]["basis"] == "planned" {
        let zone = if schedule["kind"] == "timed" {
            &schedule["timeZone"]
        } else {
            &task["plannedAt"]["timeZone"]
        };
        reminder = json!({"timeZone":zone.as_str()?,"minutesBefore":task["reminder"]["minutesBefore"].as_u64()?});
        patch["reminder"] = Value::Null;
    }
    Some(json!({"id":id,"reminder":reminder,"task":patch}))
}
