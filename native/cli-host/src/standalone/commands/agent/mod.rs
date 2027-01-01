//! Agent protocol v1. Only a confirmed and reviewed request may reach the
//! journal. Protect both receipt verification and publication with one lease.
mod proposal;
mod query;
mod trial;
use super::{
    contract,
    store::{present, Index, Store, View},
    wire, Args, Reply,
};
use jiff::{tz::TimeZone, Timestamp};
use lifelog_core::{
    agent::{fields, ledger, previous, text},
    index::Selection,
};
use serde_json::{json, Value};
use std::io::{self, IsTerminal, Read};

#[derive(Debug)]
enum Error {
    // Only read-only code can yield to the compatibility implementation.
    Defer,
    Code(&'static str),
    Details(&'static str, Value),
}
use Error::{Code, Defer};
type Answer<T = Value> = Result<T, Error>;
impl From<&'static str> for Error {
    fn from(code: &'static str) -> Self {
        Code(code)
    }
}
fn need(ok: bool, code: &'static str) -> Answer<()> {
    if ok {
        Ok(())
    } else {
        Err(Code(code))
    }
}
fn valid(ok: bool) -> Answer<()> {
    need(ok, "invalid_request")
}
fn digest(value: &Value) -> Answer<String> {
    wire::digest(value).ok_or(Defer)
}
fn workspace(view: &View) -> Answer<String> {
    let hash = digest(&json!([
        view.files.get("manifest.json").ok_or(Defer)?["workspaceId"],
        view.meta["deviceId"]
    ]))?;
    Ok(hash[..24].to_string())
}
fn window() -> u64 {
    contract()["agent"]["en"]["receiptWindow"]
        .as_u64()
        .expect("compiled receipt window")
}
fn check_ledger(view: &View, request: &Value, commit: bool) -> Answer<Option<Value>> {
    valid(text(&request["requestId"]))?;
    let book = ledger(&view.meta);
    let receipt = previous(&book, request["requestId"].as_str().ok_or(Defer)?, window())?;
    if let Some(row) = receipt {
        if commit {
            need(row["hash"] == digest(request)?, "stale")?;
        }
        return Ok(Some(
            json!({"applied":true,"requestId":row["requestId"],"results":row["results"],"replayed":true}),
        ));
    }
    Ok(None)
}

struct Session<'a> {
    args: &'a Args,
    store: &'a Store,
    index: Index,
    basic: View,
    name: String,
    zone: TimeZone,
    now: i64,
}

fn execute(args: &Args, store: &Store, input: &Value) -> Answer {
    let now = Timestamp::now().as_millisecond();
    let index = store.index().ok_or(Defer)?;
    let basic = store.view(&index, &Selection::default()).ok_or(Defer)?;
    let preferences = basic.files.get("preferences.json").ok_or(Defer)?;
    let name = if args.has("timezone") {
        args.get("timezone").ok_or(Code("invalid_time"))?.to_owned()
    } else if preferences["timezoneMode"] == "fixed" {
        preferences["fixedTimeZone"]
            .as_str()
            .ok_or(Defer)?
            .to_owned()
    } else {
        wire::system_zone()
    };
    let zone = TimeZone::get(&name).map_err(|_| Code("invalid_time"))?;
    let session = Session {
        args,
        store,
        index,
        basic,
        name,
        zone,
        now,
    };
    let cmd = args.subcommand();
    let request = if cmd == "apply" {
        &input["commit"]
    } else {
        input
    };
    let key = workspace(&session.basic)?;
    if request["workspace"] != key {
        return Err(Code("wrong_workspace"));
    }
    if cmd == "receipt" {
        return check_ledger(&session.basic, request, false)?.ok_or(Code("unknown_result"));
    }
    if cmd == "apply" {
        if let Some(replay) = check_ledger(&session.basic, request, true)? {
            return Ok(replay);
        }
        need(request["timeZone"] == session.name, "stale")?;
    }
    need(
        session.basic.meta["historyRemaining"].as_u64().unwrap_or(0) == 0,
        "incomplete",
    )?;
    match cmd {
        "query" => query::run(&session, input),
        "apply" | "preview" => proposal::process(session, request),
        _ => Err(Code("invalid_request")),
    }
}
fn call(args: &Args, raw: &[u8]) -> Answer {
    let input: Value = serde_json::from_slice(raw.strip_prefix(&[239, 187, 191]).unwrap_or(raw))
        .map_err(|_| Code("invalid_request"))?;
    let cmd = args.subcommand();
    let request = match cmd {
        "apply" => {
            valid(fields(&input, &["confirmed", "commit"]) && input["confirmed"] == true)?;
            let commit = &input["commit"];
            valid(
                fields(
                    commit,
                    &[
                        "workspace",
                        "requestId",
                        "timeZone",
                        "at",
                        "items",
                        "review",
                    ],
                ) && text(&commit["requestId"])
                    && text(&commit["review"]),
            )?;
            commit
        }
        "preview" => {
            valid(fields(&input, &["workspace", "items"]))?;
            &input
        }
        "receipt" => {
            valid(fields(&input, &["workspace", "requestId"]))?;
            &input
        }
        _ => &input,
    };
    valid(text(&request["workspace"]))?;
    need(present(&args.root().ok_or(Defer)?), "uninitialized")?;
    let store = Store::open(args).ok_or(Defer)?;
    let token = store.call("sync_acquire", Value::Null).map_err(|_| Defer)?;
    let result = execute(args, &store, &input);
    // Store::drop also owns the lease on exit. Never replay a possibly
    // committed request if releasing the lease fails.
    let _ = store.call("sync_release", json!({"token":token}));
    result
}
pub(super) fn handle(args: &Args) -> Option<Reply> {
    let mut raw = Vec::new();
    if io::stdin().is_terminal() || io::stdin().lock().read_to_end(&mut raw).is_err() {
        return Reply::failure(args.locale(), "invalid_request");
    }
    match call(args, &raw) {
        Ok(payload) => Reply::agent(payload),
        Err(Code(code)) => Reply::failure(args.locale(), code),
        Err(Error::Details(code, details)) => Reply::agent_error(args.locale(), code, details),
        Err(Defer) => {
            crate::files::retain_input(raw);
            None
        }
    }
}
fn instant(value: &Value, zone: &TimeZone) -> Answer<i64> {
    let s = value.as_str().ok_or(Code("invalid_time"))?;
    need(
        s.is_ascii() && s.len() >= 16 && s.as_bytes()[10] == b'T' && &s[11..13] < "24",
        "invalid_time",
    )?;
    if let Some((_, fraction)) = s.split_once('.') {
        let n = fraction.bytes().take_while(u8::is_ascii_digit).count();
        need((1..=3).contains(&n), "invalid_time")?;
    }
    wire::input(s, zone).ok_or(Code("invalid_time"))
}
