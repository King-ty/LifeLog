//! One-way conversion of explicit JSON input. Read each logical entries
//! array into a private spool even if the manifest follows it in the file.
//! Never install legacy JSON directly into the workspace.
use super::{
    document, now, publish, schema,
    transfer::{check_entry, check_rows, path_of, Base, DaySource, Files, Result, INVALID},
    writer::Writer,
    Args, Reply, Store,
};
use serde::{
    de::{Error, SeqAccess, Visitor},
    Deserialize, Deserializer,
};
use serde_json::{json, Map, Value};
use std::{
    collections::{BTreeMap, HashSet},
    fmt,
    fs::File,
    io::{BufRead, BufReader, BufWriter, Seek, Write},
    path::{Path, PathBuf},
};
type Fields = Map<String, Value>;
type Streams = BTreeMap<String, Table>;

struct Spool {
    file: File,
    count: usize,
}
impl<'de> Deserialize<'de> for Spool {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct Rows;
        impl<'de> Visitor<'de> for Rows {
            type Value = Spool;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("an entry array")
            }
            fn visit_seq<A: SeqAccess<'de>>(
                self,
                mut seq: A,
            ) -> std::result::Result<Spool, A::Error> {
                let file = tempfile::tempfile().map_err(A::Error::custom)?;
                let mut out = BufWriter::new(file);
                let mut count = 0;
                while let Some(row) = seq.next_element::<Value>()? {
                    if check_entry(&row).is_none() {
                        return Err(A::Error::custom(INVALID));
                    }
                    serde_json::to_writer(&mut out, &row).map_err(A::Error::custom)?;
                    out.write_all(b"\n").map_err(A::Error::custom)?;
                    count += 1;
                }
                let file = out.into_inner().map_err(A::Error::custom)?;
                Ok(Spool { file, count })
            }
        }
        d.deserialize_seq(Rows)
    }
}
struct Table {
    spool: Spool,
    files: Files,
}
impl Table {
    fn batches(&self, mut visit: impl FnMut(Vec<Value>) -> Result<()>) -> Result<()> {
        let mut input = BufReader::new(&self.spool.file);
        input.rewind().map_err(|_| INVALID)?;
        let mut ids = HashSet::new();
        let mut page = Vec::new();
        let mut size = 0;
        for line in input.lines() {
            let text = line.map_err(|_| INVALID)?;
            size += text.len();
            let item: Value = serde_json::from_str(&text).map_err(|_| INVALID)?;
            if !ids.insert(Box::<str>::from(check_entry(&item).ok_or(INVALID)?)) {
                return Err(INVALID.into());
            }
            page.push(item);
            if page.len() >= 256 || size >= 512 * 1024 {
                check_rows(&self.files, &page)?;
                visit(std::mem::take(&mut page))?;
                size = 0;
            }
        }
        if !page.is_empty() {
            check_rows(&self.files, &page)?;
            visit(page)?;
        }
        if ids.len() != self.spool.count {
            return Err(INVALID.into());
        }
        Ok(())
    }
}
// Host snapshots with a sparse base enumerate complete UTC days in file order.
// A standalone v1 export may have any order and uses batches() directly.
impl DaySource for Table {
    fn visit(&self, mut day: impl FnMut(&str, Vec<Value>) -> Result<()>) -> Result<()> {
        let mut group = Vec::new();
        let mut current = String::new();
        self.batches(|rows| {
            for row in rows {
                let key = path_of(&row).ok_or(INVALID)?;
                if key != current {
                    if key < current {
                        return Err(INVALID.into());
                    }
                    if !group.is_empty() {
                        day(&current, std::mem::take(&mut group))?;
                    }
                    current = key;
                }
                group.push(row);
            }
            Ok(())
        })?;
        if !group.is_empty() {
            day(&current, group)?;
        }
        Ok(())
    }
}

