//! Turn validated fields into portable catalog entities. Shared by the
//! human CLI and agent adapter. IDs and time come from the current request.
use super::store::View;
use lifelog_core::goals::Log;
use serde_json::{json, Value};

pub fn enable(view: &mut View, feature: &str) -> Option<()> {
    let features = view.files.get_mut("manifest.json")?["requiredFeatures"].as_array_mut()?;
    if !features.iter().any(|f| f == feature) {
        features.push(json!(feature));
    }
    Some(())
}
pub fn put(view: &mut View, collection: &str, row: Value) -> Option<Value> {
    let name = row["id"].as_str()?;
    let folder = match collection {
        "habitLogs" => "habit-logs",
        "planSeries" => "plan-series",
        "projectBudgets" => "project-budgets",
        _ => collection,
    };
    view.files
        .insert(format!("{folder}/{name}.json"), row.clone());
    Some(row)
}
pub fn new(view: &mut View, collection: &str, fields: Value, id: &str, at: &str) -> Option<Value> {
    let order = if collection == "habits" {
        view.files
            .keys()
            .filter(|p| p.starts_with("habits/"))
            .count()
    } else {
        0
    };
    let entity = lifelog_core::catalog::Create {
        collection: collection.into(),
        fields,
        id: id.into(),
        device: view.meta["deviceId"].as_str()?.into(),
        at: at.into(),
        order,
    }
    .apply()?;
    enable(view, entity.feature)?;
    put(view, collection, entity.row)
}

pub fn habit_log(view: &mut View, h: &Value, fields: &Value, id: &str, at: &str) -> Option<Value> {
    let day = fields["date"].as_str()?;
    let skipped = fields["status"] == "skipped";
    let amount = fields.get("amount").unwrap_or(&h["step"]);
    let action: Log = serde_json::from_value(json!({
        "habit":h["id"],"day":day,"check":h["kind"]=="check","skipped":skipped,
        "total":fields["total"]==true,"amount":amount
    }))
    .ok()?;
    let plan = action.plan();
    let key = plan["id"].as_str().unwrap_or(id);
    if let Some(resume) = plan["resume"].as_str().filter(|v| *v != key) {
        if let Some(log) = view.files.get_mut(&format!("habit-logs/{resume}.json")) {
            if log["deletedAt"].is_null() {
                log["deletedAt"] = json!(at);
                log["updatedAt"] = json!(at);
            }
        }
    }
    let mut result = json!({"schemaVersion":1,"id":key,"habitId":h["id"],"date":day,"timeZone":fields["timeZone"],
        "status":if skipped{"skipped"}else{"progress"},"amount":plan["amount"],"note":"","deletedAt":null,
        "updatedAt":at,"createdAt":at,"createdOnDeviceId":view.meta["deviceId"]});
    if let Some(old) = view.files.get(&format!("habit-logs/{key}.json")) {
        for key in ["createdAt", "createdOnDeviceId", "note"] {
            result[key] = old[key].clone();
        }
    }
    if let Some(note) = fields.get("note") {
        result["note"] = note.clone();
    }
    put(view, "habitLogs", result)
}
