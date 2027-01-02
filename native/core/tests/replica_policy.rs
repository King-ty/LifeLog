use lifelog_core::{replica, rules};
use serde_json::json;

#[test]
fn finite_policy_matches_each_scalar_native_decision() {
    let data = rules::evaluate(br#"{"op":"replicaPolicy"}"#).expect("Rust policy");
    let mut pos = 0;
    for base in [false, true] {
        for left in 0..=2 {
            for right in 0..=2 {
                assert_eq!(
                    data["restore"][left as usize * 3 + right as usize],
                    replica::restore_kind(left, right)
                );
                for mask in 0..8 {
                    let flags = (mask & 4 != 0, mask & 2 != 0, mask & 1 != 0);
                    for log in -1..=1 {
                        assert_eq!(
                            data["rows"][pos],
                            replica::choose(base, left, right, flags.0, flags.1, flags.2, log)
                        );
                        pos += 1;
                    }
                }
            }
        }
    }
    assert_eq!(data["rows"].as_array().unwrap().len(), 432);
    for mask in 0..8 {
        let (a, b, c) = (mask & 4 != 0, mask & 2 != 0, mask & 1 != 0);
        let request = json!({"op":"mergeFields","fields":[{"equal":a,"localUnchanged":b,"remoteUnchanged":c}],"tags":[]});
        let result = rules::evaluate(&serde_json::to_vec(&request).unwrap()).unwrap();
        assert_eq!(
            data["fields"][mask],
            result["fields"][0].as_i64().unwrap_or_default()
        );
        assert_eq!(data["tags"][mask], if a { b && c } else { b || c });
        assert_eq!(data["blobs"][mask], replica::blob(a, b, c));
        assert_eq!(data["review"][mask], replica::review(a, b, c));
    }
    assert!(data.to_string().len() < 2048);
}
