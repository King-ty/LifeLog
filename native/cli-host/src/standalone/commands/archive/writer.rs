use super::{
    document,
    transfer::{Result, INVALID, WRITE},
};
use lifelog_core::replica::{archive_page, MAX_PART};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs::File, io::Write};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

/// Only the catalog, the list of checksums and a single partial page live
/// across input batches. Order is recorded independently of the UTC folder.
pub struct Writer<'a> {
    zip: ZipWriter<&'a mut File>,
    parts: Vec<Value>,
    folder: String,
    page: Vec<u8>,
    count: u32,
}
impl<'a> Writer<'a> {
    fn append(&mut self, path: &str, data: &[u8], count: u32) -> Result<()> {
        if data.is_empty() || data.len() > MAX_PART as usize {
            return Err(INVALID.into());
        }
        let options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .compression_level(Some(3));
        self.zip.start_file(path, options).map_err(|_| WRITE)?;
        self.zip.write_all(data).map_err(|_| WRITE)?;
        if path != "manifest.json" {
            self.parts.push(json!({"path":path,"bytes":data.len(),"sha256":format!("{:x}",Sha256::digest(data)),"count":count}));
        }
        Ok(())
    }
    fn flush(&mut self) -> Result<()> {
        if self.count == 0 {
            return Ok(());
        }
        let mut data = std::mem::take(&mut self.page);
        data.push(b']');
        let path = format!("{}/{:06}.json", self.folder, self.parts.len());
        self.append(&path, &data, self.count)?;
        data.clear();
        self.page = data;
        self.count = 0;
        Ok(())
    }
    pub fn row(&mut self, folder: &str, pos: usize, row: &Value) -> Result<()> {
        let bytes = serde_json::to_vec(&(pos, row)).map_err(|_| INVALID)?;
        if bytes.len() >= MAX_PART as usize {
            return Err(INVALID.into());
        }
        let action = archive_page(
            self.count,
            self.page.len() as u32 + 1,
            bytes.len() as u32 + 1,
        );
        if action < 0 {
            return Err(INVALID.into());
        }
        if self.folder != folder || action > 0 {
            self.flush()?;
        }
        if self.count == 0 {
            self.folder.clear();
            self.folder.push_str(folder);
            self.page.push(b'[');
        } else {
            self.page.push(b',');
        }
        self.page.extend(bytes);
        self.count += 1;
        Ok(())
    }
    pub fn rows(&mut self, table: &str, pos: &mut usize, rows: &[Value]) -> Result<()> {
        for row in rows {
            let folder;
            let target = if table.ends_with("/entries") {
                folder = document::folder(table, row)?;
                folder.as_str()
            } else {
                table
            };
            self.row(target, *pos, row)?;
            *pos += 1;
        }
        Ok(())
    }
    pub fn write(
        file: &'a mut File,
        mut doc: Value,
        mut stream: impl FnMut(&str, &mut Self) -> Result<()>,
    ) -> Result<()> {
        let mut output = Self {
            zip: ZipWriter::new(file),
            parts: vec![],
            folder: String::new(),
            page: vec![],
            count: 0,
        };
        let mut lists = Vec::new();
        for (name, location) in document::bindings(&doc)? {
            let values = doc
                .pointer_mut(&location)
                .and_then(Value::as_array_mut)
                .ok_or(INVALID)?;
            lists.push((name, std::mem::take(values)));
        }
        output.append(
            "catalog.json",
            &serde_json::to_vec(&doc).map_err(|_| INVALID)?,
            0,
        )?;
        for (name, items) in lists {
            if items.is_empty() && name.ends_with("/entries") {
                stream(&name, &mut output)?;
            } else {
                output.rows(&name, &mut 0, &items)?;
            }
            output.flush()?;
        }
        let manifest = json!({"format":"timeflow-backup","version":2,"exportedAt":doc["exportedAt"],"parts":std::mem::take(&mut output.parts)});
        output.append(
            "manifest.json",
            &serde_json::to_vec(&manifest).map_err(|_| INVALID)?,
            0,
        )?;
        output.zip.finish().map_err(|_| WRITE)?;
        Ok(())
    }
}
