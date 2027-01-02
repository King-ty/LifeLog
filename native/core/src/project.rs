//! Project progress is calculated from positions, instants and local civil
//! dates. Names, descriptions and unrelated links remain in the transaction.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Deserialize)]
pub struct Period {
    pub start: i64,
    pub end: i64,
    pub from: String,
    pub to: String,
    pub cutoff: i64,
    pub today: String,
    pub weekly: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Item {
    Budget {
        locked: bool,
        conflict: bool,
        total: Option<i64>,
        default: Option<i64>,
        weekly: Option<i64>,
    },
    Timed(i64, i64),
    AllDay(String, String),
    Task {
        estimate: i64,
        completed: Option<i64>,
        deadline: Option<i64>,
        date: Option<String>,
    },
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Budget {
    pub total_budget_minutes: Option<i64>,
    pub weekly_budget_minutes: Option<i64>,
    pub budget_conflict: bool,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub budget: Option<Budget>,
    pub planned_ms: i64,
    pub all_day_plans: i64,
    pub task_count: i64,
    pub completed_tasks: i64,
    pub completed_in_period: i64,
    pub overdue_tasks: i64,
    pub task_estimate_ms: i64,
}

impl Progress {
    pub fn add(&mut self, period: &Period, item: Item) -> Option<()> {
        match item {
            Item::Budget {
                locked,
                conflict,
                total,
                default,
                weekly,
            } => {
                if self.budget.is_some() {
                    return None;
                }
                let conflict = locked || (period.weekly && conflict);
                self.budget = Some(Budget {
                    budget_conflict: conflict,
                    total_budget_minutes: if locked { None } else { total },
                    weekly_budget_minutes: if period.weekly && !conflict {
                        weekly.or(default)
                    } else {
                        None
                    },
                });
            }
            Item::Timed(a, b) => {
                let length = b.min(period.end).saturating_sub(a.max(period.start)).max(0);
                self.planned_ms = self.planned_ms.checked_add(length)?;
            }
            Item::AllDay(a, b) => {
                self.all_day_plans += i64::from(a <= period.to && b > period.from);
            }
            Item::Task {
                estimate,
                completed,
                deadline,
                date,
            } => {
                self.task_count += 1;
                self.task_estimate_ms = self
                    .task_estimate_ms
                    .checked_add(estimate.checked_mul(60_000)?)?;
                if let Some(at) = completed {
                    self.completed_tasks += 1;
                    self.completed_in_period += i64::from((period.start..period.end).contains(&at));
                } else if deadline
                    .map(|at| at < period.cutoff)
                    .unwrap_or_else(|| date.is_some_and(|d| d < period.today))
                {
                    self.overdue_tasks += 1;
                }
            }
        }
        Some(())
    }
}

#[derive(Deserialize)]
pub struct Review {
    period: Period,
    items: Vec<(usize, Item)>,
}
impl Review {
    pub fn collect(self) -> Option<BTreeMap<usize, Progress>> {
        if self.items.len() > 1024 {
            return None;
        }
        let mut result = BTreeMap::<usize, Progress>::new();
        for (pos, item) in self.items {
            result.entry(pos).or_default().add(&self.period, item)?;
        }
        Some(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn half_open_ranges_zero_overrides_and_deadline_precision() {
        let input = json!({"period":{"from":"2026-05-01","to":"2026-05-07","start":50,"end":120,"cutoff":99,"today":"2026-05-04","weekly":true},
            "items":[[0,{"budget":{"locked":false,"conflict":false,"total":200,"default":300,"weekly":0}}],
            [0,{"task":{"estimate":5,"completed":120}}],[0,{"task":{"estimate":2,"deadline":99,"date":"2026-05-03"}}],
            [0,{"allDay":["2026-04-09","2026-05-01"]}],[0,{"timed":[12,100]}],
            [1,{"budget":{"locked":true,"conflict":false,"total":330,"weekly":300}}]]});
        let rows = serde_json::from_value::<Review>(input)
            .unwrap()
            .collect()
            .unwrap();
        assert_eq!(
            rows[&0].budget.as_ref().unwrap().weekly_budget_minutes,
            Some(0)
        );
        assert_eq!(rows[&0].task_estimate_ms, 420000);
        assert_eq!(rows[&0].completed_in_period, 0);
        assert_eq!(rows[&0].overdue_tasks, 0);
        assert_eq!(rows[&0].all_day_plans, 0);
        assert_eq!(rows[&0].planned_ms, 50);
        assert_eq!(rows[&1].budget.as_ref().unwrap().total_budget_minutes, None);
    }
}
