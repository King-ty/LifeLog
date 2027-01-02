//! Review one selected conflict or all members of a structural edit. If one
//! local value moved on, refresh the candidates and preserve the prior values
//! without accepting any part of the selection.
use crate::json::same_content;
use serde_json::Value;
use std::collections::BTreeSet;

pub struct Review {
    pub pending: Vec<Value>,
    pub apply: Vec<(String, String, Value)>,
    pub grouped: bool,
    pub stale: bool,
}
pub fn catalog_path(table: &str, key: &str) -> Option<String> {
    if table == "preferences" && key == "preferences" {
        return Some("preferences.json".into());
    }
    if !crate::day::valid_id(key) {
        return None;
    }
    let folder = match table {
        "habitLogs" => "habit-logs",
        "planSeries" => "plan-series",
        "projectBudgets" => "project-budgets",
        "categories" | "tags" | "tasks" | "notes" | "plans" | "projects" | "habits"
        | "templates" => table,
        _ => return None,
    };
    Some(format!("{folder}/{key}.json"))
}
pub fn selected<'a>(all: &'a [Value], id: &str) -> Option<Vec<&'a Value>> {
    let c = all.iter().find(|v| v["id"] == id)?;
    let Some(group) = c["groupId"].as_str().filter(|g| !g.is_empty()) else {
        return Some(vec![c]);
    };
    Some(all.iter().filter(|v| v["groupId"] == group).collect())
}
pub fn resolve(
    all: &[Value],
    id: &str,
    side: &str,
    mut current: impl FnMut(&str, &str) -> Option<Value>,
) -> Option<Review> {
    if !matches!(side, "local" | "remote") {
        return None;
    }
    let active = selected(all, id)?;
    let grouped = active[0]["groupId"].as_str().is_some_and(|v| !v.is_empty());
    let mut pending = all.to_vec();
    let mut apply = Vec::new();
    let mut stale = false;
    let mut chosen = BTreeSet::new();
    for c in active {
        let cid = c["id"].as_str()?;
        let table = c["collection"].as_str()?;
        let key = c["entityId"].as_str()?;
        if (grouped && table != "entries") || !chosen.insert(cid) {
            return None;
        }
        let local = current(table, key)?;
        if !same_content(&local, &c["local"]) {
            let item = pending.iter_mut().find(|v| v["id"] == cid)?;
            let old = item["local"].take();
            if item["previousLocal"].is_null() {
                item["previousLocal"] = Value::Array(vec![])
            }
            item["previousLocal"].as_array_mut()?.push(old);
            item["local"] = local;
            stale = true;
        }
        apply.push((table.to_owned(), key.to_owned(), c.get(side)?.clone()));
    }
    if stale {
        apply.clear()
    } else {
        pending.retain(|c| !c["id"].as_str().is_some_and(|item| chosen.contains(item)));
    }
    Some(Review {
        pending,
        apply,
        grouped,
        stale,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn no_partial_resolution_on_a_later_edit() {
        let all = vec![
            json!({"id":"entry-one","collection":"entries","entityId":"first","groupId":"group","local":{"v":1},"remote":{"v":10}}),
            json!({"id":"entry-two","collection":"entries","entityId":"second","groupId":"group","local":{"v":2},"remote":{"v":20}}),
            json!({"id":"unrelated","collection":"preferences","entityId":"preferences"}),
        ];
        let read = |_: &str, key: &str| {
            Some(if key == "first" {
                json!({"v":1,"updatedAt":"later"})
            } else {
                json!({"v":3})
            })
        };
        let r = resolve(&all, "entry-one", "remote", read).unwrap();
        assert!(r.grouped && r.stale && r.apply.is_empty());
        assert_eq!(r.pending[1]["previousLocal"], json!([{"v":2}]));
        assert_eq!(r.pending[1]["local"]["v"], 3);
        assert_eq!(r.pending[0], all[0]);
        let next = resolve(&r.pending, "entry-two", "remote", read).unwrap();
        assert!(!next.stale);
        assert_eq!(next.pending, all[2..]);
        assert_eq!(next.apply.len(), 2);
    }
}
