//! Resolve one conflict (or an entire structural group) against current
//! records. Use the recording journal so a decision and its data stay atomic.
use super::{
    archive, contract,
    store::{validate_rows, Store, View},
    transaction::Transaction,
    transfer::{check_entry, Transfer},
    wire::instant,
    Args, Reply,
};
use lifelog_core::{
    index::{utc_day, Selection},
    resolution,
};
use serde_json::{json, Value};
fn current(view: &View, table: &str, key: &str) -> Option<Value> {
    let row = if table == "entries" {
        view.entries.iter().find(|e| e["id"] == key)
    } else {
        view.files.get(&resolution::catalog_path(table, key)?)
    };
    Some(row.cloned().unwrap_or_default())
}
fn replace(view: &mut View, table: &str, key: &str, row: Value) -> Option<()> {
    if table == "entries" {
        if check_entry(&row)? != key {
            return None;
        }
        if let Some(existing) = view.entries.iter_mut().find(|v| v["id"] == key) {
            *existing = row
        } else {
            view.entries.push(row);
        }
    } else {
        if table != "preferences" && row["id"] != key {
            return None;
        }
        view.files
            .insert(resolution::catalog_path(table, key)?, row);
    }
    Some(())
}
fn resolve(args: &Args, store: &Store, id: &str, side: &str, all: &[Value]) -> Option<Reply> {
    let mut scope = Selection::default();
    for c in resolution::selected(all, id)? {
        if c["collection"] == "entries" {
            scope.ids.insert(c["entityId"].as_str()?.to_owned());
            if !c[side].is_null() {
                scope.days.insert(utc_day(instant(&c[side]["startedAt"])?)?);
            }
        }
    }
    let mut tx = Transaction::open(store, store.index()?, scope)?;
    let view = &mut tx.draft;
    if view.meta["conflicts"].as_array()? != all {
        return None;
    }
    let plan = resolution::resolve(all, id, side, |table, key| current(view, table, key))?;
    let answer = match (plan.stale, plan.grouped) {
        (true, true) => json!({"status":"review_required","resolved":null}),
        (true, false) => {
            json!({"status":"review_required","message":contract()["validation"][args.locale()]["conflictChanged"]})
        }
        (false, true) => json!({"status":"resolved","resolved":id}),
        (false, false) => json!({"resolved":id}),
    };
    for (table, key, value) in plan.apply {
        replace(view, &table, &key, value)?
    }
    validate_rows(&view.files, &view.entries)?;
    let patch = tx.prepare_review(Some((id, side)))?;
    let reply = Reply::output(answer, args.has("json"))?;
    if let Err(e) = archive::protect(args, store)? {
        return Some(Reply::storage_error(args.locale(), &e));
    }
    Some(match tx.submit(patch) {
        Ok(()) => reply,
        Err(e) => Reply::storage_error(args.locale(), &e),
    })
}
pub(super) fn handle(args: &Args) -> Option<Reply> {
    let store = Store::open(args)?;
    let locale = args.locale();
    let header = match Transfer::header(&store) {
        Ok(h) => h,
        Err(e) => return Some(Reply::storage_error(locale, &e)),
    };
    let mut list = header.meta["conflicts"].clone();
    if list.is_null() {
        list = json!([])
    }
    let all = list.as_array()?;
    if args.subcommand() == "list" {
        return Reply::output(list, args.has("json"));
    }
    if args.subcommand() != "resolve" {
        return Some(Reply::storage_error(locale, "cli.invalidOption"));
    }
    let Some(side @ ("local" | "remote")) = args.get("use") else {
        return Reply::invalid(locale, "conflictSide");
    };
    let id = args.pos.get(2).map_or("", String::as_str);
    if !all.iter().any(|v| v["id"] == id) {
        return Reply::invalid(locale, "conflictMissing");
    }
    Some(
        resolve(args, &store, id, side, all)
            .unwrap_or_else(|| Reply::storage_error(locale, "entryEdit.changed")),
    )
}
