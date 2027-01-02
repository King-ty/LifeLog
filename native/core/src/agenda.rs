//! Calendar recurrence works on civil dates, never elapsed 24-hour blocks.
//! An adapter still decides whether a local wall time exists in its zone.
pub mod plan;
pub mod series;
pub mod task;
use crate::calendar::{pack, unpack};
use chrono::{Datelike, NaiveDate};
use serde::Deserialize;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Frequency {
    Daily,
    Weekdays,
    Weekly,
    Monthly,
}

impl Frequency {
    fn matches(self, anchor: NaiveDate, date: NaiveDate) -> bool {
        self.includes(
            date.weekday().number_from_monday(),
            date.weekday() == anchor.weekday(),
            date.day() == anchor.day(),
        )
    }

    fn includes(self, weekday: u32, same_weekday: bool, same_day: bool) -> bool {
        match self {
            Frequency::Daily => true,
            Frequency::Weekdays => weekday <= 5,
            Frequency::Weekly => same_weekday,
            Frequency::Monthly => same_day,
        }
    }
}

#[derive(Deserialize)]
pub struct Recurrence {
    frequency: Frequency,
    anchor: u32,
    from: u32,
    to: u32,
}
impl Recurrence {
    pub fn dates(&self) -> Option<Vec<u32>> {
        let anchor = unpack(self.anchor)?;
        let start = unpack(self.from)?;
        let end = unpack(self.to)?;
        // Same public query bound as the agenda (3,660 days), plus the
        // longest look-back and the existing date-line margin on both ends.
        if (end - start).num_days() > 2 * 3660 + 4 {
            return None;
        }
        let mut result = Vec::new();
        for date in start.iter_days().take_while(|date| *date <= end) {
            if self.frequency.matches(anchor, date) {
                result.push(pack(date));
            }
        }
        Some(result)
    }
}

pub fn weekday(date: u32) -> u32 {
    unpack(date).map_or(0, |d| d.weekday().number_from_monday())
}

pub fn matches(frequency: u32, anchor: u32, date: u32) -> bool {
    let (Some(anchor), Some(date)) = (unpack(anchor), unpack(date)) else {
        return false;
    };
    let rule = match frequency {
        0 => Frequency::Daily,
        1 => Frequency::Weekdays,
        2 => Frequency::Weekly,
        3 => Frequency::Monthly,
        _ => return false,
    };
    rule.matches(anchor, date)
}

/// Date zero represents an absent schedule or deadline.
pub fn task_visible(
    view: u32,
    deleted: bool,
    complete: bool,
    planned: u32,
    deadline: u32,
    today: u32,
) -> bool {
    if deleted {
        return view == 5;
    }
    if complete {
        return view == 4;
    }
    match view {
        0 => [planned, deadline].iter().any(|&d| d != 0 && d <= today),
        1 => planned == 0,
        2 => planned > today || deadline > today,
        3 => true,
        _ => false,
    }
}

/// Index the finite outcomes once. A host can render a calendar or a task
/// list synchronously without sending each date or task over IPC.
pub fn decisions() -> serde_json::Value {
    let mut recurrence = serde_json::Map::new();
    for (key, f) in [
        ("daily", Frequency::Daily),
        ("weekdays", Frequency::Weekdays),
        ("weekly", Frequency::Weekly),
        ("monthly", Frequency::Monthly),
    ] {
        let mut rows = Vec::with_capacity(28);
        for day in 1..=7 {
            for same_week in [false, true] {
                for same_day in [false, true] {
                    rows.push(f.includes(day, same_week, same_day));
                }
            }
        }
        recurrence.insert(key.into(), serde_json::json!(rows));
    }
    // Four ordered input states: absent, past, present, future. The test
    // clock values are representatives, never workspace dates.
    let mut tasks = serde_json::Map::new();
    for (view, key) in ["today", "inbox", "upcoming", "all", "completed", "deleted"]
        .into_iter()
        .enumerate()
    {
        let mut rows = Vec::with_capacity(64);
        for deleted in [false, true] {
            for complete in [false, true] {
                for planned in 0..4 {
                    for deadline in 0..4 {
                        rows.push(task_visible(
                            view as u32,
                            deleted,
                            complete,
                            planned,
                            deadline,
                            2,
                        ));
                    }
                }
            }
        }
        tasks.insert(key.into(), serde_json::json!(rows));
    }
    serde_json::json!({"recurrence":recurrence,"tasks":tasks})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn monthly_skips_nonexistent_days_and_keeps_the_anchor() {
        let series = Recurrence {
            frequency: Frequency::Monthly,
            anchor: 20240131,
            from: 20240131,
            to: 20240531,
        };
        assert_eq!(series.dates().unwrap(), [20240131, 20240331, 20240531]);
        let leap = Recurrence {
            anchor: 20240129,
            ..series
        };
        assert_eq!(leap.dates().unwrap()[0], 20240229);
    }
    #[test]
    fn weekday_and_task_views() {
        assert_eq!(weekday(20240229), 4);
        assert_eq!(weekday(20240230), 0);
        assert!(!matches(1, 20240229, 20240303));
        assert!(matches(2, 20240229, 20240307));
        assert!(task_visible(0, false, false, 0, 20240101, 20240201));
        assert!(task_visible(1, false, false, 0, 20240401, 20240201));
        assert!(task_visible(2, false, false, 0, 20240401, 20240201));
        assert!(!task_visible(4, true, true, 0, 0, 20240101));
        assert!(task_visible(5, true, true, 0, 0, 20240101));
    }
}
