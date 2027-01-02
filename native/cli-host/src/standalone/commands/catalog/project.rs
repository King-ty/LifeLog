use super::*;
use lifelog_core::goals::Budget;

fn set_budget(c: &Input<'_>, v: &mut View, row: &Value) -> Option<Value> {
    if !row["deletedAt"].is_null() {
        return None;
    }
    let start = week(date(c.a.get("week")?)?)?.to_string();
    let id = format!("{}-week-{}", row["id"].as_str()?, start);
    let previous = v.files.get(&format!("project-budgets/{id}.json"));
    let minutes = optional_number(c.a.get("minutes")?)?;
    let plan: Budget = serde_json::from_value(json!({"project":row["id"],"week":start,
        "minutes":minutes,"previous":previous.map(|b|&b["minutes"])}))
    .ok()?;
    let decision = plan.plan();
    if decision.is_null() {
        return Some(Value::Null);
    }
    let amount = if minutes.is_null() {
        previous?["minutes"].clone()
    } else {
        minutes
    };
    let record = json!({"schemaVersion":1,"id":decision["id"],"projectId":row["id"],"weekStart":start,
        "minutes":amount,"createdAt":previous.map(|b|b["createdAt"].clone()).unwrap_or_else(||json!(c.at)),
        "createdOnDeviceId":previous.map(|b|&b["createdOnDeviceId"]).unwrap_or(&v.meta["deviceId"]),
        "updatedAt":c.at,"deletedAt":if decision["deleted"]==true{json!(c.at)}else{Value::Null}});
    subjects::put(v, "projectBudgets", record)
}
pub(super) fn write(c: &Input<'_>, v: &mut View) -> Option<Value> {
    let arg = c.arg?;
    let mut row = if c.op == "add" {
        json!({"name":arg})
    } else {
        entry::by_prefix(v, "projects/", arg)?.clone()
    };
    match c.op {
        "add" | "edit" => {
            c.strings(&mut row, &["name", "notes", "color"]);
            for (flag, prop) in [
                ("budget", "totalBudgetMinutes"),
                ("weekly-budget", "defaultWeeklyBudgetMinutes"),
            ] {
                if c.a.has(flag) {
                    row[prop] =
                        c.a.get(flag)
                            .and_then(optional_number)
                            .or_else(|| c.reject("badProject"))?;
                }
            }
            if c.op == "add" {
                return subjects::new(v, "projects", row, &entry::uid(), &c.at);
            }
        }
        "budget" if c.a.has("minutes") && c.a.has("week") => {
            return set_budget(c, v, &row).or_else(|| c.reject("badBudget"))
        }
        "budget" => return c.reject("budgetUse"),
        "done" | "archive" | "delete" | "restore" | "reopen" | "unarchive" => {
            let key = match c.op {
                "done" | "reopen" => "completedAt",
                "archive" | "unarchive" => "archivedAt",
                _ => "deletedAt",
            };
            row[key] = if matches!(c.op, "done" | "archive" | "delete") {
                json!(c.at)
            } else {
                Value::Null
            };
        }
        _ => return None,
    }
    finish(v, "projects", row, &c.at).or_else(|| c.reject("badProject"))
}
