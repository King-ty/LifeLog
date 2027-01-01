//! Check a sparse merge base one UTC day at a time. These are local edit
//! detectors shared with file clients, not Git object names or credentials.
use crate::json::data_file;
use serde_json::Value;
use std::collections::BTreeMap;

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

#[cfg(test)]
mod tests {
    use super::*;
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
