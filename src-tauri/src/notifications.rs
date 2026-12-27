use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
#[cfg(windows)]
#[path = "notifications_windows.rs"]
mod windows_backend;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledReminder {
    key: String,
    title: String,
    body: String,
    due: i64,
}

fn requests(prefix: &str, items: Vec<ScheduledReminder>) -> Result<Value, String> {
    if items.len() > 10000 {
        return Err("系统提醒队列过大".into());
    }
    let mut keys = std::collections::HashSet::new();
    let mut result = Vec::new();
    for item in items {
        if item.key.is_empty() || !keys.insert(item.key.clone()) || item.due <= 0 {
            return Err("系统提醒标识或时间无效".into());
        }
        let id = format!(
            "{prefix}{:x}",
            Sha256::digest(format!("{}:{}", item.key, item.due))
        );
        let mut value = serde_json::to_value(item).map_err(|e| e.to_string())?;
        value["id"] = json!(id);
        result.push(value);
    }
    Ok(json!(result))
}

#[cfg(target_os = "macos")]
extern "C" {
    fn tf_notifications_init(callback: extern "C" fn(i32));
    fn tf_notifications_perform(json: *const std::ffi::c_char) -> *mut std::ffi::c_char;
}

#[cfg(target_os = "macos")]
static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
static OPEN_REQUESTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(windows)]
pub fn opened_from_arguments(app: &tauri::AppHandle, args: &[String]) {
    use tauri::Emitter;
    if args
        .iter()
        .any(|arg| arg == "timeflow://reminders" || arg == "timeflow://reminders/")
    {
        OPEN_REQUESTED.store(true, std::sync::atomic::Ordering::SeqCst);
        crate::show(app);
        let _ = app.emit("desktop-open-reminders", ());
    }
}

#[tauri::command]
pub fn reminder_take_open_request() -> bool {
    OPEN_REQUESTED.swap(false, std::sync::atomic::Ordering::SeqCst)
}

#[cfg(target_os = "macos")]
extern "C" fn notification_event(event: i32) {
    use tauri::Emitter;
    if let Some(app) = APP.get() {
        if event == 1 {
            OPEN_REQUESTED.store(true, std::sync::atomic::Ordering::SeqCst);
            crate::show(app);
            let _ = app.emit("desktop-open-reminders", ());
        } else {
            let _ = app.emit("desktop-wake", ());
        }
    }
}

pub fn setup(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        windows_backend::register_app_identity();
        opened_from_arguments(app, &std::env::args().collect::<Vec<_>>());
    }
    #[cfg(target_os = "macos")]
    {
        let _ = APP.set(app.clone());
        unsafe { tf_notifications_init(notification_event) };
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    let _ = app;
}

pub async fn perform(input: Value) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(move || {
        static SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = SERIAL.lock().map_err(|_| "系统提醒队列不可用")?;
        let raw = std::ffi::CString::new(input.to_string()).map_err(|e| e.to_string())?;
        let pointer = unsafe { tf_notifications_perform(raw.as_ptr()) };
        if pointer.is_null() {
            return Err("系统提醒未返回结果".into());
        }
        let bytes = unsafe { std::ffi::CStr::from_ptr(pointer) }
            .to_bytes()
            .to_vec();
        unsafe { libc::free(pointer.cast()) };
        serde_json::from_slice(&bytes).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?;
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || windows_backend::perform(input))
        .await
        .map_err(|_| "系统提醒操作失败".to_string())?;
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = input;
        Ok(json!({ "supported": false }))
    }
}

#[tauri::command]
pub async fn reminder_system_status(authorize: bool) -> Result<Value, String> {
    perform(json!({ "operation": if authorize { "authorize" } else { "status" } })).await
}

#[tauri::command]
pub async fn reminder_system_reconcile(
    vault: tauri::State<'_, crate::Vault>,
    items: Vec<ScheduledReminder>,
    retain: Vec<ScheduledReminder>,
) -> Result<Value, String> {
    if items.len() > 60 {
        return Err("最多预排 60 条系统提醒".into());
    }
    // Scope cancellation to this data directory, including isolated QA roots.
    let prefix = format!("timeflow.{}.", vault.account);
    let items = requests(&prefix, items)?;
    let retain = requests(&prefix, retain)?;
    perform(json!({ "operation": "reconcile", "prefix": prefix, "items": items, "retain": retain }))
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn item(due: i64) -> ScheduledReminder {
        ScheduledReminder {
            key: "plan:123".into(),
            title: "计划".into(),
            body: "时间".into(),
            due,
        }
    }
    #[test]
    fn identities_are_stable_scoped_and_change_on_snooze() {
        let a = requests("qa.", vec![item(123)]).unwrap();
        assert_eq!(a, requests("qa.", vec![item(123)]).unwrap());
        assert_ne!(
            a[0]["id"],
            requests("real.", vec![item(123)]).unwrap()[0]["id"]
        );
        assert_ne!(
            a[0]["id"],
            requests("qa.", vec![item(456)]).unwrap()[0]["id"]
        );
    }
    #[test]
    fn invalid_or_unbounded_queue_is_rejected_before_native_calls() {
        assert!(requests("qa.", vec![item(1); 10001]).is_err());
        assert!(requests("qa.", vec![item(1), item(1)]).is_err());
        assert!(requests("qa.", vec![item(0)]).is_err());
    }
}
