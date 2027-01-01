//! Use the same field-selection rules as the Wasm engine. Physical disappearance
//! from a known baseline is an error. A tombstone is a durable record.
use crate::{
    calendar::parse_instant,
    json::same_content,
    recording::choose_stop,
    replica::{self, Comparison, Fields, ABSENT, DELETED, LIVE, LOCAL, REMOTE},
};
use serde_json::{json, Map, Value};
use std::collections::BTreeSet;

pub struct Decision {
    pub row: Value,
    pub conflict: Option<Value>,
}
pub fn presence(row: &Value) -> u32 {
    if row.is_null() {
        ABSENT
    } else if row["deletedAt"].is_null() {
        LIVE
    } else {
        DELETED
    }
}
fn habit(id: &str, left: &Value, right: &Value) -> i32 {
    let Some((stem, date)) = id
        .len()
        .checked_sub(10)
        .and_then(|n| id.split_at_checked(n))
    else {
        return 0;
    };
    if !["-day-", "-skip-", "-total-"]
        .iter()
        .any(|s| stem.ends_with(s))
        || !date.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 4 | 7) {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
        || ["habitId", "date", "status", "amount", "note"]
            .iter()
            .any(|k| !same_content(&left[*k], &right[*k]))
    {
        return 0;
    }
    fn key(v: &Value) -> (&str, &str) {
        (
            v["createdAt"].as_str().unwrap_or("undefined"),
            v["createdOnDeviceId"].as_str().unwrap_or("undefined"),
        )
    }
    if key(left) < key(right) {
        LOCAL
    } else {
        REMOTE
    }
}

