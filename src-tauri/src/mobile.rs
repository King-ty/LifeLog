use crate::{storage::Store, Credential};
use serde_json::{json, Value};
use tauri::{Emitter, Manager};
use tauri_plugin_timeflow_mobile::TimeflowMobileExt;

pub(crate) async fn perform(
    app: tauri::AppHandle,
    operation: &str,
    payload: Value,
) -> Result<Value, String> {
    let request = json!({ "operation": operation, "payload": payload.to_string() });
    tauri::async_runtime::spawn_blocking(move || {
        app.timeflow_mobile().perform(request).map_err(|error| {
            use tauri::plugin::mobile::PluginInvokeError;
            use tauri_plugin_timeflow_mobile::Error;
            if let Error::PluginInvoke(PluginInvokeError::InvokeRejected(response)) = error {
                match response.code.as_deref().or(response.message.as_deref()) {
                    Some("file.cancelled") => return "file.cancelled".to_string(),
                    Some("mobile.credential") => return "mobile.credential".to_string(),
                    Some("notification.unavailable") => {
                        return "notification.unavailable".to_string()
                    }
                    _ => {}
                }
            }
            "mobile.operation".to_string()
        })
    })
    .await
    .map_err(|_| "mobile.operation".to_string())?
}

#[tauri::command]
async fn credential_read(app: tauri::AppHandle) -> Result<Option<Credential>, String> {
    let result = perform(app, "credentialRead", json!({})).await?;
    serde_json::from_value(result.get("value").cloned().unwrap_or(Value::Null))
        .map_err(|_| "手机安全存储凭据格式无效".into())
}
#[tauri::command]
async fn credential_write(app: tauri::AppHandle, value: Credential) -> Result<(), String> {
    if value.remembered
        && !value.token.is_empty()
        && (value.key.is_empty() || value.generation.is_empty())
    {
        return Err("令牌连接信息不完整".into());
    }
    perform(app, "credentialWrite", json!({ "value": value }))
        .await
        .map(|_| ())
}
#[tauri::command]
async fn export_file(app: tauri::AppHandle, name: String, contents: String) -> Result<(), String> {
    if name.trim().is_empty()
        || matches!(name.as_str(), "." | "..")
        || name.contains(['/', '\\'])
        || name.chars().any(char::is_control)
        || name.len() > 180
    {
        return Err("导出文件名无效".into());
    }
    perform(
        app,
        "exportFile",
        json!({ "name": name, "contents": contents }),
    )
    .await
    .map(|_| ())
}
#[tauri::command]
async fn import_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let result = perform(app, "importFile", json!({})).await?;
    Ok(result
        .get("value")
        .and_then(Value::as_str)
        .map(String::from))
}
#[tauri::command]
async fn mobile_operation(
    app: tauri::AppHandle,
    operation: String,
    payload: Option<Value>,
) -> Result<Value, String> {
    if ![
        "status",
        "authorize",
        "send",
        "reconcile",
        "reminderMode",
        "reminderEnhanced",
        "reminderActions",
        "reminderActionsAck",
        "reminderDiagnostics",
        "notificationSettings",
        "takeOpen",
        "background",
        "network",
        "widgetOpen",
        "widgetPublish",
        "widgetPeek",
        "widgetAck",
        "widgetPin",
    ]
    .contains(&operation.as_str())
    {
        return Err("不支持的手机操作".into());
    }
    perform(app, &operation, payload.unwrap_or(json!({}))).await
}
#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let parsed = tauri::Url::parse(&url).map_err(|_| "链接无效")?;
    if parsed.scheme() != "https" {
        return Err("只允许打开安全网页链接".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "无法打开系统浏览器".into())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_timeflow_mobile::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("local-navigation")
                .on_navigation(|_, url| {
                    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                        || (matches!(url.scheme(), "http" | "https")
                            && url.host_str() == Some("tauri.localhost"))
                        || (cfg!(debug_assertions)
                            && url.scheme() == "http"
                            && url.port() == Some(1420))
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            crate::archives::archive_create,
            crate::archives::archive_append,
            crate::archives::archive_save,
            crate::archives::archive_discard,
            crate::git_cache::git_cache,
            crate::archives::archive_choose,
            crate::archives::archive_read,
            crate::workspace_transfer,
            crate::core_command,
            crate::workspace_manifest,
            crate::workspace_read,
            crate::workspace_commit,
            crate::workspace_path,
            crate::workspace_catalog,
            crate::workspace_index,
            crate::workspace_index_page,
            crate::workspace_select,
            crate::workspace_record,
            crate::workspace_entry_sync,
            crate::backups_list,
            crate::backups_read,
            crate::backups_create,
            crate::sync_acquire,
            crate::sync_release,
            credential_read,
            credential_write,
            export_file,
            import_file,
            mobile_operation,
            open_external
        ])
        .setup(|app| {
            let root = app.path().app_data_dir()?.join("workspace");
            #[cfg(target_os = "ios")]
            let root = {
                unsafe extern "C" {
                    fn lifelog_ios_workspace_root(
                        old: *const std::os::raw::c_char,
                    ) -> *mut std::os::raw::c_char;
                }
                let old = std::ffi::CString::new(root.to_string_lossy().as_bytes())?;
                let path = unsafe { lifelog_ios_workspace_root(old.as_ptr()) };
                if path.is_null() {
                    return Err(
                        "LifeLog App Group storage unavailable; existing data was not replaced"
                            .into(),
                    );
                }
                let shared = unsafe { std::ffi::CStr::from_ptr(path) }
                    .to_string_lossy()
                    .into_owned();
                unsafe { libc::free(path.cast()) };
                std::path::PathBuf::from(shared)
            };
            #[cfg(all(target_os = "ios", target_abi = "sim", debug_assertions))]
            crate::ios_smoke::setup(app.handle(), &root);
            app.manage(Store::new(root));
            Ok(())
        })
        .on_page_load(|view, payload| {
            #[cfg(all(target_os = "ios", target_abi = "sim", debug_assertions))]
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                crate::ios_smoke::loaded(view);
            }
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                if let Some(store) = view.try_state::<Store>() {
                    let _ = store.reset_sync();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("LifeLog failed to launch")
        .run(|app, event| {
            #[cfg(target_os = "ios")]
            if let tauri::RunEvent::Opened { urls } = &event {
                for url in urls {
                    let handle = app.clone();
                    let url = url.to_string();
                    tauri::async_runtime::spawn(async move {
                        let _ = perform(handle, "widgetOpen", serde_json::json!({"url":url})).await;
                    });
                }
            }
            if matches!(event, tauri::RunEvent::Resumed) {
                let _ = app.emit("mobile-resume", ());
            }
        });
}
