//! Prepare a sparse entry transaction without touching storage. The adapter
//! must supply both complete source and destination days and recheck the
//! snapshot version at commit. Every old ID must survive, even a deletion.
use crate::{
    calendar::parse_instant,
    day::{valid_day, valid_id},
    index::{utc_day, Catalog},
    json::canonical,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

type Members = BTreeMap<String, Vec<String>>;
type SortedDays<'a> = BTreeMap<String, BTreeMap<&'a str, &'a Value>>;

#[derive(Deserialize, Serialize)]
struct Month {
    #[serde(flatten)]
    summary: Catalog,
    members: Members,
}
impl Month {
    fn checked(&self, folder: &str, index: &Catalog) -> Option<()> {
        self.summary.check()?;
        if self.summary.months.keys().any(|m| m != folder)
            || self.summary.counts.get(folder) != index.counts.get(folder)
        {
            return None;
        }
        let mut ids = BTreeSet::new();
        for (key, rows) in &self.members {
            let day = format!("{folder}/{key}");
            if !valid_day(&day)
                || rows.is_empty()
                || self.summary.day_count(&day)? != rows.len() as u64
            {
                return None;
            }
            for id in rows {
                if !valid_id(id)
                    || !ids.insert(id)
                    || self.summary.exceptions.get(id) != index.exceptions.get(id)
                {
                    return None;
                }
            }
        }
        if self.summary.count != ids.len() as u64
            || self.summary.exceptions.keys().any(|id| !ids.contains(id))
        {
            return None;
        }
        Some(())
    }
    fn for_folder(index: &Catalog, folder: &str, members: Members) -> Option<Self> {
        let mut summary = Catalog::empty();
        if let Some(&n) = index.months.get(folder) {
            summary.count = n;
            summary.months.insert(folder.to_owned(), n);
            summary
                .counts
                .insert(folder.to_owned(), *index.counts.get(folder)?);
        }
        for (id, interval) in &index.exceptions {
            if interval.0 == folder {
                summary.exceptions.insert(id.clone(), interval.clone());
            }
        }
        let part = Self { summary, members };
        part.checked(folder, index)?;
        Some(part)
    }
}

pub struct Changes {
    pub files: BTreeMap<String, String>,
    pub removed: Vec<String>,
    pub index: Catalog,
    pub months: BTreeMap<String, String>,
    pub originals: BTreeMap<String, Value>,
}

fn at(value: &Value) -> Option<i64> {
    parse_instant(value.as_str()?.as_bytes())
}
fn group(entries: &[Value]) -> Option<SortedDays<'_>> {
    let mut days = SortedDays::new();
    let mut ids = BTreeSet::new();
    for row in entries {
        let id = row["id"].as_str()?;
        if !valid_id(id) || !ids.insert(id) {
            return None;
        }
        let key = utc_day(at(&row["startedAt"])?)?;
        days.entry(key).or_default().insert(id, row);
    }
    Some(days)
}

