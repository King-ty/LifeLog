use lifelog_core::rules;
use serde_json::{json, Value};

fn decide(scope: &str, action: &str, cut: u32, start: u32) -> Value {
    let command = json!({"op":"seriesChange","action":action,"scope":scope,"first":20260228,
        "cut":cut,"start":start,"frequency":"weekdays"});
    rules::evaluate(&serde_json::to_vec(&command).unwrap()).unwrap()
}

#[test]
fn cancelling_from_the_first_workday_cancels_the_whole_series() {
    assert_eq!(
        decide("future", "delete", 20260302, 20260302),
        json!({"kind":"cancel"})
    );
    assert_eq!(
        decide("future", "delete", 20260303, 20260303),
        json!({"kind":"shorten"})
    );
    assert_eq!(
        decide("all", "restore", 20260303, 20260303),
        json!({"kind":"restore"})
    );
    assert_eq!(
        decide("future", "restore", 20260303, 20260303),
        json!({"kind":"reject"})
    );
}

#[test]
fn series_and_exception_displacements_are_civil_days() {
    assert_eq!(
        decide("future", "edit", 20260306, 20260309),
        json!({"kind":"split","days":3})
    );
    assert_eq!(
        decide("all", "edit", 20260302, 20260228),
        json!({"kind":"revise","days":-2})
    );
}