#[derive(Deserialize)]
struct Source {
    entries: Option<Spool>,
    #[serde(flatten)]
    fields: Fields,
}
impl Source {
    fn register(self, streams: &mut Streams, name: &str) -> Result<Value> {
        let mut value = Value::Object(self.fields);
        value["entries"] = json!([]);
        let files = schema::workspace(&mut value, true)?;
        let table = Table {
            files,
            spool: self.entries.ok_or(INVALID)?,
        };
        streams.insert(format!("{name}/entries"), table);
        Ok(value)
    }
}
#[derive(Deserialize)]
struct Flight {
    sent: Source,
    captured: Source,
    #[serde(flatten)]
    fields: Fields,
}
#[derive(Deserialize)]
struct Join {
    workspace: Source,
    baseline: Option<Source>,
    #[serde(flatten)]
    fields: Fields,
}
#[derive(Default, Deserialize)]
struct Recovery {
    baseline: Option<Source>,
    flight: Option<Flight>,
    #[serde(default, rename = "joinBackups")]
    joins: Vec<Join>,
    #[serde(flatten)]
    fields: Fields,
}
#[derive(Deserialize)]
struct Input {
    format: Option<String>,
    version: Option<u32>,
    #[serde(rename = "exportedAt")]
    at: Option<Value>,
    workspace: Option<Source>,
    recovery: Option<Recovery>,
    entries: Option<Spool>,
    #[serde(flatten)]
    fields: Fields,
}
fn parse(file: &File) -> Result<(Value, Streams, Option<Value>)> {
    let input: Input = serde_json::from_reader(BufReader::new(file)).map_err(|_| INVALID)?;
    let source = match (input.format.as_deref(), input.workspace, input.entries) {
        (None, None, Some(rows)) => Source {
            entries: Some(rows),
            fields: input.fields,
        },
        (Some("timeflow-backup"), Some(source), None) if input.version == Some(1) => source,
        _ => return Err(INVALID.into()),
    };
    let mut streams = Streams::new();
    let workspace = source.register(&mut streams, "workspace")?;
    let recovery = input.recovery.unwrap_or_default();
    let mut meta = Value::Object(recovery.fields);
    let mut sparse = None;
    if let Some(source) = recovery.baseline {
        if source.entries.is_none()
            && source
                .fields
                .get("kind")
                .is_some_and(|v| v == "timeflow-base-v1")
        {
            let packed = Value::Object(source.fields);
            let base = Base::expand(&streams["workspace/entries"].files, &packed)?;
            meta["baseline"] = document::catalog(&base.files)?;
            sparse = Some(packed);
        } else {
            meta["baseline"] = source.register(&mut streams, "baseline")?;
        }
    }
    if let Some(f) = recovery.flight {
        let mut flight = Value::Object(f.fields);
        flight["captured"] = f.captured.register(&mut streams, "flight/captured")?;
        flight["sent"] = f.sent.register(&mut streams, "flight/sent")?;
        meta["flight"] = flight;
    }
    let mut joins = Vec::new();
    for (i, j) in recovery.joins.into_iter().enumerate() {
        let mut v = Value::Object(j.fields);
        v["workspace"] = j
            .workspace
            .register(&mut streams, &format!("joins/{i}/workspace"))?;
        if let Some(b) = j.baseline {
            v["baseline"] = b.register(&mut streams, &format!("joins/{i}/baseline"))?;
        }
        joins.push(v);
    }
    meta["joinBackups"] = Value::Array(joins);
    let at = match input.at {
        Some(Value::String(s)) if s.parse::<jiff::Timestamp>().is_ok() => s,
        _ => now()?,
    };
    let doc = schema::metadata(&workspace, meta, &at)?;
    Ok((doc, streams, sparse))
}

pub fn write(input: &File, file: &mut File) -> Result<usize> {
    let (doc, streams, packed) = parse(input)?;
    let current = &streams["workspace/entries"];
    Writer::write(file, doc, |name, out| {
        let mut pos = 0;
        if let Some(table) = streams.get(name) {
            table.batches(|rows| out.rows(name, &mut pos, &rows))
        } else if name == "baseline/entries" {
            let base = Base::expand(&current.files, packed.as_ref().ok_or(INVALID)?)?;
            base.visit(current, |_, rows| out.rows(name, &mut pos, &rows))
        } else {
            Err(INVALID.into())
        }
    })?;
    Ok(current.spool.count)
}
pub fn snapshot(store: &Store, id: &str) -> Result<PathBuf> {
    if !lifelog_store::backups::valid_id(id) {
        return Err(INVALID.into());
    }
    let listed = store.call("backups_list", json!({}))?;
    if !listed
        .as_array()
        .is_some_and(|rows| rows.iter().any(|v| v["id"] == id))
    {
        return Err(INVALID.into());
    }
    let path = store.root.join(".timeflow-local/backups").join(id);
    if !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return Err(INVALID.into());
    }
    Ok(path)
}
fn convert(path: &Path, target: &Path, root: Option<&Path>) -> Result<(PathBuf, usize)> {
    let mut count = 0;
    let out = publish(root, target, true, |file| {
        let input = File::open(path).map_err(|_| INVALID)?;
        count = write(&input, file)?;
        Ok(())
    })?;
    Ok((out, count))
}
pub fn command(args: &Args, store: Option<&Store>) -> Option<Reply> {
    let output = args.get("output")?;
    let value = if let Some(s) = store {
        let id = args.pos.get(2)?;
        snapshot(s, id)
            .and_then(|path| convert(&path, Path::new(output), Some(&s.root)))
            .map(|(p, n)| json!({"exported":p,"entries":n}))
    } else {
        if !args.only(&["output"]) || args.pos.len() != 2 {
            return None;
        }
        let configured = args
            .get("path")
            .and_then(|_| args.root())
            .filter(|p| p.exists());
        convert(
            Path::new(args.subcommand()),
            Path::new(output),
            configured.as_deref(),
        )
        .map(|(p, n)| json!({"converted":p,"entries":n}))
    };
    Some(match value {
        Ok(v) => Reply::output(v, args.has("json")).expect("serializable result"),
        Err(code) => Reply::storage_error(args.locale(), &code),
    })
}
