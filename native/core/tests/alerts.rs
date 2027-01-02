use lifelog_core::rules;
use serde_json::{json, Value};

fn advance(points: Value, cursor: Value, bound: &str) -> Option<Value> {
    let command = json!({"op":"goalAlerts","cursor":cursor,"points":points,"target":1,"upper":2,"bound":bound});
    rules::evaluate(&serde_json::to_vec(&command).unwrap())
}

#[test]
fn parallel_rates_survive_pages_and_the_upper_limit_is_exclusive() {
    let first = advance(json!([[100, 1, 0], [100, 1, 0]]), Value::Null, "range").unwrap();
    let mid = advance(json!([[30100, -1, 0]]), first, "range").unwrap();
    assert_eq!(mid["goal"], 30100);
    assert!(mid["limit"].is_null());
    let done = advance(json!([[90101, -1, 0]]), mid, "range").unwrap();
    assert_eq!(done["limit"], 90101);
    assert_eq!(
        done,
        advance(
            json!([[100, 1, 0], [100, 1, 0], [30100, -1, 0], [90101, -1, 0]]),
            Value::Null,
            "range"
        )
        .unwrap()
    );
}

#[test]
fn manual_amounts_and_earlier_instants_are_supported_but_invalid_streams_fail() {
    let result = advance(
        json!([[-4, 0, 59999.5], [-1, 0, 0.5], [0, 0, 1]]),
        Value::Null,
        "max",
    )
    .unwrap();
    assert!(result["goal"].is_null());
    assert_eq!(result["limit"], 0);
    assert!(advance(json!([[0, -1, 0]]), Value::Null, "min").is_none());
    assert!(advance(json!([[10, 1, 0], [9, -1, 0]]), Value::Null, "min").is_none());
    assert!(advance(json!([[10, 1, 0]]), Value::Null, "unknown").is_none());
}
