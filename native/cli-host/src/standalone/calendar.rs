//! Pure calls for the packaged CLI during the move to native commands.
//! The calling context owns its sweep. The bridge never touches the store.
use lifelog_core::{calendar, coverage::Sweep};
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
