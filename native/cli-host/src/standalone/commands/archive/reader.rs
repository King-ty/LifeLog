//! Validate every member and the portable catalog before exposing a restore.
//! Entries are staged by original stream order and referenced by stable ID.
use super::{
    document, legacy,
    rows::{Builder, Rows},
    schema,
    transfer::{Result, INVALID, WRITE},
    Store,
};
use lifelog_core::replica::MAX_PART;
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::File,
    io::{Read, Seek, Write},
    path::Path,
};
use zip::ZipArchive;
pub struct Input {
    pub source: String,
    pub digest: String,
    pub doc: Value,
    pub entries: Rows,
    pub base: Option<Rows>,
    pub flight: Option<(Rows, Rows)>,
}
#[derive(Deserialize)]
struct Manifest {
    format: String,
    version: u32,
    #[serde(rename = "exportedAt")]
    at: String,
    parts: Vec<Part>,
}
#[derive(Deserialize)]
struct Part {
    path: String,
    bytes: u64,
    count: usize,
    sha256: String,
}

fn member(zip: &mut ZipArchive<File>, name: &str, part: Option<&Part>) -> Result<Vec<u8>> {
    let item = zip.by_name(name).map_err(|_| INVALID)?;
    let len = item.size();
    if name.len() > 180
        || item.is_dir()
        || item.encrypted()
        || len == 0
        || len > u64::from(MAX_PART)
        || part.is_some_and(|p| p.bytes != len)
    {
        return Err(INVALID.into());
    }
    let mut bytes = Vec::with_capacity(len as usize);
    item.take(len + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| INVALID)?;
    if bytes.len() != len as usize
        || part.is_some_and(|p| p.sha256 != format!("{:x}", Sha256::digest(&bytes)))
    {
        return Err(INVALID.into());
    }
    Ok(bytes)
}
fn frozen(path: &Path) -> Result<(File, String)> {
    let mut src = File::open(path).map_err(|_| INVALID)?;
    if !src.metadata().is_ok_and(|m| m.is_file()) {
        return Err(INVALID.into());
    }
    let mut copy = tempfile::tempfile().map_err(|_| WRITE)?;
    let mut sha = Sha256::new();
    let mut bytes = [0u8; 65536];
    loop {
        let n = src.read(&mut bytes).map_err(|_| INVALID)?;
        if n == 0 {
            break;
        }
        sha.update(&bytes[..n]);
        copy.write_all(&bytes[..n]).map_err(|_| WRITE)?;
    }
    copy.rewind().map_err(|_| WRITE)?;
    Ok((copy, format!("{:x}", sha.finalize())))
}

