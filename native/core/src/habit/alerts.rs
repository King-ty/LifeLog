//! One sorted stream per goal. The cursor is all the state needed to split
//! a stream between IPC frames, including when several intervals overlap.
use serde::{Deserialize, Serialize};

pub type Point = (i64, i64, f64);

#[derive(Default, Deserialize, Serialize)]
pub struct Cursor {
    at: Option<i64>,
    rate: i64,
    amount: f64,
    pub goal: Option<i64>,
    pub limit: Option<i64>,
}

impl Cursor {
    pub fn advance(
        mut self,
        points: &[Point],
        bound: &str,
        target: f64,
        upper: Option<f64>,
    ) -> Option<Self> {
        let target = (target * 60_000.).round();
        let (minimum, maximum) = match bound {
            "min" => (Some(target), None),
            "max" => (None, Some(target + 1.)),
            "range" => (Some(target), Some((upper? * 60_000.).round() + 1.)),
            _ => return None,
        };
        if self.rate < 0 || self.amount < 0. || !self.amount.is_finite() {
            return None;
        }
        for &(at, change, manual) in points {
            let previous = self.at.unwrap_or(at);
            if at < previous || !(-1..=1).contains(&change) || manual < 0. || !manual.is_finite() {
                return None;
            }
            let elapsed = at.checked_sub(previous)?;
            let progress = self.rate as f64 * elapsed as f64;
            let total = self.amount + (progress + manual);
            if !total.is_finite() {
                return None;
            }
            let cross = |threshold: f64| {
                if self.rate > 0 && self.amount + progress >= threshold {
                    let step = ((threshold - self.amount) / self.rate as f64).ceil() as i64;
                    previous.checked_add(step)
                } else {
                    (total >= threshold).then_some(at)
                }
            };
            self.goal = self.goal.or_else(|| minimum.and_then(cross));
            self.limit = self.limit.or_else(|| maximum.and_then(cross));
            self.amount = total;
            self.rate = self.rate.checked_add(change)?;
            if self.rate < 0 {
                return None;
            }
            self.at = Some(at);
        }
        Some(self)
    }
}
