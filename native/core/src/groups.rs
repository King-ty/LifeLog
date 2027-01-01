//! Split, merge and undo receipts form connected sets of stable entry IDs.
//! Resolve an entire set on one side even when its rows arrived in different
//! ZIP members, days, or sync windows.
use crate::day::valid_id;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
pub struct Groups {
    parent: BTreeMap<String, String>,
}
impl Groups {
    fn find(&mut self, id: &str) -> String {
        let mut current = id;
        while let Some(parent) = self.parent.get(current) {
            if parent == current {
                break;
            }
            current = parent;
        }
        let root = current.to_owned();
        if current != id {
            self.parent.insert(id.to_owned(), root.clone());
        }
        root
    }
    pub fn observe(&mut self, row: &Value) -> Option<()> {
        let Some(values) = row["extensions"]["timeflow.entryEdit"]["members"].as_array() else {
            return Some(());
        };
        let id = row["id"].as_str()?;
        self.parent
            .entry(id.to_owned())
            .or_insert_with(|| id.to_owned());
        let mut root = self.find(id);
        for value in values {
            let member = value.as_str()?;
            if !valid_id(member) {
                return None;
            }
            let other = self.find(member);
            if root != other {
                if other < root {
                    self.parent.insert(root, other.clone());
                    root = other;
                } else {
                    self.parent.insert(other, root.clone());
                }
            }
            self.parent
                .entry(member.to_owned())
                .or_insert_with(|| root.clone());
        }
        Some(())
    }

    /// Return only sets touched by a conflict. Select a stable name from all
    /// members, not just the ones whose individual fields conflicted.
    pub fn selected(mut self, conflicts: &[Value]) -> BTreeMap<String, Vec<String>> {
        let names = conflicts
            .iter()
            .filter(|c| c["collection"] == "entries")
            .filter_map(|c| c["entityId"].as_str())
            .filter_map(|id| {
                if self.parent.contains_key(id) {
                    Some(self.find(id))
                } else {
                    None
                }
            })
            .collect::<BTreeSet<_>>();
        let mut groups = BTreeMap::<String, Vec<String>>::new();
        if names.is_empty() {
            return groups;
        }
        let ids = self.parent.keys().cloned().collect::<Vec<_>>();
        for id in ids {
            let root = self.find(&id);
            if names.contains(&root) {
                groups
                    .entry(format!("entry-edit:{root}"))
                    .or_default()
                    .push(id);
            }
        }
        groups
    }
}
pub fn grouped(
    group: &str,
    id: &str,
    base: &Value,
    local: &Value,
    remote: &Value,
) -> Option<Value> {
    let value = [local, remote, base].into_iter().find(|v| !v.is_null())?;
    let mut missing = value.clone();
    missing["deletedAt"] = value["updatedAt"].clone();
    let mut c = crate::reconcile::conflict(
        "entries",
        id,
        base,
        if local.is_null() { &missing } else { local },
        if remote.is_null() { &missing } else { remote },
    );
    c["groupId"] = json!(group);
    Some(c)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transitive_membership_includes_tombstones() {
        let mut g = Groups::default();
        for (id, other) in [("member-c", "member-b"), ("member-a", "member-b")] {
            g.observe(&json!({"id":id,"extensions":{"timeflow.entryEdit":{"members":[other,id]}}}))
                .unwrap();
        }
        let result = g.selected(&[json!({"entityId":"member-c","collection":"entries"})]);
        assert_eq!(
            result["entry-edit:member-a"],
            ["member-a", "member-b", "member-c"]
        );
        let remote = json!({"updatedAt":"example"});
        let c = grouped(
            "entry-edit:member-a",
            "member-c",
            &Value::Null,
            &Value::Null,
            &remote,
        )
        .unwrap();
        assert_eq!(c["local"]["deletedAt"], "example");
    }
}
