//! Read and change connection metadata through a versioned header. No day
//! bodies, Git fetch or workspace write transaction is needed for this command.
mod api;
mod check;
mod download;
mod initial;
mod integrate;
mod isolate;
mod portable;
mod receive;
mod reconcile;
mod reconnect;
mod recovery;
mod review;
mod send;
mod sync;
mod target;
pub(super) use sync::sync;
mod transport;
mod tree;
mod upgrade;
use super::{
    archive::document,
    store::Store,
    transfer::{Header, Result, Transfer},
    Args, Reply,
};
pub(super) use check::check;
use serde_json::{json, Value};
use target::Target;
use uuid::Uuid;

const BAD: &str = "sync.invalidConnection";
const VAULT: &str = "cli.vault";
fn credentials(store: &Store) -> Result<Value> {
    store
        .call("credential_read", Value::Null)
        .map_err(|_| VAULT.to_owned())
}
fn token<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    if value["key"] != key || value["remembered"] != true {
        return None;
    }
    value["token"].as_str().filter(|s| !s.is_empty())
}
fn save(store: &Store, key: &str, value: &str) -> Result<()> {
    let keep = !value.is_empty();
    store.call("credential_write",json!({"value":{"key":if keep{key}else{""},"token":value,"remembered":keep,"generation":Uuid::new_v4().to_string()}})).map_err(|_|VAULT)?;
    Ok(())
}
fn status(store: &Store, target: &Target) -> Result<&'static str> {
    if !target.hosted() {
        return Ok("git-transport");
    }
    Ok(if token(&credentials(store)?, &target.key).is_some() {
        "stored"
    } else {
        "token-required"
    })
}
fn supplied(args: &Args, legacy: bool) -> String {
    args.get("token")
        .map(str::to_owned)
        .or_else(|| {
            std::env::var("LIFELOG_SYNC_TOKEN")
                .ok()
                .filter(|t| !t.is_empty())
        })
        .or_else(|| {
            legacy
                .then(|| std::env::var("TIMEFLOW_GITHUB_TOKEN").ok())
                .flatten()
        })
        .unwrap_or_default()
        .trim()
        .to_owned()
}
fn configure(store: &Store, args: &Args, target: &Target) -> Result<&'static str> {
    if !target.hosted() {
        return Ok("git-transport");
    }
    if args.get("remember") == Some("false") {
        save(store, "", "")?;
        return Ok("unremembered (per-run --token or LIFELOG_SYNC_TOKEN)");
    }
    let provided = supplied(args, true);
    if args.has("forget-token") {
        save(store, "", "")?;
    }
    let current = credentials(store)?;
    let existing = token(&current, &target.key);
    if provided.is_empty() && existing.is_none() {
        return Err("sync.tokenRequired".into());
    }
    if !provided.is_empty() && existing != Some(provided.as_str()) {
        save(store, &target.key, &provided)?;
        if token(&credentials(store)?, &target.key) != Some(provided.as_str()) {
            return Err("sync.revoked".into());
        }
    }
    Ok("stored")
}
fn revision(value: &Value, advance: bool) -> Result<u64> {
    let n = if value.is_null() {
        0
    } else {
        value.as_u64().ok_or("storage.journal")?
    };
    n.checked_add(u64::from(advance))
        .filter(|v| *v <= 9_007_199_254_740_991)
        .ok_or("storage.journal".into())
}
fn configure_step(h: &Header, t: &Target) -> Result<Value> {
    let m = &h.meta;
    if !m["syncOwner"].is_null() {
        return Err("sync.busy".into());
    }
    if !m["historyProgress"].is_null() && m["historyProgress"]["key"] != t.key {
        return Err("storage.incomplete".into());
    }
    let old = document::identity(&m["remote"]);
    let changed = old.as_deref() != Some(&t.key);
    let recovering = m["recoveryPending"] == true;
    if changed
        && !recovering
        && (!m["flight"].is_null() || m["initialUpload"]["publishing"] == true)
    {
        return Err("sync.publishUncertain".into());
    }
    let link = document::linked(m);
    let reconnect = recovering
        && link
            .as_deref()
            .is_some_and(|v| v == t.key || v == document::portable_id(&t.key));
    let reset = changed && !reconnect && m["historyRemaining"].as_u64().unwrap_or_default() == 0;
    let mut patch = json!({"revision":revision(&m["revision"],true)?,"connectionRevision":revision(&m["connectionRevision"],changed)?,
 "autoBlocked":null,"autoBlockedError":null,"autoFailures":0,"nextAutoAttemptAt":0});
    patch["remote"] = if changed {
        t.stored.clone()
    } else {
        m["remote"].clone()
    };
    if reset && !m["baseline"].is_null() {
        if m["linkedWorkspaceId"].as_str().is_none_or(str::is_empty) {
            patch["linkedWorkspaceId"] = m["baseline"]
                .get("id")
                .unwrap_or(&m["baseline"]["manifest"]["workspaceId"])
                .clone();
        }
        if link.is_none() {
            patch["linkedRemoteKey"] = json!(old);
            patch["linkedRemote"] = if old.is_some() {
                json!(m["remote"].to_string())
            } else {
                Value::Null
            };
        }
    }
    if link.as_deref() == Some(&t.key) {
        patch["linkedRemote"] = json!(patch["remote"].to_string());
    }
    Ok(json!({"id":h.id,"op":"connection","expected":h.version,"status":patch,"reset":reset}))
}
fn remote(store: &Store, args: &Args) -> Result<Value> {
    let h = Transfer::header(store)?;
    let m = &h.meta;
    if args.subcommand() == "set" {
        let target = Target::parse(args)?;
        let step = configure_step(&h, &target)?;
        let strategy = configure(store, args, &target)?;
        if store.call("workspace_transfer", json!({"step":step}))? != true {
            return Err("sync.connectionChanged".into());
        }
        return Ok(
            json!({"remote":target.label,"kind":target.kind,"branch":target.stored["branch"],"credentials":strategy}),
        );
    }
    if !matches!(args.subcommand(), "" | "show" | "forget-token") {
        return Err("cli.invalidOption".into());
    }
    let mut result = json!({"remote":null,"kind":null,"branch":null,"lastSyncedAt":m["lastSyncedAt"],"baselineHead":m["baselineHead"],"credentials":"none"});
    if m["remote"].is_null() {
        return Ok(result);
    }
    let t = Target::read(&m["remote"])?;
    if args.subcommand() == "forget-token" {
        if t.hosted() {
            save(store, "", "")?
        }
        return Ok(json!({"remote":t.label,"credentials":"cleared"}));
    }
    result["remote"] = json!(t.label);
    result["kind"] = json!(t.kind);
    result["branch"] = t.stored["branch"].clone();
    result["credentials"] = json!(status(store, &t)?);
    if t.hosted() {
        result["credentialKey"] = json!(t.key)
    }
    Ok(result)
}

