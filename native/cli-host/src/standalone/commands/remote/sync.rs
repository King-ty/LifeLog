//! A single cross-process lease owns a command, never the recording lock.
//! While both implementations ship, only an unclaimed request can defer.
use super::super::{store::Index, wire};
use super::{
    send,
    transport::{self, Git},
    Args, Header, Reply, Result, Store, Target, Transfer,
};
use jiff::Timestamp;
use lifelog_core::replica;
use serde_json::{json, Value};
pub const CHANGED: &str = "sync.concurrent";

pub fn now() -> Result<String> {
    wire::iso(Timestamp::now().as_millisecond()).ok_or(CHANGED.into())
}
pub fn receipt(m: &Value, t: &Target) -> Value {
    json!({"syncedAt":m["lastSyncedAt"],"head":m["baselineHead"],"conflicts":m["conflicts"].as_array().map_or(0,Vec::len),
 "historyRemaining":m["historyRemaining"].as_u64().unwrap_or(0),"remote":t.label})
}
pub struct Session<'a> {
    pub store: &'a Store,
    pub target: Target,
    pub git: Git<'a>,
}
impl Session<'_> {
    pub fn approval(&self) -> Result<Value> {
        Ok(json!({"key":self.target.key,"visibility":self.git.visibility()?}))
    }
    pub fn review_needed(&self, m: &Value) -> Result<bool> {
        let prior = &m["approvedTarget"];
        if prior["key"] != self.target.key {
            return Ok(true);
        }
        let visibility = self.git.visibility()?;
        Ok(visibility != "private" && prior["visibility"] != visibility)
    }
    pub fn matches(&self, m: &Value) -> bool {
        m["remote"] == self.target.stored
            && m["linkedRemoteKey"] == self.target.key
            && m["baseline"]["id"] == m["linkedWorkspaceId"]
            && m["linkedWorkspaceId"].is_string()
            && m["lastSyncedAt"].is_string()
            && m["baselineHead"].is_string()
            && m["baseline"]["kind"] == "timeflow-base-v1"
            && m["baseline"]["order"].is_null()
            && replica::Transfer {
                matching_head: true,
                matching_remote: true,
                conflicts: !m["conflicts"].as_array().is_some_and(Vec::is_empty),
                busy: !m["flight"].is_null()
                    || !m["initialUpload"].is_null()
                    || !m["syncOwner"].is_null(),
                recovering: m["recoveryPending"] == true,
                incomplete: m["historyRemaining"].as_u64().unwrap_or(0) > 0
                    || !m["historyProgress"].is_null(),
                automatic: false,
                enabled: m["autoSync"] != false,
                sending: false,
                dirty: m["dirty"] == true,
            }
            .eligible()
    }
    // The process lease is already held. The header stamp binds any prompt
    // (and safety copy) to this connection and local revision. Day reads and
    // publication use their own inventory stamp after this short claim.
    pub fn owned<T>(
        &self,
        mut h: Header,
        approval: Value,
        run: impl FnOnce(&Transfer<'_>) -> Result<T>,
    ) -> Result<T> {
        let owner = uuid::Uuid::new_v4().to_string();
        h.meta["syncOwner"] = json!(owner);
        h.meta["approvedTarget"] = approval;
        let step = json!({"op":"status","id":h.id,"expected":h.version,"status":h.meta});
        if self
            .store
            .call("workspace_transfer", json!({"step":step}))?
            != true
        {
            return Err("backup.staleReview".into());
        }
        let result = Transfer::inspect(self.store).and_then(|source| {
            for key in [
                "syncOwner",
                "remote",
                "revision",
                "connectionRevision",
                "localRevision",
                "approvedTarget",
            ] {
                if source.meta[key] != h.meta[key] {
                    return Err("backup.staleReview".into());
                }
            }
            run(&source)
        });
        self.release(&owner)?;
        result
    }
    pub fn linked(&self, source: &Transfer<'_>, base: Value, head: &str) -> Result<Value> {
        let mut m = source.meta.clone();
        m["linkedRemote"] = json!(self.target.stored.to_string());
        m["linkedRemoteKey"] = json!(self.target.key);
        m["linkedWorkspaceId"] = base["id"].clone();
        m["baseline"] = base;
        m["baselineHead"] = json!(head);
        m["revision"] = json!(super::revision(&m["revision"], true)?);
        m["lastSyncedAt"] = json!(now()?);
        m["dirty"] = Value::Bool(false);
        for key in ["autoBlocked", "autoBlockedError", "flight"] {
            m[key] = Value::Null;
        }
        for key in ["nextAutoAttemptAt", "autoFailures"] {
            m[key] = json!(0);
        }
        for key in ["initialUpload", "pendingEntries", "recoveryPending"] {
            m.as_object_mut().ok_or(CHANGED)?.remove(key);
        }
        Ok(m)
    }
    pub fn release(&self, owner: &str) -> Result<()> {
        let h = Transfer::header(self.store)?;
        if h.meta["syncOwner"] != owner {
            return Ok(());
        }
        let mut m = h.meta;
        m["syncOwner"] = Value::Null;
        let step = json!({"op":"status","id":h.id,"status":m,"expected":h.version});
        if self
            .store
            .call("workspace_transfer", json!({"step":step}))?
            != true
        {
            return Err(CHANGED.into());
        }
        Ok(())
    }
    pub fn page(&self, index: &Index, step: Value) -> Result<Value> {
        let mut step = step;
        step["manual"] = Value::Bool(true);
        step["stamp"] = json!(index.stamp);
        let result = self
            .store
            .call("workspace_entry_sync", json!({"step":step}))?;
        if result.is_null() {
            return Err(CHANGED.into());
        }
        Ok(result)
    }
}