struct Indexed {
    ptr: String,
    items: Vec<(u32, Value)>,
}
type Tables = BTreeMap<String, Indexed>;
fn resolve<'a, 'b>(folder: &'a str, map: &'b mut Tables) -> Result<(&'a str, &'b mut Indexed)> {
    let key = if map.contains_key(folder) {
        folder
    } else {
        let (prefix, date) = folder.rsplit_once("/entries/").ok_or(INVALID)?;
        if date.len() != 7 {
            return Err(INVALID.into());
        }
        folder.get(..prefix.len() + 8).ok_or(INVALID)?
    };
    let name = map.get_mut(key).ok_or(INVALID)?;
    Ok((key, name))
}
struct Streams {
    entries: Rows,
    base: Option<Rows>,
    flight: Option<(Rows, Rows)>,
}
fn read_rows(zip: &mut ZipArchive<File>, manifest: &Manifest, doc: &mut Value) -> Result<Streams> {
    let mut tables = Tables::new();
    for (name, ptr) in document::bindings(doc)? {
        if !doc
            .pointer(&ptr)
            .and_then(Value::as_array)
            .is_some_and(Vec::is_empty)
        {
            return Err(INVALID.into());
        }
        tables.insert(name, Indexed { ptr, items: vec![] });
    }
    let mut entries = Builder::new()?;
    let mut flight = if doc["recovery"]["flight"].is_null() {
        None
    } else {
        Some((Builder::new()?, Builder::new()?))
    };
    let mut base = (!doc["recovery"]["baseline"].is_null())
        .then(Builder::new)
        .transpose()?;
    for (i, part) in manifest.parts.iter().enumerate().skip(1) {
        let folder = part
            .path
            .strip_suffix(&format!("/{i:06}.json"))
            .ok_or(INVALID)?;
        let (key, table) = resolve(folder, &mut tables)?;
        let data = member(zip, &part.path, Some(part))?;
        let page: Vec<(u32, Value)> = serde_json::from_slice(&data).map_err(|_| INVALID)?;
        if page.is_empty() || page.len() != part.count {
            return Err(INVALID.into());
        }
        for (pos, row) in page {
            if (key.ends_with("/entries") && document::folder(key, &row)? != folder)
                || pos == u32::MAX
            {
                return Err(INVALID.into());
            }
            match key {
                "workspace/entries" => entries.push(pos, &row)?,
                "baseline/entries" => base.as_mut().ok_or(INVALID)?.push(pos, &row)?,
                "flight/sent/entries" => flight.as_mut().ok_or(INVALID)?.0.push(pos, &row)?,
                "flight/captured/entries" => flight.as_mut().ok_or(INVALID)?.1.push(pos, &row)?,
                _ => table.items.push((pos, row)),
            }
        }
    }
    for table in tables.into_values() {
        let dst = doc
            .pointer_mut(&table.ptr)
            .and_then(Value::as_array_mut)
            .ok_or(INVALID)?;
        let mut items = table.items;
        items.sort_unstable_by_key(|t| t.0);
        for (i, item) in items {
            if i as usize != dst.len() {
                return Err(INVALID.into());
            }
            dst.push(item);
        }
    }
    let flight = match flight {
        Some((a, b)) => Some((a.finish()?, b.finish()?)),
        None => None,
    };
    Ok(Streams {
        entries: entries.finish()?,
        base: base.map(Builder::finish).transpose()?,
        flight,
    })
}
fn verified(source: String, digest: String, file: File) -> Result<Input> {
    let mut zip = ZipArchive::new(file).map_err(|_| INVALID)?;
    if zip.has_duplicate_names() || zip.has_overlapping_entries().map_err(|_| INVALID)? {
        return Err(INVALID.into());
    }
    let manifest: Manifest =
        serde_json::from_slice(&member(&mut zip, "manifest.json", None)?).map_err(|_| INVALID)?;
    let first = manifest.parts.first().ok_or(INVALID)?;
    if manifest.version != 2
        || manifest.format != "timeflow-backup"
        || manifest.parts.len() + 1 != zip.len()
        || first.path != "catalog.json"
        || first.count != 0
        || manifest.at.parse::<jiff::Timestamp>().is_err()
    {
        return Err(INVALID.into());
    }
    let mut doc: Value = serde_json::from_slice(&member(&mut zip, "catalog.json", Some(first))?)
        .map_err(|_| INVALID)?;
    if doc["format"] != "timeflow-backup" || doc["version"] != 1 || doc["exportedAt"] != manifest.at
    {
        return Err(INVALID.into());
    }
    let Streams {
        entries,
        base,
        flight,
    } = read_rows(&mut zip, &manifest, &mut doc)?;
    for (table, ptr) in document::bindings(&doc)? {
        let Some(ptr) = ptr.strip_suffix("/entries") else {
            continue;
        };
        let mut workspace = doc.pointer_mut(ptr).ok_or(INVALID)?.take();
        let rows = workspace.get_mut("entries").ok_or(INVALID)?.take();
        workspace["entries"] = Value::Array(vec![]);
        let files = schema::workspace(&mut workspace, false)?;
        match table.as_str() {
            "workspace/entries" => entries.validate(&files)?,
            "baseline/entries" => base.as_ref().ok_or(INVALID)?.validate(&files)?,
            "flight/sent/entries" => flight.as_ref().ok_or(INVALID)?.0.validate(&files)?,
            "flight/captured/entries" => flight.as_ref().ok_or(INVALID)?.1.validate(&files)?,
            _ => {
                let mut ids = std::collections::HashSet::new();
                let group = rows.as_array().ok_or(INVALID)?;
                for row in group {
                    if !ids.insert(super::transfer::check_entry(row).ok_or(INVALID)?) {
                        return Err(INVALID.into());
                    }
                }
                super::transfer::check_rows(&files, group)?;
                workspace["entries"] = rows;
            }
        }
        *doc.pointer_mut(ptr).ok_or(INVALID)? = workspace;
    }
    let recovery = doc["recovery"].take();
    let doc = schema::metadata(&doc["workspace"], recovery, &manifest.at)?;
    Ok(Input {
        source,
        digest,
        doc,
        entries,
        base,
        flight,
    })
}
pub fn open(store: &Store, value: &str, snapshot: bool) -> Result<Input> {
    if snapshot {
        let path = legacy::snapshot(store, value)?;
        let (input, digest) = frozen(&path)?;
        let source = format!("{}#snapshot:{value}:{digest}", store.root.to_string_lossy());
        let mut zip = tempfile::tempfile().map_err(|_| WRITE)?;
        legacy::write(&input, &mut zip)?;
        zip.rewind().map_err(|_| WRITE)?;
        verified(source, digest, zip)
    } else {
        if !value.to_ascii_lowercase().ends_with(".zip") {
            return Err("backup.legacyJsonImport".into());
        }
        let path = super::super::args::absolute(Path::new(value)).ok_or(INVALID)?;
        let (file, digest) = frozen(&path)?;
        verified(path.to_string_lossy().to_string(), digest, file)
    }
}
