//! Preserve the r2 confirmation protocol across implementations. Only
//! ordered change identities and the first page survive the comparison.
use super::{
    document,
    reader::{self, Input},
    rows::Builder,
    transfer::{Base, DaySource, Result, Transfer, INVALID, TABLES},
    Args, Reply, Store,
};
use lifelog_core::{
    json::same_content,
    replica::{self, ABSENT, DELETED, LIVE},
};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fmt::Write};

#[derive(Default, Serialize)]
struct Counts {
    added: usize,
    changed: usize,
    removed: usize,
}
#[derive(Default)]
struct Review {
    counts: Counts,
    changes: Vec<Value>,
    keys: String,
    details: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Binding<'a> {
    source: &'a str,
    source_sha256: &'a str,
    from_file: bool,
    workspace_id: &'a Value,
    revision: u64,
    local_revision: u64,
    connection_revision: u64,
    conflicts: Vec<String>,
    counts: &'a Counts,
    other_workspace: bool,
    incoming_workspace_id: &'a Value,
    incoming_exported_at: Option<&'a str>,
}

fn presence(v: &Value) -> u32 {
    if v.is_null() {
        ABSENT
    } else if v["deletedAt"].is_null() {
        LIVE
    } else {
        DELETED
    }
}
fn fields(l: &Value, r: &Value) -> Vec<String> {
    let mut result = Vec::new();
    for key in [l, r]
        .into_iter()
        .filter_map(Value::as_object)
        .flat_map(|o| o.keys())
    {
        if !matches!(
            key.as_str(),
            "id" | "schemaVersion" | "createdAt" | "createdOnDeviceId" | "updatedAt"
        ) && !same_content(&l[key], &r[key])
            && !result.contains(key)
        {
            result.push(key.clone());
        }
    }
    result
}
impl Review {
    fn compare(&mut self, kind: &str, id: &str, left: &Value, right: &Value) -> Result<()> {
        if same_content(left, right) {
            return Ok(());
        }
        let action = match replica::restore_kind(presence(left), presence(right)) {
            1 => {
                self.counts.added += 1;
                "added"
            }
            -1 => {
                self.counts.removed += 1;
                "removed"
            }
            _ => {
                self.counts.changed += 1;
                "changed"
            }
        };
        writeln!(self.keys, "{kind}\t{id}\t{action}").map_err(|_| INVALID)?;
        if self.changes.len() < 50 {
            let mut row = json!({"collection":kind,"id":id,"action":action});
            if self.details {
                row["fields"] = json!(fields(left, right));
                row["current"] = left.clone();
                row["backup"] = right.clone();
            }
            self.changes.push(row);
        }
        Ok(())
    }
    fn catalog(&mut self, current: &Value, next: &Value) -> Result<()> {
        for (collection, _) in TABLES {
            let incoming = next[collection].as_array().ok_or(INVALID)?;
            let mut remaining = HashMap::new();
            for row in incoming {
                remaining.insert(row["id"].as_str().ok_or(INVALID)?, row);
            }
            for row in current[collection].as_array().ok_or(INVALID)? {
                let id = row["id"].as_str().ok_or(INVALID)?;
                self.compare(
                    collection,
                    id,
                    row,
                    remaining.remove(id).unwrap_or(&Value::Null),
                )?;
            }
            for row in incoming {
                let id = row["id"].as_str().ok_or(INVALID)?;
                if remaining.contains_key(id) {
                    self.compare(collection, id, &Value::Null, row)?;
                }
            }
        }
        self.compare(
            "preferences",
            "preferences",
            &current["preferences"],
            &next["preferences"],
        )
    }

    fn code(&self, source: &Transfer<'_>, input: &Input, different: bool) -> Result<String> {
        let meta = &source.meta;
        let mut conflicts = Vec::new();
        for item in meta["conflicts"].as_array().into_iter().flatten() {
            conflicts.push(format!(
                "{}:{}",
                item["id"].as_str().ok_or(INVALID)?,
                item["groupId"].as_str().unwrap_or_default()
            ));
        }
        conflicts.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
        let revision = meta["revision"].as_u64().unwrap_or_default();
        let binding = Binding {
            source: &input.source,
            source_sha256: &input.digest,
            from_file: true,
            workspace_id: &source.files["manifest.json"]["workspaceId"],
            revision,
            local_revision: meta["localRevision"].as_u64().unwrap_or(revision),
            connection_revision: meta["connectionRevision"].as_u64().unwrap_or_default(),
            conflicts,
            counts: &self.counts,
            other_workspace: different,
            incoming_workspace_id: &input.doc["workspace"]["manifest"]["workspaceId"],
            // The parsed backup projection excludes exportedAt. The digest
            // already binds the actual source bytes, including that field.
            incoming_exported_at: None,
        };
        let mut sha = Sha256::new();
        sha.update(b"lifelog-restore-summary-v2\n");
        sha.update(serde_json::to_vec(&binding).map_err(|_| INVALID)?);
        sha.update(b"\n");
        sha.update(self.keys.as_bytes());
        Ok(format!("r2-{}", &format!("{:x}", sha.finalize())[..40]))
    }
}

