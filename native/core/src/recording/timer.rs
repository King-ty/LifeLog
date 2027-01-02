//! One projected timer transaction. The caller resolves references and reads
//! only the target and replay status from its versioned snapshot. No write is
//! exposed until the successor and the optional undo record are both valid.
use super::{Action, ShortChoice, Transition};
use crate::{calendar::parse_instant, day::valid_id, entry};
use chrono::{DateTime, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub action: Action,
    pub id: String,
    pub workspace_id: String,
    pub device_id: String,
    pub at: String,
    pub saved_at: String,
    pub time_zone: String,
    pub target_id: Option<String>,
    pub target: Option<Value>,
    pub fields: Option<Value>,
    pub expected_start: Option<String>,
    pub short_choice: Option<ShortChoice>,
    #[serde(default)]
    pub replay: bool,
    #[serde(default)]
    pub expected_idle: bool,
    #[serde(default)]
    pub running: bool,
    #[serde(default)]
    pub conflict: bool,
}

#[derive(Debug, Serialize)]
pub struct Change {
    pub id: String,
    pub changed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stopped: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub undo: Option<Value>,
}

impl Command {
    fn decision(&self, at: i64) -> &'static str {
        let target = self.target.as_ref();
        let start = target.and_then(|r| r["startedAt"].as_str());
        let elapsed = start
            .and_then(|s| parse_instant(s.as_bytes()))
            .and_then(|ms| at.checked_sub(ms));
        Transition {
            action: self.action,
            replay: self.replay,
            expected_idle: self.expected_idle,
            running: self.running,
            has_target: self.target_id.is_some(),
            conflict: self.conflict,
            present: target.is_some_and(|r| r["deletedAt"].is_null()),
            finished: target.is_some_and(|r| !r["endedAt"].is_null()),
            start_changed: self
                .expected_start
                .as_deref()
                .is_some_and(|s| Some(s) != start),
            elapsed: elapsed.map(|v| v as f64),
            short_choice: self.short_choice,
        }
        .plan()
    }

    pub fn apply(self) -> Result<Change, &'static str> {
        if !valid_id(&self.id) || self.workspace_id.is_empty() || self.time_zone.is_empty() {
            return Err("invalid");
        }
        let at = parse_instant(self.at.as_bytes()).ok_or("invalid")?;
        let effect = self.decision(at);
        let id = if self.action == Action::Stop {
            self.target_id.as_ref().ok_or("timer.stale")?.clone()
        } else {
            self.id.clone()
        };
        // The receipt for an existing successor wins even if its predecessor
        // has subsequently changed or disappeared.
        if effect == "replay" && self.action != Action::Stop {
            return Ok(Change::replayed(id));
        }
        if let Some(before) = &self.target {
            if self.action == Action::Start
                || before["id"].as_str() != self.target_id.as_deref()
                || (self.action == Action::Switch && before["id"] == self.id)
            {
                return Err("timer.stale");
            }
        }
        let stopped = match effect {
            "create" => None,
            "replay" => return Ok(Change::replayed(id)),
            "finish" | "discard" => {
                let instant = DateTime::from_timestamp_millis(at)
                    .ok_or("invalid")?
                    .to_rfc3339_opts(SecondsFormat::Millis, true);
                let end = if effect == "finish" {
                    &instant
                } else {
                    &self.at
                };
                Some(
                    entry::apply_stop(
                        self.target.as_ref().ok_or("missing")?,
                        end,
                        &self.id,
                        &self.time_zone,
                        &self.saved_at,
                        effect,
                    )
                    .ok_or("invalid")?,
                )
            }
            error => return Err(error),
        };
        let mut created = if self.action == Action::Stop {
            if self.fields.is_some() {
                return Err("invalid");
            }
            None
        } else {
            let mut fields = self.fields.filter(Value::is_object).ok_or("invalid")?;
            if !fields["endedAt"].is_null() {
                return Err("invalid");
            }
            fields["startedAt"] = json!(self.at);
            fields["endedAt"] = Value::Null;
            fields["timeZone"] = json!(self.time_zone);
            if fields.get("source").is_none() {
                fields["source"] = json!("timer");
            }
            let mut row = entry::create(&fields, &self.id, &self.device_id, &self.saved_at)
                .ok_or("invalid")?;
            if let Some(ext) = fields.get("extensions") {
                if !ext.is_object() {
                    return Err("invalid");
                }
                row["extensions"] = ext.clone();
            }
            Some(row)
        };
        let undo = match (&mut created, &self.target, &stopped) {
            (Some(new), Some(before), Some(after)) => {
                Some(entry::switched(new, before, after, &self.workspace_id))
            }
            _ => None,
        };
        Ok(Change {
            id,
            changed: true,
            stopped,
            created,
            undo,
        })
    }
}

impl Change {
    fn replayed(id: String) -> Self {
        Self {
            id,
            changed: false,
            stopped: None,
            created: None,
            undo: None,
        }
    }
}
