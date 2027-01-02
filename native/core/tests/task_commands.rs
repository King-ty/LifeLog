use lifelog_core::rules;
use serde_json::{json, Value};

fn complete(task: Value, shifted: Value) -> Value {
    let request =
        json!({"op":"taskCompletion","task":task,"at":"now","shifted":shifted,"minutes":15});
    rules::evaluate(&serde_json::to_vec(&request).unwrap()).unwrap()
}

#[test]
fn completion_preserves_existing_successors_and_returns_an_idempotent_patch() {
    let task = json!({"recurrence":{"index":2,"seriesId":"series"},"scheduledPlanId":"slot"});
    let moved = json!({"plannedDate":"2026-03-02","plannedAt":{"at":"instant"},"id":"forged","completedAt":"bad"});
    let result = complete(task.clone(), moved.clone());
    assert_eq!(
        result["current"],
        json!({"completedAt":"now","nextTaskId":"series-n-3"})
    );
    let next = &result["next"];
    assert_eq!(next["id"], "series-n-3");
    assert_eq!(next["recurrence"]["index"], 3);
    assert_eq!(next["plannedDate"], "2026-03-02");
    assert_eq!(next["createdAt"], "now");
    assert!(next["scheduledPlanId"].is_null());
    assert!(next["completedAt"].is_null());
    assert_eq!(
        next["reminder"],
        json!({"basis":"planned","minutesBefore":15})
    );
    let mut linked = task.clone();
    linked["nextTaskId"] = json!("stable-id");
    assert_eq!(
        complete(linked, moved),
        json!({"current":{"completedAt":"now"},"next":null})
    );
    assert!(complete(task, Value::Null)["next"].is_null());
}

#[test]
fn a_custom_reminder_moves_with_the_task_and_never_inherits_a_slot_alert() {
    let shifted = json!({"plannedDate":"2026-03-03","plannedAt":{"at":"instant"},"reminder":{"at":"new","timeZone":"UTC"}});
    let task = json!({"recurrence":{"index":0,"seriesId":"repeat"},"reminder":{"basis":"custom","at":"old"}});
    let next = &complete(task, shifted)["next"];
    assert_eq!(
        next["reminder"],
        json!({"basis":"custom","at":"new","timeZone":"UTC"})
    );
    assert!(next.get("scheduledPlanId").is_none());
}

#[test]
fn only_planned_alerts_move_to_the_stable_calendar_slot() {
    let key = "a".repeat(80);
    let mut request = json!({"op":"planSlot","task":{"id":key,"plannedAt":{"timeZone":"UTC"},"reminder":{"basis":"planned","minutesBefore":0}},
        "schedule":{"kind":"timed","timeZone":"Asia/Shanghai"},"day":"2026-03-01"});
    let call = |v: &Value| rules::evaluate(&serde_json::to_vec(v).unwrap()).unwrap();
    let slot = call(&request);
    assert_eq!(slot["id"], format!("task-slot-{}", "a".repeat(70)));
    assert_eq!(slot["task"]["scheduledPlanId"], slot["id"]);
    assert_eq!(slot["task"]["plannedDate"], "2026-03-01");
    assert_eq!(slot["task"].get("reminder"), Some(&Value::Null));
    assert_eq!(
        slot["reminder"],
        json!({"timeZone":"Asia/Shanghai","minutesBefore":0})
    );
    request["schedule"] = json!({"kind":"all-day"});
    assert_eq!(call(&request)["reminder"]["timeZone"], "UTC");
    request["task"]["reminder"]["basis"] = json!("deadline");
    let other = call(&request);
    assert!(other["reminder"].is_null());
    assert!(other["task"].get("reminder").is_none());
    assert_eq!(other["id"], slot["id"]);
}
