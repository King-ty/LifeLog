//! Choose a change before touching either the series or its exceptions.
//! Dates are civil days so a clock change cannot shift the cut by one day.
use super::Frequency;
use crate::calendar::unpack;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct Change {
    pub frequency: Frequency,
    pub scope: String,
    pub action: String,
    pub first: u32,
    pub cut: u32,
    pub start: u32,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Decision {
    Cancel,
    Restore,
    Shorten,
    Reject,
    Split { days: i64 },
    Revise { days: i64 },
}

impl Change {
    pub fn apply(self) -> Option<Decision> {
        use Decision::*;
        let first = unpack(self.first)?;
        let cut = unpack(self.cut)?;
        let days = (unpack(self.start)? - cut).num_days();
        Some(match (self.scope.as_str(), self.action.as_str()) {
            ("all", "delete") => Cancel,
            ("all", "restore") => Restore,
            ("future", "delete") => {
                // Every supported frequency includes the anchor or its
                // first workday within the first seven days.
                let earlier = first
                    .iter_days()
                    .take(7)
                    .take_while(|day| *day < cut)
                    .any(|day| self.frequency.matches(first, day));
                if earlier {
                    Shorten
                } else {
                    Cancel
                }
            }
            ("future", "edit") => Split { days },
            ("all", "edit") => Revise { days },
            _ => Reject,
        })
    }
}

/// Validate the host's civil anchor and absolute duration without sending
/// a schedule's description, linked entries or stored exceptions.
#[derive(Deserialize)]
pub struct Template {
    pub slot: bool,
    pub first: u32,
    pub until: Option<u32>,
    pub duration: Option<i64>,
}

impl Template {
    pub fn check(&self) -> &'static str {
        if self.slot {
            "slot"
        } else if unpack(self.first).is_none()
            || self
                .until
                .is_some_and(|last| unpack(last).is_none() || last < self.first)
        {
            "date"
        } else if self
            .duration
            .is_some_and(|ms| !(1..=366 * 86_400_000).contains(&ms))
        {
            "span"
        } else {
            "ok"
        }
    }
}
