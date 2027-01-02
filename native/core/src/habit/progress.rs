//! Resolve complete civil weeks. Hosts join records to local dates, retaining
//! the original notes, identifiers and extension fields in their own index.
use super::civil;
use crate::goals;
use chrono::{Datelike, Days, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Deserialize)]
pub struct Limit {
    target: f64,
    bound: Option<String>,
    upper: Option<f64>,
}
impl Limit {
    pub fn level(&self, value: f64) -> &'static str {
        let maximum = self.bound.as_deref() == Some("max");
        let upper = if maximum {
            self.target
        } else {
            self.upper.unwrap_or(f64::INFINITY)
        };
        match goals::level(value, self.target, upper, maximum) {
            -1 => "below",
            0 => "within",
            _ => "over",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    effective_from: String,
    period: String,
    weekdays: Vec<u8>,
    days_per_week: Option<u8>,
    #[serde(flatten)]
    limit: Limit,
}

#[derive(Deserialize)]
pub struct Observation {
    pub manual: f64,
    pub recorded: f64,
    pub skipped: bool,
    pub paused: bool,
    pub goal: Option<Target>,
}

#[derive(Serialize)]
pub struct Day {
    pub amount: f64,
    pub due: bool,
    pub complete: bool,
    pub state: &'static str,
}
impl Observation {
    pub fn resolve(&self, weekday: u8) -> Day {
        let amount = self.manual + self.recorded;
        let due = !self.paused
            && self
                .goal
                .as_ref()
                .is_some_and(|g| g.weekdays.contains(&weekday));
        let complete = !self.skipped
            && self
                .goal
                .as_ref()
                .is_some_and(|g| g.limit.level(amount) == "within");
        let state = if self.skipped {
            "skipped"
        } else if !due {
            "rest"
        } else if complete {
            "complete"
        } else if amount > 0. {
            "partial"
        } else {
            "empty"
        };
        Day {
            amount,
            due,
            complete,
            state,
        }
    }
}
#[derive(Serialize)]
pub struct Period {
    pub from: String,
    pub to: String,
    value: f64,
    target: f64,
    days: usize,
    eligible: usize,
    pub complete: bool,
}
#[derive(Serialize)]
pub struct Outcome {
    pub day: Day,
    pub period: Period,
    level: &'static str,
}
fn period(
    week: &[Observation],
    days: &[Day],
    dates: &[String],
    i: usize,
) -> (Period, &'static str) {
    let Some(g) = &week[i].goal else {
        return (
            Period {
                from: dates[i].clone(),
                to: dates[i].clone(),
                value: 0.,
                target: 1.,
                days: 0,
                eligible: 0,
                complete: false,
            },
            "below",
        );
    };
    let (a, b) = if g.period == "week" { (0, 6) } else { (i, i) };
    let (mut total, mut count, mut eligible) = (0., 0, 0);
    for j in a..=b {
        if !week[j]
            .goal
            .as_ref()
            .is_some_and(|v| v.effective_from == g.effective_from)
        {
            continue;
        }
        total += days[j].amount;
        if days[j].due {
            eligible += 1;
            count += usize::from(days[j].complete);
        }
    }
    let (target, value, level) = if let Some(n) = g.days_per_week {
        (
            f64::from(n),
            count as f64,
            if count >= usize::from(n) {
                "within"
            } else {
                "below"
            },
        )
    } else {
        (g.limit.target, total, g.limit.level(total))
    };
    let complete = eligible > 0
        && if a == b {
            days[i].complete
        } else {
            level == "within"
        };
    (
        Period {
            from: dates[a].clone(),
            to: dates[b].clone(),
            value,
            target,
            days: count,
            eligible,
            complete,
        },
        level,
    )
}

#[derive(Deserialize)]
pub struct Range {
    pub from: String,
    pub to: String,
    pub today: String,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    total: f64,
    completed_days: usize,
    skipped_days: usize,
    unrecorded_days: usize,
    periods: usize,
    completed: usize,
    rate: Option<f64>,
    streak: usize,
    longest: usize,
}
fn summarize(rows: &[Outcome], dates: &[String], range: &Range) -> Stats {
    let mut s = Stats::default();
    let mut periods = BTreeMap::new();
    for (row, date) in rows.iter().zip(dates) {
        if date < &range.from || date > &range.to || date > &range.today {
            continue;
        }
        let d = &row.day;
        s.total += d.amount;
        if d.due {
            s.completed_days += usize::from(d.complete);
            s.skipped_days += usize::from(d.state == "skipped");
            s.unrecorded_days += usize::from(d.state == "empty" && date < &range.today);
        }
        let p = &row.period;
        if p.eligible > 0 && p.from >= range.from && p.to <= range.to && p.to < range.today {
            periods.insert(&p.from, p.complete);
        }
    }
    s.periods = periods.len();
    for passed in periods.values() {
        if *passed {
            s.streak += 1;
            s.completed += 1;
            s.longest = s.longest.max(s.streak);
        } else {
            s.streak = 0;
        }
    }
    s.rate = (s.periods > 0).then(|| s.completed as f64 / s.periods as f64);
    s
}

#[derive(Deserialize)]
pub struct Series {
    pub monday: String,
    pub days: Vec<Observation>,
    pub range: Option<Range>,
}

#[derive(Serialize)]
pub struct Review {
    pub rows: Vec<Outcome>,
    pub stats: Option<Stats>,
}
fn labels(start: NaiveDate, len: usize) -> Option<Vec<String>> {
    (0..len)
        .map(|i| Some(start.checked_add_days(Days::new(i as u64))?.to_string()))
        .collect()
}
impl Series {
    pub fn analyze(self) -> Option<Review> {
        let first = civil(&self.monday)?;
        let len = self.days.len();
        if first.weekday().num_days_from_monday() != 0
            || len == 0
            || !len.is_multiple_of(7)
            || len > 399
        {
            return None;
        }
        let dates = labels(first, len)?;
        let mut rows = Vec::with_capacity(len);
        for (week, names) in self
            .days
            .as_chunks::<7>()
            .0
            .iter()
            .zip(dates.as_chunks::<7>().0)
        {
            let days: Vec<_> = week
                .iter()
                .enumerate()
                .map(|(i, x)| x.resolve(i as u8 + 1))
                .collect();
            let periods: Vec<_> = (0..7).map(|i| period(week, &days, names, i)).collect();
            rows.extend(
                days.into_iter()
                    .zip(periods)
                    .map(|(day, (period, level))| Outcome { day, period, level }),
            );
        }
        let stats = self.range.as_ref().map(|r| summarize(&rows, &dates, r));
        Some(Review { rows, stats })
    }
}
pub fn batch(series: Vec<Series>) -> Option<Vec<Review>> {
    if series.iter().map(|s| s.days.len()).sum::<usize>() > 1024 {
        return None;
    }
    series.into_iter().map(Series::analyze).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn sample() -> Series {
        let target = json!({"effectiveFrom":"2024-01-01","weekdays":[1,2,3,4,5],"period":"week","target":2,"daysPerWeek":2});
        serde_json::from_value(json!({"monday":"2024-01-01","days":(0..14).map(|i|json!({
            "goal":target,"manual":1,"recorded":1,"paused":i==1,"skipped":i==2
        })).collect::<Vec<_>>(),"range":{"from":"2024-01-01","to":"2024-01-14","today":"2024-01-14"}})).unwrap()
    }
    #[test]
    fn distinct_dates_and_closed_streaks() {
        let report = sample().analyze().unwrap();
        assert_eq!(report.rows[0].period.days, 3);
        assert_eq!(report.rows[1].day.state, "rest");
        assert_eq!(report.rows[2].day.state, "skipped");
        assert_eq!(report.rows[0].period.eligible, 4);
        let stats = report.stats.unwrap();
        assert_eq!(
            (
                stats.completed_days,
                stats.skipped_days,
                stats.periods,
                stats.streak
            ),
            (8, 1, 1, 1)
        );
    }
    #[test]
    fn revisions_and_page_alignment() {
        let mut input = sample();
        input.days[0].goal.as_mut().unwrap().effective_from = "2023-12-30".into();
        let r = input.analyze().unwrap();
        assert!(!r.rows[0].period.complete);
        assert!(r.rows[1].period.complete);
        let mut partial = sample();
        partial.days.pop();
        assert!(partial.analyze().is_none());
        let mut shifted = sample();
        shifted.monday = "2024-01-02".into();
        assert!(shifted.analyze().is_none());
        assert!(batch((0..74).map(|_| sample()).collect()).is_none());
    }
}
