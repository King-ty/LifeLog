//! Export the finite parts of the clock and index rules. The host observes
//! platform dates and IANA offsets. It never sends an archive or calls IPC
//! once per row while resolving a range.
use crate::{
    calendar::{self, WallError, MINUTE},
    recording,
};
use serde_json::{json, Value};

fn wall(observations: &[(i64, i64)]) -> &'static str {
    match calendar::resolve_wall(0, observations) {
        Err(WallError::Ambiguous) => "ambiguous",
        Err(WallError::Missing) => "missing",
        Ok(_) => "accept",
    }
}
pub fn decisions() -> Value {
    let mut months = Vec::with_capacity(31 * 31);
    for first in 1..=31 {
        for last in 1..=31 {
            months.push(recording::month_window(
                200001,
                20000100 + first,
                20000100 + last,
            ));
        }
    }
    let mut choose = Vec::with_capacity(10);
    for diff in [-MINUTE - 1., -MINUTE, 0., MINUTE, MINUTE + 1.] {
        for first in [false, true] {
            choose.push(recording::choose_stop(diff, first));
        }
    }
    let mut index = Vec::with_capacity(6);
    for end in [1., 86400001., f64::INFINITY] {
        for deleted in [false, true] {
            index.push(recording::index_kind(0., end, deleted));
        }
    }
    let span = [-1., 0., 1., MINUTE].map(|n| recording::stop(n) as i32);
    let mut overlap = Vec::with_capacity(12);
    // Ordered by kind of end, then start<until and end>from. For missing
    // ends the second comparison is against the start of the original row.
    for kind in 0..3 {
        for begins in [false, true] {
            for ends in [false, true] {
                let end = if kind == 0 { 2. } else { f64::INFINITY };
                let from = if ends { 0. } else { 2. };
                let until = if begins { 3. } else { 1. };
                overlap.push(recording::overlaps(1., end, kind == 2, from, until));
            }
        }
    }
    json!({
        "minute":MINUTE as u32,"day":86400000,"months":months,"choose":choose,
        "wall":[wall(&[]),wall(&[(0,0)]),wall(&[(0,0),(1,1)])],
        "span":span,"index":index,"overlap":overlap,
        "future":[calendar::is_future(MINUTE-1.,0.),calendar::is_future(MINUTE,0.),calendar::is_future(MINUTE+1.,0.)]
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exclusive_end_and_active_exceptions() {
        let table = decisions();
        assert_eq!(table["index"], json!([0, 0, 1, 1, 2, 1]));
        assert_eq!(table["choose"], json!([0, 0, -1, -1, 1, -1, 1, 1, 0, 0]));
        assert_eq!(table["span"], json!([-1, 0, 1, 2]));
        assert_eq!(table["months"][30], -1);
        assert_eq!(table["months"][30 * 31 + 30], 1 << 30);
        assert_eq!(table["wall"], json!(["missing", "accept", "ambiguous"]));
        assert_eq!(table["future"], json!([false, false, true]));
        for start in -2..4 {
            for (kind, (end, active)) in
                [(4., false), (f64::INFINITY, false), (f64::INFINITY, true)]
                    .into_iter()
                    .enumerate()
            {
                let a = f64::from(start);
                for from in -2..6 {
                    let b = f64::from(from);
                    let key = kind * 4
                        + usize::from(a < b + 1.) * 2
                        + usize::from(if end.is_finite() { end > b } else { a >= b });
                    assert_eq!(
                        table["overlap"][key],
                        recording::overlaps(a, end, active, b, b + 1.)
                    );
                }
            }
        }
    }
}
