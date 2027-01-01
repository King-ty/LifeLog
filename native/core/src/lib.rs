//! Deterministic operations on supplied values. Callers own all I/O, clocks,
//! random IDs, credentials and transactions.
pub mod calendar;
pub mod coverage;
pub mod day;

#[cfg(target_arch = "wasm32")]
mod wasm;
