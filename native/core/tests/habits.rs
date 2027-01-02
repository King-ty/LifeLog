use lifelog_core::rules;
use serde_json::{json, Value};

fn check(req: Value) -> Value {
    rules::evaluate(&serde_json::to_vec(&req).unwrap()).expect("supported request")
}
#[test]
fn edit_uses_the_active_period_and_replaces_unapplied_changes() {
    let request = json!({"op":"habitGoal","start":"2026-02-01","today":"2026-02-27",
        "goals":[{"effectiveFrom":"2026-02-01","period":"week","target":7},
                 {"effectiveFrom":"2026-03-03","period":"day","target":5}],
        "next":{"period":"day","target":6}});
    let changed = check(request);
    assert_eq!(changed[1]["effectiveFrom"], "2026-03-02");
    assert_eq!(changed[1]["target"], 6);
    assert_eq!(changed.as_array().unwrap().len(), 2);
}

#[test]
fn same_day_resume_cancels_pause_and_next_month_resume_closes_it() {
    let mut request = json!({"op":"habitPause","pauses":[],"day":"2024-02-29","enabled":true});
    request["pauses"] = check(request.clone());
    request["enabled"] = json!(false);
    assert_eq!(check(request.clone()), json!([]));
    request["day"] = json!("2024-03-01");
    assert_eq!(check(request)[0]["to"], "2024-02-29");
}

#[test]
fn a_new_quantity_uses_the_widget_request_id_without_losing_the_skip() {
    let response = check(
        json!({"op":"habitLog","day":"2026-01-01","habit":"drink","check":false,"skipped":false,
        "total":false,"amount":250,"at":"now","timeZone":"UTC","device":"local","requestId":"card-1"}),
    );
    assert_eq!(response["row"]["id"], "card-1");
    assert_eq!(response["row"]["status"], "progress");
    assert_eq!(response["resume"], "drink-skip-2026-01-01");
}

#[test]
fn fractional_goals_use_the_same_level_for_range_cards_and_streaks() {
    let goal = json!({"target":30,"bound":"range","upper":60,"effectiveFrom":"2024-02-01",
        "period":"day","daysPerWeek":null,"weekdays":[1,2,3,4,5,6,7]});
    let values = [29.99, 29.999999999, 30., 45., 60., 60.000000001, 60.01];
    let days = values.map(
        |value| json!({"manual":0,"recorded":value,"skipped":false,"paused":false,"goal":goal}),
    );
    let result = check(
        json!({"op":"habitProgress","series":[{"monday":"2024-02-26","days":days,
        "range":{"from":"2024-02-26","to":"2024-03-03","today":"2024-03-04"}}]}),
    );
    let report = &result[0];
    for (i, value) in values.iter().enumerate() {
        let expected = check(json!({"op":"goalLevel","limit":goal,"value":value}));
        assert_eq!(report["rows"][i]["level"], expected);
        assert_eq!(
            report["rows"][i]["period"]["complete"],
            expected == "within"
        );
    }
    assert_eq!(report["stats"]["periods"], 7);
    assert_eq!(report["stats"]["completed"], 5);
    assert_eq!(report["stats"]["longest"], 5);
    assert_eq!(report["stats"]["streak"], 0);
}
