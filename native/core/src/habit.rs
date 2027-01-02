//! Civil-day habit changes. A revision cannot change the meaning of a
//! previous period. Clients supply the observation date in their selected zone.
pub mod alerts;
pub mod progress;
use chrono::{Datelike, Days, NaiveDate};
use serde::Deserialize;
use serde_json::{json, Value};

fn civil(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()
}

#[derive(Deserialize)]
pub struct Goal {
    pub start: String,
    pub today: String,
    pub goals: Vec<Value>,
    pub next: Value,
}
impl Goal {
    pub fn apply(mut self) -> Option<Vec<Value>> {
        let mut last = self.goals.last()?.clone();
        last.as_object_mut()?.remove("effectiveFrom");
        if self.next == last {
            return Some(self.goals);
        }
        let today = civil(&self.today)?;
        let start = civil(&self.start)?;
        let effective = if today < start {
            start
        } else {
            let current = self.goals.iter().rev().find(|g| {
                g["effectiveFrom"]
                    .as_str()
                    .is_some_and(|d| d <= self.today.as_str())
            })?;
            let days = if current["period"] == "week" {
                7 - today.weekday().num_days_from_monday()
            } else {
                1
            };
            today.checked_add_days(Days::new(days.into()))?
        }
        .to_string();
        self.next
            .as_object_mut()?
            .insert("effectiveFrom".into(), json!(effective));
        self.goals.retain(|g| {
            g["effectiveFrom"]
                .as_str()
                .is_some_and(|d| d < effective.as_str())
        });
        self.goals.push(self.next);
        Some(self.goals)
    }
}

#[derive(Deserialize)]
pub struct Pause {
    pub day: String,
    pub pauses: Vec<Value>,
    pub enabled: bool,
}
impl Pause {
    pub fn apply(mut self) -> Option<Vec<Value>> {
        let day = civil(&self.day)?;
        let current = self.pauses.iter().position(|p| p["to"].is_null());
        match (self.enabled, current) {
            (true, None) => self.pauses.push(json!({"from":self.day,"to":null})),
            (false, Some(i)) if day <= civil(self.pauses[i]["from"].as_str()?)? => {
                self.pauses.remove(i);
            }
            (false, Some(i)) => self.pauses[i]["to"] = json!(day.pred_opt()?.to_string()),
            _ => {}
        }
        Some(self.pauses)
    }
}
