//! Calendar recurrence works on civil dates, never elapsed 24-hour blocks.
//! An adapter still decides whether a local wall time exists in its zone.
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
        match self {
            Frequency::Daily => true,
            Frequency::Weekdays => date.weekday().number_from_monday() <= 5,
            Frequency::Weekly => date.weekday() == anchor.weekday(),
            Frequency::Monthly => date.day() == anchor.day(),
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
