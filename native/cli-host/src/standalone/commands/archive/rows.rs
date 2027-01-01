//! Private, short lived row bodies. Only IDs and offsets survive a page.
//! Temporary file names never depend on backup content or a supplied ID.
use super::transfer::{check_entry, check_rows, Files, Result, INVALID, WRITE};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    fs::File,
    io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write},
};

struct Offset {
    start: u64,
    size: u32,
    day: u32,
}
struct Stream {
    reader: BufReader<File>,
    cursor: u64,
}
pub struct Snapshot {
    pub files: Files,
    pub rows: Rows,
}
pub struct Rows {
    stream: RefCell<Stream>,
    slots: Vec<Offset>,
    ids: HashMap<Box<str>, usize>,
}

pub struct Builder {
    writer: BufWriter<File>,
    next: u64,
    slots: Vec<Offset>,
    ids: HashMap<Box<str>, usize>,
    positions: HashSet<u32>,
    max: u32,
}
impl Builder {
    pub fn new() -> Result<Self> {
        Ok(Self {
            writer: BufWriter::with_capacity(128 * 1024, tempfile::tempfile().map_err(|_| WRITE)?),
            next: 0,
            slots: vec![],
            ids: HashMap::new(),
            positions: HashSet::new(),
            max: 0,
        })
    }
    pub fn push(&mut self, position: u32, row: &Value) -> Result<()> {
        let key = check_entry(row).ok_or(INVALID)?;
        if position == u32::MAX
            || !self.positions.insert(position)
            || self.ids.insert(Box::from(key), self.slots.len()).is_some()
        {
            return Err(INVALID.into());
        }
        self.max = self.max.max(position);
        let bytes = serde_json::to_vec(row).map_err(|_| INVALID)?;
        let size = u32::try_from(bytes.len()).map_err(|_| INVALID)?;
        let hash = Sha256::digest(&bytes);
        self.slots.push(Offset {
            start: self.next,
            day: lifelog_core::calendar::utc_date(
                super::wire::instant(&row["startedAt"]).ok_or(INVALID)? as f64,
            ),
            size,
        });
        self.writer
            .write_all(&hash)
            .and_then(|_| self.writer.write_all(&bytes))
            .map_err(|_| WRITE)?;
        self.next += 32 + bytes.len() as u64;
        Ok(())
    }
    pub fn append(&mut self, rows: &[Value]) -> Result<()> {
        for row in rows {
            self.push(self.slots.len().try_into().map_err(|_| INVALID)?, row)?;
        }
        Ok(())
    }
    pub fn finish(self) -> Result<Rows> {
        if !self.slots.is_empty() && self.max as usize + 1 != self.slots.len() {
            return Err(INVALID.into());
        }
        let mut file = self.writer.into_inner().map_err(|_| WRITE)?;
        file.rewind().map_err(|_| WRITE)?;
        let reader = BufReader::with_capacity(128 * 1024, file);
        Ok(Rows {
            stream: RefCell::new(Stream { reader, cursor: 0 }),
            slots: self.slots,
            ids: self.ids,
        })
    }
}
impl Rows {
    pub fn len(&self) -> usize {
        self.slots.len()
    }
    pub fn ids(&self) -> impl Iterator<Item = &str> {
        self.ids.keys().map(AsRef::as_ref)
    }
    pub fn contains(&self, id: &str) -> bool {
        self.ids.contains_key(id)
    }
    pub fn get(&self, id: &str) -> Result<Option<Value>> {
        self.ids.get(id).map(|i| self.at(*i)).transpose()
    }
    fn at(&self, i: usize) -> Result<Value> {
        let slot = self.slots.get(i).ok_or(INVALID)?;
        let mut input = self.stream.borrow_mut();
        if input.cursor != slot.start {
            input
                .reader
                .seek(SeekFrom::Start(slot.start))
                .map_err(|_| INVALID)?;
        }
        let mut bytes = vec![0; slot.size as usize + 32];
        input.reader.read_exact(&mut bytes).map_err(|_| INVALID)?;
        input.cursor = slot.start + bytes.len() as u64;
        let (expected, data) = bytes.split_at(32);
        if Sha256::digest(data)[..] != expected[..] {
            return Err(INVALID.into());
        }
        let row: Value = serde_json::from_slice(data).map_err(|_| INVALID)?;
        if self.ids.get(row["id"].as_str().ok_or(INVALID)?) != Some(&i) {
            return Err(INVALID.into());
        }
        Ok(row)
    }
    /// Iterate in archive order. Positions are checked for density but not
    /// used to reorder the restore confirmation protocol.
    pub fn walk(&self, mut accept: impl FnMut(Value) -> Result<()>) -> Result<()> {
        for i in 0..self.len() {
            accept(self.at(i)?)?;
        }
        Ok(())
    }
    pub fn validate(&self, files: &Files) -> Result<()> {
        let mut page = Vec::new();
        let mut size = 0usize;
        for (i, slot) in self.slots.iter().enumerate() {
            let row = self.at(i)?;
            if !row["projectId"].is_null()
                && !files["manifest.json"]["requiredFeatures"]
                    .as_array()
                    .is_some_and(|f| f.iter().any(|x| x == "projects-v1"))
            {
                return Err(INVALID.into());
            }
            page.push(row);
            size += slot.size as usize;
            if page.len() >= 256 || size >= 512 * 1024 {
                check_rows(files, &page)?;
                page.clear();
                size = 0;
            }
        }
        check_rows(files, &page)
    }
}

impl super::transfer::DaySource for Rows {
    fn visit(&self, mut emit: impl FnMut(&str, Vec<Value>) -> Result<()>) -> Result<()> {
        let mut groups = std::collections::BTreeMap::<u32, Vec<usize>>::new();
        for (i, slot) in self.slots.iter().enumerate() {
            groups.entry(slot.day).or_default().push(i);
        }
        for (date, indices) in groups {
            let path = format!(
                "entries/{:04}/{:02}/{:02}.json",
                date / 10000,
                date / 100 % 100,
                date % 100
            );
            let mut rows = Vec::with_capacity(indices.len());
            for i in indices {
                rows.push(self.at(i)?);
            }
            rows.sort_unstable_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
            emit(&path, rows)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn row(id: &str) -> Value {
        serde_json::json!({"id":id,"startedAt":"2026-02-15T00:00:00.000Z","endedAt":null})
    }
    #[test]
    fn untrusted_positions_never_size_an_array() {
        let mut w = Builder::new().unwrap();
        w.push(u32::MAX - 1, &row("test-entry")).unwrap();
        assert!(w.push(u32::MAX - 1, &row("other-entry")).is_err());
        assert!(w.finish().is_err());
        let mut w = Builder::new().unwrap();
        w.push(1, &row("test-entry")).unwrap();
        w.push(0, &row("other-entry")).unwrap();
        let rows = w.finish().unwrap();
        assert_eq!(rows.get("other-entry").unwrap(), Some(row("other-entry")));
        assert_eq!(rows.get("test-entry").unwrap(), Some(row("test-entry")));
    }
}
