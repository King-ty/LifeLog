//! One guarded local journal per operation. A submitted request must never
//! be run a second time, even if its acknowledgement fails.
use super::{
    store::{Index, Store, View},
    Args, Reply,
};
use lifelog_core::{changes, index::Selection};
use serde_json::{json, Value};

enum Prepared {
    Patch(Value),
    Conflict,
}

pub struct Transaction<'a> {
    store: &'a Store,
    index: Index,
    scope: Selection,
    previous: View,
    pub draft: View,
}

impl<'a> Transaction<'a> {
    pub fn open(store: &'a Store, index: Index, mut scope: Selection) -> Option<Self> {
        scope.write = true;
        let previous = store.view(&index, &scope)?;
        let draft = previous.clone();
        Some(Self {
            store,
            index,
            scope,
            previous,
            draft,
        })
    }

    pub fn pair(&mut self) -> (&View, &mut View) {
        (&self.previous, &mut self.draft)
    }
    pub fn prepare(&self) -> Option<Value> {
        self.prepare_review(None)
    }
    pub fn prepare_review(&self, resolve: Option<(&str, &str)>) -> Option<Value> {
        self.validate_content()?;
        match self.prepare_validated(resolve)? {
            Prepared::Patch(request) => Some(request),
            Prepared::Conflict => None,
        }
    }
    fn validate_content(&self) -> Option<()> {
        if self.previous.files != self.draft.files {
            super::store::content_check(&self.draft.files)?;
        }
        Some(())
    }
    fn prepare_validated(&self, resolve: Option<(&str, &str)>) -> Option<Prepared> {
        let previous = &self.previous;
        let next = &self.draft;
        let mut patch = changes::prepare(
            &self.index.catalog,
            &previous.meta["entryMonths"],
            &previous.entries,
            &next.entries,
        )?;
        patch.files.extend(previous.anchors.clone());
        // The CLI only changes individual catalog entities. A missing row
        // must never be inferred to be a deletion from a partial view.
        if previous
            .files
            .keys()
            .any(|path| !next.files.contains_key(path))
        {
            return None;
        }
        for (path, item) in &next.files {
            let old = previous.files.get(path);
            if Some(item) == old {
                continue;
            }
            let key = match path.as_str() {
                "manifest.json" if previous.files[path]["workspaceId"] == item["workspaceId"] => {
                    "manifest".to_owned()
                }
                "preferences.json" => "preferences".to_owned(),
                _ => {
                    let (folder, _) = path.split_once('/')?;
                    let collection = match folder {
                        "habit-logs" => "habitLogs",
                        "plan-series" => "planSeries",
                        "project-budgets" => "projectBudgets",
                        "tags" | "categories" | "notes" | "tasks" | "plans" | "projects"
                        | "habits" | "templates" => folder,
                        _ => return None,
                    };
                    let id = item["id"].as_str()?;
                    if format!("{folder}/{id}.json") != *path {
                        return None;
                    }
                    format!("{collection}/{id}")
                }
            };
            patch
                .originals
                .insert(key, old.cloned().unwrap_or(Value::Null));
            patch
                .files
                .insert(path.clone(), lifelog_core::json::data_file(item)?);
        }
        let conflicts = previous.meta["conflicts"].as_array()?;
        let mut resolving = std::collections::BTreeSet::new();
        if let Some((id, _)) = resolve {
            for c in lifelog_core::resolution::selected(conflicts, id)? {
                resolving.insert((c["collection"].as_str()?, c["entityId"].as_str()?));
            }
        }
        for conflict in conflicts {
            if resolving.contains(&(
                conflict["collection"].as_str()?,
                conflict["entityId"].as_str()?,
            )) {
                continue;
            }
            let key = format!(
                "{}/{}",
                conflict["collection"].as_str()?,
                conflict["entityId"].as_str()?
            );
            if patch.originals.contains_key(&key) {
                return Some(Prepared::Conflict);
            }
        }
        let revision = previous.meta["revision"].as_u64()?.checked_add(1)?;
        let modified = !patch.originals.is_empty();
        let local = previous.meta["localRevision"]
            .as_u64()
            .unwrap_or(0)
            .checked_add(u64::from(modified))?;
        let mut meta = json!({"revision":revision,"localRevision":local,
            "dirty":modified||previous.meta["dirty"]!=false,"originals":patch.originals});
        if let Some((id, side)) = resolve {
            meta["resolve"] = json!({"id":id,"side":side});
        }
        for k in ["entryUndo", "widgetSettings", "agentReceipts"] {
            if let Some(v) = next.meta.get(k) {
                meta[k] = v.clone();
            }
        }
        Some(Prepared::Patch(json!({"patch":{
            "stamp":self.index.stamp,"expected":previous.version,"selection":self.scope,
            "files":patch.files,"removed":patch.removed,
            "catalog":serde_json::to_string(&patch.index).ok()?,
            "monthCatalogs":patch.months,"meta":meta,"forceBackup":false
        }})))
    }
    pub fn submit(self, patch: Value) -> Result<(), String> {
        match self.store.call("workspace_record", patch)? {
            Value::String(_) => Ok(()),
            Value::Null => Err("entryEdit.changed".into()),
            _ => Err("storage.journal".into()),
        }
    }
    pub fn save(self, args: &Args, result: Value) -> Option<Reply> {
        let reply = Reply::output(result, args.has("json"))?;
        if self.validate_content().is_none() {
            return super::diagnostics::invalid_draft(args);
        }
        let patch = match self.prepare_validated(None) {
            Some(Prepared::Patch(patch)) => patch,
            Some(Prepared::Conflict) => return Reply::invalid(args.locale(), "entryConflict"),
            None => return Some(Reply::storage_error(args.locale(), "entryEdit.changed")),
        };
        if let Err(code) = super::archive::protect(args, self.store)? {
            return Some(Reply::storage_error(args.locale(), &code));
        }
        Some(match self.submit(patch) {
            Ok(()) => reply,
            Err(code) => Reply::storage_error(args.locale(), &code),
        })
    }
}
