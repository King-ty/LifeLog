//! Pure calls for the packaged CLI during the move to native commands.
//! The calling context owns its sweep. The bridge never touches the store.
use lifelog_core::{calendar, coverage::Sweep, recording, rules};
use rquickjs::{function::Func, Ctx, Result};
use std::{cell::RefCell, rc::Rc};

pub(super) fn register(ctx: &Ctx<'_>) -> Result<()> {
    let js = ctx.globals();
    js.set("__calendarUtc", Func::from(calendar::utc_date))?;
    js.set("__calendarShift", Func::from(calendar::shift_date))?;
    js.set(
        "__calendarParse",
        Func::from(|s: String| {
            calendar::parse_instant(s.as_bytes()).map_or(f64::NAN, |v| v as f64)
        }),
    )?;
    js.set(
        "__calendarWall",
        Func::from(|t: f64, observations: Vec<f64>| calendar::wall_result(t, &observations)),
    )?;
    js.set("__calendarMinutes", Func::from(calendar::rounded_minutes))?;
    js.set("__calendarAhead", Func::from(calendar::is_future))?;
    js.set("__calendarFloor", Func::from(calendar::floor_minute))?;

    js.set(
        "__clockSpan",
        Func::from(|ms: f64| recording::stop(ms) as i32),
    )?;
    js.set("__clockIndex", Func::from(recording::index_kind))?;
    js.set("__clockChoose", Func::from(recording::choose_stop))?;
    js.set(
        "__actionRule",
        Func::from(|raw: String| rules::exchange(&raw)),
    )?;
    js.set("__clockMonth", Func::from(recording::month_window))?;
    js.set("__clockOverlaps", Func::from(recording::overlaps))?;
    js.set("__clockWeekday", Func::from(lifelog_core::agenda::weekday))?;
    js.set("__clockRepeats", Func::from(lifelog_core::agenda::matches))?;
    js.set(
        "__taskVisible",
        Func::from(lifelog_core::agenda::task_visible),
    )?;
    js.set("__goalLevel", Func::from(lifelog_core::goals::level))?;
    js.set("__replicaChoose", Func::from(lifelog_core::replica::choose))?;
    js.set("__replicaBlob", Func::from(lifelog_core::replica::blob))?;
    js.set("__replicaWindow", Func::from(lifelog_core::replica::window))?;
    js.set(
        "__replicaRestoreKind",
        Func::from(lifelog_core::replica::restore_kind),
    )?;
    js.set("__replicaReview", Func::from(lifelog_core::replica::review))?;
    js.set(
        "__replicaArchivePage",
        Func::from(lifelog_core::replica::archive_page),
    )?;
    let sweep = Rc::new(RefCell::new(Sweep::new(f64::INFINITY)));
    let begin = sweep.clone();
    js.set(
        "__coverageBegin",
        Func::from(move |from: f64| {
            *begin.borrow_mut() = Sweep::new(from);
        }),
    )?;
    let extend = sweep.clone();
    js.set(
        "__coverageAppend",
        Func::from(move |items: Vec<f64>| {
            let mut state = extend.borrow_mut();
            for [start, end] in items.as_chunks::<2>().0 {
                state.add(*start, *end);
            }
        }),
    )?;
    js.set(
        "__coverageFinish",
        Func::from(move |now: f64| {
            let q = sweep.borrow().finish(now);
            vec![q.total_ms, q.covered_ms, q.overlap_ms, q.occupied_ms]
        }),
    )?;
    Ok(())
}