pub(super) fn handle(args: &Args) -> Option<Reply> {
    let store = Store::open(args)?;
    if !matches!(args.subcommand(), "" | "show" | "forget-token" | "set") {
        return Reply::invalid(args.locale(), "remoteUse");
    }
    match remote(&store, args) {
        Ok(out) => Reply::output(out, args.has("json")),
        Err(e) => Some(Reply::storage_error(args.locale(), &e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn header(meta: Value) -> Header {
        Header {
            id: "example-id".into(),
            version: "v1".into(),
            meta,
        }
    }
    #[test]
    fn protect_inflight_and_restored_links() {
        let target =
            Target::read(&json!({"kind":"path","url":"/git/synthetic.git","branch":"main"}))
                .unwrap();
        for state in [
            json!({"flight":{}}),
            json!({"flight":{},"recoveryPending":false}),
            json!({"initialUpload":{"publishing":true}}),
            json!({"syncOwner":"other"}),
            json!({"historyProgress":{"key":"other"}}),
        ] {
            assert!(configure_step(&header(state), &target).is_err());
        }
        let mut h = header(
            json!({"recoveryPending":true,"linkedRemoteKey":document::portable_id(&target.key),"revision":21,"connectionRevision":5}),
        );
        let step = configure_step(&h, &target).unwrap();
        assert_eq!(step["reset"], false);
        assert_eq!(step["status"]["revision"], 22);
        assert_eq!(step["status"]["connectionRevision"], 6);
        h.meta["linkedRemoteKey"] = json!("other");
        assert_eq!(configure_step(&h, &target).unwrap()["reset"], true);
    }
}