fn attempt(store: &Store, args: &Args) -> Result<Option<Value>> {
    let h = Transfer::header(store)?;
    let before = &h.meta;
    if before["remote"].is_null() {
        return Err(super::BAD.into());
    }
    let target = Target::read(&before["remote"])?;
    let session = Session {
        store,
        git: Git::open(store, &target, args)?,
        target,
    };
    let Some((h, changed)) = super::recovery::resume(&session, h)? else {
        return Ok(None);
    };
    let result = match direct(&session, h, args) {
        Err(code) if code == send::RACING && session.git.gitee() => {
            // This is an acknowledged file-level write with a different
            // parent. Resolve it once before another publication is possible.
            let h = Transfer::header(store)?;
            let (fresh, _) =
                super::recovery::resume(&session, h)?.ok_or("sync.publishUncertain")?;
            direct(&session, fresh, args).map_err(|e| {
                if e == send::RACING {
                    "sync.publishUncertain".into()
                } else {
                    e
                }
            })?
        }
        result => result?,
    };
    if changed && result.is_none() {
        return Err(CHANGED.into());
    }
    Ok(result)
}

pub(super) fn direct(session: &Session<'_>, h: Header, args: &Args) -> Result<Option<Value>> {
    let store = session.store;
    let before = &h.meta;
    if before["remote"] != session.target.stored {
        return Err("sync.connectionChanged".into());
    }
    if before["linkedRemoteKey"]
        .as_str()
        .is_some_and(|key| !super::reconnect::same_target(session, key))
        && !args.has("merge-workspace")
    {
        return Err("cli.mergeWorkspaceRequired".into());
    }
    if before["recoveryPending"] == true {
        return super::reconnect::verify(session, h, args).map(Some);
    }
    if before["conflicts"]
        .as_array()
        .is_some_and(|v| !v.is_empty())
    {
        return super::isolate::sync(session, h, args).map(Some);
    }
    if super::initial::fresh(before) {
        return super::initial::first(session, h, args);
    }
    if !session.matches(before) {
        return Ok(None);
    }
    let Some((head, tree)) = session.git.fetch()? else {
        return Ok(None);
    };
    let h = Transfer::header(store)?;
    let current = &h.meta;
    if before["connectionRevision"] != current["connectionRevision"]
        || before["remote"] != current["remote"]
    {
        return Err("sync.connectionChanged".into());
    }
    if !session.matches(current) || before["baselineHead"] != current["baselineHead"] {
        return Ok(None);
    }
    if current["baselineHead"] != head {
        if !args.has("merge-workspace") {
            if let Some(result) = super::receive::receive(session, current, &head, &tree)? {
                return Ok(Some(result));
            }
        }
        return super::reconcile::same(session, args, current, &head, &tree).map(Some);
    }
    if current["dirty"] == false
        && current["pendingEntries"]
            .as_object()
            .is_none_or(|v| v.is_empty())
    {
        return Ok(Some(receipt(current, &session.target)));
    }
    send::send(session, current, &head, args)
}
pub(in crate::commands) fn sync(args: &Args) -> Option<Reply> {
    let store = Store::open(args)?;
    match transport::locked(&store, || attempt(&store, args)) {
        Ok(Some(out)) => Reply::output(out, args.has("json")),
        Ok(None) => None,
        Err(code) if code == "sync.conflicts" => {
            let count = Transfer::header(&store)
                .ok()
                .and_then(|h| h.meta["conflicts"].as_array().map(Vec::len))
                .unwrap_or_default();
            let text = super::super::contract()["diagnostics"][args.locale()][&code]
                .as_str()
                .unwrap_or_default()
                .replace("{count}", &count.to_string());
            Some(Reply {
                body: json!({"code":code,"error":text}).to_string(),
                code: 6,
                channel: super::super::Channel::Error,
            })
        }
        Err(code) => Some(Reply::storage_error(args.locale(), &code)),
    }
}
