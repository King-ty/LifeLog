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
    time::{Duration, Instant},
};

pub struct Store {
    host: Host,
    pub root: PathBuf,
    trace: bool,
    last_lock: super::diagnostics::LastLock,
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
// Use the benchmark's operation labels. Never log a target, branch, file,
// credential or arbitrary command text, even for a malformed request.
fn trace_label<'a>(operation: &'a str, args: &Value) -> &'a str {
    if operation != "git_cache" {
        return operation;
    }
    match args
        .pointer("/operation/command/op")
        .and_then(Value::as_str)
    {
        Some("size") => "git_cache:size",
        Some("clear") => "git_cache:clear",
        Some("inspect") => "git_cache:inspect",
        Some("initTarget") => "git_cache:initTarget",
        Some("fetch") => "git_cache:fetch",
        Some("commit") => "git_cache:commit",
        Some("tree") => "git_cache:tree",
        Some("blobs") => "git_cache:blobs",
        Some("stage") => "git_cache:stage",
        Some("push") => "git_cache:push",
        _ => operation,
    }
}

impl Store {
    pub fn open(args: &Args) -> Option<Self> {
        let root = args.root()?;
        if !present(&root) {
            return None;
        }
        Self::for_command(args, root)
    }
    pub fn for_command(args: &Args, root: PathBuf) -> Option<Self> {
        let mut store = Self::at(root)?;
        store.last_lock = args.last_lock.clone();
        Some(store)
    }
    pub fn at(root: PathBuf) -> Option<Self> {
        let host = Host::new(
            Some(root.clone()),
            Some(root.join(".timeflow-local/cache")),
            env::var("LIFELOG_HOST_EPHEMERAL_VAULT").as_deref() == Ok("1")
                || env::var("NODE_ENV").as_deref() == Ok("test"),
        );
        Some(Self {
            host,
            root,
            last_lock: Default::default(),
            trace: env::var("LIFELOG_HOST_TRACE").as_deref() == Ok("1"),
        })
    }
    pub fn call(&self, operation: &str, args: Value) -> Result<Value, String> {
        if self.trace {
            eprintln!("[lifelog-host] -> {}", trace_label(operation, &args));
        }
        let result = self.host.call(operation, args).map_err(|e| {
            // The shared native store has two older human-readable lock
            // errors. Convert them at the host boundary, never in the UI.
            if e.starts_with("另一个同步任务正在运行") {
                "sync.nativeBusy".into()
            } else if e.starts_with("工作区正在写入") {
                "storage.locked".into()
            } else {
                e
            }
        });
        self.last_lock.record(&result);
        result
    }

