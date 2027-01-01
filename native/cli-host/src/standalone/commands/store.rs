use super::{wire::instant, Args};
use jiff::{tz::TimeZone, Timestamp};
use lifelog_cli_host::Host;
use lifelog_core::{
    day,
    index::{Catalog, Selection},
};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    env,
    path::{Path, PathBuf},
};

pub struct Store {
    host: Host,
    pub root: PathBuf,
    trace: bool,
}
#[derive(Clone)]
pub struct View {
    pub version: String,
    pub anchors: BTreeMap<String, String>,
    pub meta: Value,
    pub entries: Vec<Value>,
    pub files: BTreeMap<String, Value>,
}
pub struct Index {
    pub stamp: String,
    pub catalog: Catalog,
}
pub fn present(root: &Path) -> bool {
    [
        "manifest.json",
        ".timeflow-local/state.json",
        ".timeflow-local/transaction.json",
    ]
    .iter()
    .any(|p| root.join(p).symlink_metadata().is_ok_and(|s| s.is_file()))
}
impl Store {
    pub fn open(args: &Args) -> Option<Self> {
        let root = args.root()?;
        if !present(&root) {
            return None;
        }
        let host = Host::new(
            Some(root.clone()),
            Some(root.join(".timeflow-local/cache")),
            env::var("LIFELOG_HOST_EPHEMERAL_VAULT").as_deref() == Ok("1")
                || env::var("NODE_ENV").as_deref() == Ok("test"),
        );
        Some(Self {
            host,
            root,
            trace: env::var("LIFELOG_HOST_TRACE").as_deref() == Ok("1"),
        })
    }
    pub fn call(&self, operation: &str, args: Value) -> Result<Value, String> {
        if self.trace {
            eprintln!("[lifelog-host] -> {operation}");
        }
        self.host.call(operation, args)
    }
    pub fn index(&self) -> Option<Index> {
        let data = self
            .call("workspace_catalog", json!({"rebuild":false}))
            .ok()?;
        if data["fresh"] != false || !data["repair"].is_null() {
            return None;
        }
        let stamp = data["stamp"].as_str()?.to_owned();
        let catalog = Catalog::parse(data["body"].as_str()?)?;
        Some(Index { stamp, catalog })
    }
    pub fn view(&self, index: &Index, scope: &Selection) -> Option<View> {
        let snapshot = self
            .call(
                "workspace_select",
                json!({"stamp":index.stamp,"selection":scope}),
            )
            .ok()?;
        View::decode(&index.catalog, scope, snapshot)
    }
}

