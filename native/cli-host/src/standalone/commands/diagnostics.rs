//! Error replies depend only on validated option names, known protocol
//! codes and local state. Never echo user input, paths or provider text.
use super::{store, Args, Reply};
use std::{cell::Cell, rc::Rc};

/// A command can be routed through several option-returning projections.
/// Keep only the terminal lock failure for this invocation, never a raw host
/// error. A successful call, including a successful lease retry, clears it.
#[derive(Default, Clone)]
pub(super) struct LastLock(Rc<Cell<Option<&'static str>>>);

impl LastLock {
    pub(super) fn record(&self, result: &Result<serde_json::Value, String>) {
        self.0.set(match result.as_ref().err().map(String::as_str) {
            Some("storage.busy") => Some("storage.busy"),
            Some("storage.locked") => Some("storage.locked"),
            Some("sync.busy") => Some("sync.busy"),
            Some("sync.nativeBusy") => Some("sync.nativeBusy"),
            _ => None,
        });
    }
}

/// Older projection helpers return None for an unreadable snapshot or an
/// invalid draft. This boundary only formats an error. It must not retry
/// the command or open a session (an earlier write may already be durable).
pub(super) fn rejected(a: &Args) -> Option<Reply> {
    let lang = a.locale();
    let cmd = a.command();
    if let Some(code) = a.last_lock.0.get() {
        return if cmd == "agent" {
            Reply::failure(lang, "busy")
        } else {
            Some(Reply::storage_error(lang, code))
        };
    }
    if cmd == "agent" {
        return Reply::failure(lang, "storage");
    }
    if !matches!(cmd, "init" | "convert-backup")
        && a.root().is_some_and(|root| !store::present(&root))
    {
        return Some(Reply::storage_error(lang, "cli.uninitialized"));
    }
    if a.has("timezone")
        && a.get("timezone")
            .is_none_or(|t| jiff::tz::TimeZone::get(t).is_err())
    {
        return Reply::invalid(lang, "zone");
    }
    match cmd {
        "note" | "task" | "project" | "habit" | "plan" | "category" => {
            Reply::invalid(lang, catalog(a))
        }
        "repeat" | "edit" | "delete" | "restore" | "stop" => Reply::invalid(lang, "entry"),
        "start" | "add" => Reply::invalid(lang, "badEntry"),
        "split" | "merge" | "bulk-edit" if a.pos.len() < 2 => {
            Some(Reply::storage_error(lang, "cli.invalidOption"))
        }
        "split" | "merge" | "bulk-edit" => Reply::invalid(lang, "entry"),
        "undo-entry-edit" => Some(Reply::storage_error(lang, "entryEdit.noUndo")),
        _ => Some(Reply::storage_error(lang, "storage.journal")),
    }
}

pub(super) fn catalog(a: &Args) -> &'static str {
    let missing = a.pos.get(2).is_none_or(|id| id.trim().is_empty());
    match (a.command(), a.subcommand()) {
        ("category", "add") => {
            if missing {
                "categoryName"
            } else {
                "categoryTaken"
            }
        }
        ("note", "add" | "edit") if a.has("file") && a.has("text") => "noteChoice",
        ("note", "add" | "edit") if a.has("file") && a.get("file").is_none() => "noteFile",
        ("note", "add" | "edit") if a.has("text") && a.get("text").is_none() => "noteText",
        ("note", "add") if !a.has("text") && !a.has("file") => "noteNothing",
        ("note", "add") => "badNote",
        ("note", "export") if !a.has("output") => "noteDest",
        ("note", "edit" | "show" | "delete" | "restore") => {
            if missing {
                "noteId"
            } else {
                "note"
            }
        }
        ("note", _) => "noteUse",
        ("task", "add") if missing => "taskTitle",
        ("task", "add") if a.has("remind") && a.has("remind-at") => "reminder",
        (
            "task",
            "add" | "edit" | "show" | "report" | "start" | "restore" | "delete" | "reopen" | "done"
            | "arrange",
        ) => {
            if missing {
                "taskId"
            } else {
                "task"
            }
        }
        ("task", _) => "taskUse",
        ("plan", "add") if missing => "planTitle",
        ("plan", "add") if !a.has("date") && !a.has("from") && !a.has("to") => "planWhen",
        ("plan", "add") => "badPlan",
        (
            "plan",
            "edit" | "show" | "report" | "start" | "restore" | "delete" | "reopen" | "done"
            | "skip",
        ) => {
            if missing {
                "planId"
            } else {
                "plan"
            }
        }
        ("plan", _) => "planUse",
        ("project", "add") => {
            if missing {
                "projectTitle"
            } else {
                "badProject"
            }
        }
        ("project", "budget") if !a.has("week") || !a.has("minutes") => "budgetUse",
        (
            "project",
            "edit" | "show" | "report" | "restore" | "delete" | "reopen" | "done" | "archive"
            | "unarchive" | "budget",
        ) => {
            if missing {
                "projectId"
            } else {
                "project"
            }
        }
        ("project", _) => "projectUse",
        ("habit", "add") => "badHabit",
        (
            "habit",
            "show" | "edit" | "start" | "report" | "check" | "uncheck" | "set" | "skip" | "pause"
            | "resume" | "archive" | "unarchive",
        ) => "habit",
        ("habit", _) => "habitUse",
        _ => "unknown",
    }
}

// Only after we found the requested IDs and applied their fields to an
// isolated draft can the shared content validator reject the new values.
pub(super) fn invalid_draft(a: &Args) -> Option<Reply> {
    let key = match (a.command(), a.subcommand()) {
        ("project", "budget") => "badBudget",
        ("project", _) => "badProject",
        ("note", _) => "badNote",
        ("plan", _) => "badPlan",
        ("task", _) => "badTask",
        ("habit", _) => "badHabit",
        _ => "badEntry",
    };
    Reply::invalid(a.locale(), key)
}
