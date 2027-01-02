//! Check a sparse merge base one UTC day at a time. These are local edit
//! detectors shared with file clients, not Git object names or credentials.
use crate::{
    changes::group,
    json::{data_file, day_file},
    replica::blob,
};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

const SEED: u32 = 2166136261;
const PREFIX: &str = "file-months-v2:";
type Group = (u64, u64, u32, u64);

#[derive(Default)]
pub struct FileVersion(BTreeMap<String, Group>);

fn mark(text: &str, seed: u32) -> u32 {
    text.encode_utf16()
        .fold(seed, |v, c| (v ^ u32::from(c)).wrapping_mul(16777619))
}

impl FileVersion {
    pub fn new(files: &BTreeMap<String, Value>) -> Option<Self> {
        let mut groups = Self::default();
        for (path, value) in files {
            groups.add("catalog", path, &data_file(value)?, 0);
        }
        Some(groups)
    }
    fn add(&mut self, key: &str, path: &str, text: &str, count: u64) {
        let g = self.0.entry(key.to_owned()).or_insert((0, 0, SEED, 0));
        g.0 += 1;
        g.1 += text.len() as u64;
        g.2 = mark(text, mark("\n", mark(path, g.2)));
        g.3 += count;
    }
    /// Call in ascending file order with the canonical open JSON.
    pub fn day(&mut self, path: &str, text: &str, count: usize) -> Option<()> {
        if count == 0 || !crate::day::day_path(path) {
            return None;
        }
        self.add(&path[8..15], path, text, count as u64);
        Some(())
    }
    pub fn encode(&self) -> Option<String> {
        let body = serde_json::to_string(&self.0.iter().collect::<Vec<_>>()).ok()?;
        Some(format!("{PREFIX}{}:{body}", mark(&body, SEED)))
    }
}

