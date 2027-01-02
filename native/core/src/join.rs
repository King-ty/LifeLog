//! Join catalogs with no common ancestor. A same-ID row always keeps its
//! history. Only a unique semantic match may supply a different ID.
use crate::json::canonical;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

type Files = BTreeMap<String, Value>;
type Mapping = BTreeMap<String, String>;

pub fn shape(row: &Value) -> Value {
    let mut item = row.clone();
    if let Some(fields) = item.as_object_mut() {
        for key in ["id", "createdAt", "updatedAt"] {
            fields.remove(key);
        }
    }
    item
}
fn taxonomy(folder: &str, local: &Files, remote: &Files, files: &mut Files) -> Option<Mapping> {
    let prefix = format!("{folder}/");
    let mut lookup = BTreeMap::new();
    for (path, item) in remote
        .range(prefix.clone()..)
        .take_while(|(k, _)| k.starts_with(&prefix))
    {
        if !local.contains_key(path) {
            let key = canonical(&shape(item))?;
            lookup
                .entry(key)
                .and_modify(|v| *v = None)
                .or_insert(Some(item));
        }
    }
    let mut ids = Mapping::new();
    for (_, item) in local
        .range(prefix.clone()..)
        .take_while(|(k, _)| k.starts_with(&prefix))
    {
        let mut path = Vec::new();
        let mut unresolved = BTreeSet::new();
        let mut current = item;
        loop {
            let id = current["id"].as_str()?;
            if ids.contains_key(id) {
                break;
            }
            if !unresolved.insert(id) {
                return None;
            }
            path.push(current);
            if folder != "categories" || current["parentId"].is_null() {
                break;
            }
            let parent = current["parentId"].as_str()?;
            current = local.get(&format!("{prefix}{parent}.json"))?;
        }
        for row in path.into_iter().rev() {
            let id = row["id"].as_str()?;
            let mut mapped = row.clone();
            if folder == "categories" {
                mapped["parentId"] = match row["parentId"].as_str() {
                    Some(parent) => json!(ids.get(parent)?),
                    None => Value::Null,
                };
            }
            if !remote.contains_key(&format!("{prefix}{id}.json")) {
                if let Some(Some(target)) = lookup.get(&canonical(&shape(&mapped))?) {
                    mapped = (*target).clone();
                }
            }
            let key = mapped["id"].as_str()?;
            ids.insert(id.into(), key.into());
            files.insert(format!("{prefix}{key}.json"), mapped);
        }
    }
    Some(ids)
}
pub struct Joined {
    pub files: Files,
    pub categories: Mapping,
    pub tags: Mapping,
}
impl Joined {
    fn refs(categories: &Mapping, tags: &Mapping, row: &mut Value) -> Option<()> {
        if let Some(key) = row["categoryId"].as_str() {
            row["categoryId"] = json!(categories.get(key)?);
        }
        let mut seen = BTreeSet::new();
        let mut list = Vec::new();
        for value in row["tagIds"].as_array()? {
            let id = tags.get(value.as_str()?)?;
            if seen.insert(id) {
                list.push(json!(id));
            }
        }
        row["tagIds"] = Value::Array(list);
        Some(())
    }
    pub fn entry(&self, row: &mut Value) -> Option<()> {
        Self::refs(&self.categories, &self.tags, row)
    }
    pub fn prepare(local: &Files, remote: &Files) -> Option<Self> {
        let mut files = Files::new();
        let categories = taxonomy("categories", local, remote, &mut files)?;
        let tags = taxonomy("tags", local, remote, &mut files)?;
        for (path, item) in local {
            let mut row = item.clone();
            match path.split('/').next()? {
                "categories" | "tags" => continue,
                "preferences.json" => row = remote.get(path)?.clone(),
                "manifest.json" => {
                    row = remote.get(path)?.clone();
                    let mut features = BTreeSet::new();
                    for manifest in [item, &row] {
                        for v in manifest["requiredFeatures"].as_array()? {
                            features.insert(v.as_str()?);
                        }
                    }
                    row["requiredFeatures"] = json!(features);
                }
                "templates" | "plans" | "plan-series" | "tasks" | "habits" => {
                    Self::refs(&categories, &tags, &mut row)?;
                    if path.starts_with("habits/") {
                        for goal in row["goals"].as_array_mut()? {
                            if !goal["match"].is_null() {
                                let ids = if goal["match"]["by"] == "category" {
                                    &categories
                                } else {
                                    &tags
                                };
                                goal["match"]["id"] =
                                    json!(ids.get(goal["match"]["id"].as_str()?)?);
                            }
                        }
                    }
                }
                _ => {}
            }
            files.insert(path.clone(), row);
        }
        Some(Self {
            files,
            categories,
            tags,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn catalog(ids: [&str; 3]) -> Files {
        let [parent, child, tag] = ids;
        Files::from([
            (
                "manifest.json".into(),
                json!({"workspaceId":parent,"requiredFeatures":["a"]}),
            ),
            ("preferences.json".into(), json!({"zone":parent})),
            (
                format!("categories/{parent}.json"),
                json!({"id":parent,"name":"Study","parentId":null}),
            ),
            (
                format!("categories/{child}.json"),
                json!({"id":child,"name":"Learn","parentId":parent}),
            ),
            (format!("tags/{tag}.json"), json!({"id":tag,"name":"Focus"})),
        ])
    }
    #[test]
    fn rekeys_parents_before_children_and_updates_every_reference() {
        let mut left = catalog(["z", "a", "t"]);
        let right = catalog(["p", "c", "r"]);
        let entry = json!({"categoryId":"a","tagIds":["t"]});
        for folder in ["plans", "plan-series", "templates", "tasks"] {
            left.insert(format!("{folder}/id.json"), entry.clone());
        }
        left.insert("habits/h.json".into(),json!({"categoryId":"a","tagIds":["t"],"goals":[{"match":{"by":"category","id":"a"}},{"match":{"by":"tag","id":"t"}}]}));
        let mapping = Joined::prepare(&left, &right).unwrap();
        let mut row = entry;
        mapping.entry(&mut row).unwrap();
        assert_eq!(row, json!({"categoryId":"c","tagIds":["r"]}));
        for folder in ["plans", "plan-series", "templates", "tasks"] {
            assert_eq!(mapping.files[&format!("{folder}/id.json")], row);
        }
        let goals = &mapping.files["habits/h.json"]["goals"];
        assert_eq!(goals[0]["match"]["id"], "c");
        assert_eq!(goals[1]["match"]["id"], "r");
        assert_eq!(mapping.files["categories/c.json"]["parentId"], "p");
        assert_eq!(mapping.files["preferences.json"], right["preferences.json"]);
    }
    #[test]
    fn ambiguous_names_never_replace_ids_or_tombstones() {
        let mut left = catalog(["z", "a", "t"]);
        let mut right = catalog(["p", "c", "r"]);
        right.insert("tags/d.json".into(), json!({"id":"d","name":"Focus"}));
        right.insert(
            "categories/z.json".into(),
            json!({"id":"z","name":"Study","parentId":null,"deletedAt":"then"}),
        );
        let mapping = Joined::prepare(&left, &right).unwrap();
        assert_eq!(mapping.tags["t"], "t");
        assert_eq!(mapping.categories["z"], "z");
        assert_eq!(mapping.categories["a"], "a");
        left.get_mut("categories/z.json").unwrap()["parentId"] = json!("a");
        assert!(Joined::prepare(&left, &right).is_none());
    }
}
