//! The host resolves local wall times with its zone database. Rust owns
//! successor identity, reminder inheritance and what survives a completion.
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
pub struct Completion {
    pub task: Value,
    pub at: String,
    pub shifted: Option<Value>,
    pub minutes: Option<u64>,
}

impl Completion {
    pub fn apply(self) -> Option<Value> {
        let task = &self.task;
        let mut current = json!({"completedAt":self.at});
        let Some(times) = self
            .shifted
            .filter(|_| task["nextTaskId"].is_null() && !task["recurrence"].is_null())
        else {
            return Some(json!({"current":current,"next":null}));
        };
        let mut recurrence = task["recurrence"].clone();
        let index = recurrence["index"].as_u64()?.checked_add(1)?;
        let id = format!("{}-n-{index}", recurrence["seriesId"].as_str()?);
        recurrence["index"] = json!(index);
        current["nextTaskId"] = json!(id);
        let mut next = json!({"id":id,"plannedDate":times["plannedDate"].as_str()?,
            "recurrence":recurrence,"nextTaskId":null,"completedAt":null,"createdAt":self.at,"updatedAt":self.at});
        for field in ["plannedAt", "deadlineDate", "deadlineAt"] {
            if let Some(value) = times.get(field) {
                next[field] = value.clone();
            }
        }
        if !task["scheduledPlanId"].is_null() {
            next["scheduledPlanId"] = Value::Null;
        }
        if task["reminder"]["basis"] == "custom" {
            next["reminder"] = times.get("reminder")?.clone();
            next["reminder"]
                .as_object_mut()?
                .insert("basis".into(), json!("custom"));
        } else if task["reminder"].is_null() && !next["plannedAt"].is_null() {
            if let Some(minutes) = self.minutes {
                next["reminder"] = json!({"basis":"planned","minutesBefore":minutes});
            }
        }
        Some(json!({"current":current,"next":next}))
    }
}
