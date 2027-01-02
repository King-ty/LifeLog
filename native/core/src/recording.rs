//! Recording decisions never inspect the history or perform a write. The
//! caller supplies the observed target and persists the result under its lock.
pub mod timer;

use crate::calendar::MINUTE;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(i32)]
pub enum Stop {
    Reversed = -1,
    Empty,
    Short,
    Complete,
}

pub fn stop(elapsed: f64) -> Stop {
    if !elapsed.is_finite() || elapsed < 0. {
        Stop::Reversed
    } else if elapsed == 0. {
        Stop::Empty
    } else if elapsed < MINUTE {
        Stop::Short
    } else {
        Stop::Complete
    }
}

/// Classify exceptions to the fast day counter. The end is exclusive. An
/// unbounded interval uses +infinity, never a wall-clock "now" placeholder.
pub fn index_kind(start: f64, end: f64, deleted: bool) -> u32 {
    let day = 86_400_000.;
    if end == f64::INFINITY {
        if deleted {
            1
        } else {
            2
        }
    } else if (start / day).floor() != ((end - 1.) / day).floor() {
        1
    } else {
        0
    }
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Start,
    Stop,
    Switch,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ShortChoice {
    Discard,
    Keep,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transition {
    action: Action,
    replay: bool,
    expected_idle: bool,
    running: bool,
    has_target: bool,
    conflict: bool,
    present: bool,
    finished: bool,
    start_changed: bool,
    elapsed: Option<f64>,
    short_choice: Option<ShortChoice>,
}

impl Transition {
    /// Ordering matters. A retried switch whose successor already exists
    /// must return its original receipt, even if the source has since changed.
    pub fn plan(&self) -> &'static str {
        if self.action != Action::Stop && self.replay {
            return "replay";
        }
        if self.action == Action::Start {
            return if self.expected_idle && self.running {
                "timer.stale"
            } else {
                "create"
            };
        }
        if !self.has_target {
            return if self.action == Action::Switch {
                "noTarget"
            } else {
                "timer.stale"
            };
        }
        if self.conflict {
            return "conflict";
        }
        if !self.present {
            return "missing";
        }
        if self.action == Action::Stop && self.finished {
            return "replay";
        }
        if self.finished || self.start_changed {
            return "timer.stale";
        }
        match stop(self.elapsed.unwrap_or(f64::NAN)) {
            Stop::Reversed => "timer.reversed",
            Stop::Complete => "finish",
            span => match self.short_choice {
                None => "timer.short",
                Some(ShortChoice::Discard) => "discard",
                Some(ShortChoice::Keep) if span == Stop::Short => "finish",
                Some(ShortChoice::Keep) => "timer.reversed",
            },
        }
    }
}

/// Absence inherits the plan or task. An explicit null clears a link.
/// Only the projected identifiers are passed, never arbitrary extensions.
pub fn links(selection: &Value) -> Value {
    let project = selection
        .get("projectId")
        .or_else(|| selection.get("planProject"))
        .or_else(|| selection.get("taskProject"));
    let mut result = json!({"projectId": project});
    if let Some(habit) = selection.get("habitId").or_else(|| {
        selection
            .get("planHabit")
            .filter(|id| id.is_string() && selection["duration"] == true)
    }) {
        result["habitId"] = habit.clone();
    }
    result
}

/// Only receipts from explicit stops on the same original timer are
/// comparable. The calling adapter checks the identity of each receipt.
pub fn choose_stop(delta: f64, left_first: bool) -> i32 {
    if !delta.is_finite() || delta.abs() > MINUTE {
        0
    } else if delta < 0. || (delta == 0. && left_first) {
        -1
    } else {
        1
    }
}

/// A positive mask selects day counters. -1 selects the complete month and
/// zero skips it. Preserve the existing 31-slot index for short months.
pub fn month_window(month: u32, first: u32, last: u32) -> i32 {
    if month < first / 100 || month > last / 100 || first > last {
        return 0;
    }
    let begin = if first / 100 == month { first % 100 } else { 1 };
    let end = if last / 100 == month { last % 100 } else { 31 };
    if begin == 1 && end == 31 {
        return -1;
    }
    if begin == 0 || end > 31 || end < begin {
        return 0;
    }
    (((1u32 << end) - 1) & !((1u32 << (begin - 1)) - 1)) as i32
}

pub fn overlaps(start: f64, end: f64, active: bool, from: f64, until: f64) -> bool {
    let terminal = if !active && end == f64::INFINITY {
        start + 1.
    } else {
        end
    };
    start < until && terminal > from
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn time_boundaries() {
        assert_eq!(month_window(202401, 20240131, 20240201), 1 << 30);
        assert_eq!(month_window(202402, 20240131, 20240301), -1);
        assert_eq!(month_window(202403, 20240131, 20240301), 1);
        assert_eq!(month_window(202404, 20240131, 20240301), 0);
        assert!(!overlaps(-1., 0., false, 0., 1.));
        assert!(overlaps(-1., f64::INFINITY, true, 0., 1.));
        assert!(!overlaps(-1., f64::INFINITY, false, 0., 1.));
        for (elapsed, expected) in [
            (f64::NAN, Stop::Reversed),
            (-1., Stop::Reversed),
            (0., Stop::Empty),
            (59_999., Stop::Short),
            (60_000., Stop::Complete),
        ] {
            assert_eq!(stop(elapsed), expected);
        }
        assert_eq!(index_kind(-1., 0., false), 0);
        assert_eq!(index_kind(-1., 1., false), 1);
        assert_eq!(index_kind(0., f64::INFINITY, false), 2);
        assert_eq!(index_kind(0., f64::INFINITY, true), 1);
        assert_eq!(choose_stop(-60_000., false), -1);
        assert_eq!(choose_stop(60_001., false), 0);
        assert_eq!(choose_stop(0., true), -1);
        assert_eq!(choose_stop(0., false), 1);
    }

    #[test]
    fn replay_and_short_decisions() {
        let mut t = Transition {
            action: Action::Switch,
            replay: true,
            expected_idle: false,
            running: true,
            has_target: true,
            conflict: true,
            present: true,
            finished: false,
            start_changed: false,
            elapsed: Some(0.),
            short_choice: None,
        };
        assert_eq!(t.plan(), "replay");
        t.replay = false;
        assert_eq!(t.plan(), "conflict");
        t.conflict = false;
        assert_eq!(t.plan(), "timer.short");
        t.short_choice = Some(ShortChoice::Keep);
        assert_eq!(t.plan(), "timer.reversed");
        t.short_choice = Some(ShortChoice::Discard);
        assert_eq!(t.plan(), "discard");
        t.elapsed = Some(60_000.);
        assert_eq!(t.plan(), "finish");
    }

    #[test]
    fn cleared_and_inherited_links_are_distinct() {
        assert_eq!(
            links(&json!({"projectId":null, "planProject":"p", "taskProject":"t","habitId":null})),
            json!({"projectId":null,"habitId":null})
        );
        assert_eq!(
            links(&json!({"planProject":null,"taskProject":"t","planHabit":"h","duration":false})),
            json!({"projectId":null})
        );
        assert_eq!(
            links(&json!({"taskProject":"t","planHabit":"h","duration":true})),
            json!({"projectId":"t","habitId":"h"})
        );
    }
}
