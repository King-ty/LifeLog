//! Portable local recovery snapshots. Keep policy in sync with lib/local-backup.ts.

use chrono::{SecondsFormat, Utc};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use uuid::Uuid;

pub const INTERVAL_MS: i64 = 15 * 60 * 1000;
pub const LIMIT: usize = 30;
pub const DAILY_DAYS: i64 = 14;
pub const WEEKLY_WEEKS: i64 = 8;
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub id: String,
    pub created_at: String,
    pub entries: usize,
    pub bytes: usize,
}

pub fn valid_id(id: &str) -> bool {
    if !id.is_ascii() || id.len() != 55 || !id.ends_with(".json") || id.as_bytes()[13] != b'-' {
        return false;
    }
    id.as_bytes()[..13].iter().all(u8::is_ascii_digit)
        && id[14..50]
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c) || c == b'-')
        && Uuid::parse_str(&id[14..50]).is_ok()
}

pub fn due(backups: &[BackupInfo], now: i64, force: bool) -> bool {
    let latest = backups
        .iter()
        .filter_map(|b| b.id[..13].parse::<i64>().ok())
        .max();
    force || latest.is_none_or(|time| now < time || now - time >= INTERVAL_MS)
}

fn backup_time(id: &str) -> Option<i64> {
    valid_id(id).then(|| id[..13].parse::<i64>().ok())?
}

/// Keep the newest LIMIT snapshots, plus the newest snapshot of each UTC day
/// for DAILY_DAYS and of each 7-day bucket for the next WEEKLY_WEEKS, relative
/// to the newest snapshot. Pure in the ID list so clock rollback stays safe.
pub fn expired_ids(backups: &[BackupInfo]) -> Vec<String> {
    let mut ids: Vec<_> = backups.iter().map(|b| b.id.clone()).collect();
    ids.sort_by(|a, b| b.cmp(a));
    if ids.len() <= LIMIT {
        return Vec::new();
    }
    let newest = ids.first().and_then(|id| backup_time(id));
    let weekly_days = DAILY_DAYS + WEEKLY_WEEKS * 7;
    let mut keep = std::collections::HashSet::new();
    let mut buckets = std::collections::HashSet::new();
    for (index, id) in ids.iter().enumerate() {
        if index < LIMIT {
            keep.insert(id.clone());
        }
        let (Some(newest), Some(time)) = (newest, backup_time(id)) else {
            continue;
        };
        let day = time.div_euclid(DAY_MS);
        let age = newest.div_euclid(DAY_MS) - day;
        let bucket = if age < DAILY_DAYS {
            Some(('d', day))
        } else if age < weekly_days {
            Some(('w', day.div_euclid(7)))
        } else {
            None
        };
        if let Some(bucket) = bucket {
            if buckets.insert(bucket) {
                keep.insert(id.clone());
            }
        }
    }
    ids.into_iter().filter(|id| !keep.contains(id)).collect()
}

pub fn next_timestamp(backups: &[BackupInfo], now: i64) -> i64 {
    let latest = backups
        .iter()
        .filter(|b| valid_id(&b.id))
        .filter_map(|b| b.id[..13].parse::<i64>().ok())
        .max()
        .unwrap_or(-1);
    now.max(latest + 1)
}