    /// A second agent may be delivering the same request. Wait only before
    /// acquiring the lease, so we see the first writer's receipt. Never
    /// retry a command or its write after obtaining the lease.
    pub fn agent_lease(&self) -> Result<Value, &'static str> {
        let deadline = Instant::now() + Duration::from_secs(60);
        let mut delay = Duration::from_millis(80);
        loop {
            match self.call("sync_acquire", Value::Null) {
                Ok(token) if token.as_str().is_some_and(|s| !s.is_empty()) => return Ok(token),
                Err(e)
                    if matches!(
                        e.as_str(),
                        "sync.nativeBusy" | "sync.busy" | "storage.busy" | "storage.locked"
                    ) =>
                {
                    let left = deadline.saturating_duration_since(Instant::now());
                    if left.is_zero() {
                        return Err("busy");
                    }
                    std::thread::sleep(delay.min(left));
                    delay = delay.mul_f32(1.6).min(Duration::from_millis(400));
                }
                _ => return Err("storage"),
            }
        }
    }
    pub fn index(&self) -> Option<Index> {
        let mut rebuild = false;
        for _ in 0..3 {
            let data = self
                .call("workspace_catalog", json!({"rebuild":rebuild}))
                .ok()?;
            let stamp = data["stamp"].as_str()?.to_owned();
            if !data["repair"].is_null() {
                if let Some(catalog) = super::workspace::recover_index(self, &data)? {
                    return Some(Index { stamp, catalog });
                }
                rebuild = false;
            } else if let Some(catalog) = data["body"].as_str().and_then(Catalog::parse) {
                return Some(Index { stamp, catalog });
            } else {
                rebuild = true;
            }
        }
        None
    }
    pub fn month(&self, index: &Index, view: &View, folder: &str) -> Option<Vec<Value>> {
        if self.trace {
            eprintln!("[lifelog-host] -> workspace_month");
        }
        let files = self.host.read_month(&index.stamp, folder).ok()??;
        let mut rows = Vec::new();
        let mut check = lifelog_core::changes::Month::empty();
        for (key, body) in files {
            let day = key.strip_prefix("entries/")?.strip_suffix(".json")?;
            let page: Vec<Value> = serde_json::from_str(&body).ok()?;
            check.add_day(folder, day, &page)?;
            rows.extend(page);
        }
        check.verify(folder, &index.catalog)?;
        validate_rows(&view.files, &rows)?;
        Some(rows)
    }
    pub fn view(&self, index: &Index, scope: &Selection) -> Option<View> {
        let load = || {
            self.call(
                "workspace_select",
                json!({"stamp":index.stamp,"selection":scope}),
            )
            .ok()
        };
        let mut view = View::decode(&index.catalog, scope, load()?)?;
        if scope.write {
            // A summary can remain valid after a single checkpoint is
            // evicted. Never infer that an unselected sibling day is empty.
            let mut folders = BTreeSet::new();
            for key in &scope.days {
                folders.insert(key.get(..7)?.to_owned());
            }
            for row in &view.entries {
                folders.insert(
                    lifelog_core::index::utc_day(instant(&row["startedAt"])?)?[..7].to_owned(),
                );
            }
            if folders.iter().any(|folder| {
                !scope.folders.contains(folder)
                    && index.catalog.months.contains_key(folder)
                    && !view.meta["entryMonths"][folder].is_string()
            }) {
                let data = self
                    .call("workspace_catalog", json!({"rebuild":true}))
                    .ok()?;
                if data["stamp"] != index.stamp
                    || super::workspace::recover_index(self, &data)?? != index.catalog
                {
                    return None;
                }
                view = View::decode(&index.catalog, scope, load()?)?;
            }
        }
        Some(view)
    }
}

pub(super) fn supported(manifest: &Value) -> Option<()> {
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
    pub(super) fn decode(index: &Catalog, scope: &Selection, mut snapshot: Value) -> Option<Self> {
        let version = snapshot["version"].as_str()?.to_owned();
        let mut anchors = BTreeMap::new();
        let mut files = BTreeMap::new();
        let mut entries = Vec::new();
        let mut ids = BTreeSet::new();
        let mut found = Catalog::empty();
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
        content_check(&files)?;
        validate_rows(&files, &entries)?;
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

pub(super) fn validate_rows(files: &BTreeMap<String, Value>, entries: &[Value]) -> Option<()> {
    let manifest = files.get("manifest.json")?;
    let feature = |name: &str| {
        manifest["requiredFeatures"]
            .as_array()?
            .iter()
            .any(|f| f == name)
            .then_some(())
    };

    let mut zones = BTreeSet::new();
    let check = |folder: &str, id: &str| {
        files
            .get(&format!("{folder}/{id}.json"))
            .filter(|row| row["id"] == id)
            .map(|_| ())
    };
    for row in entries {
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

    Some(())
}

#[cfg(test)]
mod trace_tests {
    use super::*;

    #[test]
    fn traces_are_fixed_labels_only() {
        let mut input = json!({"operation":{
            "target":{"branch":"private-branch"},
            "command":{"op":"push","token":"synthetic-only"}
        }});
        assert_eq!(trace_label("git_cache", &input), "git_cache:push");
        assert_eq!(trace_label("workspace_read", &input), "workspace_read");
        input["operation"]["command"]["op"] = json!("push\nprivate-branch");
        assert_eq!(trace_label("git_cache", &input), "git_cache");
        assert_eq!(trace_label("git_cache", &Value::Null), "git_cache");
    }
}
