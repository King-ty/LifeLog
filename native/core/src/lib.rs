//! Deterministic operations on supplied values. Callers own all I/O, clocks,
//! random IDs, credentials and transactions.
pub mod calendar;
pub mod coverage;
pub mod day;
pub mod organize;
pub mod recording;
pub mod rules;

#[cfg(target_arch = "wasm32")]
mod wasm;

#[cfg(any(test, target_env = "ohos"))]
mod harmony;
