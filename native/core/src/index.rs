//! Disposable UTC month summaries. The adapter owns persistence, stamps,
//! journal repair and file selection. Counts include tombstones.
use crate::{calendar, day::valid_id, recording};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub type Interval = (String, i64, Option<i64>, bool);
#[derive(Clone, Deserialize, Serialize, Debug, PartialEq, Eq)]
pub struct Catalog {
    pub version: u32,
    pub count: u64,
    pub months: BTreeMap<String, u64>,
    pub counts: BTreeMap<String, [u64; 31]>,
    pub exceptions: BTreeMap<String, Interval>,
}

#[derive(Default, Serialize, Debug, PartialEq, Eq)]
pub struct Selection {
    pub folders: BTreeSet<String>,
    pub days: BTreeSet<String>,
    pub ids: BTreeSet<String>,
    #[serde(skip_serializing_if = "is_false")]
    pub write: bool,
}
fn is_false(b: &bool) -> bool {
    !*b
}

pub fn utc_day(t: i64) -> Option<String> {
    let code = calendar::utc_date(t as f64);
    (code != 0).then(|| {
        format!(
            "{:04}/{:02}/{:02}",
            code / 10000,
            code / 100 % 100,
            code % 100
        )
    })
}
fn month_code(folder: &str) -> Option<u32> {
    if folder.len() != 7
        || folder.as_bytes()[4] != b'/'
        || !folder
            .as_bytes()
            .iter()
            .enumerate()
            .all(|(i, c)| i == 4 || c.is_ascii_digit())
    {
        return None;
    }
    let year = folder[..4].parse::<u32>().ok()?;
    let month = folder[5..].parse::<u32>().ok()?;
    (1..=12).contains(&month).then_some(year * 100 + month)
}
impl Catalog {
    pub fn empty() -> Self {
        Self {
            version: 2,
            count: 0,
            months: BTreeMap::new(),
            counts: BTreeMap::new(),
            exceptions: BTreeMap::new(),
        }
    }
    pub fn parse(raw: &str) -> Option<Self> {
        let index: Self = serde_json::from_str(raw).ok()?;
        index.check()?;
        Some(index)
    }
    pub fn check(&self) -> Option<()> {
        if self.version != 2 || self.months.len() != self.counts.len() {
            return None;
        }
        let mut total = 0u64;
        for (folder, &count) in &self.months {
            month_code(folder)?;
            let sum = self
                .counts
                .get(folder)?
                .iter()
                .try_fold(0u64, |a, &b| a.checked_add(b))?;
            if sum != count || count == 0 {
                return None;
            }
            total = total.checked_add(sum)?;
        }
        if self.count != total {
            return None;
        }
        let mut seen = BTreeMap::<String, u64>::new();
        for (id, (folder, start, end, active)) in &self.exceptions {
            let day = utc_day(*start)?;
            let by_day = seen.entry(day.clone()).or_default();
            *by_day += 1;
            if !valid_id(id)
                || folder != &day[..7]
                || *by_day > self.day_count(&day)?
                || end.is_some_and(|e| e <= *start || *active)
            {
                return None;
            }
        }
        Some(())
    }
    pub fn day_count(&self, day: &str) -> Option<u64> {
        let n = day.get(8..)?.parse::<usize>().ok()?.checked_sub(1)?;
        Some(*self.counts.get(day.get(..7)?)?.get(n)?)
    }
    pub fn select(&self, range: Option<(i64, i64)>, running: bool) -> Option<Selection> {
        let mut scope = Selection::default();
        if let Some((start, end)) = range {
            if end <= start {
                return None;
            }
            let first = calendar::utc_date(start as f64);
            let last = calendar::utc_date((end - 1) as f64);
            if first == 0 || last == 0 {
                return None;
            }
            for (month, counts) in &self.counts {
                let mask = recording::month_window(month_code(month)?, first, last);
                if mask == -1 {
                    scope.folders.insert(month.clone());
                } else if mask != 0 {
                    for (index, n) in counts.iter().enumerate() {
                        if *n != 0 && (mask & (1 << index)) != 0 {
                            scope.days.insert(format!("{month}/{:02}", index + 1));
                        }
                    }
                }
            }
        }
        for (folder, start, end, active) in self.exceptions.values() {
            if !scope.folders.contains(folder)
                && ((*active && running)
                    || range.is_some_and(|(from, to)| {
                        recording::overlaps(
                            *start as f64,
                            end.map_or(f64::INFINITY, |v| v as f64),
                            *active,
                            from as f64,
                            to as f64,
                        )
                    }))
            {
                scope.days.insert(utc_day(*start)?);
            }
        }
        Some(scope)
    }

    pub fn remove(&mut self, id: &str, start: i64) -> Option<()> {
        let day = utc_day(start)?;
        let month = &day[..7];
        let offset = day[8..].parse::<usize>().ok()?.checked_sub(1)?;
        let n = self.months.get_mut(month)?;
        let count = self.counts.get_mut(month)?.get_mut(offset)?;
        if *count == 0 || *n == 0 || self.count == 0 {
            return None;
        }
        self.count -= 1;
        *count -= 1;
        *n -= 1;
        if *n == 0 {
            self.months.remove(month);
            self.counts.remove(month);
        }
        self.exceptions.remove(id);
        Some(())
    }

    pub fn add(&mut self, id: &str, start: i64, end: Option<i64>, deleted: bool) -> Option<()> {
        let day = utc_day(start)?;
        let month = &day[..7];
        let offset = day[8..].parse::<usize>().ok()?.checked_sub(1)?;
        if !valid_id(id) || end.is_some_and(|v| v <= start) || self.exceptions.contains_key(id) {
            return None;
        }
        let kind = recording::index_kind(
            start as f64,
            end.map_or(f64::INFINITY, |v| v as f64),
            deleted,
        );
        self.count = self.count.checked_add(1)?;
        *self.months.entry(month.into()).or_default() += 1;
        self.counts.entry(month.into()).or_insert([0; 31])[offset] += 1;
        if kind != 0 {
            self.exceptions
                .insert(id.to_owned(), (month.to_owned(), start, end, kind == 2));
        }
        Some(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_range_selects_earlier_exceptions_and_only_requested_days() {
        let at = |s: &str| calendar::parse_instant(s.as_bytes()).unwrap();
        let a = at("2026-01-31T23:00:00Z");
        let b = at("2026-02-01T00:00:00Z");
        let mut c = Catalog::empty();
        c.add("entry-001", a, Some(b), false).unwrap();
        c.add("entry-002", a, Some(b + 1), false).unwrap();
        c.add("entry-003", b + 123, None, true).unwrap();
        c.add("entry-004", a - 86400000, None, false).unwrap();
        assert_eq!(c.exceptions.len(), 3);
        assert_eq!(
            c.select(None, true).unwrap().days,
            BTreeSet::from(["2026/01/30".to_owned()])
        );
        let scoped = c.select(Some((b, b + 1)), false).unwrap();
        assert_eq!(scoped.days.len(), 3);
        assert_eq!(
            Catalog::parse(&serde_json::to_string(&c).unwrap()),
            Some(c.clone())
        );
        c.count += 1;
        assert!(c.check().is_none());
    }
}
