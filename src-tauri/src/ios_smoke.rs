//! Opt-in smoke driver for a dedicated iOS Simulator. Never built for devices
//! or release, and never uses a host desktop workspace.
use std::path::Path;
use tauri::Listener;

pub fn phase() -> Option<String> {
    if std::env::var_os("SIMULATOR_UDID").is_none() {
        return None;
    }
    std::env::var("LIFELOG_IOS_SMOKE")
        .ok()
        .filter(|value| matches!(value.as_str(), "start" | "resume" | "verify"))
}

pub fn setup(app: &tauri::AppHandle, root: &Path) {
    if phase().is_none() {
        return;
    }
    let path = root.join(".timeflow-local/ios-smoke.json");
    app.listen("ios-smoke-report", move |event| {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(&path, event.payload());
    });
}

pub fn loaded(view: &tauri::Webview) {
    if let Some(phase) = phase() {
        let run_id = std::env::var("LIFELOG_IOS_SMOKE_RUN").unwrap_or_default();
        let _ = view.eval(&format!(
            "window.__lifelogIOSSmokePhase={};window.__lifelogIOSSmokeRun={};\n{}",
            serde_json::to_string(&phase).unwrap(),
            serde_json::to_string(&run_id).unwrap(),
            include_str!("../ios-smoke.js")
        ));
    }
}