const STOP: &str = "lifelog.timerStop";
fn explicit<'a>(base: &Value, row: &'a Value) -> Option<(i64, &'a str)> {
    let receipt = &row["extensions"][STOP];
    let op = receipt["operation"].as_str()?;
    let start = parse_instant(row["startedAt"].as_str()?.as_bytes())?;
    let end = parse_instant(row["endedAt"].as_str()?.as_bytes())?;
    (op.len() == 36
        && op.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-')
        && base["endedAt"].is_null()
        && base["deletedAt"].is_null()
        && row["deletedAt"].is_null()
        && base["id"] == row["id"]
        && row["id"] == receipt["entry"]
        && base["startedAt"] == row["startedAt"]
        && row["startedAt"] == receipt["start"]
        && row["endedAt"] == receipt["end"]
        && row["endTimeZone"] == receipt["zone"]
        && end > start)
        .then_some((end, op))
}
fn stops(base: &Value, left: &Value, right: &Value) -> Option<(Value, Value)> {
    let (l, a) = explicit(base, left)?;
    let (r, b) = explicit(base, right)?;
    let chosen = match choose_stop((l - r) as f64, a < b) {
        LOCAL => left,
        REMOTE => right,
        _ => return None,
    };
    let normalize = |row: &Value| {
        let mut out = row.clone();
        out["endedAt"] = chosen["endedAt"].clone();
        out["endTimeZone"] = chosen["endTimeZone"].clone();
        out["extensions"][STOP] = chosen["extensions"][STOP].clone();
        out
    };
    Some((normalize(left), normalize(right)))
}
fn compare(b: &Value, l: &Value, r: &Value) -> Comparison {
    Comparison {
        equal: same_content(l, r),
        local_unchanged: same_content(l, b),
        remote_unchanged: same_content(r, b),
    }
}
fn fields(table: &str, b: &Value, l: &Value, r: &Value) -> Option<Value> {
    let pair = if table == "entries" {
        stops(b, l, r)
    } else {
        None
    };
    let (l, r) = pair.as_ref().map_or((l, r), |(a, b)| (a, b));
    let keys = [b, l, r]
        .into_iter()
        .filter_map(Value::as_object)
        .flat_map(|m| m.keys())
        .collect::<BTreeSet<_>>();
    let time = |v: &Value| {
        Value::Array(
            [
                "plannedDate",
                "plannedAt",
                "deadlineDate",
                "deadlineAt",
                "reminder",
                "scheduledPlanId",
            ]
            .map(|k| v[k].clone())
            .to_vec(),
        )
    };
    let timing = (table == "tasks").then(|| compare(&time(b), &time(l), &time(r)));
    let ordinary = keys
        .iter()
        .copied()
        .filter(|k| !matches!(k.as_str(), "updatedAt" | "tagIds"))
        .collect::<Vec<_>>();
    fn tags(v: &Value) -> BTreeSet<&str> {
        v["tagIds"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect()
    }
    let [before, left, right] = [b, l, r].map(tags);
    let all = left.union(&right).copied().collect::<Vec<_>>();
    let plan = Fields {
        timing,
        fields: ordinary
            .iter()
            .map(|k| compare(&b[*k], &l[*k], &r[*k]))
            .collect(),
        tags: all
            .iter()
            .map(|v| [before.contains(v), left.contains(v), right.contains(v)])
            .collect(),
    }
    .resolve()?;
    let mut out = Map::new();
    for (key, side) in ordinary.into_iter().zip(plan.fields) {
        if let Some(v) = if side == LOCAL {
            l.get(key)
        } else {
            r.get(key)
        } {
            out.insert(key.clone(), v.clone());
        }
    }
    if keys.iter().any(|k| *k == "tagIds") {
        out.insert(
            "tagIds".into(),
            Value::Array(plan.tags.iter().map(|&i| json!(all[i])).collect()),
        );
    }
    if let Some(t) = [l, r].iter().filter_map(|v| v["updatedAt"].as_str()).max() {
        out.insert("updatedAt".into(), json!(t));
    }
    Some(Value::Object(out))
}

pub fn conflict(table: &str, id: &str, b: &Value, l: &Value, r: &Value) -> Value {
    json!({"id":format!("{table}:{id}"),"collection":table,"entityId":id,"base":b,"local":l,"remote":r})
}
/// Supply null for an absent side. A successful decision may still require
/// user review, in which case the local version remains visible.
pub fn row(table: &str, id: &str, b: &Value, l: &Value, r: &Value) -> Option<Decision> {
    let prior = !b.is_null();
    if (l.is_null() && r.is_null()) || (prior && (l.is_null() || r.is_null())) {
        return None;
    }
    let equal = same_content(l, r);
    let left = prior && !equal && same_content(l, b);
    let log = if !prior && !equal && table == "habitLogs" && !l.is_null() && !r.is_null() {
        habit(id, l, r)
    } else {
        0
    };
    let chosen = replica::choose(
        prior,
        presence(l),
        presence(r),
        equal,
        left,
        prior && !equal && !left && same_content(r, b),
        log,
    );
    let merged = match chosen {
        LOCAL => Some(l.clone()),
        REMOTE => Some(r.clone()),
        replica::FIELDS => fields(table, b, l, r),
        _ => None,
    };
    Some(match merged {
        Some(value) => Decision {
            row: value,
            conflict: None,
        },
        None => Decision {
            row: l.clone(),
            conflict: Some(conflict(table, id, b, l, r)),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn three_way_timing_is_atomic_and_tags_are_combined() {
        let b = json!({"id":"task-123","tagIds":["gone","keep"],"title":"a"});
        let mut l = b.clone();
        l["title"] = json!("a1");
        l["tagIds"] = json!(["new", "keep"]);
        let mut r = b.clone();
        r["note"] = json!("b1");
        r["tagIds"] = json!(["gone", "other", "keep"]);
        let d = row("tasks", "task-123", &b, &l, &r).unwrap();
        assert!(d.conflict.is_none());
        assert_eq!(d.row["tagIds"], json!(["keep", "new", "other"]));
        assert_eq!(d.row["title"], "a1");
        assert_eq!(d.row["note"], "b1");
        l["plannedDate"] = json!("2026-01-01");
        r["reminder"] = json!({"minutes":5});
        assert!(row("tasks", "task-123", &b, &l, &r)
            .unwrap()
            .conflict
            .is_some());
        assert!(row("tasks", "task-123", &b, &Value::Null, &r).is_none());
    }
    #[test]
    fn concurrent_verified_stops_choose_the_earlier_in_a_minute() {
        let b = json!({"id":"entry-123","startedAt":"2024-09-01T00:00:00Z","endedAt":null});
        let close = |end: &str| {
            let mut v = b.clone();
            v["endedAt"] = json!(end);
            v["endTimeZone"] = json!("UTC");
            v["extensions"][STOP] = json!({"entry":b["id"],"start":b["startedAt"],"end":end,"operation":"a".repeat(36),"zone":"UTC"});
            v
        };
        let l = close("2024-09-01T00:11:00Z");
        let r = close("2024-09-01T00:10:00Z");
        let d = row("entries", "entry-123", &b, &l, &r).unwrap();
        assert!(d.conflict.is_none());
        assert_eq!(d.row["endedAt"], r["endedAt"]);
        let late = close("2024-09-01T00:11:01Z");
        assert!(row("entries", "entry-123", &b, &late, &r)
            .unwrap()
            .conflict
            .is_some());
    }
    #[test]
    fn deterministic_logs_only_coalesce_when_their_values_agree() {
        let l = json!({"createdAt":"2026-07-02","amount":2});
        let r = json!({"createdAt":"2026-07-01","amount":2});
        let d = row(
            "habitLogs",
            "habit-abc-day-2026-07-01",
            &Value::Null,
            &l,
            &r,
        )
        .unwrap();
        assert_eq!(d.row, r);
        assert!(d.conflict.is_none());
        assert!(row("habitLogs", "free-form-log", &Value::Null, &l, &r)
            .unwrap()
            .conflict
            .is_some());
    }
}