pub fn encode(
    files: &BTreeMap<String, String>,
    meta: &Value,
    timestamp: i64,
) -> Result<(BackupInfo, String), String> {
    let now =
        chrono::DateTime::<Utc>::from_timestamp_millis(timestamp).ok_or("本机备份创建时间无效")?;
    let created_at = now.to_rfc3339_opts(SecondsFormat::Millis, true);
    let id = format!("{:013}-{}.json", now.timestamp_millis(), Uuid::new_v4());
    let parse = |name: &str| -> Result<Value, String> {
        let raw = files
            .get(name)
            .ok_or_else(|| format!("备份缺少数据文件：{name}"))?;
        serde_json::from_str(raw).map_err(|e| format!("无法备份损坏的数据文件 {name}：{e}"))
    };
    let collection = |prefix: &str| -> Result<Vec<Value>, String> {
        files
            .keys()
            .filter(|name| name.starts_with(prefix))
            .map(|name| parse(name))
            .collect()
    };
    let workspace = json!({
        "manifest": parse("manifest.json")?,
        "preferences": parse("preferences.json")?,
        "entries": collection("entries/")?,
        "tasks": collection("tasks/")?,
        "notes": collection("notes/")?,
        "plans": collection("plans/")?,
        "planSeries": collection("plan-series/")?,
        "projects": collection("projects/")?,
        "projectBudgets": collection("project-budgets/")?,
        "habits": collection("habits/")?,
        "habitLogs": collection("habit-logs/")?,
        "templates": collection("templates/")?,
        "categories": collection("categories/")?,
        "tags": collection("tags/")?,
    });
    // Only portable repository identifiers and receipt evidence may travel.
    let identity = meta
        .pointer("/flight/remoteKey")
        .or_else(|| meta.get("linkedRemoteKey"))
        .and_then(Value::as_str)
        .filter(|key| {
            if let Some(digest) = key.strip_prefix("git-local:") {
                return digest.len() == 64 && digest.bytes().all(|c| c.is_ascii_hexdigit());
            }
            let Some((repo, branch)) = key
                .strip_prefix("github:")
                .or_else(|| key.strip_prefix("gitee:"))
                .and_then(|s| s.split_once(':'))
            else {
                return false;
            };
            repo.split_once('/')
                .is_some_and(|(a, b)| !a.is_empty() && !b.is_empty() && !b.contains('/'))
                && repo
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_/.".contains(&c))
                && !branch.is_empty()
                && !branch
                    .chars()
                    .any(|c| c.is_whitespace() || c.is_control() || c == ':')
        });
    let flight = meta.get("flight").filter(|f| f.is_object()).map(|f| {
        json!({
            "batchId": f["batchId"], "expectedHead": f["expectedHead"],
            "sent": f["sent"], "captured": f["captured"],
        })
    });
    let value = json!({
        "format": "timeflow-backup", "version": 1, "exportedAt": created_at,
        "workspace": workspace,
        "recovery": {
            "baseline": meta.get("baseline").unwrap_or(&Value::Null),
            "baselineHead": meta.get("baselineHead").unwrap_or(&Value::Null),
            "conflicts": meta.get("conflicts").unwrap_or(&json!([])),
            "flight": flight,
            "joinBackups": meta.get("joinBackups").unwrap_or(&json!([])),
            "linkedWorkspaceId": meta.get("linkedWorkspaceId").filter(|v| !v.is_null())
                .or_else(|| meta.pointer("/baseline/manifest/workspaceId")).unwrap_or(&Value::Null),
            "linkedRemoteKey": identity,
        }
    });
    let text = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    let info = inspect(&id, &text)?;
    Ok((info, text))
}