pub fn prepare(
    catalog: &Catalog,
    shards: &Value,
    previous: &[Value],
    next: &[Value],
) -> Option<Changes> {
    let before = group(previous)?;
    let after = group(next)?;
    let mut old = previous
        .iter()
        .map(|r| Some((r["id"].as_str()?, r)))
        .collect::<Option<BTreeMap<_, _>>>()?;
    let mut originals = BTreeMap::new();
    let mut index = catalog.clone();
    for entry in next {
        let id = entry["id"].as_str()?;
        let existing = old.remove(id);
        if existing == Some(entry) {
            continue;
        }
        if let Some(row) = existing {
            index.remove(id, at(&row["startedAt"])?)?;
        }
        let end = match entry.get("endedAt")? {
            Value::Null => None,
            time => Some(at(time)?),
        };
        index.add(
            id,
            at(&entry["startedAt"])?,
            end,
            !entry["deletedAt"].is_null(),
        )?;
        originals.insert(
            format!("entries/{id}"),
            existing.cloned().unwrap_or(Value::Null),
        );
    }
    if !old.is_empty() {
        return None;
    }
    index.check()?;
    let mut files = BTreeMap::new();
    let mut removed = Vec::new();
    let mut touched = BTreeSet::new();
    let all = before.keys().chain(after.keys()).collect::<BTreeSet<_>>();
    for day in all {
        let left = before.get(day);
        let right = after.get(day);
        if left == right {
            continue;
        }
        if catalog.day_count(day).unwrap_or(0) != left.map_or(0, |v| v.len() as u64)
            || index.day_count(day).unwrap_or(0) != right.map_or(0, |v| v.len() as u64)
        {
            return None;
        }
        let file = format!("entries/{day}.json");
        if let Some(rows) = right {
            let lines = rows
                .values()
                .map(|v| canonical(v))
                .collect::<Option<Vec<_>>>()?;
            files.insert(file, format!("[\n  {}\n]\n", lines.join(",\n  ")));
        } else {
            removed.push(file);
        }
        touched.insert(&day[..7]);
    }
    let mut months = BTreeMap::new();
    for folder in touched {
        let mut members = if catalog.months.contains_key(folder) && shards.get(folder).is_some() {
            let shard: Month = serde_json::from_str(shards[folder].as_str()?).ok()?;
            shard.checked(folder, catalog)?;
            shard.members
        } else {
            // A full month selection carries the rows instead of a shard.
            if before
                .iter()
                .filter(|(k, _)| k.starts_with(folder))
                .map(|(_, v)| v.len() as u64)
                .sum::<u64>()
                != catalog.months.get(folder).copied().unwrap_or(0)
            {
                return None;
            }
            Members::new()
        };
        for (day, rows) in before.iter().filter(|(d, _)| d.starts_with(folder)) {
            if let Some(mut stored) = members.remove(&day[8..]) {
                stored.sort();
                if stored.iter().map(String::as_str).ne(rows.keys().copied()) {
                    return None;
                }
            }
        }
        for (day, rows) in after.iter().filter(|(d, _)| d.starts_with(folder)) {
            members.insert(
                day[8..].to_owned(),
                rows.keys().map(|id| id.to_string()).collect(),
            );
        }
        let part = Month::for_folder(&index, folder, members)?;
        months.insert(folder.to_owned(), serde_json::to_string(&part).ok()?);
    }
    Some(Changes {
        files,
        removed,
        index,
        months,
        originals,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn row(id: &str, at: &str) -> Value {
        json!({"id":id,"startedAt":at,"endedAt":null,"deletedAt":null})
    }
    #[test]
    fn move_needs_complete_destination_and_retains_unselected_days() {
        let a = row("sample-01", "2026-01-30T03:20:00Z");
        let b = row("sample-02", "2026-01-31T03:20:00Z");
        let c = row("sample-03", "2026-02-01T03:20:00Z");
        let first = prepare(
            &Catalog::empty(),
            &Value::Null,
            &[],
            &[a, b.clone(), c.clone()],
        )
        .unwrap();
        let saved = json!(first.months);
        let moved = row("sample-02", "2026-02-01T12:00:00Z");
        let only = std::slice::from_ref(&b);
        assert!(prepare(&first.index, &saved, only, std::slice::from_ref(&moved)).is_none());
        assert!(prepare(&first.index, &saved, only, &[]).is_none());
        let patch = prepare(&first.index, &saved, &[b.clone(), c.clone()], &[moved, c]).unwrap();
        assert_eq!(patch.index.count, 3);
        assert_eq!(patch.removed, ["entries/2026/01/31.json"]);
        assert_eq!(patch.originals.len(), 1);
        assert_eq!(patch.originals["entries/sample-02"], b);
        assert!(patch.files["entries/2026/02/01.json"].contains("sample-03"));
        let january: Month = serde_json::from_str(&patch.months["2026/01"]).unwrap();
        assert_eq!(january.members["30"], ["sample-01"]);
        assert_eq!(january.summary.count, 1);
    }
    #[test]
    fn damaged_shard_cannot_become_the_next_checkpoint() {
        let inputs = [
            row("sample-01", "2026-01-30T03:20:00Z"),
            row("sample-02", "2026-01-31T03:20:00Z"),
        ];
        let initial = prepare(&Catalog::empty(), &Value::Null, &[], &inputs).unwrap();
        let mut changed = inputs[0].clone();
        changed["deletedAt"] = json!("2026-02-01T09:00:00Z");
        for shard in [
            Value::Null,
            json!({"2026/01":"{}"}),
            json!({"2026/01":initial.months["2026/01"].replace("sample-02","sample-01")}),
        ] {
            assert!(prepare(
                &initial.index,
                &shard,
                &inputs[..1],
                std::slice::from_ref(&changed)
            )
            .is_none());
        }
        let saved = prepare(
            &initial.index,
            &json!(initial.months),
            &inputs[..1],
            &[changed],
        )
        .unwrap();
        assert_eq!(saved.index.count, 2);
        assert!(!saved.index.exceptions["sample-01"].3);
    }
}
