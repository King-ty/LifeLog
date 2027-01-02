//! Commands cross the same serialized boundary as the browser and cards.
use lifelog_core::rules;
use serde_json::{json, Value};

const FIRST: &str = "2026-04-30T23:58:59.123Z";
const NEXT: &str = "2026-05-01T00:01:05.678Z";

fn command(action: &str, id: &str, at: &str) -> Value {
    json!({
        "action": action, "id": id, "workspaceId": "workspace-test", "deviceId": "device-test",
        "at": at, "savedAt": at, "timeZone":"UTC",
        "fields": {"description": " activity ", "tagIds": [], "extensions":{"custom":[1,2]}}
    })
}

fn run(input: &Value) -> Value {
    let request = json!({"op":"timer","command":input});
    rules::evaluate(&serde_json::to_vec(&request).unwrap()).unwrap()
}

fn switch() -> Value {
    let before = run(&command("start", "timer-first", FIRST));
    let mut change = command("switch", "timer-second", NEXT);
    change["targetId"] = json!("timer-first");
    change["target"] = before["created"].clone();
    change
}

#[test]
fn switch_across_utc_months_has_one_receipt_and_exact_undo() {
    let input = switch();
    let result = run(&input);
    assert_eq!(result["id"], "timer-second");
    assert_eq!(result["created"]["startedAt"], NEXT);
    assert_eq!(result["created"]["description"], "activity");
    assert_eq!(
        result["created"]["extensions"]["lifelog.switchedFrom"]["entry"],
        "timer-first"
    );
    assert_eq!(result["stopped"]["endedAt"], NEXT);
    assert_eq!(result["stopped"]["extensions"]["custom"], json!([1, 2]));
    assert_eq!(
        result["stopped"]["extensions"]["lifelog.timerStop"]["operation"],
        "timer-second"
    );
    assert_eq!(
        result["undo"],
        json!({"kind":"switch","workspaceId":"workspace-test","at":NEXT,
        "before":[input["target"]],"after":[result["stopped"],result["created"]]})
    );
}

#[test]
fn invalid_second_half_never_returns_a_partial_stop() {
    let mut input = switch();
    input["fields"]["tagIds"] = Value::Null;
    assert_eq!(run(&input), json!({"error":"invalid"}));
    input["conflict"] = json!(true);
    assert_eq!(run(&input), json!({"error":"conflict"}));
    input["replay"] = json!(true);
    assert_eq!(run(&input), json!({"id":"timer-second","changed":false}));
}

#[test]
fn stop_preserves_the_click_time_and_the_confirmation_time() {
    let mut request = switch();
    request["action"] = json!("stop");
    request["fields"] = Value::Null;
    request["at"] = json!("2026-04-30T23:59:12.123Z");
    assert_eq!(run(&request), json!({"error":"timer.short"}));
    request["shortChoice"] = json!("keep");
    let result = run(&request);
    assert_eq!(result["stopped"]["endedAt"], request["at"]);
    assert_eq!(result["stopped"]["updatedAt"], NEXT);
    assert_eq!(result["id"], "timer-first");
    assert!(result.get("created").is_none());
    assert!(result.get("undo").is_none());
    request["shortChoice"] = json!("discard");
    assert_eq!(run(&request)["stopped"]["deletedAt"], request["at"]);
    request["expectedStart"] = json!(NEXT);
    assert_eq!(run(&request), json!({"error":"timer.stale"}));
    request["target"] = result["stopped"].clone();
    assert_eq!(run(&request), json!({"id":"timer-first","changed":false}));
}

#[test]
fn parallel_start_is_explicit_and_switch_targets_cannot_be_substituted() {
    let mut start = command("start", "timer-first", FIRST);
    start["running"] = json!(true);
    start["expectedIdle"] = json!(true);
    assert_eq!(run(&start), json!({"error":"timer.stale"}));
    start["expectedIdle"] = json!(false);
    assert_eq!(run(&start)["created"]["id"], "timer-first");
    let mut request = switch();
    request["targetId"] = json!("another-timer");
    assert_eq!(run(&request), json!({"error":"timer.stale"}));
}

#[test]
fn a_previous_confirmation_cannot_close_another_target() {
    let mut request = switch();
    request["expectedStart"] = json!("2026-05-01T00:00:00.000Z");
    assert_eq!(run(&request), json!({"error":"timer.stale"}));
    request["target"] = Value::Null;
    assert_eq!(run(&request), json!({"error":"missing"}));
    request["targetId"] = Value::Null;
    assert_eq!(run(&request), json!({"error":"noTarget"}));
    let mut request = switch();
    request["at"] = json!("2026-04-30T21:00:00.000Z");
    request["shortChoice"] = json!("discard");
    assert_eq!(run(&request), json!({"error":"timer.reversed"}));
}
