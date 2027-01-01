//! Verify and install only changed catalog objects and UTC days. Equal subtree IDs prune entire
//! years and months. A missing record is not an instruction to delete it.
use super::{
    super::{
        store::{validate_rows, Index, View},
        transfer::{check_files, path_of, Files, BASE},
    },
    sync::{now, receipt, Session, CHANGED},
    transport::{Git, INVALID},
    tree::{self, Node},
    Result,
};
use lifelog_core::{
    changes::{self, Month},
    day::day_path,
    file_version::Update,
    index::Selection,
    json::{data_file, day_file},
};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::collections::{BTreeMap, BTreeSet};

type Listing = BTreeMap<String, Node>;
#[derive(Default)]
struct Delta {
    old: Listing,
    new: Listing,
    paths: BTreeSet<String>,
    catalog: BTreeSet<String>,
}
fn children(git: &Git<'_>, prefix: &str, root: Option<&str>) -> Result<Listing> {
    match root {
        None => Ok(Listing::new()),
        Some(oid) => tree::list(git, prefix, oid),
    }
}
fn changed(git: &Git<'_>, prev: &str, tree: &str) -> Result<Option<Delta>> {
    let mut result = Delta::default();
    let mut dirs = vec![(String::new(), Some(prev.to_owned()), Some(tree.to_owned()))];
    let mut size = 0u64;
    while let Some((prefix, old, next)) = dirs.pop() {
        if old == next {
            continue;
        }
        let mut left = children(git, &prefix, old.as_deref())?;
        let mut right = children(git, &prefix, next.as_deref())?;
        for path in left
            .keys()
            .chain(right.keys())
            .cloned()
            .collect::<BTreeSet<_>>()
        {
            let a = left.remove(&path);
            let b = right.remove(&path);
            let oid = |item: &Option<Node>| item.as_ref().map(|n| n.oid.clone());
            if oid(&a) == oid(&b) {
                continue;
            }
            if a.as_ref().or(b.as_ref()).is_some_and(|n| n.directory) {
                dirs.push((format!("{path}/"), oid(&a), oid(&b)));
            } else {
                if day_path(&path) {
                    result.paths.insert(path.clone());
                } else {
                    if b.is_none() {
                        return Err(INVALID.into());
                    }
                    result.catalog.insert(path.clone());
                }
                if let Some(n) = a {
                    result.old.insert(path.clone(), n);
                }
                if let Some(n) = b {
                    size = size.saturating_add(n.size);
                    if size > 64 * 1024 * 1024 {
                        return Ok(None);
                    }
                    result.new.insert(path.clone(), n);
                }
            }
        }
    }
    Ok(Some(result))
}
fn days(rows: &[Value]) -> Result<BTreeMap<String, Vec<Value>>> {
    let mut days = BTreeMap::<String, Vec<Value>>::new();
    for row in rows {
        days.entry(path_of(row).ok_or(BASE)?)
            .or_default()
            .push(row.clone());
    }
    for day in days.values_mut() {
        day.sort_unstable_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    }
    Ok(days)
}
fn same_blob(text: &str, node: &Node) -> bool {
    let mut hash = Sha1::new();
    hash.update(format!("blob {}\0", text.len()));
    hash.update(text.as_bytes());
    format!("{:x}", hash.finalize()) == node.oid
}

/// No existing entity can disappear, and links from unchanged days must
/// stay valid. A duration habit may still be referenced outside this pull.
fn catalog(delta: &Delta, old: &Files, additions: Files) -> Result<Option<Files>> {
    let mut files = old.clone();
    for (path, row) in additions {
        match (old.get(&path), delta.old.get(&path)) {
            (None, None) => {}
            (Some(prior), Some(body)) => {
                if !same_blob(&data_file(prior).ok_or(BASE)?, body) {
                    return Ok(None);
                }
                if path.starts_with("habits/") && prior["kind"] != row["kind"] {
                    return Ok(None);
                }
            }
            _ => return Err(BASE.into()),
        }
        if let Some((_, file)) = path.split_once('/') {
            if file.strip_suffix(".json") != row["id"].as_str() {
                return Err(INVALID.into());
            }
        }
        files.insert(path, row);
    }
    let a = &old["manifest.json"];
    let b = &files["manifest.json"];
    if a["workspaceId"] != b["workspaceId"] {
        return Ok(None);
    }
    if !a["requiredFeatures"]
        .as_array()
        .ok_or(BASE)?
        .iter()
        .all(|v| {
            b["requiredFeatures"]
                .as_array()
                .is_some_and(|next| next.contains(v))
        })
    {
        return Ok(None);
    }
    check_files(&files).map_err(|_| INVALID)?;
    Ok(Some(files))
}

fn agrees(delta: &Delta, rows: &[Value]) -> Result<bool> {
    let old = days(rows)?;
    for path in &delta.paths {
        let prior = delta.old.get(path);
        match (old.get(path), prior) {
            (Some(current), Some(node)) => {
                let text = day_file(current).ok_or(BASE)?;
                if !same_blob(&text, node) {
                    return Ok(false);
                }
            }
            (None, None) => (),
            _ => return Ok(false),
        }
    }
    Ok(true)
}
fn keep(delta: &Delta, old: &[Value], new: &[Value], folder: Option<&str>) -> Result<Vec<Value>> {
    let mut rows = vec![];
    for row in old {
        if !delta.paths.contains(&path_of(row).ok_or(BASE)?) {
            rows.push(row.clone());
        }
    }
    for row in new {
        if let Some(month) = folder {
            if path_of(row).ok_or(BASE)?[8..15] != *month {
                continue;
            }
        }
        rows.push(row.clone());
    }
    Ok(rows)
}
fn project(s: &Session<'_>, index: &Index, m: &Value, scope: &Selection) -> Result<(View, Value)> {
    let mut page = s.page(index, json!({"action":"pull","selection":scope}))?;
    if page["base"] != m["baseline"] || page["pending"].as_object().is_some_and(|v| !v.is_empty()) {
        return Err(BASE.into());
    }
    let view = View::decode(&index.catalog, scope, page["snapshot"].take()).ok_or(BASE)?;
    if view.meta["revision"] != m["revision"]
        || view.meta["baselineHead"] != m["baselineHead"]
        || view.files["manifest.json"]["workspaceId"] != m["linkedWorkspaceId"]
    {
        return Err(CHANGED.into());
    }
    Ok((view, page["expected"].take()))
}

