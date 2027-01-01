//! Conditional claim, optional upload checkpoints and receipt for entry-only pushes.
//! No lock spans network I/O. A changed stamp or body returns null so the
//! caller can verify the pending flight against a full workspace instead.
use super::*;
use serde_json::json;
use std::sync::Arc;

#[derive(Deserialize)]
struct Step {
    stamp: String,
    #[serde(default)]
    manual: bool,
    selection: FileSelection,
    #[serde(default)]
    pages: Vec<MonthProof>,
    #[serde(flatten)]
    operation: Operation,
}

#[derive(Deserialize)]
pub(super) struct MonthProof {
    folder: String,
    expected: String,
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Operation {
    Read,
    Page,
    Pull,
    Checkpoint {
        owner: String,
        batch_id: String,
        progress: Value,
    },
    Claim {
        expected: String,
        owner: String,
        batch_id: String,
        flight: Value,
    },
    Confirm {
        expected: String,
        owner: String,
        batch_id: String,
        head: String,
        at: String,
    },
}

impl Store {
    pub(super) fn match_months(&self, guard: &Guard, pages: &[MonthProof]) -> Result<bool, String> {
        // The JS side processed one month per read. Recheck each exact
        // projection, one at a time, under this single lock. The directory
        // stamp alone would miss an external in-place edit of a day.
        for page in pages {
            let selection = FileSelection {
                folders: vec![page.folder.clone()],
                ids: vec![],
                days: vec![],
                write: false,
            };
            let month = self.selected_locked(guard, &selection)?;
            if digest(&[&serde_json::to_string(&month.files).map_err(display)?]) != page.expected {
                return Ok(false);
            }
        }
        Ok(true)
    }

    pub fn entry_sync(&self, payload: Value) -> Result<Value, String> {
        let step: Step = serde_json::from_value(payload).map_err(display)?;
        let _lock = self.catalog_lock()?;
        let Some(guard) = self.file_guard()? else {
            return Ok(Value::Null);
        };
        if guard.stamp != step.stamp {
            return Ok(Value::Null);
        }
        let selected = self.selected_locked(&guard, &step.selection)?;
        let expected = digest(&[&serde_json::to_string(&selected.files).map_err(display)?]);
        if !self.match_months(&guard, &step.pages)? {
            return Ok(Value::Null);
        }
        let mut meta = Arc::unwrap_or_clone(guard.meta);
        let base = &meta["baseline"];
        if base["kind"] != "timeflow-base-v1"
            || !base["checksum"]
                .as_str()
                .is_some_and(|v| v.starts_with("file-months-v2:"))
            || (!step.manual && meta["autoSync"] == false)
            || meta["dirty"] != !matches!(&step.operation, Operation::Pull)
            || meta["recoveryPending"] == true
            || !meta["historyProgress"].is_null()
            || meta["historyRemaining"].as_u64().unwrap_or(0) != 0
            || !meta["conflicts"].as_array().is_some_and(|v| v.is_empty())
        {
            return Ok(Value::Null);
        }
        match step.operation {
            Operation::Read | Operation::Pull | Operation::Page => {
                if !meta["flight"].is_null() || !meta["syncOwner"].is_null() {
                    return Ok(Value::Null);
                }
                if matches!(&step.operation, Operation::Page) {
                    return Ok(json!({"snapshot":selected,"expected":expected}));
                }
                return Ok(json!({
                    "snapshot": selected, "expected": expected, "base": base,
                    "pending": meta["pendingEntries"],
                }));
            }
            Operation::Checkpoint {
                owner,
                batch_id,
                progress,
            } => {
                if owner.is_empty()
                    || batch_id.is_empty()
                    || meta["syncOwner"] != owner
                    || meta["flight"]["batchId"] != batch_id
                    || meta["flight"]["expectedHead"] != meta["baselineHead"]
                    || meta["flight"]["remoteKey"] != meta["linkedRemoteKey"]
                    || !progress.is_object()
                {
                    return Ok(Value::Null);
                }
                meta["flight"]["upload"] = progress;
            }
            Operation::Claim {
                expected: supplied,
                owner,
                batch_id,
                flight,
            } => {
                if supplied != expected
                    || !meta["flight"].is_null()
                    || !meta["syncOwner"].is_null()
                    || owner.is_empty()
                    || batch_id.is_empty()
                    || flight["batchId"] != batch_id
                    || flight["expectedHead"] != meta["baselineHead"]
                    || flight["remoteKey"] != meta["linkedRemoteKey"]
                    || flight["sent"]["id"] != base["id"]
                    || flight["sent"]["kind"] != base["kind"]
                    || flight["captured"]["id"] != base["id"]
                    || flight["captured"]["kind"] != base["kind"]
                    || flight["captured"]["checksum"] != flight["sent"]["checksum"]
                    || !flight["captured"]["originals"]
                        .as_object()
                        .is_some_and(|v| v.is_empty())
                {
                    return Ok(Value::Null);
                }
                meta["syncOwner"] = json!(owner);
                meta["flight"] = flight;
            }
            Operation::Confirm {
                expected: supplied,
                owner,
                batch_id,
                head,
                at,
            } => {
                if supplied != expected
                    || head.is_empty()
                    || owner.is_empty()
                    || batch_id.is_empty()
                    || meta["syncOwner"] != owner
                    || meta["flight"]["batchId"] != batch_id
                    || meta["flight"]["expectedHead"] != meta["baselineHead"]
                    || meta["flight"]["remoteKey"] != meta["linkedRemoteKey"]
                    || meta["flight"]["captured"]["id"] != base["id"]
                    || meta["flight"]["captured"]["kind"] != base["kind"]
                {
                    return Ok(Value::Null);
                }
                // No business data changed; retain the edit revision. The
                // new state file still changes the full CAS and catalog stamp.
                meta["baseline"] = meta["flight"]["captured"].take();
                meta["baselineHead"] = json!(head);
                meta["lastSyncedAt"] = json!(at);
                meta["flight"] = Value::Null;
                meta["syncOwner"] = Value::Null;
                meta["dirty"] = Value::Bool(false);
                meta["autoFailures"] = json!(0);
                meta["nextAutoAttemptAt"] = json!(0);
                meta["autoBlocked"] = Value::Null;
                meta["autoBlockedError"] = Value::Null;
                meta.as_object_mut()
                    .ok_or("storage.journal")?
                    .remove("pendingEntries");
            }
        }

        let raw = serde_json::to_string(&meta).map_err(display)?;
        let next =
            self.write_guarded_meta(&guard.stamp, &guard.manifest, &guard.directories, &raw)?;
        Ok(json!(next))
    }
}
