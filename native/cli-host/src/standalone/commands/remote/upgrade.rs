//! Convert one reviewed, immutable repository tree. No local row participates
//! in the commit. If the response is lost, a retry reads the old or new layout.
use super::{
    super::transfer::DaySource,
    review::{self, Action},
    send::{self, Stage},
    sync::{Session, CHANGED},
    tree::Layout,
    Args, Result, Transfer,
};
use lifelog_core::json::{data_file, day_file};
use serde_json::{json, Value};
use uuid::Uuid;
const MOVED: &str = "migration.changed";

pub struct Outcome {
    pub head: String,
    note: Option<String>,
}
impl Outcome {
    pub fn reviewed(self, mut result: Value) -> Result<Value> {
        if let Some(note) = self.note {
            if result["reviewed"].is_null() {
                result["reviewed"] = json!([]);
            }
            result["reviewed"]
                .as_array_mut()
                .ok_or(CHANGED)?
                .insert(0, Value::String(note));
        }
        Ok(result)
    }
}
pub fn ensure(
    s: &Session<'_>,
    source: &Transfer<'_>,
    args: &Args,
    head: &str,
    layout: &Layout,
) -> Result<Outcome> {
    let Some(remove) = &layout.legacy else {
        return Ok(Outcome {
            head: head.into(),
            note: None,
        });
    };
    source.check()?;
    let note = review::ask(s, args, Action::Upgrade)?;
    source.check()?;
    if s.git.fetch()?.as_ref().map(|v| v.0.as_str()) != Some(head) {
        return Err(MOVED.into());
    }
    let batch = Uuid::new_v4().to_string();
    let mut stage = Stage::new(&s.git, head, &batch, true);
    let manifest = &layout.data.files["manifest.json"];
    stage.add(
        "manifest.json",
        Some(data_file(manifest).ok_or("migration.invalid")?),
    )?;
    layout
        .data
        .rows
        .visit(|path, rows| stage.add(path, Some(day_file(&rows).ok_or("migration.invalid")?)))?;
    for path in remove {
        stage.add(path, None)?;
    }
    stage.finish()?;
    source.check()?;
    let next = send::push(&s.git, head, &batch).map_err(|e| {
        if e == CHANGED {
            MOVED.to_owned()
        } else {
            e
        }
    })?;
    Ok(Outcome {
        head: next,
        note: Some(note),
    })
}
