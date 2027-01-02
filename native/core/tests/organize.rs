use lifelog_core::rules;
use serde_json::{json, Value};

fn change(request: Value) -> Value {
    rules::evaluate(&serde_json::to_vec(&request).unwrap()).expect("an edit result")
}

#[test]
fn bulk_changes_are_atomic_and_unchanged_edits_are_detectable() {
    let mut edit = json!({"op":"bulkEdit","rows":[
      {"id":"item-001","tagIds":["z","x"],"categoryId":"old","extensions":{"external":true}},
      {"id":"item-002","tagIds":["y"],"categoryId":"new"}
    ],"patch":{"categoryId":"new","tags":{"mode":"add"}},"selected":["y"],"at":"now"});
    let mut result = change(edit.clone())["rows"].take();
    assert_eq!(result[0]["tagIds"], json!(["x", "y", "z"]));
    assert_eq!(result[0]["extensions"]["external"], true);
    assert_eq!(result[1]["updatedAt"], "now");
    edit["rows"] = result.take();
    assert_eq!(change(edit.clone())["changed"], false);
    edit["patch"]["categoryId"] = Value::Null;
    assert_eq!(change(edit.clone())["rows"][0]["categoryId"], Value::Null);
    edit["patch"]["tags"]["mode"] = json!("invalid");
    assert!(change(edit).is_null());
}

#[test]
fn structural_edits_use_one_marker_and_preserve_endpoints() {
    let mut edit = json!({"op":"replaceEntries","rows":[
      {"id":"item-001","startedAt":"left","endedAt":"right","deletedAt":null}
    ],"cut":["middle","UTC"],"device":"local","at":"now","operation":"edit-001","outputs":["item-002","item-003"]});
    let result = change(edit.clone());
    assert_eq!(result[0]["deletedAt"], "now");
    assert_eq!(result[1]["endedAt"], "middle");
    assert_eq!(result[2]["startedAt"], "middle");
    assert_eq!(result[2]["endedAt"], "right");
    assert_eq!(result[0]["extensions"], result[2]["extensions"]);
    edit["outputs"][1] = json!("item-001");
    assert!(change(edit).is_null());
}

#[test]
fn undo_restores_sources_and_tombstones_successors_only_as_one_group() {
    let mut undo = json!({"op":"undoEntries","before":["a","b"],"after":[
        ["b",true,false],["merged",true,false],["a",true,false]
    ]});
    assert_eq!(change(undo.clone()), json!([1, null, 0]));
    undo["after"][2][2] = json!(true);
    assert!(change(undo.clone()).is_null());
    undo["after"][2] = json!(["a", false, false]);
    assert!(change(undo.clone()).is_null());
    undo["after"][2] = json!(["b", true, false]);
    assert!(change(undo).is_null());
}
