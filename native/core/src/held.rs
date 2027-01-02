//! Dependency closure for a conflict review. Include links from *all*
//! versions, including links an unsent change just removed.
use crate::day::valid_id;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

#[derive(Default)]
pub struct Dependencies(BTreeMap<String, BTreeSet<String>>);
pub type Selection = BTreeSet<String>;

pub fn key(collection: &str, id: &Value) -> Option<String> {
    let id = id.as_str().filter(|id| valid_id(id))?;
    Some(format!("{collection}/{id}"))
}
impl Dependencies {
    pub fn observe(&mut self, name: &str, row: &Value) -> Option<()> {
        let child = key(name, &row["id"])?;
        let mut link = |target: &str, reference: &Value, paired: bool| -> Option<()> {
            if reference.is_null() {
                return Some(());
            }
            let parent = key(target, reference)?;
            self.0
                .entry(parent.clone())
                .or_default()
                .insert(child.clone());
            if paired {
                self.0.entry(child.clone()).or_default().insert(parent);
            }
            Some(())
        };
        for (collection, field, paired) in [
            ("categories", "parentId", false),
            ("categories", "categoryId", false),
            ("projects", "projectId", false),
            ("habits", "habitId", false),
            ("tasks", "taskId", name == "plans"),
            ("plans", "planId", false),
            ("plans", "scheduledPlanId", true),
            ("tasks", "nextTaskId", true),
        ] {
            link(collection, &row[field], paired)?;
        }
        link("planSeries", &row["occurrence"]["seriesId"], false)?;
        if let Some(tags) = row["tagIds"].as_array() {
            for tag in tags {
                link("tags", tag, false)?;
            }
        }
        if let Some(goals) = row["goals"].as_array() {
            for goal in goals {
                let selector = &goal["match"];
                let collection = if selector["by"] == "tag" {
                    "tags"
                } else {
                    "categories"
                };
                link(collection, &selector["id"], false)?;
            }
        }
        if name == "entries" {
            if let Some(ids) = row["extensions"]["timeflow.entryEdit"]["members"].as_array() {
                for other in ids {
                    link("entries", other, true)?;
                }
            }
        }
        Some(())
    }
    pub fn closure(self, mut chosen: Selection) -> Selection {
        let mut remaining = VecDeque::from_iter(chosen.iter().cloned());
        while let Some(id) = remaining.pop_front() {
            if let Some(children) = self.0.get(&id) {
                for child in children {
                    if chosen.insert(child.clone()) {
                        remaining.push_back(child.clone());
                    }
                }
            }
        }
        chosen
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn previous_links_occurrences_and_groups_stay_together() {
        let mut graph = Dependencies::default();
        for (table, body) in [
            (
                "categories",
                json!({"id":"test-child","parentId":"test-root"}),
            ),
            (
                "habits",
                json!({"id":"test-habit","goals":[{"match":{"by":"category","id":"test-child"}}]}),
            ),
            (
                "plans",
                json!({"id":"test-plan","habitId":"test-habit","taskId":"test-task","occurrence":{"seriesId":"test-series"}}),
            ),
            ("plans", json!({"id":"test-plan","habitId":null})),
            ("tasks", json!({"id":"test-task","nextTaskId":"test-other"})),
            (
                "entries",
                json!({"id":"test-log","taskId":"test-other","extensions":{"timeflow.entryEdit":{"members":["test-link","test-log","test-rest"]}}}),
            ),
            (
                "entries",
                json!({"id":"test-unrelated","projectId":"test-work"}),
            ),
        ] {
            graph.observe(table, &body).unwrap();
        }
        let held = graph.closure(Selection::from(["categories/test-root".into()]));
        for id in [
            "habits/test-habit",
            "plans/test-plan",
            "tasks/test-other",
            "entries/test-link",
            "entries/test-rest",
        ] {
            assert!(held.contains(id));
        }
        assert!(
            !held.contains("entries/test-unrelated") && !held.contains("planSeries/test-series")
        );
    }
}
