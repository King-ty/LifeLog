use lifelog_core::rules;
use serde_json::{json, Value};

fn result(command: Value) -> Value {
    rules::evaluate(&serde_json::to_vec(&command).unwrap()).unwrap()
}

#[test]
fn project_creation_and_revision_do_not_trust_supplied_identity() {
    let create = json!({"op":"catalogCreate","collection":"projects","fields":{"name":"  Study  ","id":"wrong","deletedAt":"old","totalBudgetMinutes":0},
        "device":"device","at":"first","id":"project","order":0});
    let response = result(create);
    assert_eq!(response["feature"], "projects-v1");
    let original = &response["row"];
    assert_eq!(original["id"], "project");
    assert_eq!(original["name"], "Study");
    assert_eq!(original["totalBudgetMinutes"], 0);
    assert_eq!(original["color"], "#5865ec");
    assert!(original["deletedAt"].is_null());
    let revised = result(
        json!({"op":"catalogEdit","original":original,"patch":{"id":"other","name":" Work ","createdAt":"later","createdOnDeviceId":"other","schemaVersion":33},"at":"second"}),
    );
    for field in ["id", "createdAt", "schemaVersion", "createdOnDeviceId"] {
        assert_eq!(revised[field], original[field]);
    }
    assert_eq!(revised["updatedAt"], "second");
    assert_eq!(revised["name"], "Work");
}

#[test]
fn zero_budget_and_prior_creation_metadata_survive_clear_and_reactivation() {
    let mut budget = json!({"op":"budgetEdit","project":"item","week":"2026-04-06","minutes":null,"at":"first","device":"A"});
    assert!(result(budget.clone()).is_null());
    budget["minutes"] = json!(0);
    let first = result(budget.clone());
    assert_eq!(first["id"], "item-week-2026-04-06");
    assert!(first["deletedAt"].is_null());
    budget["previous"] = first;
    budget["at"] = json!("later");
    budget["device"] = json!("B");
    budget["minutes"] = Value::Null;
    let tombstone = result(budget.clone());
    assert_eq!(tombstone["minutes"], 0);
    assert_eq!(tombstone["createdOnDeviceId"], "A");
    assert_eq!(tombstone["deletedAt"], "later");
    budget["previous"] = tombstone;
    budget["minutes"] = json!(90);
    let restored = result(budget);
    assert_eq!(restored["minutes"], 90);
    assert_eq!(restored["createdAt"], "first");
    assert!(restored["deletedAt"].is_null());
}
