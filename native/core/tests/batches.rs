use lifelog_core::{
    replica::{MAX_PART, PAGE_BYTES},
    rules::evaluate,
};
use serde_json::{json, Value};

fn run(request: Value) -> Option<Value> {
    evaluate(&serde_json::to_vec(&request).unwrap())
}

#[test]
fn row_lengths_plan_one_page_at_a_time_with_a_carry() {
    let plan = |rows: u32, used: u32, sizes: Vec<u32>| {
        run(json!({"op":"archiveBatch","rows":rows,"used":used,"sizes":sizes}))
    };
    assert_eq!(plan(0, 1, vec![3; 1025]), Some(json!([512, 1024])));
    assert_eq!(plan(510, 1300, vec![2, 3, 4]), Some(json!([2])));
    assert_eq!(plan(1, PAGE_BYTES - 2, vec![2, 2]), Some(json!([1])));
    assert_eq!(
        plan(1, PAGE_BYTES, vec![MAX_PART - 1, 2]),
        Some(json!([0, 1]))
    );
    assert_eq!(plan(0, 1, vec![MAX_PART]), Some(Value::Null));
    assert_eq!(plan(0, 1, vec![0]), Some(Value::Null));
}

#[test]
fn window_uses_the_local_measurement_and_no_history() {
    let window = |elapsed: Value| run(json!({"op":"window","size":64,"rows":64,"elapsed":elapsed}));
    assert_eq!(window(json!(0.1)), Some(json!(72)));
    assert_eq!(window(json!(4)), Some(json!(64)));
    assert_eq!(window(json!(12)), Some(json!(64)));
    assert_eq!(window(json!(12.01)), Some(json!(32)));
    assert_eq!(window(Value::Null), Some(json!(64)));
}
