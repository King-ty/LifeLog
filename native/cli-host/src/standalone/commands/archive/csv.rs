use super::transfer::DaySource;
use super::{
    transfer::{Files, Result, Transfer, INVALID, WRITE},
    wire,
};
use serde_json::Value;
use std::io::Write;

fn cell(s: &str) -> String {
    let prefix = if s.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        "'"
    } else {
        ""
    };
    format!("\"{prefix}{}\"", s.replace('"', "\"\""))
}
fn category(files: &Files, id: &Value) -> Result<String> {
    let mut current = id;
    let mut names = vec![];
    while let Some(key) = current.as_str() {
        let v = files
            .get(&format!("categories/{key}.json"))
            .ok_or(INVALID)?;
        names.push(v["name"].as_str().ok_or(INVALID)?);
        current = &v["parentId"];
    }
    names.reverse();
    Ok(if names.is_empty() {
        "未分类".to_owned()
    } else {
        names.join(" / ")
    })
}

fn line(files: &Files, zone: &str, row: &Value) -> Result<String> {
    let text = |k: &str| row[k].as_str().unwrap_or("");
    let seconds = if row["endedAt"].is_null() {
        String::new()
    } else {
        let delta = wire::instant(&row["endedAt"]).ok_or(INVALID)?
            - wire::instant(&row["startedAt"]).ok_or(INVALID)?;
        (delta as f64 / 1000.0).to_string()
    };
    let mut tags = Vec::new();
    for id in row["tagIds"].as_array().ok_or(INVALID)? {
        let key = id.as_str().ok_or(INVALID)?;
        let name = files
            .get(&format!("tags/{key}.json"))
            .and_then(|v| v["name"].as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(key);
        tags.push(name);
    }
    let mut fields = vec![
        cell(text("id")),
        cell(text("startedAt")),
        cell(text("endedAt")),
        cell(zone),
        cell(&seconds),
        cell(text("description")),
        cell(&category(files, &row["categoryId"])?),
        cell(&serde_json::to_string(&tags).map_err(|_| INVALID)?),
    ];
    for (key, folder, field) in [
        ("taskId", "tasks", "title"),
        ("planId", "plans", "title"),
        ("projectId", "projects", "name"),
        ("habitId", "habits", "name"),
    ] {
        let id = text(key);
        let val = files
            .get(&format!("{folder}/{id}.json"))
            .and_then(|v| v[field].as_str())
            .unwrap_or("");
        fields.extend([cell(id), cell(val)]);
    }
    Ok(fields.join(","))
}
pub fn write(source: &Transfer<'_>, zone: &str, sink: impl Write) -> Result<()> {
    let mut sink = std::io::BufWriter::new(sink);
    let header = [
        "id",
        "开始时间",
        "结束时间",
        "显示时区",
        "时长秒",
        "内容",
        "分类",
        "标签",
        "任务ID",
        "任务",
        "日程ID",
        "日程",
        "项目ID",
        "项目",
        "习惯ID",
        "习惯",
    ];
    writeln!(sink, "\u{feff}{}", header.map(cell).join(",")).map_err(|_| WRITE)?;
    let mut last = String::new();
    source.visit(|path, rows| {
        let month = &path[8..15];
        for row in rows.iter().filter(|v| v["deletedAt"].is_null()) {
            if !last.is_empty() {
                sink.write_all(if last == month { b"\r\n" } else { b"\n" })
                    .map_err(|_| WRITE)?;
            }
            sink.write_all(line(&source.files, zone, row)?.as_bytes())
                .map_err(|_| WRITE)?;
            if last != month {
                last = month.to_owned();
            }
        }
        Ok(())
    })?;
    if !last.is_empty() {
        sink.write_all(b"\n").map_err(|_| WRITE)?;
    }
    sink.flush().map_err(|_| WRITE)?;
    source.check()
}
