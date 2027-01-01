use super::*;
use std::fs;
pub(super) fn write(c: &Input<'_>, v: &mut View) -> Option<Value> {
    let a = c.a;
    let mut fields = json!({});
    if matches!(c.op, "add" | "edit") {
        if a.has("text") && a.has("file") {
            return None;
        }
        if a.has("file") {
            fields["text"] = json!(fs::read_to_string(a.get("file")?).ok()?);
        }
        if a.has("text") {
            fields["text"] = json!(a.get("text")?);
        }
        if c.op == "add" && !a.has("file") && !a.has("text") {
            return c.reject("noteNothing");
        }
        if a.has("date") || c.op == "add" {
            fields["date"] = json!(c.day()?.to_string());
        }
        if fields.as_object()?.is_empty() {
            return c.reject("editNote");
        }
        if c.op == "add" {
            return subjects::new(v, "notes", fields, &entry::uid(), &c.at);
        }
    }
    let mut row = entry::by_prefix(v, "notes/", c.arg?)?.clone();
    if !row["deletedAt"].is_null() && c.op != "restore" {
        return c.reject("noteDeleted");
    }
    match c.op {
        "edit" => merge(&mut row, fields)?,
        "delete" => row["deletedAt"] = json!(c.at),
        "restore" => row["deletedAt"] = Value::Null,
        _ => return None,
    }
    finish(v, "notes", row, &c.at)
}
pub(super) fn read(c: &Input<'_>, v: &View) -> Option<Reply> {
    let a = c.a;
    if c.op == "show" {
        return Reply::output(
            entry::by_prefix(v, "notes/", c.arg?)?.clone(),
            a.has("json"),
        );
    }
    let needle = c.string("search", "").trim().to_lowercase();
    let date = c.string("date", "");
    let mut rows = v
        .files
        .iter()
        .filter(|(name, r)| {
            name.starts_with("notes/")
                && r["deletedAt"].is_null() != a.has("deleted")
                && (date.is_empty() || r["date"] == date)
                && r["text"]
                    .as_str()
                    .is_some_and(|s| s.to_lowercase().contains(&needle))
        })
        .map(|(_, r)| r)
        .collect::<Vec<_>>();
    rows.sort_by(|a, b| {
        ["date", "createdAt", "id"]
            .iter()
            .map(|k| b[*k].as_str().cmp(&a[*k].as_str()))
            .find(|c| !c.is_eq())
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    match c.op {
        "list" => Reply::output(json!(rows), a.has("json")),
        "export" => {
            let dest = std::path::absolute(a.get("output")?).ok()?;
            let mut body = String::new();
            for row in &rows {
                if !body.is_empty() {
                    body.push_str("\n--------\n\n");
                }
                body.push_str(&format!(
                    "{}\n{}\n",
                    row["date"].as_str()?,
                    row["text"].as_str()?
                ));
            }
            let answer = Reply::output(
                json!({"status":"exported","notes":rows.len(),"output":dest.to_str()?}),
                a.has("json"),
            )?;
            Some(if fs::write(dest, body).is_ok() {
                answer
            } else {
                Reply::storage_error(a.locale(), "backup.destination")
            })
        }
        _ => None,
    }
}
