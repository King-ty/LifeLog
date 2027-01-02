//! Plan the selected rows. Historic data, descriptions and arbitrary JSON
//! remain in the host. Equal attributes are compared there by canonical value.
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Mode {
    Split,
    Merge,
    Bulk,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Arrange {
    mode: Mode,
    intervals: Vec<[f64; 2]>,
    at: Option<f64>,
    same: bool,
    has_category: bool,
    category_valid: bool,
    tags: Option<String>,
    valid_names: bool,
    has_name: bool,
}

impl Arrange {
    pub fn preview(&self) -> Value {
        let intervals = &self.intervals;
        let mut order: Vec<usize> = (0..intervals.len()).collect();
        if order.is_empty() || order.len() > 100 {
            return json!({"error":"entryEdit.selection"});
        }
        order.sort_by(|&a, &b| intervals[a][0].total_cmp(&intervals[b][0]));
        match self.mode {
            Mode::Split => {
                let [start, end] = intervals[0];
                if order.len() != 1 || !self.at.is_some_and(|at| start < at && at < end) {
                    return json!({"error":"entryEdit.splitTime"});
                }
            }
            Mode::Merge => {
                if order.len() < 2 {
                    return json!({"error":"entryEdit.mergeCount"});
                }
                if !self.same {
                    return json!({"error":"entryEdit.attributes"});
                }
                if order
                    .windows(2)
                    .any(|pair| intervals[pair[0]][1] != intervals[pair[1]][0])
                {
                    return json!({"error":"entryEdit.adjacent"});
                }
            }
            Mode::Bulk => {
                if !self.has_category && self.tags.is_none() {
                    return json!({"error":"entryEdit.empty"});
                }
                if !self.category_valid {
                    return json!({"error":"entryEdit.category"});
                }
                if let Some(mode) = self.tags.as_deref() {
                    if !self.valid_names
                        || !(mode == "replace"
                            || (matches!(mode, "add" | "remove") && self.has_name))
                    {
                        return json!({"error":"entryEdit.tags"});
                    }
                }
            }
        }
        let total = order
            .iter()
            .fold(0., |total, &i| total + intervals[i][1] - intervals[i][0]);
        json!({"order":order,"totalMs":total})
    }
}

/// Match the actual entity ID ordering. Only opaque ASCII tag IDs are used.
/// Removal retains the unaffected order, addition forms a sorted union.
pub fn tags(mode: &str, current: Vec<String>, selected: Vec<String>) -> Option<Value> {
    use std::collections::BTreeSet;
    let result = match mode {
        "add" => current
            .into_iter()
            .chain(selected)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect(),
        "remove" => {
            let omit = selected.into_iter().collect::<BTreeSet<_>>();
            current
                .into_iter()
                .filter(|id| !omit.contains(id))
                .collect()
        }
        "replace" => selected,
        _ => return None,
    };
    Some(json!(result))
}

#[derive(serde::Serialize)]
pub struct Bulk {
    pub changed: bool,
    pub rows: Vec<Value>,
}

/// The host resolves names to stable IDs before editing. The handler
/// owns the patch and stamps the entire selection only if it changes.
pub fn bulk(rows: &[Value], request: &Value, selected: &[String], at: &str) -> Option<Bulk> {
    let mode = request["tags"]["mode"].as_str();
    if !request["tags"].is_null() && mode.is_none() {
        return None;
    }
    let mut changed = false;
    let mut next = rows.to_vec();
    for row in &mut next {
        if !row.is_object() {
            return None;
        }
        let previous = row.clone();
        if let Some(category) = request.get("categoryId") {
            row["categoryId"] = category.clone();
        }
        if let Some(mode) = mode {
            let current = serde_json::from_value(row["tagIds"].clone()).ok()?;
            row["tagIds"] = tags(mode, current, selected.to_vec())?;
        }
        changed |= previous != *row;
        row["updatedAt"] = json!(at);
    }
    Some(Bulk {
        changed,
        rows: next,
    })
}

/// Ignore the previous structural edit identifier when comparing rows for
/// a merge. Never ignore arbitrary user extensions.
pub fn attributes(row: &Value) -> Option<Value> {
    let mut ext = row.get("extensions").cloned().unwrap_or_else(|| json!({}));
    ext.as_object_mut()?.remove("timeflow.entryEdit");
    let mut tags = row["tagIds"]
        .as_array()?
        .iter()
        .map(Value::as_str)
        .collect::<Option<Vec<_>>>()?;
    tags.sort();
    Some(
        json!({"description":row["description"],"categoryId":row["categoryId"],
        "tagIds":tags,"taskId":row["taskId"],"planId":row["planId"],
        "projectId":row["projectId"],"habitId":row["habitId"],"extensions":ext}),
    )
}

/// Consume a chronological selection already approved by Arrange. The host
/// supplies IDs once, including the operation ID used across all tombstones.
pub fn replace(
    before: &[Value],
    cut: Option<(&str, &str)>,
    device: &str,
    at: &str,
    operation: &str,
    output_ids: &[String],
) -> Option<Vec<Value>> {
    let first = before.first()?;
    if output_ids.len() != if cut.is_some() { 2 } else { 1 } {
        return None;
    }
    let mut members = before
        .iter()
        .map(|row| row["id"].as_str())
        .collect::<Option<Vec<_>>>()?;
    members.extend(output_ids.iter().map(String::as_str));
    members.sort();
    if members.windows(2).any(|pair| pair[0] == pair[1]) {
        return None;
    }
    let marker = json!({"id":operation,"members":members});
    let mut after = before.to_vec();
    for row in &mut after {
        row["deletedAt"] = json!(at);
    }
    for (i, id) in output_ids.iter().enumerate() {
        let mut row = first.clone();
        row["id"] = json!(id);
        row["createdAt"] = json!(at);
        row["createdOnDeviceId"] = json!(device);
        row["source"] = json!("manual");
        match cut {
            Some((time, zone)) if i == 0 => {
                row["endedAt"] = json!(time);
                row["endTimeZone"] = json!(zone);
            }
            Some((time, zone)) => {
                row["startedAt"] = json!(time);
                row["startTimeZone"] = json!(zone);
            }
            None => {
                row["endedAt"] = before.last()?["endedAt"].clone();
                row["endTimeZone"] = before.last()?["endTimeZone"].clone();
            }
        }
        after.push(row);
    }
    for row in &mut after {
        row["updatedAt"] = json!(at);
        if row["extensions"].is_null() {
            row["extensions"] = json!({});
        }
        row["extensions"]
            .as_object_mut()?
            .insert("timeflow.entryEdit".into(), marker.clone());
    }
    Some(after)
}

/// Snapshot equality is evaluated against the host transaction before this
/// call. Every affected ID must still be present and free of conflicts.
/// A missing source means the operation created this row, so undo must
/// leave a tombstone even when another device already saw the result.
#[derive(Deserialize)]
pub struct Undo {
    pub before: Vec<String>,
    pub after: Vec<(String, bool, bool)>,
}

impl Undo {
    pub fn sources(&self) -> Option<Vec<Option<usize>>> {
        use std::collections::{BTreeMap, BTreeSet};
        let sources = self
            .before
            .iter()
            .enumerate()
            .map(|(i, id)| (id, i))
            .collect::<BTreeMap<_, _>>();
        if self.after.is_empty() || sources.len() != self.before.len() {
            return None;
        }
        let mut seen = BTreeSet::new();
        let mut rows = Vec::with_capacity(self.after.len());
        for (id, matches, conflict) in &self.after {
            if !matches || *conflict || !seen.insert(id) {
                return None;
            }
            rows.push(sources.get(id).copied());
        }
        self.before
            .iter()
            .all(|id| seen.contains(id))
            .then_some(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn order_is_stable_and_ends_must_touch() {
        let mut plan = Arrange {
            mode: Mode::Merge,
            intervals: vec![[10., 20.], [0., 10.]],
            at: None,
            same: true,
            has_category: false,
            category_valid: true,
            tags: None,
            valid_names: false,
            has_name: false,
        };
        assert_eq!(plan.preview(), json!({"order":[1,0],"totalMs":20.}));
        plan.intervals[0][0] = 9.;
        assert_eq!(plan.preview()["error"], "entryEdit.adjacent");
        plan.same = false;
        assert_eq!(plan.preview()["error"], "entryEdit.attributes");
    }
    #[test]
    fn removal_preserves_order_and_addition_is_a_set() {
        let rows = vec!["c".to_string(), "a".to_string(), "b".to_string()];
        assert_eq!(
            tags("remove", rows.clone(), vec!["a".into()]),
            Some(json!(["c", "b"]))
        );
        assert_eq!(
            tags("add", rows, vec!["b".into()]),
            Some(json!(["a", "b", "c"]))
        );
    }
}
