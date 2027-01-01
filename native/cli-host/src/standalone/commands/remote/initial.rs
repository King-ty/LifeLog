//! First link to an empty Git branch. Only the final guarded push can make
//! staged pages visible, and its durable receipt predates any ref update.
use super::{
    super::transfer::DaySource,
    review::{self, Action},
    send::{self, Stage},
    sync::{receipt, Session, CHANGED},
    transport::INVALID,
    Args, Header, Result, Transfer,
};
use lifelog_core::{
    file_version::FileVersion,
    json::{data_file, day_file},
};
use serde_json::{json, Value};
use uuid::Uuid;

pub fn fresh(m: &Value) -> bool {
    [
        "baseline",
        "baselineHead",
        "linkedWorkspaceId",
        "linkedRemoteKey",
        "flight",
        "historyProgress",
    ]
    .iter()
    .all(|k| m[*k].is_null())
        && m["historyRemaining"].as_u64().unwrap_or_default() == 0
        && m["conflicts"].as_array().is_some_and(Vec::is_empty)
        && m["recoveryPending"] != true
        && m["initialUpload"].is_null()
}

fn publish(s: &Session<'_>, source: &Transfer<'_>) -> Result<Value> {
    let batch = Uuid::new_v4().to_string();
    let id = source.files["manifest.json"]["workspaceId"]
        .as_str()
        .ok_or(INVALID)?;
    let mut version = FileVersion::new(&source.files).ok_or(INVALID)?;
    let mut stage = Stage::new(&s.git, "", &batch, false);
    for (path, row) in &source.files {
        stage.add(path, Some(data_file(row).ok_or(INVALID)?))?;
    }
    source.visit(|path, mut rows| {
        rows.sort_unstable_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        let body = day_file(&rows).ok_or(INVALID)?;
        version.day(path, &body, rows.len()).ok_or(INVALID)?;
        stage.add(path, Some(body))
    })?;
    stage.finish()?;
    let checksum = version.encode().ok_or(INVALID)?;
    let marker = json!({"batchId":batch,"expectedHead":"","workspaceId":id,
                       "remoteKey":s.target.key,"checksum":checksum,"publishing":true});
    let stamp = source.step(json!({"op":"firstUpload","expected":source.version,
                                   "status":{"initialUpload":marker}}))?;
    if !stamp.is_string() {
        return Err(CHANGED.into());
    }
    let head = send::push(&s.git, "", &batch)?;
    let packed = json!({"kind":"timeflow-base-v1","id":id,"checksum":checksum,"originals":{}});
    let m = s.linked(source, packed, &head)?;
    if !source
        .step(json!({"op":"confirmFirst","expected":stamp,"meta":m}))?
        .is_string()
    {
        return Err("sync.publishUncertain".into());
    }
    Ok(receipt(&m, &s.target))
}

pub fn first(s: &Session<'_>, h: Header, args: &Args) -> Result<Option<Value>> {
    let inspection = s.git.call(json!({"op":"inspect"}))?;
    let init = match inspection["state"].as_str() {
        Some("empty-dir") => true,
        Some("empty-repo" | "empty-branch") => false,
        Some("foreign" | "not-git") => return Err("sync.foreignRepository".into()),
        Some("unsupported") => return Err("sync.unsupportedEndpoint".into()),
        Some("ours") => return super::download::download(s, h, &inspection, args),
        _ => return Err("sync.gitUnavailable".into()),
    };
    let approval = json!({"key":s.target.key,"visibility":"local"});
    let mut notes = vec![];
    if init || h.meta["approvedTarget"] != approval {
        let why = if s.target.hosted() {
            Action::Upload
        } else {
            Action::Init
        };
        notes.push(review::ask(s, args, why)?);
    }
    let mut result = s.owned(h, approval, |source| {
        if init
            && s.git
                .call(json!({"op":"initTarget","confirmedEmpty":true}))?["initialized"]
                != true
        {
            return Err("sync.branchStateChanged".into());
        }
        if s.git.fetch()?.is_some() {
            return Err("sync.branchStateChanged".into());
        }
        publish(s, source)
    })?;
    if !notes.is_empty() {
        result["reviewed"] = json!(notes);
    }
    Ok(Some(result))
}
