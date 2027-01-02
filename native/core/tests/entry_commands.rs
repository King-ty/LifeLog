use lifelog_core::{entry, rules};
use serde_json::{json, Value};

const AT: &str = "2026-04-01T12:00:00.000Z";
fn execute(command: Value) -> Option<Value> {
    rules::evaluate(&serde_json::to_vec(&json!({"op":"entryWrite","command":command})).unwrap())
}
fn create() -> Value {
    json!({"kind":"create","id":"synthetic-0001","device":"test-device","at":AT,
        "fields":{"startedAt":"2026-03-31T23:58:00Z","endedAt":"2026-04-01T00:01:00Z",
        "timeZone":"UTC","planProject":"p","taskProject":"q","tagIds":[],"planHabit":"h","duration":true}})
}
#[test]
fn creation_and_explicit_null_match_the_native_constructor() {
    let mut c = create();
    for explicit in [false, true] {
        if explicit {
            c["fields"]["projectId"] = Value::Null;
            c["fields"]["habitId"] = Value::Null;
        }
        let r = execute(c.clone()).unwrap();
        let native = entry::create(&c["fields"], "synthetic-0001", "test-device", AT).unwrap();
        assert_eq!(r["row"], native);
        assert_eq!(
            r["row"]["projectId"],
            if explicit { Value::Null } else { json!("p") }
        );
        assert_eq!(
            r["row"]["habitId"],
            if explicit { Value::Null } else { json!("h") }
        );
    }
}
#[test]
fn stale_receipts_are_removed_only_if_the_interval_changes() {
    let mut row = execute(create()).unwrap()["row"].clone();
    row["extensions"] = json!({"lifelog.timerStop":true,"unknown":7});
    let edit = |patch: Value| {
        execute(json!({"kind":"edit","row":row,"patch":patch,"at":AT})).unwrap()["row"].clone()
    };
    let old = edit(json!({"id":"new","createdAt":"ignored","description":"edit"}));
    assert_eq!(old["id"], row["id"]);
    assert_eq!(old["createdAt"], row["createdAt"]);
    assert_eq!(old["extensions"], row["extensions"]);
    let changed = edit(json!({"startedAt":"2026-03-31T23:59:00Z"}));
    assert_eq!(changed["extensions"], json!({"unknown":7}));
}
#[test]
fn invalid_and_future_times_are_distinct_from_transport_errors() {
    let mut c = create();
    for (start, end, error) in [
        ("bad", None, "start"),
        (AT, Some(AT), "order"),
        ("2026-04-01T12:01:00.001Z", None, "futureStart"),
        (AT, Some("2026-04-01T12:01:00.001Z"), "futureEnd"),
    ] {
        c["fields"]["startedAt"] = json!(start);
        c["fields"]["endedAt"] = json!(end);
        assert_eq!(execute(c.clone()).unwrap(), json!({"error":error}));
    }
    c["fields"]["endedAt"] = json!("2026-04-01T12:01:00.000Z");
    assert!(execute(c).unwrap()["row"].is_object());
    assert!(execute(json!({"kind":"edit"})).is_none());
}
