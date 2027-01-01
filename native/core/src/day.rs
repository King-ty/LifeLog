//! Validation of existing native day files. Keep the storage error codes stable.
use crate::calendar;
use serde_json::Value;
use std::collections::BTreeMap;

pub fn valid_id(id: &str) -> bool {
    (8..=80).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

fn day_code(day: &str) -> Option<u32> {
    let b = day.as_bytes();
    if b.len() != 10 || b[4] != b'/' || b[7] != b'/' {
        return None;
    }
    let mut value = 0;
    for (idx, &c) in b.iter().enumerate() {
        if idx == 4 || idx == 7 {
            continue;
        }
        if !c.is_ascii_digit() {
            return None;
        }
        value = value * 10 + u32::from(c - b'0');
    }
    calendar::valid_date(value).then_some(value)
}

pub fn valid_day(day: &str) -> bool {
    day_code(day).is_some()
}

fn path_code(path: &str) -> Option<u32> {
    day_code(path.strip_prefix("entries/")?.strip_suffix(".json")?)
}

pub fn day_path(path: &str) -> bool {
    path_code(path).is_some()
}

// Read older values accepted by the native validator without rewriting them.
// They are not part of the portable input contract for new timestamps.
fn legacy_matches(start: &str, path: &str) -> bool {
    chrono::DateTime::parse_from_rfc3339(start)
        .or_else(|_| chrono::DateTime::parse_from_str(start, "%Y-%m-%dT%H:%M%#z"))
        .or_else(|_| chrono::DateTime::parse_from_str(start, "%Y-%m-%dT%H:%M:%S%.f%#z"))
        .is_ok_and(|t| t.naive_utc().format("entries/%Y/%m/%d.json").to_string() == path)
}

pub fn day_records(path: &str, text: &str) -> Result<BTreeMap<String, Value>, String> {
    let expected = path_code(path).ok_or("storage.path")?;
    let rows: Vec<Value> = serde_json::from_str(text).map_err(|_| "storage.journal")?;
    if rows.is_empty() {
        return Err("storage.journal".into());
    }
    let mut values = BTreeMap::new();
    for row in rows {
        let start = row["startedAt"].as_str().ok_or("storage.entryDay")?;
        let matches = match calendar::parse_instant(start.as_bytes()) {
            Some(ms) => calendar::utc_date(ms as f64) == expected,
            None => legacy_matches(start, path),
        };
        if !matches {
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
    fn portable_midnight_and_older_native_timestamps_preserve_the_row() {
        let path = "entries/2024/03/01.json";
        for value in [
            "2024-02-29T24:00Z",
            "2024-03-01T00:00:00.000Z",
            "2024-03-01T08:00+0800",
            // A legacy native offset lacking minutes remains readable.
            "2024-03-01T08:00+08",
        ] {
            let raw = serde_json::json!([{"id":"entry-001","startedAt":value,"extension":7}]);
            let rows = day_records(path, &raw.to_string()).unwrap();
            assert_eq!(rows["entry-001"], raw[0]);
        }
        for day in [
            "2024/02/30",
            "2000-01-21",
            "２０２６/01/01",
            "2024/2/09",
            "0000/00/00",
        ] {
            assert!(!valid_day(day));
        }
        for invalid in ["2024-02-29T24:01Z", "2023-02-29T12:00Z", "2024-03-01T00:00"] {
            let raw = serde_json::json!([{"id":"entry-001","startedAt":invalid}]);
            assert!(day_records(path, &raw.to_string()).is_err());
        }
    }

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
