//! Opt-in native WebView smoke driver. Excluded from release builds.
use std::path::PathBuf;
use tauri::{Emitter, Listener, Manager};

pub fn enabled() -> bool {
    std::env::var("TIMEFLOW_DESKTOP_SMOKE").as_deref() == Ok("1")
}

pub fn setup(app: &tauri::AppHandle, root: &std::path::Path) {
    if !enabled() {
        return;
    }
    let path: PathBuf = root.join(".timeflow-local/desktop-smoke.json");
    app.listen("desktop-smoke-report", move |event| {
        let _ = std::fs::write(&path, event.payload());
    });
    let handle = app.clone();
    app.listen("desktop-smoke-control", move |event| {
        if let Ok(action) = serde_json::from_str::<String>(event.payload()) {
            if action == "hide" {
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.hide();
                }
            } else {
                let _ = handle.emit("desktop-action", action);
            }
        }
    });
}

pub fn loaded(view: &tauri::Webview) {
    if enabled() {
        let _ = view.eval(include_str!("../desktop-smoke.js"));
    }
}
