//! Explicit verification can examine all day files. They stay byte-for-byte
//! intact, even after an external edit. A damaged baseline must be proven
//! against its acknowledged commit and checksum, never the latest tip.
use super::{
    super::{
        archive::{install, merge, rows::Rows},
        transfer::{Base, Transfer, BASE},
    },
    document, revision,
    transport::{self, Git},
    tree, Args, Reply, Result, Store, Target,
};
use lifelog_core::json::data_file;
use serde_json::{json, Value};
fn prepare<'a>(source: &'a Transfer<'_>, entries: &Rows) -> Result<Base<'a>> {
    let base = Base::expand(&source.files, &source.meta["baseline"])?;
    if base.files.keys().any(|k| !source.files.contains_key(k)) {
        return Err(BASE.into());
    }
    base.visit(entries, |_, rows| {
        if rows
            .iter()
            .any(|r| !r["id"].as_str().is_some_and(|id| entries.contains(id)))
        {
            return Err(BASE.into());
        }
        Ok(())
    })?;
    Ok(base)
}

fn recover(source: &Transfer<'_>, entries: &Rows, args: &Args) -> Result<Value> {
    let m = &source.meta;
    let packed = &m["baseline"];
    let id = &source.files["manifest.json"]["workspaceId"];
    let head = m["baselineHead"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or(BASE)?;
    let target = Target::read(&m["remote"]).map_err(|_| BASE)?;
    if packed["kind"] != "timeflow-base-v1"
        || packed["id"] != *id
        || m["linkedWorkspaceId"] != *id
        || document::linked(m).as_deref() != Some(target.key.as_str())
        || !m["conflicts"].as_array().is_some_and(Vec::is_empty)
    {
        return Err(BASE.into());
    }
    let git = Git::open(source.store, &target, args)?;
    let (current, root) = git.fetch()?.ok_or(BASE)?;
    let confirmed = if current == head {
        root
    } else {
        git.root(head).map_err(|_| BASE)?
    };
    let original = tree::snapshot(&git, &confirmed)?;
    if original.files["manifest.json"]["workspaceId"] != *id
        || original.files.keys().any(|k| !source.files.contains_key(k))
        || original.rows.ids().any(|k| !entries.contains(k))
    {
        return Err(BASE.into());
    }
    let prior = install::pack(&source.files, entries, &original.files, &original.rows)?;
    if prior["checksum"] != packed["checksum"] {
        return Err(BASE.into());
    }
    let mut next = m.clone();
    next["revision"] = json!(revision(&m["revision"], true)?);
    next["localRevision"] = json!(revision(
        m.get("localRevision").unwrap_or(&m["revision"]),
        true
    )?);
    next["dirty"] = json!(!prior["originals"].as_object().ok_or(BASE)?.is_empty());
    next["baseline"] = prior;
    install::pending(&mut next)?;
    if next["autoBlockedError"]["code"] == BASE {
        next["autoBlocked"] = Value::Null;
        next["autoBlockedError"] = Value::Null;
        next["autoFailures"] = json!(0);
        next["nextAutoAttemptAt"] = json!(0);
    }
    git.valid()?;
    Ok(next)
}
fn verify(store: &Store, args: &Args) -> Result<Value> {
    let source = Transfer::inspect(store)?;
    source.complete()?;
    let m = &source.meta;
    if !m["historyProgress"].is_null() {
        return Err("storage.incomplete".into());
    }
    if !m["flight"].is_null()
        || !m["syncOwner"].is_null()
        || m["recoveryPending"] == true
        || m["initialUpload"]["publishing"] == true
    {
        return Err("sync.busy".into());
    }
    let entries = merge::materialize(&source)?;
    let mut step = json!({"op":"verified","expected":source.version});
    if !m["baseline"].is_null() {
        match prepare(&source, &entries) {
            Ok(_) => (),
            Err(e) if e == BASE => step["meta"] = recover(&source, &entries, args)?,
            Err(e) => return Err(e),
        }
    }
    let mut count = source.files.len();
    let mut bytes = 0;
    for row in source.files.values() {
        bytes += data_file(row).ok_or(BASE)?.len();
    }
    step["entryIndex"] = install::checkpoints(&entries, |_, body, _| {
        count += 1;
        bytes += body.len();
        Ok(())
    })?;
    let after = step.get("meta").unwrap_or(m);
    let dirty = after["dirty"].as_bool().unwrap_or_else(|| {
        after["baseline"]["originals"]
            .as_object()
            .is_none_or(|o| !o.is_empty())
    });
    let out = json!({"entries":entries.len(),"workspaceId":source.files["manifest.json"]["workspaceId"],
 "revision":after["revision"],"pending":!m["remote"].is_null()&&(dirty||!m["initialUpload"].is_null()),"files":count,"bytes":bytes});
    if source.step(step)? != true {
        return Err("entryEdit.changed".into());
    }
    Ok(out)
}
pub(in crate::commands) fn check(args: &Args) -> Option<Reply> {
    let store = Store::open(args)?;
    match transport::locked(&store, || verify(&store, args)) {
        Ok(v) => Reply::output(v, args.has("json")),
        Err(e) => Some(Reply::storage_error(args.locale(), &e)),
    }
}
