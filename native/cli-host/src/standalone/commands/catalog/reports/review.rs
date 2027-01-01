//! The plan-review JSON and CSV status words are existing wire values.
//! Keep them stable across CLI languages, including in spreadsheet exports.
use super::*;

fn row(plan: Value, p: &Period, entries: Vec<&Value>) -> Option<Value> {
    let s = &plan["schedule"];
    let (expected, started, ended) = if s["kind"] == "timed" {
        let start = wire::instant(&s["start"])?;
        let end = wire::instant(&s["end"])?;
        (Some(end - start), start <= p.now, end <= p.now)
    } else {
        let today = local_day(p.now, &p.zone)?;
        (
            None,
            date(s["startDate"].as_str()?)? <= today,
            date(s["endDate"].as_str()?)? <= today,
        )
    };
    let mut actual = 0i64;
    let mut running = 0i64;
    for item in &entries {
        let start = wire::instant(&item["startedAt"])?;
        if item["endedAt"].is_null() {
            running = running.checked_add((p.now - start).max(0))?;
        } else {
            actual = actual.checked_add(wire::instant(&item["endedAt"])? - start)?;
        }
    }
    let status = match plan["outcome"]["status"].as_str() {
        Some("skipped") => "已跳过",
        Some("completed") => "已完成",
        _ if running > 0 => "计时中",
        _ if entries.is_empty() && ended => "未记录投入",
        _ if entries.is_empty() && started => "进行时段",
        _ if entries.is_empty() => "尚未开始",
        _ if expected.is_some_and(|limit| actual > limit) => "超出计划",
        _ => "已有记录",
    };
    Some(
        json!({"plan":plan,"plannedMs":expected,"actualMs":actual,"runningMs":running,"entries":entries,
     "status":status,"ended":ended,"deltaMs":expected.map(|n|actual-n)}),
    )
}
fn export(rows: &[Value], p: &Period) -> Option<Reply> {
    let mut file = Csv::new(
        &[
            "日程",
            "开始",
            "结束",
            "报表时区",
            "计划分钟",
            "实际分钟",
            "计时中分钟",
            "差额分钟",
            "状态",
            "日程 ID",
        ],
        false,
    )?;
    for r in rows {
        let plan = &r["plan"];
        let s = &plan["schedule"];
        let (start, end) = if s["kind"] == "timed" {
            (&s["start"], &s["end"])
        } else {
            (&s["startDate"], &s["endDate"])
        };
        file.row(json!([
            plan["title"],
            start,
            end,
            p.label,
            minutes(&r["plannedMs"])?,
            minutes(&r["actualMs"])?,
            minutes(&r["runningMs"])?,
            minutes(&r["deltaMs"])?,
            r["status"],
            plan["id"]
        ]))?;
    }
    Some(file.done())
}
pub(super) fn run(
    c: &Input<'_>,
    v: &View,
    p: &Period,
    locked: &Blocked<'_>,
    csv: bool,
) -> Option<Reply> {
    let mut linked = BTreeMap::<&str, Vec<&Value>>::new();
    for entry in &v.entries {
        if entry["deletedAt"].is_null() && !locked.has("entries", &entry["id"]) {
            if let Some(id) = entry["planId"].as_str() {
                linked.entry(id).or_default().push(entry);
            }
        }
    }
    let mut plans = Vec::new();
    series::each(v, p.from, p.to, |item, _| {
        if !item["deletedAt"].is_null() || locked.plan(item) {
            return Some(());
        }
        let s = &item["schedule"];
        let (first, key) = if s["kind"] == "timed" {
            (
                local_day(wire::instant(&s["start"])?, &p.zone)?,
                s["start"].as_str()?,
            )
        } else {
            (date(s["startDate"].as_str()?)?, s["startDate"].as_str()?)
        };
        if first >= p.from && first <= p.to {
            plans.push((
                (key.to_owned(), item["id"].as_str()?.to_owned()),
                item.clone(),
            ));
        }
        Some(())
    })?;
    plans.sort_by(|a, b| a.0.cmp(&b.0));
    let mut rows = Vec::new();
    let (mut actual, mut running, mut scheduled, mut missing, mut over) = (0i64, 0i64, 0i64, 0, 0);
    for ((_, id), plan) in plans {
        let mut entries = linked.remove(id.as_str()).unwrap_or_default();
        entries.sort_by(|a, b| b["startedAt"].as_str().cmp(&a["startedAt"].as_str()));
        let r = row(plan, p, entries)?;
        actual = actual.checked_add(r["actualMs"].as_i64()?)?;
        running = running.checked_add(r["runningMs"].as_i64()?)?;
        scheduled = scheduled.checked_add(r["plannedMs"].as_i64().unwrap_or(0))?;
        if r["status"] == "未记录投入" {
            missing += 1;
        }
        if r["deltaMs"].as_i64().is_some_and(|ms| ms > 0) {
            over += 1;
        }
        rows.push(r);
    }
    if csv {
        return export(&rows, p);
    }
    handle_json(
        json!({"from":p.from.to_string(),"to":p.to.to_string(),"zone":p.label,
   "total":{"count":rows.len(),"plannedMs":scheduled,"actualMs":actual,"runningMs":running,"missing":missing,"over":over},"rows":rows}),
        c,
    )
}
