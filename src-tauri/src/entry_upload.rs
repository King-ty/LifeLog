//! Two short, conditional metadata commits around an entry-only push.
//! No lock spans network I/O. A changed stamp or body returns null so the
//! caller can verify the pending flight against a full workspace instead.
use super::*;
use serde_json::json;

#[derive(Deserialize)]
struct Step {
    stamp: String,
    selection: FileSelection,
    #[serde(flatten)]
    operation: Operation,
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Operation {
    Read,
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
        let mut meta = guard.meta;
        let base = &meta["baseline"];
        if base["kind"] != "timeflow-base-v1"
            || !base["checksum"]
                .as_str()
                .is_some_and(|v| v.starts_with("file-months-v1:"))
            || !meta["baselineLocations"]
                .as_object()
                .is_some_and(|v| v.is_empty())
            || meta["autoSync"] == false
            || meta["dirty"] != true
            || meta["recoveryPending"] == true
            || !meta["historyProgress"].is_null()
            || meta["historyRemaining"].as_u64().unwrap_or(0) != 0
            || !meta["conflicts"].as_array().is_some_and(|v| v.is_empty())
        {
            return Ok(Value::Null);
        }
        match step.operation {
            Operation::Read => {
                if !meta["flight"].is_null() || !meta["syncOwner"].is_null() {
                    return Ok(Value::Null);
                }
                return Ok(json!({
                    "snapshot": selected, "expected": expected, "base": base,
                    "pending": meta["pendingEntries"],
                }));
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
                    || flight["sentLocations"] != meta["baselineLocations"]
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

        // Only retag an already verified catalog, using the original folder
        // and manifest stamps. A concurrent external rename invalidates it.
        let catalog = self.cached_body(&guard.stamp)?;
        let raw = serde_json::to_string(&meta).map_err(display)?;
        let next = digest(&[&raw, &guard.manifest, &guard.directories]);
        self.atomic(&self.local().join("state.json"), &raw)?;
        if let Some(body) = catalog {
            let _ = self.save_catalog(&next, &body);
        }
        Ok(json!(next))
    }
}
