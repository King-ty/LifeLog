//! Bounded, synchronous messages for operations that run once per action.
//! Large collections stay on the caller's side of the boundary.
use crate::recording::{self, Transition};
use serde::Deserialize;
use serde_json::{json, Value};

pub const MAX_BYTES: usize = 1024 * 1024;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
enum Rule {
    Identify,
    ReplicaPolicy,
    AgendaPolicy,
    ClockPolicy,
    CatalogCreate(crate::catalog::Create),
    CatalogEdit(crate::catalog::Edit),
    TaskCompletion(crate::agenda::task::Completion),
    SeriesChange(crate::agenda::series::Change),
    SeriesTemplate(crate::agenda::series::Template),
    PlanSlot {
        task: Value,
        schedule: Value,
        day: String,
    },
    BudgetEdit(crate::catalog::BudgetEdit),
    ArchiveBatch {
        rows: u32,
        used: u32,
        sizes: Vec<u32>,
    },
    Window {
        size: u32,
        rows: u32,
        elapsed: Option<f64>,
    },
    EntryWrite {
        command: crate::entry::Write,
    },
    Timer {
        command: Box<recording::timer::Command>,
    },
    Transition(Transition),
    Transfer(crate::replica::Transfer),
    Publication(crate::replica::Publication),
    MergeFields(crate::replica::Fields),
    Coverage(crate::coverage::Page),
    Breakdown(crate::analytics::Breakdown),
    Effort(crate::analytics::Effort),
    ProjectReview(crate::project::Review),
    Recurrence(crate::agenda::Recurrence),
    HabitProgress {
        series: Vec<crate::habit::progress::Series>,
    },
    GoalLevel {
        limit: crate::habit::progress::Limit,
        value: f64,
    },
    HabitLog(crate::goals::WriteLog),
    HabitGoal(crate::habit::Goal),
    GoalAlerts {
        points: Vec<crate::habit::alerts::Point>,
        cursor: Option<crate::habit::alerts::Cursor>,
        bound: String,
        target: f64,
        upper: Option<f64>,
    },
    HabitPause(crate::habit::Pause),
    HabitTotal(crate::goals::Total),
    Arrange(crate::organize::Arrange),
    UndoEntries(crate::organize::Undo),
    BulkEdit {
        rows: Vec<Value>,
        patch: Value,
        selected: Vec<String>,
        at: String,
    },
    ReplaceEntries {
        rows: Vec<Value>,
        cut: Option<(String, String)>,
        device: String,
        at: String,
        operation: String,
        outputs: Vec<String>,
    },
    Tags {
        mode: String,
        current: Vec<String>,
        selected: Vec<String>,
    },
    Links {
        selection: Value,
    },
}

pub fn evaluate(message: &[u8]) -> Option<Value> {
    if message.len() > MAX_BYTES {
        return None;
    }
    Some(match serde_json::from_slice(message).ok()? {
        Rule::GoalAlerts {
            points,
            cursor,
            bound,
            target,
            upper,
        } => json!(cursor
            .unwrap_or_default()
            .advance(&points, &bound, target, upper)?),
        Rule::CatalogCreate(c) => json!(c.apply()?),
        Rule::CatalogEdit(c) => c.apply()?,
        Rule::TaskCompletion(c) => c.apply()?,
        Rule::SeriesChange(s) => json!(s.apply()?),
        Rule::SeriesTemplate(t) => json!(t.check()),
        Rule::PlanSlot {
            task,
            schedule,
            day,
        } => crate::agenda::plan::slot(&task, &schedule, &day)?,
        Rule::BudgetEdit(b) => b.apply()?,
        Rule::ArchiveBatch { rows, used, sizes } => {
            json!(crate::replica::page_breaks(rows, used, &sizes))
        }
        Rule::Window {
            size,
            rows,
            elapsed,
        } => json!(crate::replica::window(
            size,
            rows,
            elapsed.unwrap_or(f64::NAN)
        )),
        Rule::ClockPolicy => crate::clock_policy::decisions(),
        Rule::AgendaPolicy => crate::agenda::decisions(),
        Rule::ReplicaPolicy => crate::replica::decisions(),
        Rule::Identify => json!({
            "protocol": 1,
            "target": if cfg!(target_arch = "wasm32") { "wasm" } else { "native" }
        }),
        Rule::EntryWrite { command } => command.apply()?,
        Rule::Timer { command } => match command.apply() {
            Ok(change) => serde_json::to_value(change).ok()?,
            Err(error) => json!({"error":error}),
        },
        Rule::Transition(action) => json!(action.plan()),
        Rule::Transfer(facts) => json!(facts.eligible()),
        Rule::Publication(plan) => json!(plan.stage()),
        Rule::MergeFields(values) => json!(values.resolve()),
        Rule::Coverage(page) => json!(page.summarize()?),
        Rule::Breakdown(page) => page.sum()?,
        Rule::ProjectReview(page) => json!(page.collect()?),
        Rule::Effort(page) => page.sum()?,
        Rule::Recurrence(rule) => json!(rule.dates()?),
        Rule::HabitProgress { series } => json!(crate::habit::progress::batch(series)?),
        Rule::GoalLevel { limit, value } => json!(limit.level(value)),
        Rule::HabitLog(log) => log.apply(),
        Rule::HabitPause(p) => json!(p.apply()?),
        Rule::HabitGoal(g) => json!(g.apply()?),
        Rule::HabitTotal(total) => total.plan(),
        Rule::Arrange(plan) => plan.preview(),
        Rule::UndoEntries(plan) => json!(plan.sources()),
        Rule::BulkEdit {
            rows,
            patch,
            selected,
            at,
        } => json!(crate::organize::bulk(&rows, &patch, &selected, &at)),
        Rule::ReplaceEntries {
            rows,
            cut,
            device,
            at,
            operation,
            outputs,
        } => {
            if rows.iter().any(|v| !v.is_object()) {
                return None;
            }
            json!(crate::organize::replace(
                &rows,
                cut.as_ref()
                    .map(|(time, zone)| (time.as_str(), zone.as_str())),
                &device,
                &at,
                &operation,
                &outputs
            ))
        }
        Rule::Tags {
            mode,
            current,
            selected,
        } => crate::organize::tags(&mode, current, selected)?,
        Rule::Links { selection } => recording::links(&selection),
    })
}

pub fn exchange(message: &str) -> Option<String> {
    evaluate(message.as_bytes()).map(|v| v.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn application_protocol_reports_the_linked_target() {
        assert_eq!(
            evaluate(br#"{"op":"identify"}"#),
            Some(json!({"protocol":1,"target":"native"}))
        );
        assert!(exchange(r#"{"op":"commit","data":"unknown"}"#).is_none());
    }

    #[test]
    fn reject_unknown_or_partial_requests() {
        assert_eq!(evaluate(br#"{"op":"transition"}"#), None);
        assert_eq!(evaluate(br#"{"op":"commit"}"#), None);
        assert_eq!(evaluate(&vec![0; MAX_BYTES + 1]), None);
        assert_eq!(
            evaluate(br#"{"op":"links","selection":{}}"#),
            Some(json!({"projectId":null}))
        );
    }
}