/// Check a compact baseline against the actual current catalog and replace
/// only proven whole UTC months. Each affected month can be consumed once.
pub struct Update {
    summary: FileVersion,
    seen: BTreeSet<String>,
}
pub type Edits = BTreeMap<String, Option<String>>;
fn month(folder: &str, entries: &[Value]) -> Option<(Option<Group>, BTreeMap<String, String>)> {
    let mut version = FileVersion::default();
    let mut bodies = BTreeMap::new();
    for (day, rows) in group(entries)? {
        if !day.starts_with(folder) {
            return None;
        }
        let path = format!("entries/{day}.json");
        let body = day_file(rows.values().copied())?;
        version.day(&path, &body, rows.len())?;
        bodies.insert(path, body);
    }
    Some((version.0.remove(folder), bodies))
}
impl Update {
    pub fn open(value: &str, files: &BTreeMap<String, Value>) -> Option<Self> {
        let (_, body) = value.strip_prefix(PREFIX)?.split_once(':')?;
        let groups: Vec<(String, Group)> = serde_json::from_str(body).ok()?;
        let summary = FileVersion(groups.into_iter().collect());
        if summary.encode()?.as_str() != value
            || !summary.0.contains_key("catalog")
            || summary.0.get("catalog") != FileVersion::new(files)?.0.get("catalog")
        {
            return None;
        }
        for (key, g) in &summary.0 {
            if g.0 == 0
                || g.0 > 9_007_199_254_740_991
                || g.1 > 9_007_199_254_740_991
                || g.3 > 9_007_199_254_740_991
                || (key != "catalog" && !crate::day::valid_day(&format!("{key}/01")))
            {
                return None;
            }
        }
        Some(Self {
            summary,
            seen: BTreeSet::new(),
        })
    }
    /// Reuse all verified month summaries when catalog objects change.
    /// Disappearing entity files are invalid. Deletion has an explicit row.
    pub fn catalog(
        &mut self,
        before: &BTreeMap<String, Value>,
        after: &BTreeMap<String, Value>,
    ) -> Option<Edits> {
        if self.summary.0.get("catalog") != FileVersion::new(before)?.0.get("catalog")
            || before.keys().any(|k| !after.contains_key(k))
        {
            return None;
        }
        let mut edits = Edits::new();
        let mut next = FileVersion::default();
        for (path, value) in after {
            let body = data_file(value)?;
            next.add("catalog", path, &body, 0);
            if before.get(path).is_none_or(|old| old != value) {
                edits.insert(path.clone(), Some(body));
            }
        }
        self.summary
            .0
            .insert("catalog".into(), next.0.remove("catalog")?);
        Some(edits)
    }
    pub fn replace(
        &mut self,
        folder: &str,
        previous: &[Value],
        current: &[Value],
    ) -> Option<Edits> {
        if !crate::day::valid_day(&format!("{folder}/01")) || !self.seen.insert(folder.into()) {
            return None;
        }
        let (old, left) = month(folder, previous)?;
        if old.as_ref() != self.summary.0.get(folder) {
            return None;
        }
        let (new, mut right) = month(folder, current)?;
        if let Some(g) = new {
            self.summary.0.insert(folder.into(), g);
        } else {
            self.summary.0.remove(folder);
        }
        let mut changes = Edits::new();
        for path in left
            .keys()
            .chain(right.keys())
            .cloned()
            .collect::<BTreeSet<_>>()
        {
            let before = left.get(&path);
            let after = right.remove(&path);
            if blob(before.is_some(), after.is_some(), before == after.as_ref()) != 0 {
                changes.insert(path, after);
            }
        }
        Some(changes)
    }
    pub fn finish(self, count: u64) -> Option<String> {
        let total = self
            .summary
            .0
            .values()
            .try_fold(0u64, |n, g| n.checked_add(g.3))?;
        if count != total {
            return None;
        }
        self.summary.encode()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changing_a_catalog_preserves_day_proofs() {
        let files = BTreeMap::from([("manifest.json".to_owned(), serde_json::json!({"name":"a"}))]);
        let mut version = FileVersion::new(&files).unwrap();
        version.day("entries/2026/01/01.json", "[{}]", 1).unwrap();
        let mut update = Update::open(&version.encode().unwrap(), &files).unwrap();
        assert!(update.catalog(&files, &BTreeMap::new()).is_none());
        let mut next = files.clone();
        next.insert(
            "notes/one.json".into(),
            serde_json::json!({"id":"one","note":"早"}),
        );
        let edits = update.catalog(&files, &next).unwrap();
        assert_eq!(edits.keys().next().unwrap(), "notes/one.json");
        assert!(update.catalog(&files, &next).is_none());
        let mut full = FileVersion::new(&next).unwrap();
        full.day("entries/2026/01/01.json", "[{}]", 1).unwrap();
        assert_eq!(update.finish(1), full.encode());
    }
    #[test]
    fn summary_replaces_the_two_sides_of_a_move() {
        let files = BTreeMap::from([(
            "manifest.json".to_owned(),
            serde_json::json!({"name":"测试"}),
        )]);
        let old = [serde_json::json!({"id":"entry-001","startedAt":"2025-12-31T22:00:00Z"})];
        let new = [serde_json::json!({"id":"entry-001","startedAt":"2026-01-01T01:00:00Z"})];
        let init = FileVersion::new(&files).unwrap().encode().unwrap();
        let mut seed = Update::open(&init, &files).unwrap();
        seed.replace("2025/12", &[], &old).unwrap();
        let prior = seed.finish(1).unwrap();
        let mut change = Update::open(&prior, &files).unwrap();
        assert_eq!(
            change.replace("2025/12", &old, &[]).unwrap()["entries/2025/12/31.json"],
            None
        );
        assert!(change.replace("2026/01", &[], &new).unwrap()["entries/2026/01/01.json"].is_some());
        let mut full = FileVersion::new(&files).unwrap();
        full.day("entries/2026/01/01.json", &day_file(&new).unwrap(), 1)
            .unwrap();
        assert_eq!(change.finish(1), full.encode());
        assert!(Update::open(&prior, &files)
            .unwrap()
            .replace("2025/12", &[], &old)
            .is_none());
        assert!(Update::open(&prior, &files).unwrap().finish(2).is_none());
        assert!(Update::open(&(prior + "0"), &files).is_none());
    }
    #[test]
    fn consistency_feedback_uses_utf16_but_counts_utf8_bytes() {
        let mut v = FileVersion::default();
        v.add("catalog", "preferences.json", "例⏰🧭\n", 0);
        assert_eq!(v.0["catalog"].1, 11);
        assert_eq!(mark("🧭", SEED), mark_units(&[0xd83e, 0xdded]));
        assert!(v.day("entries/2024/02/29.json", "[]", 0).is_none());
        assert!(v.day("entries/2023/02/29.json", "[{}]", 1).is_none());
    }
    fn mark_units(units: &[u32]) -> u32 {
        units
            .iter()
            .fold(SEED, |v, c| (v ^ *c).wrapping_mul(16777619))
    }
}
