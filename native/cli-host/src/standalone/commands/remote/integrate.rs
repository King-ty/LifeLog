//! Reconcile independent snapshots before allowing any outbound write. The
//! full remote proof, merged rows and conflicts are one local transaction.
use super::{
    super::{
        archive::{
            install, merge,
            rows::{Builder, Rows},
        },
        transfer::{DaySource, Files},
    },
    download::empty,
    review::{self, Action},
    send,
    sync::{receipt, Session, CHANGED},
    transport::INVALID,
    tree::Snapshot,
    Args, Result, Transfer,
};
use lifelog_core::join::Joined;
use serde_json::{json, Value};

fn mapped(source: &Transfer<'_>, remote: &Files) -> Result<Snapshot> {
    let mapping = Joined::prepare(&source.files, remote).ok_or(INVALID)?;
    let mut staged = Builder::new()?;
    source.visit(|_, mut entries| {
        for row in &mut entries {
            mapping.entry(row).ok_or(INVALID)?;
        }
        staged.append(&entries)
    })?;
    let rows = staged.finish()?;
    rows.validate(&mapping.files)?;
    Ok(Snapshot {
        files: mapping.files,
        rows,
    })
}

pub fn changed(base: &Value) -> Result<bool> {
    Ok(!base["originals"].as_object().ok_or(INVALID)?.is_empty())
}

pub fn combine(
    base: Option<&Snapshot>,
    local: &Snapshot,
    remote: &Snapshot,
) -> Result<(Files, Rows, Vec<Value>)> {
    let mut conflicts = Vec::new();
    let files = merge::catalogs(
        base.map(|b| &b.files),
        &local.files,
        &remote.files,
        &mut conflicts,
    )?;
    let entries = merge::records(
        base.map(|b| &b.rows),
        &local.rows,
        &remote.rows,
        &files,
        &mut conflicts,
    )?;
    Ok((files, entries, conflicts))
}
pub fn finish(
    s: &Session<'_>,
    source: &Transfer<'_>,
    args: &Args,
    head: &str,
    merged: Snapshot,
    mut m: Value,
    note: Option<String>,
) -> Result<Value> {
    let conflict = m["conflicts"].as_array().is_none_or(|v| !v.is_empty());
    let dirty = changed(&m["baseline"])?;
    m["dirty"] = json!(dirty);
    m["syncOwner"] = Value::Null;
    install::pending(&mut m)?;
    if note.is_some() {
        m["approvedTarget"] = json!({"key":s.target.key,"visibility":"local"});
    }
    install::guarded(
        source,
        &merged.files,
        &merged.rows,
        m.clone(),
        false,
        || {
            if s.git.fetch()?.as_ref().map(|v| v.0.as_str()) != Some(head) {
                return Err(CHANGED.into());
            }
            Ok(())
        },
    )?;
    if conflict {
        return Err("sync.conflicts".into());
    }
    let mut out = if dirty {
        let current = Transfer::header(s.store)?.meta;
        if current["revision"] != m["revision"]
            || current["baselineHead"] != head
            || current["remote"] != m["remote"]
        {
            return Err(CHANGED.into());
        }
        send::send(s, &current, head, args)?.ok_or(CHANGED)?
    } else {
        receipt(&m, &s.target)
    };
    if let Some(note) = note {
        out["reviewed"] = json!([note]);
    }
    Ok(out)
}

pub fn join(
    s: &Session<'_>,
    source: &Transfer<'_>,
    args: &Args,
    head: &str,
    remote: Snapshot,
) -> Result<Value> {
    let different = source.files["manifest.json"]["workspaceId"]
        != remote.files["manifest.json"]["workspaceId"];
    let left = !source.days.is_empty() || !empty(&source.files);
    let right = remote.rows.len() != 0 || !empty(&remote.files);
    let must_review = left && right;
    if must_review && different && !args.has("merge-workspace") {
        return Err("cli.mergeWorkspaceRequired".into());
    }
    let local = if different {
        mapped(source, &remote.files)?
    } else {
        Snapshot {
            files: source.files.clone(),
            rows: merge::materialize(source)?,
        }
    };
    let (files, rows, conflicts) = combine(None, &local, &remote)?;
    let base = install::pack(&files, &rows, &remote.files, &remote.rows)?;
    let mut m = s.linked(source, base, head)?;
    merge::combine(&mut m, conflicts)?;
    let note = if must_review {
        Some(review::ask(s, args, Action::Merge)?)
    } else if changed(&m["baseline"])? && m["approvedTarget"]["key"] != s.target.key {
        Some(review::ask(s, args, Action::Upload)?)
    } else {
        None
    };
    finish(s, source, args, head, Snapshot { files, rows }, m, note)
}
