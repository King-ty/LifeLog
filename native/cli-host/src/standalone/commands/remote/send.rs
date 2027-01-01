//! Incremental catalog and entry pushes. Resolve pending IDs in bounded selections, then
//! verify the original and next complete contents of each affected UTC month.
//! Every day belongs to one edit plan and every plan to one publication.
use super::{
    super::{
        archive::install,
        store::{validate_rows, Index, View},
        transfer::{path_of, Base, BASE},
    },
    review::{self, Action},
    sync::{now, receipt, Session, CHANGED},
    transport::Git,
    Args, Result,
};
use lifelog_core::{
    file_version::{Edits, Update},
    index::Selection,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Default)]
struct Month {
    ids: BTreeSet<String>,
    before: Vec<Value>,
}
fn folder(row: &Value) -> Result<String> {
    Ok(path_of(row).ok_or(BASE)?[8..15].to_string())
}
fn locate(
    s: &Session<'_>,
    index: &Index,
    m: &Value,
    pending: &Map<String, Value>,
) -> Result<BTreeMap<String, Month>> {
    let mut months = BTreeMap::<String, Month>::new();
    let old = m["baseline"]["originals"].as_object().ok_or(BASE)?;
    let mut missing = BTreeSet::new();
    let revision = m["revision"].as_u64().ok_or(BASE)?;
    for (id, when) in pending {
        if when.as_u64().is_none_or(|n| n > revision) {
            return Err(BASE.into());
        }
        let prior = old.get(&format!("entries/{id}")).ok_or(BASE)?;
        if !prior.is_null() {
            if prior["id"] != *id {
                return Err(BASE.into());
            }
            months
                .entry(folder(prior)?)
                .or_default()
                .before
                .push(prior.clone());
        }
        missing.insert(id.as_str());
    }
    let keys = missing.iter().copied().collect::<Vec<_>>();
    for ids in keys.chunks(512) {
        let part = Selection {
            ids: ids.iter().map(|v| v.to_string()).collect(),
            ..Default::default()
        };
        let view = s.store.view(index, &part).ok_or(CHANGED)?;
        for row in &view.entries {
            let id = row["id"].as_str().ok_or(BASE)?;
            if missing.remove(id) {
                months
                    .entry(folder(row)?)
                    .or_default()
                    .ids
                    .insert(id.into());
            }
        }
    }
    if !missing.is_empty() {
        return Err(BASE.into());
    }
    Ok(months)
}
pub struct Plan {
    pub changes: Edits,
    pub pages: Vec<Value>,
    pub expected: Value,
    pub sent: Value,
    pub captured: Value,
}
fn plan(s: &Session<'_>, m: &Value, index: &Index) -> Result<Plan> {
    let zero = Selection::default();
    let mut data = s.page(index, json!({"action":"read","selection":zero}))?;
    let view = View::decode(&index.catalog, &zero, data["snapshot"].take()).ok_or(BASE)?;
    let base = &data["base"];
    if base != &m["baseline"]
        || data["pending"] != m["pendingEntries"]
        || view.meta["revision"] != m["revision"]
        || view.files["manifest.json"]["workspaceId"] != base["id"]
    {
        return Err(CHANGED.into());
    }
    let original = Base::expand(&view.files, base)?;
    let mut version =
        Update::open(base["checksum"].as_str().ok_or(BASE)?, &original.files).ok_or(BASE)?;
    let mut pages = vec![];
    let mut changes = if original.files == view.files {
        Edits::new()
    } else {
        version.catalog(&original.files, &view.files).ok_or(BASE)?
    };
    // A flight expands from the old base toward the transmitted values.
    // Its sparse originals therefore point in the reverse direction.
    let mut sent = install::catalog_edits(&original.files, &view.files)?;
    let mut pending = match &m["pendingEntries"] {
        Value::Null => Map::new(),
        Value::Object(items) => items.clone(),
        _ => return Err(BASE.into()),
    };
    for key in base["originals"].as_object().ok_or(BASE)?.keys() {
        if let Some(id) = key.strip_prefix("entries/") {
            pending.entry(id).or_insert_with(|| m["revision"].clone());
        }
    }
    for (folder, mut month) in locate(s, index, m, &pending)? {
        let scope = Selection {
            folders: BTreeSet::from([folder.clone()]),
            ..Default::default()
        };
        let mut part = s.page(index, json!({"action":"page","selection":scope}))?;
        let live = View::decode(&index.catalog, &scope, part["snapshot"].take()).ok_or(BASE)?;
        if live.meta["revision"] != m["revision"] || live.files != view.files {
            return Err(CHANGED.into());
        }
        for row in &live.entries {
            let id = row["id"].as_str().ok_or(BASE)?;
            if month.ids.remove(id) {
                sent.insert(format!("entries/{id}"), row.clone());
            } else if pending.contains_key(id) {
                return Err(BASE.into());
            } else {
                month.before.push(row.clone());
            }
        }
        if !month.ids.is_empty() {
            return Err(BASE.into());
        }
        validate_rows(&original.files, &month.before).ok_or(BASE)?;
        changes.extend(
            version
                .replace(&folder, &month.before, &live.entries)
                .ok_or(BASE)?,
        );
        pages.push(json!({"folder":folder,"expected":part["expected"].as_str().ok_or(BASE)?}));
    }
    let checksum = version.finish(index.catalog.count).ok_or(BASE)?;
    let mut captured = base.clone();
    captured["checksum"] = json!(checksum);
    captured["originals"] = json!({});
    let mut snapshot = captured.clone();
    snapshot["originals"] = Value::Object(sent);
    Ok(Plan {
        changes,
        pages,
        expected: data["expected"].take(),
        sent: snapshot,
        captured,
    })
}

