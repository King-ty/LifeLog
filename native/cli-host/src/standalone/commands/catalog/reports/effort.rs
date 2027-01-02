//! Project budgets and actual time. Use the application accumulator in pages
//! small enough to avoid building a second copy of the entire date window.
use super::*;
use lifelog_core::{
    analytics::Effort,
    project::{Item, Period as Window, Progress},
};

#[derive(Default)]
struct Row<'a> {
    project: Option<&'a Value>,
    progress: Progress,
    actual: i64,
    running: i64,
    entries: i64,
    total: i64,
    active: i64,
}
impl Row<'_> {
    fn summary(&self) -> Value {
        json!({"actualMs":self.actual,"runningMs":self.running,"plannedMs":self.progress.planned_ms,
      "completedInPeriod":self.progress.completed_in_period,"overdueTasks":self.progress.overdue_tasks})
    }
    fn value(&self) -> Value {
        let p = &self.progress;
        let budget = p.budget.as_ref();
        json!({
            "project":self.project,"actualMs":self.actual,"runningMs":self.running,
            "entryCount":self.entries,"totalActualMs":self.total,"totalRunningMs":self.active,
            "plannedMs":p.planned_ms,"allDayPlans":p.all_day_plans,"taskCount":p.task_count,
            "completedTasks":p.completed_tasks,"completedInPeriod":p.completed_in_period,
            "overdueTasks":p.overdue_tasks,"taskEstimateMs":p.task_estimate_ms,
            "totalBudgetMinutes":budget.and_then(|b|b.total_budget_minutes),
            "weeklyBudgetMinutes":budget.and_then(|b|b.weekly_budget_minutes),
            "budgetConflict":budget.is_some_and(|b|b.budget_conflict)
        })
    }
    fn append(&self, file: &mut Csv, p: &Period) -> Option<()> {
        let r = self.value();
        let project = &r["project"];
        let cost = self.actual as f64 / 60000.;
        file.row(json!([
            project["id"],
            project["name"],
            p.from.to_string(),
            p.to.to_string(),
            p.label,
            cost,
            minutes(&r["plannedMs"])?,
            minutes(&r["runningMs"])?,
            r["weeklyBudgetMinutes"],
            r["weeklyBudgetMinutes"].as_f64().map(|v| v - cost),
            minutes(&r["totalActualMs"])?,
            r["totalBudgetMinutes"],
            self.progress.task_count,
            self.progress.completed_tasks,
            self.progress.completed_in_period,
            self.progress.overdue_tasks,
            self.progress.all_day_plans,
            i32::from(r["budgetConflict"] == true)
        ]))
    }
}
fn combine(p: &Period, rows: &mut [Row<'_>], page: &mut Vec<Value>) -> Option<()> {
    if page.is_empty() {
        return Some(());
    }
    let segment: Effort =
        serde_json::from_value(json!({"from":p.start,"to":p.end,"now":p.now,"rows":page})).ok()?;
    for (id, delta) in segment.sum()?.as_object()? {
        let r = rows.get_mut(id.parse::<usize>().ok()?)?;
        r.actual += delta["actualMs"].as_f64()? as i64;
        r.running += delta["runningMs"].as_f64()? as i64;
        r.total += delta["totalActualMs"].as_f64()? as i64;
        r.active += delta["totalRunningMs"].as_f64()? as i64;
        r.entries += delta["entryCount"].as_i64()?;
    }
    page.clear();
    Some(())
}
pub(super) fn run(
    c: &Input<'_>,
    v: &View,
    p: &Period,
    blocked: &Blocked<'_>,
    csv: bool,
) -> Option<Reply> {
    let weekly = week(p.from)? == p.from && shift(p.from, 6)? == p.to;
    let from = p.from.to_string();
    let to = p.to.to_string();
    let cutoff = p.now.min(p.end - 1);
    let period = Window {
        from: from.clone(),
        to: to.clone(),
        start: p.start,
        end: p.end,
        cutoff,
        today: local_day(cutoff, &p.zone)?.to_string(),
        weekly,
    };
    let mut budgets = BTreeMap::new();
    for (path, b) in &v.files {
        if path.starts_with("project-budgets/") && b["weekStart"] == from {
            budgets.insert(b["projectId"].as_str()?, b);
        }
    }
    let mut rows = Vec::new();
    let mut positions = BTreeMap::new();
    for (path, item) in &v.files {
        if !path.starts_with("projects/") {
            continue;
        }
        let id = item["id"].as_str()?;
        let b = budgets.get(id);
        let locked = blocked.has("projects", &item["id"]);
        let mut progress = Progress::default();
        progress.add(
            &period,
            Item::Budget {
                locked,
                conflict: b.is_some_and(|x| blocked.has("projectBudgets", &x["id"])),
                total: item["totalBudgetMinutes"].as_i64(),
                default: item["defaultWeeklyBudgetMinutes"].as_i64(),
                weekly: b
                    .filter(|x| x["deletedAt"].is_null())
                    .and_then(|x| x["minutes"].as_i64()),
            },
        )?;
        positions.insert(id, rows.len());
        rows.push(Row {
            project: Some(item),
            progress,
            ..Row::default()
        });
    }
    let other = rows.len();
    rows.push(Row::default());
    let pos = |v: &Value| {
        v["projectId"]
            .as_str()
            .and_then(|id| positions.get(id))
            .copied()
            .unwrap_or(other)
    };
    let mut excluded = 0;
    let mut page = Vec::with_capacity(256);
    for e in &v.entries {
        if !e["deletedAt"].is_null() {
            continue;
        }
        if blocked.has("entries", &e["id"]) {
            excluded += 1;
            continue;
        }
        page.push(json!([
            pos(e),
            wire::instant(&e["startedAt"])?,
            wire::instant(&e["endedAt"])
        ]));
        if page.len() == 256 {
            combine(p, &mut rows, &mut page)?;
        }
    }
    combine(p, &mut rows, &mut page)?;
    series::each(v, p.from, p.to, |item, _| {
        if !item["deletedAt"].is_null()
            || item["outcome"]["status"] == "skipped"
            || blocked.plan(item)
        {
            return Some(());
        }
        let r = &mut rows[pos(item)];
        let s = &item["schedule"];
        let event = if s["kind"] == "timed" {
            Item::Timed(wire::instant(&s["start"])?, wire::instant(&s["end"])?)
        } else {
            Item::AllDay(
                s["startDate"].as_str()?.to_owned(),
                s["endDate"].as_str()?.to_owned(),
            )
        };
        r.progress.add(&period, event)
    })?;
    for (path, t) in &v.files {
        if !path.starts_with("tasks/")
            || !t["deletedAt"].is_null()
            || blocked.has("tasks", &t["id"])
        {
            continue;
        }
        let r = &mut rows[pos(t)];
        r.progress.add(
            &period,
            Item::Task {
                estimate: t["estimateMinutes"].as_i64().unwrap_or(0),
                completed: wire::instant(&t["completedAt"]),
                deadline: wire::instant(&t["deadlineAt"]["at"]),
                date: t["deadlineDate"].as_str().map(str::to_owned),
            },
        )?;
    }
    if let Some(arg) = c.arg {
        let item = entry::by_prefix(v, "projects/", arg)?;
        rows.retain(|r| r.project == Some(item));
    }
    rows.sort_by(|a, b| {
        b.actual.cmp(&a.actual).then_with(|| {
            a.project
                .and_then(|r| r["name"].as_str())
                .cmp(&b.project.and_then(|r| r["name"].as_str()))
        })
    });
    if csv {
        let mut file = Csv::new(
            &[
                "project_id",
                "project",
                "from",
                "to",
                "time_zone",
                "actual_minutes",
                "scheduled_minutes",
                "running_minutes",
                "weekly_budget_minutes",
                "weekly_remaining_minutes",
                "total_actual_minutes",
                "total_budget_minutes",
                "current_tasks",
                "current_completed_tasks",
                "completed_in_period",
                "current_overdue_tasks",
                "all_day_events",
                "budget_conflict",
            ],
            true,
        )?;
        for row in rows {
            row.append(&mut file, p)?;
        }
        return Some(file.done());
    }
    let mut total = Row::default();
    for r in &rows {
        total.actual += r.actual;
        total.running += r.running;
        total.progress.planned_ms += r.progress.planned_ms;
        total.progress.completed_in_period += r.progress.completed_in_period;
        total.progress.overdue_tasks += r.progress.overdue_tasks;
    }
    handle_json(
        json!({"from":from,"to":to,"zone":p.label,"isWeek":weekly,"excludedEntries":excluded,
     "rows":rows.iter().map(Row::value).collect::<Vec<_>>(),"total":total.summary()}),
        c,
    )
}