fn supported(manifest: &Value) -> Option<()> {
    if manifest["format"] != "timelog" || manifest["schemaVersion"] != 1 {
        return None;
    }
    manifest["workspaceId"].as_str()?;
    let features = manifest["requiredFeatures"].as_array()?;
    if !features.iter().any(|f| f == "entry-days-v1") {
        return None;
    }
    for f in features {
        if !matches!(
            f.as_str()?,
            "entries-v1"
                | "entry-days-v1"
                | "taxonomy-v1"
                | "tasks-v1"
                | "daily-notes-v1"
                | "plans-v1"
                | "recurring-plans-v1"
                | "reminders-v1"
                | "plan-outcomes-v1"
                | "recurring-tasks-v1"
                | "task-times-v1"
                | "projects-v1"
                | "habits-v1"
                | "time-goals-v1"
                | "entry-organization-v1"
                | "activity-templates-v1"
        ) {
            return None;
        }
    }
    Some(())
}
impl View {
    fn decode(index: &Catalog, scope: &Selection, mut snapshot: Value) -> Option<Self> {
        let version = snapshot["version"].as_str()?.to_owned();
        let mut anchors = BTreeMap::new();
        let mut files = BTreeMap::new();
        let mut entries = Vec::new();
        let mut ids = BTreeSet::new();
        let mut found = Catalog::empty();
        let mut folders = BTreeMap::<&str, BTreeSet<String>>::new();
        let raw = snapshot["files"].as_object()?;
        for (path, body) in raw {
            let body = body.as_str()?;
            if path.starts_with("entries/") {
                let date = path.strip_prefix("entries/")?.strip_suffix(".json")?;
                if !day::valid_day(date) {
                    return None;
                }
                let rows: Vec<Value> = serde_json::from_str(body).ok()?;
                if rows.is_empty() || index.day_count(date)? != rows.len() as u64 {
                    return None;
                }
                for row in rows {
                    let id = row["id"].as_str()?;
                    let start = instant(&row["startedAt"])?;
                    let end = if row["endedAt"].is_null() {
                        None
                    } else {
                        Some(instant(&row["endedAt"])?)
                    };
                    if !ids.insert(id.to_owned()) || lifelog_core::index::utc_day(start)? != date {
                        return None;
                    }
                    found.add(id, start, end, !row["deletedAt"].is_null())?;
                    if found.exceptions.get(id) != index.exceptions.get(id) {
                        return None;
                    }
                    entries.push(row);
                }
            } else {
                if matches!(path.as_str(), "manifest.json" | "preferences.json") {
                    anchors.insert(path.to_owned(), body.to_owned());
                }
                let entity: Value = serde_json::from_str(body).ok()?;
                if let Some((folder, _)) = path.split_once('/') {
                    let id = entity["id"].as_str()?;
                    if !folders.entry(folder).or_default().insert(id.to_owned()) {
                        return None;
                    }
                }
                files.insert(path.clone(), entity);
            }
        }
        for folder in &scope.folders {
            if found.counts.get(folder) != index.counts.get(folder) {
                return None;
            }
        }
        for day in &scope.days {
            if found.day_count(day).unwrap_or(0) != index.day_count(day).unwrap_or(0) {
                return None;
            }
        }
        let manifest = files.get("manifest.json")?;
        supported(manifest)?;
        // A selected exception missing from a day with the same row count
        // must invalidate the selection, too.
        for (id, (folder, start, _, _)) in &index.exceptions {
            let key = lifelog_core::index::utc_day(*start)?;
            if (scope.ids.contains(id)
                || scope.folders.contains(folder)
                || scope.days.contains(&key)
                || found.day_count(&key).unwrap_or(0) > 0)
                && found.exceptions.get(id) != index.exceptions.get(id)
            {
                return None;
            }
        }
        let feature = |name: &str| {
            manifest["requiredFeatures"]
                .as_array()?
                .iter()
                .any(|f| f == name)
                .then_some(())
        };
        content_check(&files)?;
        let mut zones = BTreeSet::new();
        let check = |folder: &str, id: &str| folders.get(folder)?.contains(id).then_some(());
        for row in &entries {
            instant(&row["createdAt"])?;
            row["description"].as_str()?;
            row.get("endedAt")?;
            row.get("taskId")?;
            row.get("planId")?;
            if !row["habitId"].is_null() {
                feature("habits-v1")?;
                let file = format!("habits/{}.json", row["habitId"].as_str()?);
                if files.get(&file)?["kind"] != "duration" {
                    return None;
                }
            }
            let edit = &row["extensions"]["timeflow.entryEdit"];
            if !edit.is_null() {
                feature("entry-organization-v1")?;
                let members = edit["members"].as_array()?;
                let mut unique = BTreeSet::new();
                if !day::valid_id(edit["id"].as_str()?)
                    || !(3..=101).contains(&members.len())
                    || !members.contains(&row["id"])
                {
                    return None;
                }
                for member in members {
                    let id = member.as_str()?;
                    if !day::valid_id(id) || !unique.insert(id) {
                        return None;
                    }
                }
            }
            for (key, folder) in [
                ("taskId", "tasks"),
                ("planId", "plans"),
                ("categoryId", "categories"),
                ("projectId", "projects"),
                ("habitId", "habits"),
            ] {
                if !row[key].is_null() {
                    check(folder, row[key].as_str()?)?;
                }
            }
            for tag in row["tagIds"].as_array()? {
                check("tags", tag.as_str()?)?;
            }
            zones.insert(row["startTimeZone"].as_str()?);
            if !row["endedAt"].is_null() {
                zones.insert(row["endTimeZone"].as_str()?);
            }
        }
        for zone in zones {
            TimeZone::get(zone).ok()?;
        }
        let meta = snapshot["meta"].take();
        meta["deviceId"].as_str()?;
        meta["revision"].as_u64()?;
        Some(Self {
            version,
            anchors,
            entries,
            meta,
            files,
        })
    }
}

pub fn content_check(files: &BTreeMap<String, Value>) -> Option<()> {
    lifelog_core::content::validate(files, &|name, t| {
        let zone = TimeZone::get(name).ok()?;
        match t {
            None => Some(String::new()),
            Some(ms) => Some(
                Timestamp::from_millisecond(ms)
                    .ok()?
                    .to_zoned(zone)
                    .date()
                    .to_string(),
            ),
        }
    })
}