pub struct Stage<'a, 'b> {
    git: &'a Git<'b>,
    head: &'a str,
    batch: &'a str,
    changes: Vec<Value>,
    size: usize,
    first: bool,
    upgrade: bool,
}
impl<'a, 'b> Stage<'a, 'b> {
    pub fn new(git: &'a Git<'b>, head: &'a str, batch: &'a str, upgrade: bool) -> Self {
        Self {
            git,
            head,
            batch,
            changes: vec![],
            size: 0,
            first: true,
            upgrade,
        }
    }
    fn flush(&mut self) -> Result<()> {
        if self.changes.is_empty() {
            return Ok(());
        }
        let mut cmd = json!({"op":"stage","head":self.head,"batch":self.batch,"first":self.first,"upgrade":self.upgrade,"init":self.head.is_empty()});
        cmd["changes"] = Value::Array(std::mem::take(&mut self.changes));
        if !self.git.call(cmd)?["tree"].is_string() {
            return Err("sync.uploadInvalid".into());
        }
        self.size = 0;
        self.first = false;
        Ok(())
    }
    pub fn add(&mut self, path: &str, content: Option<String>) -> Result<()> {
        let bytes = content.as_ref().map_or(0, String::len);
        if bytes > 16 * 1024 * 1024 {
            return Err("sync.capacity".into());
        }
        if self.size + bytes > 512 * 1024 || self.changes.len() >= 100 {
            self.flush()?
        }
        let mut change = json!({"path":path});
        change["content"] = content.map_or(Value::Null, Value::String);
        self.changes.push(change);
        self.size += bytes;
        Ok(())
    }
    pub fn finish(mut self) -> Result<()> {
        self.flush()?;
        if self.first {
            return Err("sync.uploadInvalid".into());
        }
        self.git.prepare()
    }
}
pub const RACING: &str = "gitee.concurrent";
pub fn push(git: &Git<'_>, head: &str, batch: &str) -> Result<String> {
    let out = git.call(json!({"op":"push","head":head,"batch":batch,"init":head.is_empty()}))?;
    match out["status"].as_str() {
        Some("ok") => out["oid"]
            .as_str()
            .map(str::to_owned)
            .ok_or("sync.publishUncertain".into()),
        Some("stale") => Err(CHANGED.into()),
        Some("concurrent") => Err(RACING.into()),
        Some("rejected") => Err("sync.gitRejected".into()),
        Some("unavailable") => Err("sync.gitUnavailable".into()),
        _ => Err("sync.publishUncertain".into()),
    }
}
fn publish(
    s: &Session<'_>,
    index: &Index,
    m: &Value,
    head: &str,
    plan: Plan,
    approval: Value,
) -> Result<Value> {
    let batch = Uuid::new_v4().to_string();
    let owner = Uuid::new_v4().to_string();
    let mut staging = Stage::new(&s.git, head, &batch, false);
    for (path, change) in plan.changes {
        staging.add(&path, change)?
    }
    staging.finish()?;
    let mut common = json!({"action":"claim","expected":plan.expected,"batchId":batch,"owner":owner,
 "selection":Selection::default(),"pages":plan.pages});
    let mut claim = common.clone();
    claim["approval"] = approval;
    claim["flight"] = json!({"batchId":batch,"expectedHead":head,"remoteKey":s.target.key,"sent":plan.sent,"captured":plan.captured});
    s.git.valid()?;
    let stamp = s.page(index, claim)?;
    let result = (|| {
        let oid = push(&s.git, head, &batch)?;
        let at = now()?;
        common["stamp"] = stamp;
        common["manual"] = Value::Bool(true);
        common["action"] = json!("confirm");
        common["head"] = json!(oid);
        common["at"] = json!(at);
        s.git.valid()?;
        if !s
            .store
            .call("workspace_entry_sync", json!({"step":common}))?
            .is_string()
        {
            return Err("sync.publishUncertain".into());
        }
        let mut out = receipt(m, &s.target);
        out["head"] = json!(oid);
        out["syncedAt"] = json!(at);
        Ok(out)
    })();
    if result.is_err() {
        // Leave the durable flight to be reconciled against the remote tip.
        // A missing response must not lead to a second blind push.
        let _ = s.release(&owner);
    }
    result
}
pub fn send(s: &Session<'_>, m: &Value, head: &str, args: &Args) -> Result<Option<Value>> {
    if m["dirty"] != true {
        return Ok(None);
    }
    let index = s.store.index().ok_or(BASE)?;
    let plan = plan(s, m, &index)?;
    if plan.changes.is_empty() {
        let settled=s.page(&index,json!({"action":"settle","expected":plan.expected,"selection":Selection::default(),"pages":plan.pages,
            "checksum":plan.captured["checksum"],"head":head}))?;
        if !settled.is_string() {
            return Err(CHANGED.into());
        }
        return Ok(Some(receipt(m, &s.target)));
    }
    let approval = s.approval()?;
    let note = if s.review_needed(m)? {
        Some(review::ask(s, args, Action::Upload)?)
    } else {
        None
    };
    let mut out = publish(s, &index, m, head, plan, approval)?;
    if let Some(note) = note {
        out["reviewed"] = json!([note]);
    }
    Ok(Some(out))
}
