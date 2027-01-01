//! Protocol checks that are independent of terminal, persistence and clocks.
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub type Window = (i64, i64);

/// Half-open segments. Coalesce triple intersections and adjacent coverage.
pub fn windows(ranges: &[Window], start: i64, end: i64, level: i32) -> Vec<Window> {
    if end <= start {
        return vec![];
    }
    let mut changes = BTreeMap::<i64, i32>::new();
    changes.insert(start, 0);
    changes.insert(end, 0);
    for &(left, right) in ranges {
        let (a, b) = (left.max(start), right.min(end));
        if a < b {
            *changes.entry(a).or_default() += 1;
            *changes.entry(b).or_default() -= 1;
        }
    }
    let mut active = 0;
    let mut since = None;
    let mut result = Vec::new();
    for (t, delta) in changes {
        active += delta;
        if t < end && ((level == 0 && active == 0) || (level > 0 && active >= level)) {
            since.get_or_insert(t);
        } else if let Some(a) = since.take() {
            result.push((a, t));
        }
    }
    result
}

pub fn text(v: &Value) -> bool {
    v.as_str().is_some_and(|s| !s.trim().is_empty())
}
pub fn fields(v: &Value, allowed: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|map| map.keys().all(|k| allowed.contains(&k.as_str())))
}
pub fn ledger(meta: &Value) -> Value {
    if meta["agentReceipts"].is_null() {
        json!({"sequence":0,"rows":[]})
    } else {
        meta["agentReceipts"].clone()
    }
}
pub fn previous<'a>(
    ledger: &'a Value,
    id: &str,
    window: u64,
) -> Result<Option<&'a Value>, &'static str> {
    let (position, key) = id.split_once('.').ok_or("invalid_request")?;
    if position.is_empty()
        || !position.bytes().all(|c| c.is_ascii_digit())
        || (position.len() > 1 && position.starts_with('0'))
        || key.len() != 36
        || !key
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c) || c == b'-')
    {
        return Err("invalid_request");
    }
    let rows = ledger["rows"].as_array().ok_or("storage")?;
    if let Some(row) = rows.iter().find(|row| row["requestId"] == id) {
        return Ok(Some(row));
    }
    let seq = ledger["sequence"].as_u64().ok_or("storage")?;
    let n = position.parse::<u64>().map_err(|_| "expired")?;
    if n > 9_007_199_254_740_991 || n > seq || seq - n >= window {
        return Err("expired");
    }
    Ok(None)
}
pub fn append(mut ledger: Value, receipt: Value, window: usize) -> Option<Value> {
    let next = ledger["sequence"].as_u64()?.checked_add(1)?;
    let rows = ledger["rows"].as_array_mut()?;
    rows.push(receipt);
    rows.drain(..rows.len().saturating_sub(window));
    ledger["sequence"] = json!(next);
    Some(ledger)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn eviction_is_checked_after_duplicate_lookup() {
        let id = format!("0.{}", "a".repeat(36));
        let ledger = append(ledger(&Value::Null), json!({"requestId":id}), 1).unwrap();
        assert!(previous(&ledger, &id, 1).unwrap().is_some());
        let ledger = append(ledger, json!({"requestId":"next"}), 1).unwrap();
        assert_eq!(previous(&ledger, &id, 1), Err("expired"));
        assert_eq!(previous(&ledger, "future", 1), Err("invalid_request"));
    }
    #[test]
    fn triple_contacts_and_half_open_gaps() {
        let rows = [(0, 6), (2, 5), (3, 7), (7, 9), (11, 13)];
        assert_eq!(windows(&rows, -1, 12, 0), [(-1, 0), (9, 11)]);
        assert_eq!(windows(&rows, -1, 12, 2), [(2, 6)]);
    }
}