pub fn inspect(id: &str, text: &str) -> Result<BackupInfo, String> {
    if !valid_id(id) {
        return Err("备份 ID 无效".into());
    }
    let value: Value = serde_json::from_str(text).map_err(|_| format!("本机备份损坏：{id}"))?;
    if value["format"] != "timeflow-backup" || value["version"] != 1 {
        return Err(format!("本机备份格式不受支持：{id}"));
    }
    let entries = value
        .pointer("/workspace/entries")
        .and_then(Value::as_array)
        .ok_or_else(|| format!("本机备份缺少记录：{id}"))?;
    let created_at = value["exportedAt"].as_str().ok_or("本机备份缺少创建时间")?;
    let timestamp =
        chrono::DateTime::parse_from_rfc3339(created_at).map_err(|_| "本机备份创建时间无效")?;
    if id[..13].parse::<i64>().ok() != Some(timestamp.timestamp_millis()) {
        return Err("本机备份创建时间与 ID 不一致".into());
    }
    Ok(BackupInfo {
        id: id.to_owned(),
        created_at: created_at.to_owned(),
        entries: entries.len(),
        bytes: text.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(time: i64) -> BackupInfo {
        BackupInfo {
            id: format!("{time:013}-{}.json", Uuid::nil()),
            created_at: String::new(),
            entries: 0,
            bytes: 0,
        }
    }

    #[test]
    fn hourly_retention_and_clock_correction() {
        let now = 1_800_000_000_000;
        assert!(due(&[], now, false));
        assert!(!due(&[info(now)], now + INTERVAL_MS - 1, false));
        assert!(due(&[info(now)], now + INTERVAL_MS, false));
        assert!(due(&[info(now)], now - 1, false));
        assert!(due(&[info(now)], now, true));
        let backups: Vec<_> = (0..35).map(|i| info(now + i * INTERVAL_MS)).collect();
        assert_eq!(expired_ids(&backups).len(), 5);
        assert!(expired_ids(&backups).contains(&backups[0].id));
        assert_eq!(next_timestamp(&[], now), now);
        assert_eq!(next_timestamp(&[info(now)], now), now + 1);
        assert_eq!(next_timestamp(&[info(now)], now - INTERVAL_MS), now + 1);
        assert_eq!(
            next_timestamp(&[info(now)], now + INTERVAL_MS),
            now + INTERVAL_MS
        );
    }

    #[test]
    fn tiered_retention_keeps_daily_and_weekly_snapshots() {
        // Same vector as tests/local-backup.test.mjs.
        let mut now = 1_800_000_000_000_i64;
        let mut backups: Vec<_> = (0..35).map(|i| info(now + i * INTERVAL_MS)).collect();
        now += 34 * INTERVAL_MS;
        let day = DAY_MS;
        for offset in [
            2 * day,
            2 * day + 3_600_000,
            10 * day,
            10 * day + 3_600_000,
            25 * day,
            26 * day,
            45 * day,
            80 * day,
        ] {
            backups.push(info(now - offset));
        }
        let expired = expired_ids(&backups);
        assert_eq!(expired.len(), 9);
        for kept in [
            now,
            now - 2 * day,
            now - 10 * day,
            now - 25 * day,
            now - 45 * day,
        ] {
            assert!(!expired.contains(&info(kept).id), "should keep {kept}");
        }
        for dropped in [
            now - 2 * day - 3_600_000,
            now - 10 * day - 3_600_000,
            now - 26 * day,
            now - 80 * day,
        ] {
            assert!(
                expired.contains(&info(dropped).id),
                "should expire {dropped}"
            );
        }
    }

    #[test]
    fn ids_are_strict_basenames() {
        assert!(valid_id(&info(1_800_000_000_000).id));
        for id in [
            "../snapshot.json",
            "/snapshot.json",
            "snapshot.json",
            "1800000000000-00000000-0000-0000-0000-00000000000中.json",
        ] {
            assert!(!valid_id(id));
        }
    }

    #[test]
    fn portable_format_retains_recovery_and_excludes_private_metadata() {
        let files = BTreeMap::from([
            (
                "manifest.json".into(),
                json!({"workspaceId":"test"}).to_string(),
            ),
            (
                "preferences.json".into(),
                json!({"timezoneMode":"auto"}).to_string(),
            ),
            (
                "entries/2026/09/entry.json".into(),
                json!({"id":"entry","description":"记录"}).to_string(),
            ),
            (
                "tasks/repeat.json".into(),
                json!({"id":"repeat", "recurrence":{"frequency":"daily"}}).to_string(),
            ),
            (
                "notes/note.json".into(),
                json!({"id":"note", "text":"纯文字"}).to_string(),
            ),
            (
                "plans/plan.json".into(),
                json!({"id":"plan", "outcome":{"status":"completed"}}).to_string(),
            ),
            (
                "plan-series/series.json".into(),
                json!({"id":"series"}).to_string(),
            ),
            (
                "projects/thesis.json".into(),
                json!({"id":"thesis", "defaultWeeklyBudgetMinutes":480}).to_string(),
            ),
            (
                "project-budgets/thesis-week-2026-09-14.json".into(),
                json!({"id":"thesis-week-2026-09-14", "minutes":360}).to_string(),
            ),
        ]);
        let mut files = files;
        files.insert(
            "habits/reading.json".into(),
            json!({"id":"reading","name":"Read"}).to_string(),
        );
        files.insert(
            "habit-logs/check.json".into(),
            json!({"id":"check","habitId":"reading","amount":3}).to_string(),
        );
        files.insert(
            "templates/example-template.json".into(),
            json!({"id":"example-template","name":"Review"}).to_string(),
        );
        let meta = json!({"widgetSettings":{"shortcuts":{"boundTemplateId":"private-shortcut"}}, "token":"secret-marker", "remote":{"url":"private-remote"}, "deviceId":"private-device", "baselineHead":"commit", "conflicts":[], "flight":{"batchId":"flight","upload":{"secret":"secret-marker"}},"linkedRemoteKey":"git:private-remote", "joinBackups":[]});
        let (info, raw) = encode(&files, &meta, Utc::now().timestamp_millis()).unwrap();
        let value: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(info.entries, 1);
        assert_eq!(value["workspace"]["habits"][0]["name"], "Read");
        assert_eq!(value["workspace"]["habitLogs"][0]["amount"], 3);
        assert_eq!(value["workspace"]["templates"][0]["name"], "Review");
        assert!(!raw.contains("private-shortcut"));
        assert_eq!(value["recovery"]["baselineHead"], "commit");
        assert_eq!(value["recovery"]["flight"]["batchId"], "flight");
        assert_eq!(value["workspace"]["entries"][0]["description"], "记录");
        assert_eq!(
            value["workspace"]["tasks"][0]["recurrence"]["frequency"],
            "daily"
        );
        assert_eq!(value["workspace"]["notes"][0]["text"], "纯文字");
        assert_eq!(
            value["workspace"]["plans"][0]["outcome"]["status"],
            "completed"
        );
        assert_eq!(value["workspace"]["planSeries"][0]["id"], "series");
        assert_eq!(
            value["workspace"]["projects"][0]["defaultWeeklyBudgetMinutes"],
            480
        );
        assert_eq!(value["workspace"]["projectBudgets"][0]["minutes"], 360);
        assert!(!raw.contains("secret-marker"));
        assert!(!raw.contains("private-remote"));
        assert!(!raw.contains("private-device"));
        // A system clock near the epoch still generates a valid padded ID.
        let (epoch, _) = encode(&files, &meta, 0).unwrap();
        assert!(epoch.id.starts_with("0000000000000-"));
    }
}
