//! The same catalog constructors serve file clients and application commands.
//! The caller allocates identity and time and commits the resulting row and
//! required feature together. Text and unknown extensions can stay on the host.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Deserialize)]
pub struct Create {
    pub collection: String,
    pub fields: Value,
    pub device: String,
    pub id: String,
    pub at: String,
    #[serde(default)]
    pub order: usize,
}
#[derive(Serialize)]
pub struct Created {
    pub feature: &'static str,
    pub row: Value,
}

impl Create {
    pub fn apply(self) -> Option<Created> {
        let Self {
            collection,
            fields,
            id,
            device,
            at,
            order,
        } = self;
        let collection = collection.as_str();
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
            "order":order,
            "goals":[{"period":"day","target":1,"weekdays":[1,2,3,4,5,6,7],"daysPerWeek":null,"effectiveFrom":fields["startDate"]}],
            "pauses":[],"reminder":null,"archivedAt":null}),
            ),
            _ => return None,
        };
        base.as_object_mut()?.extend(fields.as_object()?.clone());
        if collection == "habits" {
            match base["kind"].as_str()? {
                "duration" => base["unit"] = json!("minutes"),
                "check" => base["unit"] = json!("times"),
                "quantity" => {}
                _ => return None,
            }
            let start = base["startDate"].clone();
            if let Some(first) = base["goals"].as_array_mut()?.first_mut() {
                first.as_object_mut()?.insert("effectiveFrom".into(), start);
            }
        }
        base["id"] = json!(id);
        base["schemaVersion"] = json!(1);
        base["createdOnDeviceId"] = json!(device);
        base["createdAt"] = json!(at);
        base["updatedAt"] = json!(at);
        base["deletedAt"] = Value::Null;
        Some(Created {
            feature,
            row: finish(base, &at)?,
        })
    }
}

pub fn finish(mut row: Value, at: &str) -> Option<Value> {
    row.as_object()?;
    for field in ["title", "name"] {
        if let Some(text) = row.get(field) {
            let name = text.as_str()?.trim();
            row[field] = json!(name);
        }
    }
    row["updatedAt"] = json!(at);
    Some(row)
}

#[derive(Deserialize)]
pub struct Edit {
    pub original: Value,
    pub patch: Value,
    pub at: String,
}
impl Edit {
    pub fn apply(self) -> Option<Value> {
        let mut row = self.original;
        let target = row.as_object_mut()?;
        for (key, value) in self.patch.as_object()? {
            if target.contains_key("kind")
                && target.contains_key("goals")
                && matches!(key.as_str(), "kind" | "unit" | "startDate")
            {
                continue;
            }
            if !matches!(
                key.as_str(),
                "id" | "createdAt" | "createdOnDeviceId" | "schemaVersion" | "updatedAt"
            ) {
                target.insert(key.clone(), value.clone());
            }
        }
        finish(row, &self.at)
    }
}

#[derive(Deserialize)]
pub struct BudgetEdit {
    pub project: String,
    pub week: String,
    pub minutes: Option<u64>,
    pub previous: Option<Value>,
    pub device: String,
    pub at: String,
}
impl BudgetEdit {
    pub fn apply(self) -> Option<Value> {
        let previous = self.previous.as_ref();
        let Some(minutes) = self
            .minutes
            .or_else(|| previous.and_then(|b| b["minutes"].as_u64()))
        else {
            return previous.is_none().then_some(Value::Null);
        };
        let id = format!("{}-week-{}", self.project, self.week);
        if minutes > 9_007_199_254_740_991 / 60_000 || previous.is_some_and(|b| b["id"] != id) {
            return None;
        }
        let (created, device) = match previous {
            Some(b) => (b["createdAt"].as_str()?, b["createdOnDeviceId"].as_str()?),
            None => (self.at.as_str(), self.device.as_str()),
        };
        Some(
            json!({"schemaVersion":1,"id":id,"projectId":self.project,"weekStart":self.week,
        "minutes":minutes,"createdAt":created,"createdOnDeviceId":device,
        "updatedAt":self.at,"deletedAt":if self.minutes.is_none(){json!(self.at)}else{Value::Null}}),
        )
    }
}
