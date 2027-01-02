//! Three-way reconciliation for simultaneous edits. Stage the verified
//! snapshots in private row files. Keep the original baselines available
//! until the local journal successfully installs its replacement.
use super::{
    super::{
        archive::{
            install, merge,
            rows::{Builder, Rows},
        },
        transfer::{Base, Files, BASE},
    },
    integrate,
    review::{self, Action},
    sync::{Session, CHANGED},
    transport::INVALID,
    tree::{self, Snapshot},
    Args, Result, Transfer,
};
use serde_json::Value;

pub fn expand(files: &Files, rows: &Rows, packed: &Value) -> Result<Snapshot> {
    let prior = Base::expand(files, packed)?;
    let mut output = Builder::new()?;
    prior.visit(rows, |_, values| output.append(&values))?;
    Ok(Snapshot {
        files: prior.files,
        rows: output.finish()?,
    })
}

pub fn same(
    s: &Session<'_>,
    args: &Args,
    observed: &Value,
    head: &str,
    root: &str,
) -> Result<Value> {
    let source = Transfer::inspect(s.store)?;
    source.complete()?;
    if source.meta != *observed {
        return Err(CHANGED.into());
    }
    let local = Snapshot {
        files: source.files.clone(),
        rows: merge::materialize(&source)?,
    };
    let base = expand(&local.files, &local.rows, &source.meta["baseline"])?;
    let remote = tree::snapshot(&s.git, root)?;
    if remote.files["manifest.json"]["workspaceId"] != base.files["manifest.json"]["workspaceId"] {
        if !args.has("merge-workspace") {
            return Err("cli.mergeWorkspaceRequired".into());
        }
        return integrate::join(s, &source, args, head, remote);
    }
    if base
        .files
        .keys()
        .any(|key| !local.files.contains_key(key) || !remote.files.contains_key(key))
    {
        return Err(INVALID.into());
    }
    if base.rows.ids().any(|id| !local.rows.contains(id)) {
        return Err(BASE.into());
    }
    let (files, rows, conflicts) = integrate::combine(Some(&base), &local, &remote)?;
    let packed = install::pack(&files, &rows, &remote.files, &remote.rows)?;
    let mut m = s.linked(&source, packed, head)?;
    merge::combine(&mut m, conflicts)?;
    let note = if m["conflicts"].as_array().is_some_and(Vec::is_empty)
        && integrate::changed(&m["baseline"])?
        && m["approvedTarget"]["key"] != s.target.key
    {
        Some(review::ask(s, args, Action::Upload)?)
    } else {
        None
    };
    integrate::finish(s, &source, args, head, Snapshot { files, rows }, m, note)
}