fn install(s: &Session<'_>, m: &Value, head: &str, delta: Delta) -> Result<Option<Value>> {
    let months = delta
        .paths
        .iter()
        .map(|k| k[8..15].to_owned())
        .collect::<BTreeSet<_>>();
    let split = months.len() > 1;
    let mut selection = Selection::default();
    if split {
        selection.days = delta.paths.iter().map(|k| k[8..18].to_owned()).collect();
    } else {
        selection.folders = months.clone();
    }
    let mut incoming = vec![];
    let mut updates = Files::new();
    tree::visit(&s.git, &delta.new, |name, body| {
        if delta.catalog.contains(name) {
            updates.insert(
                name.into(),
                serde_json::from_str(body).map_err(|_| INVALID)?,
            );
            return Ok(());
        }
        for row in tree::day(name, body)? {
            if !selection
                .ids
                .insert(row["id"].as_str().ok_or(INVALID)?.into())
            {
                return Err(INVALID.into());
            }
            incoming.push(row);
        }
        Ok(())
    })?;
    let index = s.store.index().ok_or(BASE)?;
    let (current, _) = project(s, &index, m, &selection)?;
    for row in &current.entries {
        let path = path_of(row).ok_or(BASE)?;
        let touched = delta.paths.contains(&path);
        if !touched && (split || selection.ids.contains(row["id"].as_str().ok_or(BASE)?)) {
            return Err(INVALID.into());
        }
        if touched && !selection.ids.contains(row["id"].as_str().ok_or(BASE)?) {
            return Err(INVALID.into());
        }
    }
    if !agrees(&delta, &current.entries)? {
        return Ok(None);
    }
    let next = keep(&delta, &current.entries, &incoming, None)?;
    let Some(files) = catalog(&delta, &current.files, updates)? else {
        return Ok(None);
    };
    validate_rows(&files, &next).ok_or(INVALID)?;
    let base = m["baseline"]["checksum"].as_str().ok_or(BASE)?;
    let mut version = Update::open(base, &current.files).ok_or(BASE)?;
    let mut pages = vec![];
    let mut shards = json!({});
    for folder in months {
        if !split {
            version
                .replace(&folder, &current.entries, &next)
                .ok_or(BASE)?;
            continue;
        }
        let scope = Selection {
            folders: BTreeSet::from([folder.clone()]),
            ..Default::default()
        };
        let (view, expected) = project(s, &index, m, &scope)?;
        if view.files != current.files {
            return Err(CHANGED.into());
        }
        let updated = keep(&delta, &view.entries, &incoming, Some(&folder))?;
        version
            .replace(&folder, &view.entries, &updated)
            .ok_or(BASE)?;
        if !view.entries.is_empty() {
            let mut month = Month::empty();
            for (day, rows) in days(&view.entries)? {
                month.add_day(&folder, &day[8..18], &rows).ok_or(BASE)?;
            }
            shards[&folder] = json!(serde_json::to_string(&month).map_err(|_| BASE)?);
        }
        pages.push(json!({"folder":folder,"expected":expected}));
    }
    let mut patch =
        changes::prepare(&index.catalog, &shards, &current.entries, &next).ok_or(BASE)?;
    patch.files.extend(current.anchors);
    if !delta.catalog.is_empty() {
        for (path, body) in version.catalog(&current.files, &files).ok_or(BASE)? {
            patch.files.insert(path, body.ok_or(INVALID)?);
        }
    }
    let checksum = version.finish(patch.index.count).ok_or(BASE)?;
    let at = now()?;
    let request = json!({"patch":{
      "stamp":index.stamp,"expected":current.version,"selection":selection,
      "files":patch.files,"removed":patch.removed,"forceBackup":false,
      "catalog":serde_json::to_string(&patch.index).map_err(|_|BASE)?,"monthCatalogs":patch.months,
      "meta":{"revision":super::revision(&m["revision"],true)?,"dirty":false,"originals":{},
        "pull":{"pages":pages,"previous":m["baselineHead"],"head":head,"key":s.target.key,"base":base,"checksum":checksum,"at":at}}
    }});
    s.git.valid()?;
    if !s.store.call("workspace_record", request)?.is_string() {
        return Err(CHANGED.into());
    }
    let mut output = receipt(m, &s.target);
    output["head"] = json!(head);
    output["syncedAt"] = json!(at);
    Ok(Some(output))
}

pub fn receive(s: &Session<'_>, m: &Value, head: &str, root: &str) -> Result<Option<Value>> {
    if m["dirty"] != false
        || !m["baseline"]["originals"]
            .as_object()
            .is_some_and(|o| o.is_empty())
    {
        return Ok(None);
    }
    let Ok(previous) = s.git.root(m["baselineHead"].as_str().ok_or(BASE)?) else {
        return Ok(None);
    };
    let Some(delta) = (match changed(&s.git, &previous, root) {
        // An acknowledged pre-conversion commit has no comparable day tree.
        Err(code) if code == "migration.remoteRequired" => None,
        other => other?,
    }) else {
        return Ok(None);
    };
    install(s, m, head, delta)
}
