use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use windows::{
    core::{w, HSTRING},
    Data::Xml::Dom::XmlDocument,
    Foundation::DateTime,
    Win32::{
        System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        UI::Shell::SetCurrentProcessExplicitAppUserModelID,
    },
    UI::Notifications::{
        NotificationSetting, ScheduledToastNotification, ToastNotification,
        ToastNotificationManager,
    },
};

const APP_USER_MODEL_ID: &str = "app.timeflow.desktop";

/// Unpackaged Win32 processes only get toast notifications for the shortcut's
/// AppUserModelID once the process claims the same ID.
pub fn register_app_identity() {
    let _ = unsafe { SetCurrentProcessExplicitAppUserModelID(w!("app.timeflow.desktop")) };
}

fn escape(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\r' | '\t'))
        .collect::<String>()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}
fn content(item: &Value) -> windows::core::Result<XmlDocument> {
    let xml = XmlDocument::new()?;
    xml.LoadXml(&HSTRING::from(format!(
        "<toast activationType=\"protocol\" launch=\"timeflow://reminders\"><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual></toast>",
        escape(item["title"].as_str().unwrap_or("LifeLog")), escape(item["body"].as_str().unwrap_or(""))
    )))?;
    Ok(xml)
}
fn short_id(value: &str) -> String {
    // Windows rejects a 16-character ScheduledToastNotification.Id with
    // 0x803E0120 ("developer ID size is too large"); 15 hex chars still give
    // 60 bits of SHA-256, far beyond the 60-reminder queue.
    format!("{:x}", Sha256::digest(value))[..15].into()
}

pub fn perform(input: Value) -> Result<Value, String> {
    static SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _lock = SERIAL.lock().map_err(|_| "系统提醒队列不可用")?;
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { RoUninitialize() }
        }
    }
    unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|_| "系统提醒初始化失败")?;
    let _apartment = Apartment;
    let result = (|| -> windows::core::Result<Value> {
        let application_id = HSTRING::from(APP_USER_MODEL_ID);
        let notifier = ToastNotificationManager::CreateToastNotifierWithId(&application_id)?;
        // Unpackaged apps have no notification-settings entry until Windows sees
        // their first toast, and Setting() reports ELEMENT_NOT_FOUND instead of a
        // default. Treat a missing entry as allowed and let Show/AddToSchedule be
        // the real gate, matching notify-rust and tauri-plugin-notification.
        let authorized = match notifier.Setting() {
            Ok(setting) => setting == NotificationSetting::Enabled,
            Err(_) => true,
        };
        match input["operation"].as_str().unwrap_or("") {
            "status" | "authorize" => return Ok(json!({"supported":true,"authorized":authorized})),
            "send" => {
                if !authorized {
                    return Ok(json!({"error":"系统通知权限未开启"}));
                }
                notifier.Show(&ToastNotification::CreateToastNotification(&content(
                    &input,
                )?)?)?;
                return Ok(json!({"supported":true,"authorized":true}));
            }
            "reconcile" => {}
            _ => return Ok(json!({"error":"系统提醒操作无效"})),
        }
        let group = short_id(input["prefix"].as_str().unwrap_or("timeflow"));
        let desired = input["items"].as_array().cloned().unwrap_or_default();
        let retained = input["retain"].as_array().cloned().unwrap_or_default();
        let wanted: HashSet<_> = desired
            .iter()
            .chain(retained.iter())
            .map(|x| short_id(x["id"].as_str().unwrap_or("")))
            .collect();
        let pending = notifier.GetScheduledToastNotifications()?;
        let mut existing = BTreeMap::new();
        for i in 0..pending.Size()? {
            let item = pending.GetAt(i)?;
            if item.Group()?.to_string() != group {
                continue;
            }
            let id = item.Id()?.to_string();
            if !authorized || !wanted.contains(&id) {
                notifier.RemoveFromSchedule(&item)?;
            } else {
                existing.insert(id, item);
            }
        }
        // Completed/deleted reminders should also leave Action Center. Both the
        // group and tag are scoped to this workspace, so another QA root and the
        // separate test notification remain untouched.
        let history = ToastNotificationManager::History()?;
        let delivered = history.GetHistoryWithId(&application_id)?;
        for i in 0..delivered.Size()? {
            let item = delivered.GetAt(i)?;
            if item.Group()?.to_string() != group {
                continue;
            }
            let tag = item.Tag()?;
            if !tag.is_empty() && (!authorized || !wanted.contains(&tag.to_string())) {
                history.RemoveGroupedTagWithId(&tag, &HSTRING::from(&group), &application_id)?;
            }
        }
        let now = chrono::Utc::now().timestamp_millis();
        let mut accepted = Vec::new();
        let mut failure = None;
        if authorized {
            for item in desired {
                let due = item["due"].as_i64().unwrap_or_default();
                if due <= now {
                    continue;
                }
                let id = short_id(item["id"].as_str().unwrap_or(""));
                let xml = content(&item)?;
                if let Some(old) = existing.get(&id) {
                    if old.Content()?.GetXml()? == xml.GetXml()? && old.Tag()?.to_string() == id {
                        accepted.push(item["key"].clone());
                        continue;
                    }
                    notifier.RemoveFromSchedule(old)?;
                }
                let Some(ticks) = due
                    .checked_add(11_644_473_600_000)
                    .and_then(|n| n.checked_mul(10_000))
                else {
                    continue;
                };
                let queued = (|| -> windows::core::Result<()> {
                    let scheduled = ScheduledToastNotification::CreateScheduledToastNotification(
                        &xml,
                        DateTime {
                            UniversalTime: ticks,
                        },
                    )?;
                    scheduled.SetId(&HSTRING::from(&id))?;
                    scheduled.SetTag(&HSTRING::from(&id))?;
                    scheduled.SetGroup(&HSTRING::from(&group))?;
                    notifier.AddToSchedule(&scheduled)
                })();
                match queued {
                    Ok(()) => accepted.push(item["key"].clone()),
                    Err(error) => {
                        failure = Some(format!(
                            "系统提醒排队失败（0x{:08X}），请重开 App 后重试；应用内提醒仍保留",
                            error.code().0
                        ));
                    }
                }
            }
        }
        let mut out = json!({"supported":true,"authorized":authorized,"accepted":accepted});
        if let Some(error) = failure {
            out["error"] = json!(error);
        }
        Ok(out)
    })();
    result.map_err(|error| {
        format!(
            "系统提醒操作失败（0x{:08X}），请检查 Windows 通知设置",
            error.code().0
        )
    })
}

#[cfg(test)]
mod tests {
    use super::short_id;

    #[test]
    fn scheduled_toast_ids_fit_the_windows_limit() {
        let id = short_id("timeflow.default.plan:123");
        assert_eq!(id.len(), 15);
        assert!(id.bytes().all(|b| b.is_ascii_hexdigit()));
    }
}
