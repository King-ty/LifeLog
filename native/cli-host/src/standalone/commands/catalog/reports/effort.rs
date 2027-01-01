//! Project budgets and actual time. Use the application accumulator in pages
//! small enough to avoid building a second copy of the entire date window.
use super::*;
use lifelog_core::analytics::Effort;

#[derive(Default)]
struct Row<'a> {
    project: Option<&'a Value>,
    budget: Option<&'a Value>,
    conflict: bool,
    locked: bool,
    actual: i64,
    running: i64,
    planned: i64,
    all_day: i64,
    entries: i64,
    total: i64,
    active: i64,
    tasks: i64,
    completed: i64,
    in_range: i64,
    overdue: i64,
    estimate: i64,
}
impl Row<'_> {
    fn summary(&self) -> Value {
        json!({"actualMs":self.actual,"runningMs":self.running,"plannedMs":self.planned,
      "completedInPeriod":self.in_range,"overdueTasks":self.overdue})
    }
    fn value(&self) -> Value {
        let project = self.project.unwrap_or(&Value::Null);
        json!({"project":project,"actualMs":self.actual,"runningMs":self.running,"plannedMs":self.planned,
     "allDayPlans":self.all_day,"entryCount":self.entries,"totalActualMs":self.total,"totalRunningMs":self.active,
     "taskCount":self.tasks,"completedTasks":self.completed,"completedInPeriod":self.in_range,
     "overdueTasks":self.overdue,"taskEstimateMs":self.estimate,
     "totalBudgetMinutes":if self.locked{&Value::Null}else{&project["totalBudgetMinutes"]},
     "weeklyBudgetMinutes":self.budget,"budgetConflict":self.conflict})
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
            self.budget,
            self.budget.and_then(Value::as_f64).map(|v| v - cost),
            minutes(&r["totalActualMs"])?,
            r["totalBudgetMinutes"],
            self.tasks,
            self.completed,
            self.in_range,
            self.overdue,
            self.all_day,
            i32::from(self.conflict)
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
        let conflict =
            locked || (weekly && b.is_some_and(|x| blocked.has("projectBudgets", &x["id"])));
        let budget = if weekly && !conflict {
            Some(
                b.filter(|x| x["deletedAt"].is_null())
                    .map(|x| &x["minutes"])
                    .unwrap_or(&item["defaultWeeklyBudgetMinutes"]),
            )
        } else {
            None
        };
        positions.insert(id, rows.len());
        rows.push(Row {
            project: Some(item),
            budget,
            conflict,
            locked,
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
        if s["kind"] == "timed" {
            r.planned += (wire::instant(&s["end"])?.min(p.end)
                - wire::instant(&s["start"])?.max(p.start))
            .max(0);
        } else if s["startDate"].as_str()? <= to.as_str() && s["endDate"].as_str()? > from.as_str()
        {
            r.all_day += 1;
        }
        Some(())
    })?;
    let cut = p.now.min(p.end - 1);
    let day = local_day(cut, &p.zone)?.to_string();
    for (path, t) in &v.files {
        if !path.starts_with("tasks/")
            || !t["deletedAt"].is_null()
            || blocked.has("tasks", &t["id"])
        {
            continue;
        }
        let r = &mut rows[pos(t)];
        r.tasks += 1;
        r.estimate = r.estimate.checked_add(
            t["estimateMinutes"]
                .as_i64()
                .unwrap_or(0)
                .checked_mul(60000)?,
        )?;
        if let Some(time) = wire::instant(&t["completedAt"]) {
            r.completed += 1;
            if time >= p.start && time < p.end {
                r.in_range += 1;
            }
        } else if wire::instant(&t["deadlineAt"]["at"])
            .map(|time| time < cut)
            .unwrap_or_else(|| t["deadlineDate"].as_str().is_some_and(|d| d < day.as_str()))
        {
            r.overdue += 1;
        }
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
        total.planned += r.planned;
        total.in_range += r.in_range;
        total.overdue += r.overdue;
    }
    handle_json(
        json!({"from":from,"to":to,"zone":p.label,"isWeek":weekly,"excludedEntries":excluded,
     "rows":rows.iter().map(Row::value).collect::<Vec<_>>(),"total":total.summary()}),
        c,
    )
}
