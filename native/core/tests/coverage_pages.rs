use lifelog_core::{coverage::Sweep, rules::evaluate};
use serde_json::{json, Value};

fn page(rows: Value, cursor: Value) -> Value {
    let request = json!({"op":"coverage","rows":rows,"cursor":cursor,"from":8,"until":12});
    evaluate(&serde_json::to_vec(&request).unwrap()).unwrap()
}

#[test]
fn resumable_union_keeps_triple_overlap_across_page_boundaries() {
    let a = page(json!([[-10, 4], [0, 1]]), Value::Null);
    let b = page(json!([[0, 9], [1, 2], [8, 10]]), a["cursor"].clone());
    let mut reference = Sweep::new(8.);
    for (s, e) in [(-10., 4.), (0., 1.), (0., 9.), (1., 2.), (8., 10.)] {
        reference.add(s, e);
    }
    let expected = reference.finish(12.);
    assert_eq!(b["totalMs"], expected.total_ms);
    assert_eq!(b["overlapMs"], expected.overlap_ms);
    assert_eq!(b["coveredMs"], expected.covered_ms);
    assert_eq!(b["occupiedMs"], expected.occupied_ms);
    assert_eq!(page(json!([]), b["cursor"].clone()), b);
}

#[test]
fn a_missing_right_edge_round_trips_before_the_epoch() {
    let first = page(json!([]), Value::Null);
    let second = page(json!([[-50, -4]]), first["cursor"].clone());
    let third = page(json!([[-44, -22]]), second["cursor"].clone());
    assert_eq!(third["coveredMs"], 46.);
    assert_eq!(third["overlapMs"], 22.);
}
