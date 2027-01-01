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
