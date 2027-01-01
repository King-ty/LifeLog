//! Synchronous per-instance scratch space. The client fills at most one page
//! at a time, then reads four numbers from the same buffer. No imported host
//! functions or async callbacks can interrupt an active sweep.
use crate::coverage::Sweep;
use std::cell::RefCell;

const PAGE: usize = 1024;
thread_local! {
    static INPUT: RefCell<[f64; PAGE*2]> = const { RefCell::new([0.; PAGE*2]) };
    static SWEEP: RefCell<Sweep> = RefCell::new(Sweep::new(f64::INFINITY));
}

#[no_mangle]
pub extern "C" fn lifelog_abi() -> u32 {
    1
}

#[no_mangle]
pub extern "C" fn coverage_capacity() -> usize {
    PAGE
}

#[no_mangle]
pub extern "C" fn coverage_begin(running: f64) -> *mut f64 {
    SWEEP.with(|v| v.replace(Sweep::new(running)));
    INPUT.with(|buf| buf.borrow_mut().as_mut_ptr())
}

#[no_mangle]
pub extern "C" fn coverage_append(rows: usize) -> bool {
    if rows > PAGE {
        return false;
    }
    SWEEP.with(|s| {
        INPUT.with(|buf| {
            let mut state = s.borrow_mut();
            let input = buf.borrow();
            for pair in input[..rows * 2].chunks_exact(2) {
                state.add(pair[0], pair[1]);
            }
        })
    });
    true
}

#[no_mangle]
pub extern "C" fn coverage_finish(observed: f64) {
    let q = SWEEP.with(|s| s.borrow().finish(observed));
    INPUT.with(|buf| {
        buf.borrow_mut()[..4].copy_from_slice(&[
            q.total_ms,
            q.covered_ms,
            q.overlap_ms,
            q.occupied_ms,
        ])
    });
}

use crate::calendar;
thread_local! {
    static TIMESTAMP: RefCell<[u8; 64]> = const { RefCell::new([0; 64]) };
    static OBSERVATIONS: RefCell<[f64; 14]> = const { RefCell::new([0.; 14]) };
}

#[no_mangle]
pub extern "C" fn clock_text() -> *mut u8 {
    TIMESTAMP.with(|buf| buf.borrow_mut().as_mut_ptr())
}

#[no_mangle]
pub extern "C" fn clock_parse(len: usize) -> f64 {
    TIMESTAMP.with(|buf| {
        buf.borrow()
            .get(..len)
            .and_then(calendar::parse_instant)
            .map_or(f64::NAN, |v| v as f64)
    })
}

#[no_mangle]
pub extern "C" fn clock_utc(ms: f64) -> u32 {
    calendar::utc_date(ms)
}

#[no_mangle]
pub extern "C" fn clock_shift(date: u32, days: i32) -> u32 {
    calendar::shift_date(date, days)
}

#[no_mangle]
pub extern "C" fn clock_offsets() -> *mut f64 {
    OBSERVATIONS.with(|buf| buf.borrow_mut().as_mut_ptr())
}

#[no_mangle]
pub extern "C" fn clock_resolve(nominal: f64, size: usize) -> f64 {
    OBSERVATIONS.with(|buf| {
        buf.borrow()
            .get(..size)
            .map_or(f64::NAN, |v| calendar::wall_result(nominal, v))
    })
}

#[no_mangle]
pub extern "C" fn clock_minutes(ms: f64) -> f64 {
    calendar::rounded_minutes(ms)
}

#[no_mangle]
pub extern "C" fn clock_ahead(ms: f64, now: f64) -> bool {
    calendar::is_future(ms, now)
}

#[no_mangle]
pub extern "C" fn clock_floor(ms: f64) -> f64 {
    calendar::floor_minute(ms)
}

use crate::{recording, rules};

#[no_mangle]
pub extern "C" fn clock_span(elapsed: f64) -> i32 {
    recording::stop(elapsed) as i32
}

#[no_mangle]
pub extern "C" fn clock_index(start: f64, end: f64, deleted: bool) -> u32 {
    recording::index_kind(start, end, deleted)
}

#[no_mangle]
pub extern "C" fn clock_choose(delta: f64, left_first: bool) -> i32 {
    recording::choose_stop(delta, left_first)
}

// The caller receives a fresh pointer after evaluating a message. Growing a
// Vec may invalidate both the old pointer and the JavaScript memory view.
thread_local! {
    static MESSAGE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn rule_prepare(length: usize) -> *mut u8 {
    MESSAGE.with(|buffer| {
        let mut bytes = buffer.borrow_mut();
        bytes.clear();
        if length == 0 || length > rules::MAX_BYTES {
            return std::ptr::null_mut();
        }
        bytes.resize(length, 0);
        bytes.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn rule_run() -> usize {
    MESSAGE.with(|buffer| {
        let mut bytes = buffer.borrow_mut();
        let output = rules::evaluate(&bytes);
        bytes.clear();
        if let Some(value) = output {
            if serde_json::to_writer(&mut *bytes, &value).is_err() {
                bytes.clear();
            }
        }
        bytes.len()
    })
}

#[no_mangle]
pub extern "C" fn rule_result() -> *const u8 {
    MESSAGE.with(|buffer| buffer.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn clock_month(month: u32, first: u32, last: u32) -> i32 {
    recording::month_window(month, first, last)
}

#[no_mangle]
pub extern "C" fn clock_overlaps(
    start: f64,
    end: f64,
    active: bool,
    from: f64,
    until: f64,
) -> bool {
    recording::overlaps(start, end, active, from, until)
}

#[no_mangle]
pub extern "C" fn clock_weekday(date: u32) -> u32 {
    crate::agenda::weekday(date)
}

#[no_mangle]
pub extern "C" fn clock_repeats(frequency: u32, anchor: u32, date: u32) -> bool {
    crate::agenda::matches(frequency, anchor, date)
}

#[no_mangle]
pub extern "C" fn task_visible(
    view: u32,
    deleted: bool,
    complete: bool,
    planned: u32,
    deadline: u32,
    today: u32,
) -> bool {
    crate::agenda::task_visible(view, deleted, complete, planned, deadline, today)
}

#[no_mangle]
pub extern "C" fn goal_level(value: f64, target: f64, ceiling: f64, maximum: bool) -> i32 {
    crate::goals::level(value, target, ceiling, maximum)
}

#[no_mangle]
pub extern "C" fn replica_choose(
    base: bool,
    local: u32,
    remote: u32,
    equal: bool,
    local_unchanged: bool,
    remote_unchanged: bool,
    same_log: i32,
) -> i32 {
    crate::replica::choose(
        base,
        local,
        remote,
        equal,
        local_unchanged,
        remote_unchanged,
        same_log,
    )
}

#[no_mangle]
pub extern "C" fn replica_blob(old: bool, current: bool, equal: bool) -> i32 {
    crate::replica::blob(old, current, equal)
}

#[no_mangle]
pub extern "C" fn replica_window(size: u32, rows: u32, elapsed: f64) -> u32 {
    crate::replica::window(size, rows, elapsed)
}

#[no_mangle]
pub extern "C" fn replica_restore_kind(local: u32, incoming: u32) -> i32 {
    crate::replica::restore_kind(local, incoming)
}

#[no_mangle]
pub extern "C" fn replica_review(incomplete: bool, busy: bool, stale: bool) -> u32 {
    crate::replica::review(incomplete, busy, stale)
}

#[no_mangle]
pub extern "C" fn replica_archive_page(rows: u32, used: u32, bytes: u32) -> i32 {
    crate::replica::archive_page(rows, used, bytes)
}
