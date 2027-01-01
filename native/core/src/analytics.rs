//! A page contains only instants and positions into the caller's catalog.
//! Each result can be added to the previous page without choosing a new zone.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

#[derive(Deserialize)]
pub struct Breakdown {
    pub days: Vec<[f64; 2]>,
    pub parents: Vec<i32>,
    pub rows: Vec<(f64, f64, i32, Vec<usize>, i32)>,
}

#[derive(Default, Serialize)]
pub struct Totals {
    pub categories: BTreeMap<usize, f64>,
    pub tags: BTreeMap<usize, f64>,
    pub tasks: BTreeMap<usize, f64>,
    pub daily: Vec<(usize, i32, f64)>,
    pub unassigned: f64,
}

impl Breakdown {
    pub fn sum(&self) -> Option<Value> {
        Some(json!(self.aggregate()?))
    }
    pub fn aggregate(&self) -> Option<Totals> {
        if self.days.len() > 366 || self.rows.len() > 256 {
            return None;
        }
        let mut totals = Totals::default();
        let mut buckets = BTreeMap::new();
        // Position markers prevent cycles without allocating a Set per row.
        let mut seen = vec![0; self.parents.len()];
        for (n, (start, end, category, tags, task)) in self.rows.iter().enumerate() {
            let length = end - start;
            let mut next = *category;
            let mut root = -1;
            while let Ok(pos) = usize::try_from(next) {
                let parent = *self.parents.get(pos)?;
                if seen[pos] == n + 1 {
                    break;
                }
                seen[pos] = n + 1;
                *totals.categories.entry(pos).or_default() += length;
                root = next;
                next = parent;
            }
            if root < 0 {
                totals.unassigned += length;
            }
            for tag in tags {
                *totals.tags.entry(*tag).or_default() += length;
            }
            if let Ok(pos) = usize::try_from(*task) {
                *totals.tasks.entry(pos).or_default() += length;
            }
            let first = self.days.partition_point(|range| range[1] <= *start);
            for (i, [a, b]) in self.days.iter().enumerate().skip(first) {
                if *a >= *end {
                    break;
                }
                let ms = (b.min(*end) - a.max(*start)).max(0.);
                let pos = *buckets.entry((i, root)).or_insert_with(|| {
                    totals.daily.push((i, root, 0.));
                    totals.daily.len() - 1
                });
                totals.daily[pos].2 += ms;
            }
        }
        Some(totals)
    }
}

#[derive(Deserialize)]
pub struct Effort {
    from: f64,
    to: f64,
    now: f64,
    rows: Vec<(usize, f64, Option<f64>)>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Work {
    actual_ms: f64,
    running_ms: f64,
    total_actual_ms: f64,
    total_running_ms: f64,
    entry_count: usize,
}

impl Effort {
    pub fn sum(&self) -> Option<Value> {
        if self.rows.len() > 256 {
            return None;
        }
        let mut result: BTreeMap<usize, Work> = BTreeMap::new();
        for &(key, start, finish) in &self.rows {
            let row = result.entry(key).or_default();
            let end = finish.unwrap_or(self.now);
            let ms = (end - start).max(0.);
            let clipped = (end.min(self.to) - start.max(self.from)).max(0.);
            if finish.is_some() {
                row.total_actual_ms += ms;
                row.actual_ms += clipped;
                if clipped > 0. {
                    row.entry_count += 1;
                }
            } else {
                row.total_running_ms += ms;
                row.running_ms += clipped;
            }
        }
        Some(json!(result))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_child_counts_once_under_its_parent_across_an_offset_change() {
        let result = Breakdown {
            days: vec![[0., 23.], [23., 48.]],
            parents: vec![-1, 0],
            rows: vec![(21., 25., 1, vec![7], 2), (23., 29., -1, vec![], -1)],
        }
        .sum()
        .unwrap();
        assert_eq!(
            result["daily"],
            json!([[0, 0, 2.], [1, 0, 2.], [1, -1, 6.]])
        );
        assert_eq!(result["categories"], json!({"0":4.,"1":4.}));
        assert_eq!(result["tags"]["7"], 4.);
        assert_eq!(result["tasks"]["2"], 4.);
        assert_eq!(result["unassigned"], 6.);
    }
    #[test]
    fn cycle_guards_and_invalid_positions() {
        let mut page = Breakdown {
            days: vec![[0., 5.]],
            parents: vec![1, 0],
            rows: vec![(0., 5., 1, vec![], -1)],
        };
        assert_eq!(page.sum().unwrap()["categories"], json!({"0":5.,"1":5.}));
        page.parents[0] = 2;
        assert!(page.sum().is_none());
    }
    #[test]
    fn running_effort_never_counts_as_a_finished_session() {
        let result = Effort {
            from: 2.,
            to: 10.,
            now: 8.,
            rows: vec![(0, 0., Some(4.)), (0, 5., None), (0, 9., None)],
        }
        .sum()
        .unwrap();
        assert_eq!(result["0"]["actualMs"], 2.);
        assert_eq!(result["0"]["runningMs"], 3.);
        assert_eq!(result["0"]["entryCount"], 1);
    }
}
