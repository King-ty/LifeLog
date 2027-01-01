//! Validation of existing native day files. Keep the storage error codes stable.
use serde_json::Value;
use std::collections::BTreeMap;

pub fn valid_id(id: &str) -> bool {
    (8..=80).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

pub fn valid_day(day: &str) -> bool {
    day.len() == 10
        && chrono::NaiveDate::parse_from_str(day, "%Y/%m/%d")
            .is_ok_and(|d| d.format("%Y/%m/%d").to_string() == day)
}

pub fn day_path(path: &str) -> bool {
    path.strip_prefix("entries/")
        .and_then(|v| v.strip_suffix(".json"))
        .is_some_and(valid_day)
}

pub fn day_records(path: &str, text: &str) -> Result<BTreeMap<String, Value>, String> {
    if !day_path(path) {
        return Err("storage.path".into());
    }
    let rows: Vec<Value> = serde_json::from_str(text).map_err(|_| "storage.journal")?;
    if rows.is_empty() {
        return Err("storage.journal".into());
    }
    let mut values = BTreeMap::new();
    for row in rows {
        let start = row["startedAt"].as_str().ok_or("storage.entryDay")?;
        let instant = chrono::DateTime::parse_from_rfc3339(start)
            .or_else(|_| chrono::DateTime::parse_from_str(start, "%Y-%m-%dT%H:%M%#z"))
            .or_else(|_| chrono::DateTime::parse_from_str(start, "%Y-%m-%dT%H:%M:%S%.f%#z"))
            .map_err(|_| "storage.entryDay")?;
        if instant
            .naive_utc()
            .format("entries/%Y/%m/%d.json")
            .to_string()
            != path
        {
            return Err("storage.entryDay".into());
        }
        let id = row["id"]
            .as_str()
            .filter(|v| valid_id(v))
            .ok_or("storage.journal")?
            .to_owned();
        if values.insert(id, row).is_some() {
            return Err("storage.journal".into());
        }
    }
    Ok(values)
}

#[cfg(test)]
mod day_tests {
    use super::*;

    #[test]
    fn utc_day_must_match_each_row_in_a_guarded_replacement() {
        let day = "entries/2024/02/29.json";
        let rows = r#"[{"id":"first-row","startedAt":"2024-03-01T00:03:12+08:00"},{"id":"other-row","startedAt":"2024-02-29T00:00Z"}]"#;
        assert_eq!(day_records(day, rows).unwrap().len(), 2);
        assert!(day_records("entries/2024/03/01.json", rows).is_err());
        assert!(day_records(day, &rows.replace("other-row", "first-row")).is_err());
        assert!(day_records(day, "[]").is_err());
        assert!(day_records("entries/2024/02/first-row.json", rows).is_err());
    }
}