fn compare(source: &Transfer<'_>, input: &Input, value: &str, details: bool) -> Result<Value> {
    let m = &source.meta;
    let busy = !m["syncOwner"].is_null() || m["initialUpload"]["publishing"] == true;
    match replica::review(
        m["historyRemaining"].as_u64().unwrap_or_default() != 0,
        busy,
        false,
    ) {
        1 => return Err("storage.incomplete".into()),
        2 => return Err("sync.busy".into()),
        _ => (),
    }
    if !m["baseline"].is_null() {
        let base = Base::expand(&source.files, &m["baseline"])?;
        base.visit(source, |_, _| Ok(()))?;
    }
    debug_assert_eq!(
        input.base.is_some(),
        !input.doc["recovery"]["baseline"].is_null()
    );
    let mut builder = Builder::new()?;
    source.visit(|_, rows| builder.append(&rows))?;
    let current = builder.finish()?;
    let mut review = Review {
        details,
        ..Review::default()
    };
    input.entries.walk(|row| {
        let id = row["id"].as_str().ok_or(INVALID)?;
        let before = current.get(id)?.unwrap_or_default();
        review.compare("entries", id, &before, &row)
    })?;
    current.walk(|row| {
        let id = row["id"].as_str().ok_or(INVALID)?;
        if !input.entries.contains(id) {
            review.compare("entries", id, &row, &Value::Null)?;
        }
        Ok(())
    })?;
    let workspace = document::catalog(&source.files)?;
    let incoming = &input.doc["workspace"];
    let other = workspace["manifest"]["workspaceId"] != incoming["manifest"]["workspaceId"];
    review.catalog(&workspace, incoming)?;
    source.check()?;
    let code = review.code(source, input, other)?;
    let counts = review.counts;
    Ok(
        json!({"preview":true,"version":code,"source":value,"counts":counts,
        "total":counts.added+counts.changed+counts.removed,"pagedEntries":input.entries.len(),"otherWorkspace":other,
        "changes":review.changes,"page":{"offset":0,"limit":50,"returned":review.changes.len()}}),
    )
}
pub(in crate::commands) fn restore(args: &Args) -> Option<Reply> {
    let snapshot = args.command() == "backup";
    let preview = args.has("preview");
    if !args.only(&["preview", "details", "replace", "expect-review", "backup"])
        || args.pos.len() != if snapshot { 3 } else { 2 }
        || (snapshot && args.has("replace"))
        || ["details", "preview", "replace"]
            .iter()
            .any(|k| args.get(k).is_some())
        || (args.has("path") && args.get("path").is_none_or(|s| s.trim().is_empty()))
    {
        return Some(Reply::storage_error(args.locale(), "cli.invalidOption"));
    }
    if !snapshot && !args.has("replace") {
        return Some(Reply::storage_error(args.locale(), "backup.reviewUsage"));
    }
    let review = args
        .get("expect-review")
        .and_then(|s| s.strip_prefix("r2-"));
    if (preview && (args.has("expect-review") || args.has("backup")))
        || (!preview
            && (args.has("details")
                || !review.is_some_and(|s| {
                    s.len() == 40
                        && s.bytes()
                            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                })))
    {
        return Some(Reply::storage_error(args.locale(), "backup.reviewRequired"));
    }
    let store = Store::open(args)?;
    let source = match Transfer::inspect(&store) {
        Ok(t) => t,
        Err(e) => return Some(Reply::storage_error(args.locale(), &e)),
    };
    if super::compatibility_reader(&source.meta) {
        return None;
    }
    let value = args.pos.last()?;
    let output = reader::open(&store, value, snapshot).and_then(|input| {
        let reviewed = compare(&source, &input, value, args.has("details"))?;
        if preview {
            return Ok(reviewed);
        }
        super::replace::apply(args, &source, input, reviewed)
    });
    Some(match output {
        Ok(v) => Reply::output(v, args.has("json")).expect("preview"),
        Err(code) => Reply::storage_error(args.locale(), &code),
    })
}
