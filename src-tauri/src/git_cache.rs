use serde_json::Value;
use tauri::Manager;

#[tauri::command]
pub async fn git_cache(app: tauri::AppHandle, operation: Value) -> Result<Value, String> {
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|_| "git.unavailable")?
        .join("lifelog-git");
    // TLS, pack parsing and object reads must not block the WebView.
    tauri::async_runtime::spawn_blocking(move || {
        lifelog_git_cache::execute(&root, operation, None).map_err(String::from)
    })
    .await
    .map_err(|_| "git.unavailable".to_string())?
}
