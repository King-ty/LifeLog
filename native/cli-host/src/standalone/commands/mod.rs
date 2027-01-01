//! Native command dispatch. Only the selected implementation owns a request.
//! Never retry a rejected operation through another reader or writer.
mod agent;
mod archive;
mod args;
mod arrange;
mod catalog;
mod conflicts;
mod diagnostics;
mod entry;
mod occurrences;
mod read;
mod remote;
mod report;
mod search;
mod store;
mod subjects;
mod transaction;
mod transfer;
mod wire;
mod workspace;

use args::Args;
use serde_json::{json, Value};
use std::{
    io::{self, Write},
    sync::OnceLock,
};

fn contract() -> &'static Value {
    static SPEC: OnceLock<Value> = OnceLock::new();
    SPEC.get_or_init(|| {
        serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/target/cli-contract.json"
        )))
        .expect("compiled CLI contract")
    })
}

enum Channel {
    Output,
    Error,
    Raw,
}
pub struct Reply {
    body: String,
    code: i32,
    channel: Channel,
}
impl Reply {
    fn output(value: Value, json: bool) -> Option<Self> {
        let body = match value {
            Value::String(text) if !json => text,
            other => serde_json::to_string_pretty(&other).ok()?,
        };
        Some(Self {
            body,
            code: 0,
            channel: Channel::Output,
        })
    }
    fn agent(payload: Value) -> Option<Self> {
        let mut body = payload;
        body["ok"] = Value::Bool(true);
        body["protocol"] = json!(1);
        Some(Self {
            body: body.to_string(),
            code: 0,
            channel: Channel::Output,
        })
    }
    fn failure(locale: &str, error: &str) -> Option<Self> {
        Self::agent_error(locale, error, Value::Null)
    }
    fn agent_error(locale: &str, error: &str, details: Value) -> Option<Self> {
        let descriptor = &contract()["errors"][error];
        let message = descriptor[if locale == "en" { 2 } else { 1 }].as_str()?;
        let mut body = json!({"ok":false,"protocol":1,"error":{"code":error,
          "action":descriptor[0],"message":message}});
        if let Value::Object(fields) = details {
            body["error"].as_object_mut()?.extend(fields);
        }
        Some(Self {
            body: body.to_string(),
            code: 1,
            channel: Channel::Output,
        })
    }
    fn invalid(locale: &str, key: &str) -> Option<Self> {
        let error = contract()["validation"][locale][key].as_str()?;
        Some(Self {
            body: json!({"error":error}).to_string(),
            code: 2,
            channel: Channel::Error,
        })
    }
    fn storage_error(locale: &str, code: &str) -> Self {
        let status = code
            .strip_prefix("sync.http#")
            .and_then(|value| value.parse::<u16>().ok())
            .filter(|n| (100..600).contains(n));
        let code = if status.is_some() { "sync.http" } else { code };
        let messages = &contract()["diagnostics"][locale];
        let safe = if messages[code].is_string() {
            code
        } else {
            "storage.journal"
        };
        Self {
            body: json!({"code":safe,"error":messages[safe].as_str().unwrap_or_default().replace("{status}",&status.map(|v|v.to_string()).unwrap_or_default())}).to_string(),
            code: if matches!(safe, "sync.conflictScope" | "sync.conflicts") {
                6
            } else if matches!(safe, "storage.locked" | "storage.busy" | "sync.busy" | "sync.nativeBusy") {
                3
            } else {
                2
            },
            channel: Channel::Error,
        }
    }
    fn raw(body: String) -> Self {
        Self {
            body,
            code: 0,
            channel: Channel::Raw,
        }
    }
    pub fn finish(self) -> i32 {
        let written = match self.channel {
            Channel::Output => writeln!(io::stdout().lock(), "{}", self.body),
            Channel::Error => writeln!(io::stderr().lock(), "{}", self.body),
            Channel::Raw => io::stdout().lock().write_all(self.body.as_bytes()),
        };
        if written.is_ok() {
            self.code
        } else {
            2
        }
    }
}

pub(super) fn dispatch() -> Reply {
    let args = Args::parse(
        std::env::args_os()
            .skip(1)
            .map(|s| s.to_string_lossy().into_owned()),
    );
    route(&args)
        .or_else(|| diagnostics::rejected(&args))
        .unwrap_or_else(|| Reply::storage_error(args.locale(), "storage.journal"))
}

fn route(args: &Args) -> Option<Reply> {
    let cmd = args.command();
    let lang = args.locale();
    if cmd.is_empty() || cmd == "help" || args.has("help") {
        return Reply::output(contract()["help"][lang].clone(), args.has("json"));
    }
    if cmd == "agent" {
        if !args.valid_agent() {
            return Reply::failure(lang, "invalid_request");
        }
        match args.subcommand() {
            "" | "help" => return Reply::agent(contract()["agent"][lang].clone()),
            "context" => return read::context(args),
            "receipt" | "query" | "preview" | "apply" => return agent::handle(args),
            _ => return Reply::failure(lang, "invalid_request"),
        }
    }
    if !args.valid_locale() {
        return Reply::invalid(lang, "lang");
    }
    if let Err(code) = args.options() {
        return Some(Reply::storage_error(lang, code));
    }
    if cmd == "migrate-paths" {
        return Some(Reply::storage_error(lang, "sync.unsupportedEndpoint"));
    }
    if (cmd == "import"
        && (args.has("preview")
            || args.has("replace")
            || args.has("expect-review")
            || args.has("details")))
        || (cmd == "backup" && args.subcommand() == "restore")
    {
        return archive::restore(args);
    }

    match cmd {
        "split" | "merge" | "bulk-edit" | "undo-entry-edit" => arrange::organize(args),
        "repeat" | "add" | "start" | "stop" | "edit" | "delete" | "restore" => entry::record(args),
        "category" | "note" | "habit" | "project" | "plan" | "task" => catalog::handle(args),
        "import" | "convert-backup" | "export" | "backup" => archive::handle(args),
        "init" => workspace::initialize(args),
        "doctor" | "cache" => workspace::inspect(args),
        "search" => search::run(args),
        "conflicts" => conflicts::handle(args),
        "sync" => remote::sync(args),
        "check" => remote::check(args),
        "remote" => remote::handle(args),
        "report" => report::report(args),
        "list" => read::list(args),
        "status" => read::status(args),
        _ => Reply::invalid(lang, "unknown"),
    }
}
