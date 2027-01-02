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
