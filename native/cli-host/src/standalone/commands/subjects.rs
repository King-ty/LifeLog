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
    let (feature, mut base) = match collection {
        "tasks" => (
            "tasks-v1",
            json!({"notes":"","categoryId":null,"tagIds":[],"projectId":null,"plannedDate":null,
            "deadlineDate":null,"estimateMinutes":null,"completedAt":null,"extensions":{}}),
        ),
        "plans" => (
            "plans-v1",
            json!({"notes":"","categoryId":null,"tagIds":[],"projectId":null,"taskId":null,"extensions":{}}),
        ),
        "projects" => (
            "projects-v1",
            json!({"notes":"","defaultWeeklyBudgetMinutes":null,"color":"#5865ec","totalBudgetMinutes":null,
            "completedAt":null,"archivedAt":null,"extensions":{}}),
        ),
        "notes" => ("daily-notes-v1", json!({})),
        "habits" => (
            "habits-v1",
            json!({"notes":"","kind":"check","unit":"times","step":1,"color":"#5865ec","icon":"target",
            "categoryId":null,"projectId":null,"tagIds":[],"timeOfDay":"any",
            "order":view.files.keys().filter(|p|p.starts_with("habits/")).count(),
            "goals":[{"period":"day","target":1,"weekdays":[1,2,3,4,5,6,7],"daysPerWeek":null,"effectiveFrom":fields["startDate"]}],
            "pauses":[],"reminder":null,"archivedAt":null}),
        ),
        _ => return None,
    };
    base.as_object_mut()?.extend(fields.as_object()?.clone());
    for key in ["name", "title"] {
        if let Some(text) = base.get(key) {
            base[key] = json!(text.as_str()?.trim());
        }
    }
    base["id"] = json!(id);
    base["schemaVersion"] = json!(1);
    base["createdOnDeviceId"] = view.meta["deviceId"].clone();
    base["createdAt"] = json!(at);
    base["updatedAt"] = json!(at);
    base["deletedAt"] = Value::Null;
    enable(view, feature)?;
    put(view, collection, base)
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
