//! A single pass over sorted, clipped [start, end) intervals in milliseconds.
//! Shared time counts each instant once even if three records overlap.

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Coverage {
    pub total_ms: f64,
    pub covered_ms: f64,
    pub overlap_ms: f64,
    pub occupied_ms: f64,
}

#[derive(Debug)]
pub struct Sweep {
    right: f64,
    shared_right: f64,
    running_from: f64,
    total: f64,
    covered: f64,
    overlap: f64,
    before_running: f64,
}

impl Sweep {
    pub fn new(running_from: f64) -> Self {
        Self {
            right: f64::NEG_INFINITY,
            shared_right: f64::NEG_INFINITY,
            running_from,
            total: 0.,
            covered: 0.,
            overlap: 0.,
            before_running: 0.,
        }
    }

    pub fn add(&mut self, start: f64, end: f64) {
        if end <= start {
            return;
        }
        self.total += end - start;
        let left = start.max(self.right);
        self.covered += (end - left).max(0.);
        self.before_running += (end.min(self.running_from) - left).max(0.);
        if start < self.right {
            let shared_end = self.right.min(end);
            self.overlap += (shared_end - start.max(self.shared_right)).max(0.);
            self.shared_right = self.shared_right.max(shared_end);
        }
        self.right = self.right.max(end);
    }

    pub fn finish(&self, observed_until: f64) -> Coverage {
        let running = if self.running_from.is_finite() {
            (observed_until - self.running_from).max(0.)
        } else {
            0.
        };
        Coverage {
            total_ms: self.total,
            covered_ms: self.covered,
            overlap_ms: self.overlap,
            occupied_ms: self.before_running + running,
        }
    }
}

/// Only the two open right edges and four accumulated values cross page
/// boundaries. No per-client state, process-wide cursor, or entry data survives
/// a request. A missing edge precedes even the earliest valid timestamp.
#[derive(serde::Serialize, serde::Deserialize)]
struct Cursor {
    right: Option<f64>,
    shared: Option<f64>,
    total: f64,
    covered: f64,
    overlap: f64,
    before: f64,
}

#[derive(serde::Deserialize)]
pub struct Page {
    rows: Vec<[f64; 2]>,
    from: Option<f64>,
    until: Option<f64>,
    cursor: Option<Cursor>,
}

#[derive(serde::Serialize)]
pub struct Summary {
    #[serde(flatten)]
    coverage: Coverage,
    cursor: Cursor,
}

impl Page {
    pub fn summarize(self) -> Option<Summary> {
        if self.rows.len() > 8192 {
            return None;
        }
        let mut sweep = Sweep::new(self.from.unwrap_or(f64::INFINITY));
        if let Some(cursor) = self.cursor {
            sweep.right = cursor.right.unwrap_or(f64::NEG_INFINITY);
            sweep.shared_right = cursor.shared.unwrap_or(f64::NEG_INFINITY);
            sweep.total = cursor.total;
            sweep.covered = cursor.covered;
            sweep.overlap = cursor.overlap;
            sweep.before_running = cursor.before;
        }
        for [start, end] in self.rows {
            sweep.add(start, end);
        }
        Some(Summary {
            coverage: sweep.finish(self.until.or(self.from).unwrap_or(f64::INFINITY)),
            cursor: Cursor {
                right: sweep.right.is_finite().then_some(sweep.right),
                shared: sweep.shared_right.is_finite().then_some(sweep.shared_right),
                total: sweep.total,
                covered: sweep.covered,
                overlap: sweep.overlap,
                before: sweep.before_running,
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clipped_union_counts_overlap_once_and_keeps_running_time_separate() {
        let mut sweep = Sweep::new(8.);
        for (a, b) in [(0., 9.), (1., 3.), (2., 6.), (7., 9.), (9., 9.)] {
            sweep.add(a, b);
        }
        assert_eq!(
            sweep.finish(10.),
            Coverage {
                total_ms: 17.,
                covered_ms: 9.,
                overlap_ms: 7.,
                occupied_ms: 10.,
            }
        );
    }

    #[test]
    fn adjacent_and_negative_timestamps_do_not_create_overlap() {
        let mut sweep = Sweep::new(f64::INFINITY);
        sweep.add(-80., -20.);
        sweep.add(-20., 5.);
        sweep.add(7., 6.);
        assert_eq!(
            sweep.finish(f64::INFINITY),
            Coverage {
                total_ms: 85.,
                covered_ms: 85.,
                overlap_ms: 0.,
                occupied_ms: 85.,
            }
        );
    }
}
