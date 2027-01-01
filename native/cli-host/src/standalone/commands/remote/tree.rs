//! Only recognized data paths can supply a workspace. Follow the supported
//! directory levels explicitly and load blob bodies in byte-bounded batches.
use super::{
    super::{
        archive::rows::{Builder, Rows},
        transfer::{self, Files, TABLES},
    },
    transport::{Git, INVALID},
    Result,
};
use lifelog_core::day::{day_path, valid_id};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

pub fn blob_oid(bytes: &[u8]) -> String {
    use sha1::{Digest, Sha1};
    let mut hash = Sha1::new();
    hash.update(format!("blob {}\0", bytes.len()));
    hash.update(bytes);
    format!("{:x}", hash.finalize())
}

pub struct Snapshot {
    pub files: Files,
    pub rows: Rows,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Folder,
    Body,
    Skip,
}
fn digits(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|c| c.is_ascii_digit())
}
fn kind(path: &str) -> Result<Kind> {
    let items = path.split('/').collect::<Vec<_>>();
    let catalog = |s: &str| TABLES.iter().any(|(_, folder)| *folder == s);
    let valid = |s: &str| s.strip_suffix(".json").is_some_and(valid_id);
    Ok(match items.as_slice() {
        ["manifest.json" | "preferences.json"] => Kind::Body,
        ["entries"] => Kind::Folder,
        ["entries", y] if digits(y, 4) => Kind::Folder,
        ["entries", y, m] if digits(y, 4) && digits(m, 2) => Kind::Folder,
        ["entries", _, _, _] if day_path(path) => Kind::Body,
        ["entries", _, _, file] if valid(file) => return Err("migration.remoteRequired".into()),
        ["entries", ..] if path.ends_with(".json") => return Err(INVALID.into()),
        ["conflicts" | "resolutions", ..] => return Err(INVALID.into()),
        [dir] if catalog(dir) => Kind::Folder,
        [dir, name] if catalog(dir) && name.ends_with(".json") => {
            if !valid(name) {
                return Err(INVALID.into());
            }
            Kind::Body
        }
        _ => Kind::Skip,
    })
}
pub fn writable(path: &str, remove: bool, upgrade: bool) -> bool {
    if path.len() > 256 {
        return false;
    }
    match kind(path) {
        Ok(Kind::Body) => !remove || path.starts_with("entries/"),
        Err(code) => {
            remove
                && upgrade
                && code == "migration.remoteRequired"
                && path
                    .split('/')
                    .nth(2)
                    .and_then(|s| s.parse::<u8>().ok())
                    .is_some_and(|n| (1..=12).contains(&n))
        }
        _ => false,
    }
}
#[derive(Clone)]
pub struct Node {
    pub oid: String,
    pub size: Option<u64>,
    pub directory: bool,
}
pub fn list(git: &Git<'_>, prefix: &str, tree: &str) -> Result<BTreeMap<String, Node>> {
    walk(git, prefix, tree, false)
}
fn walk(
    git: &Git<'_>,
    prefix: &str,
    tree: &str,
    conversion: bool,
) -> Result<BTreeMap<String, Node>> {
    let mut result = BTreeMap::new();
    let mut offset = 0;
    let mut seen = BTreeSet::new();
    loop {
        let page = git.call(json!({"op":"tree","oid":tree,"offset":offset}))?;
        let items = page["tree"].as_array().ok_or(INVALID)?;
        for item in items {
            let name = item["path"].as_str().ok_or(INVALID)?;
            if matches!(name, "" | ".." | ".")
                || name.contains('/')
                || !seen.insert(name.to_owned())
            {
                return Err(INVALID.into());
            }
            let path = format!("{prefix}{name}");
            let selected = match kind(&path) {
                Err(code) if conversion && code == "migration.remoteRequired" => Kind::Body,
                other => other?,
            };
            let directory = match selected {
                Kind::Skip => continue,
                Kind::Folder if item["type"] == "tree" => true,
                Kind::Body if item["type"] == "blob" => false,
                _ => return Err(INVALID.into()),
            };
            result.insert(
                path,
                Node {
                    oid: item["sha"].as_str().ok_or(INVALID)?.to_owned(),
                    size: if directory {
                        Some(0)
                    } else if item.get("size").is_none() {
                        None
                    } else {
                        Some(item["size"].as_u64().ok_or(INVALID)?)
                    },
                    directory,
                },
            );
        }
        offset += items.len();
        if page["more"] != true {
            break;
        }
        if items.is_empty() {
            return Err(INVALID.into());
        }
    }
    Ok(result)
}
fn collect(git: &Git<'_>, root: &str, conversion: bool) -> Result<BTreeMap<String, Node>> {
    let mut out = BTreeMap::new();
    let mut remaining = vec![(String::new(), root.to_owned())];
    while let Some((prefix, oid)) = remaining.pop() {
        for (path, node) in walk(git, &prefix, &oid, conversion)? {
            if node.directory {
                remaining.push((format!("{path}/"), node.oid))
            } else if out.insert(path, node).is_some() {
                return Err(INVALID.into());
            }
        }
    }
    Ok(out)
}
pub fn visit(
    git: &Git<'_>,
    files: &BTreeMap<String, Node>,
    mut apply: impl FnMut(&str, &str) -> Result<()>,
) -> Result<()> {
    let mut it = files.iter().peekable();
    while it.peek().is_some() {
        let mut size = 0u64;
        let mut chunk = Vec::new();
        while let Some((_, node)) = it.peek() {
            // Some provider trees omit sizes. Fetch those blobs individually
            // instead of accidentally reserving a batch of 128 large bodies.
            let bytes = node.size.unwrap_or(64 * 1024 * 1024);
            if !chunk.is_empty() && (chunk.len() >= 128 || size.saturating_add(bytes) > 512 * 1024)
            {
                break;
            }
            if bytes > 64 * 1024 * 1024 {
                return Err("sync.capacity".into());
            }
            size += bytes;
            chunk.push(it.next().ok_or(INVALID)?);
        }
        let oids = chunk
            .iter()
            .map(|(_, node)| node.oid.as_str())
            .collect::<Vec<_>>();
        let values = git.call(json!({"op":"blobs","oids":oids}))?;
        let bodies = values.as_array().ok_or(INVALID)?;
        if bodies.len() != chunk.len() {
            return Err(INVALID.into());
        }
        for ((name, node), item) in chunk.into_iter().zip(bodies) {
            let text = item.as_str().ok_or(INVALID)?;
            if node.size.is_some_and(|n| n != text.len() as u64) {
                return Err(INVALID.into());
            }
            apply(name, text)?;
        }
    }
    Ok(())
}
pub fn day(path: &str, body: &str) -> Result<Vec<Value>> {
    let rows = serde_json::from_str::<Vec<Value>>(body).map_err(|_| INVALID)?;
    if rows.is_empty()
        || rows.iter().any(|v| {
            transfer::check_entry(v).is_none() || transfer::path_of(v).as_deref() != Some(path)
        })
    {
        return Err(INVALID.into());
    }
    Ok(rows)
}
pub fn snapshot(git: &Git<'_>, root: &str) -> Result<Snapshot> {
    Ok(decode(git, root, false)?.data)
}
pub struct Layout {
    pub data: Snapshot,
    pub legacy: Option<Vec<String>>,
}
/// Only conversion and recovery may inspect an old tree. A mixed layout is
/// always invalid, even when all individual JSON documents are well formed.
pub fn inspect_layout(git: &Git<'_>, root: &str) -> Result<Layout> {
    decode(git, root, true)
}
fn decode(git: &Git<'_>, root: &str, conversion: bool) -> Result<Layout> {
    const BAD: &str = "migration.invalid";
    let listing = collect(git, root, conversion)?;
    let mut legacy = Vec::new();
    let mut seen = BTreeSet::new();
    let mut daily = false;
    let mut files = Files::new();
    let mut builder = Builder::new()?;
    visit(git, &listing, |path, text| {
        if day_path(path) {
            if !legacy.is_empty() {
                return Err(BAD.into());
            }
            daily = true;
            builder.append(&day(path, text)?)?;
        } else if path.starts_with("entries/") {
            let row: Value = serde_json::from_str(text).map_err(|_| BAD)?;
            let id = transfer::check_entry(&row).ok_or(BAD)?;
            if daily
                || !conversion
                || path
                    .rsplit('/')
                    .next()
                    .and_then(|s| s.strip_suffix(".json"))
                    != Some(id)
                || !path
                    .split('/')
                    .nth(2)
                    .and_then(|s| s.parse::<u8>().ok())
                    .is_some_and(|v| (1..=12).contains(&v))
            {
                return Err(BAD.into());
            }
            if !seen.insert(id.to_owned()) {
                return Err("migration.duplicates".into());
            }
            legacy.push(path.to_owned());
            builder.append(&[row])?;
        } else {
            let row: Value = serde_json::from_str(text).map_err(|_| INVALID)?;
            if let Some((_, file)) = path.split_once('/') {
                if file.strip_suffix(".json") != row["id"].as_str() {
                    return Err(INVALID.into());
                }
            }
            files.insert(path.into(), row);
        }
        Ok(())
    })?;
    let features = files
        .get_mut("manifest.json")
        .and_then(|m| m["requiredFeatures"].as_array_mut())
        .ok_or(INVALID)?;
    let legacy = if features.iter().any(|v| v == "entry-days-v1") {
        if !legacy.is_empty() {
            return Err(BAD.into());
        }
        None
    } else {
        if !conversion {
            return Err("migration.remoteRequired".into());
        }
        if daily {
            return Err(BAD.into());
        }
        features.push(json!("entry-days-v1"));
        Some(legacy)
    };
    transfer::check_files(&files).map_err(|_| INVALID)?;
    let rows = builder.finish()?;
    rows.validate(&files).map_err(|_| INVALID)?;
    Ok(Layout {
        data: Snapshot { files, rows },
        legacy,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_malformed_and_legacy_day_paths() {
        assert_eq!(kind("entries/2024/02/29.json").unwrap(), Kind::Body);
        assert!(kind("entries/2023/02/29.json").is_err());
        assert!(kind("resolutions").is_err());
        assert_eq!(
            kind("entries/2023/02/legacy-item.json").unwrap_err(),
            "migration.remoteRequired"
        );
        assert_eq!(kind("README.md").unwrap(), Kind::Skip);
    }
}
