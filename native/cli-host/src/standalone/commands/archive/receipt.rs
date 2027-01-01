//! A sent version expands from the last acknowledged one. The captured
//! local version expands from the sent version. Do not replace either by
//! today's rows: the user may have edited a record after the network failed.
use super::{
    document, install, merge, now, publish,
    rows::{Builder, Rows, Snapshot},
    schema,
    transfer::{Base, DaySource, Result, Transfer, BASE, INVALID, TABLES},
    Writer,
};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};
mod fingerprint;

pub fn needed(meta: &Value) -> bool {
    !meta["flight"].is_null()
        || (!meta["baseline"].is_null()
            && !meta["baseline"]["checksum"]
                .as_str()
                .is_some_and(|s| s.starts_with("file-months-v2:")))
}
pub struct Receipt {
    pub current: Snapshot,
    pub baseline: Option<Snapshot>,
    pub flight: Option<(Snapshot, Snapshot)>,
}
fn validate_order(value: &Value, output: &Snapshot) -> Result<()> {
    if value.is_null() {
        return Ok(());
    }
    for (name, items) in value.as_object().ok_or(BASE)? {
        let mut ids = HashSet::new();
        for item in items.as_array().ok_or(BASE)? {
            if !ids.insert(item.as_str().ok_or(BASE)?) {
                return Err(BASE.into());
            }
        }
        if name == "entries" {
            if ids.len() != output.rows.len() || ids.iter().any(|id| !output.rows.contains(id)) {
                return Err(BASE.into());
            }
        } else {
            let prefix = format!(
                "{}/",
                TABLES.iter().find(|(k, _)| *k == name).ok_or(BASE)?.1
            );
            for (path, row) in &output.files {
                if path.starts_with(&prefix) && !ids.remove(row["id"].as_str().ok_or(BASE)?) {
                    return Err(BASE.into());
                }
            }
            if !ids.is_empty() {
                return Err(BASE.into());
            }
        }
    }
    Ok(())
}
fn snapshot(packed: &Value, from: Option<&Snapshot>) -> Result<Snapshot> {
    let mut rows = Builder::new()?;
    if packed["kind"] != "timeflow-base-v1" {
        let mut doc = packed.clone();
        let list = doc["entries"].take();
        doc["entries"] = json!([]);
        let files = schema::workspace(&mut doc, false)?;
        rows.append(list.as_array().ok_or(BASE)?)?;
        let rows = rows.finish()?;
        rows.validate(&files)?;
        return Ok(Snapshot { files, rows });
    }
    let anchor = from.ok_or(BASE)?;
    let base = Base::parts(&anchor.files, packed)?;
    let measured = base.project(&anchor.rows, |_, values| rows.append(&values))?;
    let output = Snapshot {
        files: base.files,
        rows: rows.finish()?,
    };
    validate_order(&packed["order"], &output)?;
    let proof = packed["checksum"].as_str().ok_or(BASE)?;
    if proof.starts_with("file-months-v2:") {
        if measured != proof {
            return Err(BASE.into());
        }
    } else {
        fingerprint::verify(&output, proof)?;
    }
    Ok(output)
}
pub fn load(source: &Transfer<'_>) -> Result<Receipt> {
    source.complete()?;
    let m = &source.meta;
    let current = Snapshot {
        files: source.files.clone(),
        rows: merge::materialize(source)?,
    };
    let baseline = (!m["baseline"].is_null())
        .then(|| snapshot(&m["baseline"], Some(&current)))
        .transpose()?;
    let f = &m["flight"];
    let flight = if !f.is_null() {
        if !schema::token(&f["expectedHead"]) || !schema::token(&f["batchId"]) {
            return Err(BASE.into());
        }
        let sent = snapshot(&f["sent"], baseline.as_ref())?;
        let captured = snapshot(&f["captured"], Some(&sent))?;
        Some((sent, captured))
    } else {
        None
    };
    let id = &current.files["manifest.json"]["workspaceId"];
    if baseline
        .iter()
        .chain(flight.iter().flat_map(|(s, c)| [s, c]))
        .any(|s| s.files["manifest.json"]["workspaceId"] != *id)
    {
        return Err(BASE.into());
    }
    Ok(Receipt {
        current,
        baseline,
        flight,
    })
}
pub fn save(source: &Transfer<'_>, path: &Path) -> Result<PathBuf> {
    let data = load(source)?;
    let mut meta = source.meta.clone();
    let base = data
        .baseline
        .as_ref()
        .map(|v| document::catalog(&v.files))
        .transpose()?
        .unwrap_or_default();
    if let Some((sent, captured)) = &data.flight {
        meta["flight"]["sent"] = document::catalog(&sent.files)?;
        meta["flight"]["captured"] = document::catalog(&captured.files)?;
    }
    let doc = document::build(document::catalog(&source.files)?, base, &meta, &now()?)?;
    publish(Some(&source.store.root), path, true, |file| {
        Writer::write(file, doc, |table, out| {
            let snapshot = match table {
                "workspace/entries" => &data.current,
                "baseline/entries" => data.baseline.as_ref().ok_or(BASE)?,
                "flight/sent/entries" => &data.flight.as_ref().ok_or(BASE)?.0,
                "flight/captured/entries" => &data.flight.as_ref().ok_or(BASE)?.1,
                _ => return Ok(()),
            };
            let mut pos = 0;
            snapshot
                .rows
                .visit(|_, rows| out.rows(table, &mut pos, &rows))
        })?;
        source.check()
    })
}

// Restored receipts contain no authority to reconnect. Store only the
// preimages needed by each stage, so a restart reconstructs the same batch.
pub fn repack(
    f: &mut Value,
    base: Option<Snapshot>,
    pair: Option<(Rows, Rows)>,
    key: &str,
) -> Result<Value> {
    let (sent, captured) = pair.ok_or(INVALID)?;
    let before = schema::workspace(&mut f["sent"], false)?;
    let after = schema::workspace(&mut f["captured"], false)?;
    let captured = install::pack(&before, &sent, &after, &captured)?;
    let sent = if let Some(base) = base {
        install::pack(&base.files, &base.rows, &before, &sent)?
    } else {
        // Historical first uploads have no agreed snapshot.
        let mut full = document::catalog(&before)?;
        let mut values = Vec::new();
        sent.walk(|v| {
            values.push(v);
            Ok(())
        })?;
        full["entries"] = Value::Array(values);
        full
    };
    Ok(
        json!({"batchId":f["batchId"],"expectedHead":f["expectedHead"],"remoteKey":key,"sent":sent,"captured":captured}),
    )
}
