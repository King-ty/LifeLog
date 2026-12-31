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

/// Desktop-only folder picker for a local Git sync repository. Mobile/HarmonyOS
/// return sandboxed document URIs rather than filesystem paths, so they do not
/// expose this command.
#[cfg(desktop)]
#[tauri::command]
pub async fn pick_git_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("选择同步仓库文件夹")
            .blocking_pick_folder()
    })
    .await
    .map_err(|_| "git.unavailable".to_string())?;
    match picked {
        None => Ok(None),
        Some(folder) => folder
            .into_path()
            .map(|path| Some(path.to_string_lossy().into_owned()))
            .map_err(|_| "git.unsupported".to_string()),
    }
}
