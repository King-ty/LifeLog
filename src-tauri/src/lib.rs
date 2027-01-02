mod archives;
#[cfg(desktop)]
mod cli_link;
mod git_cache;
#[cfg(all(target_os = "ios", target_abi = "sim", debug_assertions))]
mod ios_smoke;
#[cfg(mobile)]
mod mobile;
#[cfg(desktop)]
mod notifications;
#[cfg(all(desktop, debug_assertions))]
mod smoke;
#[cfg(target_os = "android")]
mod widget_android;
#[cfg(desktop)]
mod widgets;

// Shared, Tauri-independent file store lives in its own crate (GUI and CLI).
pub(crate) use lifelog_store::{backups, storage};

use serde::{Deserialize, Serialize};
#[cfg(desktop)]
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
#[cfg(desktop)]
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use storage::{Snapshot, Store};
#[cfg(target_os = "macos")]
use tauri::menu::Submenu;
#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager,
};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
#[cfg(desktop)]
use tauri_plugin_opener::OpenerExt;

#[cfg(desktop)]
struct Lifecycle(AtomicBool);
#[cfg(desktop)]
struct CompactWindow(
    Mutex<
        Option<(
            tauri::PhysicalSize<u32>,
            tauri::PhysicalPosition<i32>,
            bool,
            bool,
        )>,
    >,
);
#[cfg(desktop)]
struct Vault {
    account: String,
    mutex: Mutex<()>,
}
#[cfg(desktop)]
struct TrayState {
    show: MenuItem<tauri::Wry>,
    compact: MenuItem<tauri::Wry>,
    manual: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
    start: MenuItem<tauri::Wry>,
    stop: MenuItem<tauri::Wry>,
    summary: MenuItem<tauri::Wry>,
    sync: MenuItem<tauri::Wry>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Credential {
    key: String,
    token: String,
    remembered: bool,
    generation: String,
}

#[cfg(desktop)]
fn credential_entry(vault: &Vault) -> Result<keyring::Entry, String> {
    keyring::Entry::new("app.timeflow.desktop.github", &vault.account)
        .map_err(|_| "无法打开系统钥匙串".to_string())
}

#[cfg(desktop)]
#[tauri::command]
async fn credential_read(vault: tauri::State<'_, Vault>) -> Result<Option<Credential>, String> {
    let _guard = vault.mutex.lock().map_err(|_| "钥匙串暂时不可用")?;
    match credential_entry(&vault)?.get_password() {
        Ok(raw) => serde_json::from_str(&raw)
            .map(Some)
            .map_err(|_| "钥匙串中的连接格式无法识别".into()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("无法读取系统钥匙串，请解锁钥匙串后重新打开 App".into()),
    }
}

#[cfg(desktop)]
#[tauri::command]
async fn credential_write(vault: tauri::State<'_, Vault>, value: Credential) -> Result<(), String> {
    let _guard = vault.mutex.lock().map_err(|_| "钥匙串暂时不可用")?;
    let entry = credential_entry(&vault)?;
    if !value.remembered || value.token.is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("无法清除系统钥匙串中的令牌，请解锁后重试".into()),
        }
    } else {
        if value.key.is_empty() || value.generation.is_empty() {
            return Err("令牌连接信息不完整".into());
        }
        let raw = serde_json::to_string(&value).map_err(|_| "无法保存令牌")?;
        entry
            .set_password(&raw)
            .map_err(|error| format!("无法写入系统钥匙串，令牌未保存（{error}）"))
    }
}

#[tauri::command]
async fn workspace_transfer(
    store: tauri::State<'_, Store>,
    step: serde_json::Value,
) -> Result<serde_json::Value, String> {
    store.transfer(step)
}
/// Share a single, side-effect-free command channel across WebViews. Only
/// the store commands below can perform I/O or commit a transaction.
#[tauri::command]
async fn core_command(data: String) -> Result<String, &'static str> {
    lifelog_core::rules::exchange(&data).ok_or("storage.journal")
}

#[tauri::command]
async fn workspace_manifest(store: tauri::State<'_, Store>) -> Result<Option<String>, String> {
    store.manifest()
}

#[tauri::command]
async fn workspace_read(store: tauri::State<'_, Store>) -> Result<Snapshot, String> {
    store.read()
}

#[tauri::command]
fn workspace_path(store: tauri::State<'_, Store>) -> String {
    store.data_path()
}
#[tauri::command]
async fn workspace_catalog(
    store: tauri::State<'_, Store>,
    rebuild: bool,
) -> Result<Option<storage::CatalogRead>, String> {
    store.catalog(rebuild)
}
#[tauri::command]
async fn workspace_index_page(
    store: tauri::State<'_, Store>,
    stamp: String,
    month: String,
    offset: usize,
) -> Result<Option<storage::IndexPage>, String> {
    store.index_page(&stamp, &month, offset)
}
#[tauri::command]
async fn workspace_index(
    store: tauri::State<'_, Store>,
    stamp: String,
    month: String,
    body: String,
) -> Result<bool, String> {
    store.cache_catalog(&stamp, &month, &body)
}
#[tauri::command]
async fn workspace_select(
    store: tauri::State<'_, Store>,
    stamp: String,
    selection: storage::FileSelection,
) -> Result<Option<Snapshot>, String> {
    store.select_entries(&stamp, &selection)
}
#[tauri::command]
async fn workspace_entry_sync(
    store: tauri::State<'_, Store>,
    step: serde_json::Value,
) -> Result<serde_json::Value, String> {
    store.entry_sync(step)
}
#[tauri::command]
async fn workspace_record(
    store: tauri::State<'_, Store>,
    patch: storage::EntryPatch,
) -> Result<Option<String>, String> {
    store.record(patch)
}

#[tauri::command]
async fn workspace_commit(
    store: tauri::State<'_, Store>,
    expected: String,
    files: BTreeMap<String, String>,
    meta: serde_json::Value,
    force_backup: Option<bool>,
    entry_index: Option<storage::ImportIndex>,
    upgrade: Option<bool>,
) -> Result<Option<Snapshot>, String> {
    store.commit_reviewed(
        &expected,
        files,
        meta,
        force_backup.unwrap_or(false),
        entry_index,
        upgrade.unwrap_or(false),
    )
}

#[tauri::command]
async fn backups_list(store: tauri::State<'_, Store>) -> Result<Vec<backups::BackupInfo>, String> {
    store.list_backups()
}
#[tauri::command]
async fn backups_read(store: tauri::State<'_, Store>, id: String) -> Result<String, String> {
    store.read_backup(&id)
}
#[tauri::command]
async fn backups_create(store: tauri::State<'_, Store>) -> Result<backups::BackupInfo, String> {
    store.create_backup()
}

#[tauri::command]
async fn sync_acquire(store: tauri::State<'_, Store>) -> Result<String, String> {
    store.acquire_sync()
}

#[tauri::command]
async fn sync_release(store: tauri::State<'_, Store>, token: String) -> Result<(), String> {
    store.release_sync(&token)
}

#[cfg(desktop)]
#[tauri::command]
async fn export_file(app: tauri::AppHandle, name: String, contents: String) -> Result<(), String> {
    let extension = if name.ends_with(".csv") {
        "csv"
    } else if name.ends_with(".txt") {
        "txt"
    } else {
        "json"
    };
    let path = app
        .dialog()
        .file()
        .set_title("导出 LifeLog 数据")
        .set_file_name(&name)
        .add_filter("LifeLog 数据", &[extension])
        .blocking_save_file()
        .ok_or("已取消导出，本机记录没有变化")?
        .into_path()
        .map_err(|_| "无法使用所选文件位置")?;
    std::fs::write(path, contents)
        .map_err(|_| "导出失败，请检查所选位置的写入权限和剩余空间".into())
}

#[cfg(desktop)]
#[tauri::command]
async fn send_reminder(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    #[cfg(any(target_os = "macos", windows))]
    {
        let _ = app;
        let result = notifications::perform(serde_json::json!({
            "operation": "send", "title": title, "body": body
        }))
        .await?;
        return match result.get("error").and_then(|v| v.as_str()) {
            Some(error) => Err(error.into()),
            None => Ok(()),
        };
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        // The plugin's desktop show() spawns and discards delivery errors. Await the
        // same backend directly so the reminder ledger can retry a rejected request.
        let identifier = app.config().identifier.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut notification = notify_rust::Notification::new();
            notification.summary(&title).body(&body);
            #[cfg(windows)]
            notification.app_id(&identifier);
            #[cfg(not(any(windows, target_os = "macos")))]
            let _ = identifier;
            notification.show().map(|_| ()).map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

#[cfg(desktop)]
#[tauri::command]
fn show_window(app: tauri::AppHandle) {
    show(&app);
}

#[cfg(desktop)]
#[tauri::command]
fn window_set_compact(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    match set_compact(&app, enabled) {
        Ok(()) => Ok(()),
        Err(_) => {
            if enabled {
                let _ = set_compact(&app, false);
            }
            Err("desktop.windowMode".into())
        }
    }
}

#[cfg(desktop)]
fn set_compact(app: &tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("Window unavailable")?;
    let mode = app.state::<CompactWindow>();
    let mut previous = mode.0.lock().map_err(|_| "Window busy")?;
    if enabled && previous.is_none() {
        let saved = (
            window.inner_size().map_err(|e| e.to_string())?,
            window.outer_position().map_err(|e| e.to_string())?,
            window.is_maximized().map_err(|e| e.to_string())?,
            window.is_fullscreen().map_err(|e| e.to_string())?,
        );
        *previous = Some(saved);
        window.set_fullscreen(false).map_err(|e| e.to_string())?;
        window.unmaximize().map_err(|e| e.to_string())?;
        window
            .set_min_size(Some(tauri::LogicalSize::new(360.0, 480.0)))
            .map_err(|e| e.to_string())?;
        window
            .set_size(tauri::LogicalSize::new(400.0, 600.0))
            .map_err(|e| e.to_string())?;
        window.set_always_on_top(true).map_err(|e| e.to_string())?;
    } else if !enabled {
        if let Some((size, position, maximized, fullscreen)) = *previous {
            window.set_always_on_top(false).map_err(|e| e.to_string())?;
            window
                .set_min_size(Some(tauri::LogicalSize::new(390.0, 600.0)))
                .map_err(|e| e.to_string())?;
            window.set_size(size).map_err(|e| e.to_string())?;
            window.set_position(position).map_err(|e| e.to_string())?;
            if maximized {
                window.maximize().map_err(|e| e.to_string())?;
            }
            if fullscreen {
                window.set_fullscreen(true).map_err(|e| e.to_string())?;
            }
            *previous = None;
        }
    }
    app.emit("desktop-compact", enabled)
        .map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    window.unminimize().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

#[cfg(desktop)]
#[tauri::command]
fn app_quit(app: tauri::AppHandle, lifecycle: tauri::State<'_, Lifecycle>) {
    lifecycle.0.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg(desktop)]
#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|_| "链接无效")?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err("只允许打开网页链接".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "无法打开系统浏览器".into())
}

#[cfg(desktop)]
#[tauri::command]
fn tray_update(
    app: tauri::AppHandle,
    tray: tauri::State<'_, TrayState>,
    running: bool,
    label: String,
    status: String,
) -> Result<(), String> {
    tray.start
        .set_enabled(!running)
        .map_err(|e| e.to_string())?;
    tray.stop.set_enabled(running).map_err(|e| e.to_string())?;
    tray.summary
        .set_text(label.chars().take(90).collect::<String>())
        .map_err(|e| e.to_string())?;
    tray.sync
        .set_text(status.chars().take(100).collect::<String>())
        .map_err(|e| e.to_string())?;
    if let Some(icon) = app.tray_by_id("timeflow") {
        let _ = icon.set_title(if running { Some("●") } else { None::<&str> });
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg(desktop)]
struct NativeLabels {
    show: String,
    compact: String,
    start: String,
    stop: String,
    manual: String,
    sync: String,
    quit: String,
    about: String,
    hide: String,
    hide_others: String,
    show_all: String,
    edit: String,
    undo: String,
    redo: String,
    cut: String,
    copy: String,
    paste: String,
    select_all: String,
    tooltip: String,
}

// Labels come from the bundled renderer catalogs; changing language does not
// recreate the window, modify workspace data, or restart any running timer.
#[cfg(desktop)]
#[tauri::command]
fn desktop_set_language(
    app: tauri::AppHandle,
    tray: tauri::State<'_, TrayState>,
    labels: NativeLabels,
) -> Result<(), String> {
    let l = labels;
    for (item, label) in [
        (&tray.show, &l.show),
        (&tray.compact, &l.compact),
        (&tray.start, &l.start),
        (&tray.stop, &l.stop),
        (&tray.manual, &l.manual),
        (&tray.quit, &l.quit),
    ] {
        item.set_text(label).map_err(|e| e.to_string())?;
    }
    // Preserve the current sync status when replacing its action prefix.
    let status = tray.sync.text().map_err(|e| e.to_string())?;
    let suffix = status
        .split_once(" · ")
        .map(|(_, s)| format!(" · {s}"))
        .unwrap_or_default();
    tray.sync
        .set_text(format!("{}{suffix}", l.sync))
        .map_err(|e| e.to_string())?;
    if let Some(icon) = app.tray_by_id("timeflow") {
        let _ = icon.set_tooltip(Some(&l.tooltip));
    }
    #[cfg(target_os = "macos")]
    let make_menu = || -> tauri::Result<()> {
        let app_menu = Submenu::with_items(
            &app,
            "LifeLog",
            true,
            &[
                &PredefinedMenuItem::about(&app, Some(&l.about), None)?,
                &PredefinedMenuItem::separator(&app)?,
                &PredefinedMenuItem::hide(&app, Some(&l.hide))?,
                &PredefinedMenuItem::hide_others(&app, Some(&l.hide_others))?,
                &PredefinedMenuItem::show_all(&app, Some(&l.show_all))?,
                &PredefinedMenuItem::separator(&app)?,
                &MenuItem::with_id(&app, "app-quit", &l.quit, true, Some("CmdOrCtrl+Q"))?,
            ],
        )?;
        let edit_menu = Submenu::with_items(
            &app,
            &l.edit,
            true,
            &[
                &PredefinedMenuItem::undo(&app, Some(&l.undo))?,
                &PredefinedMenuItem::redo(&app, Some(&l.redo))?,
                &PredefinedMenuItem::separator(&app)?,
                &PredefinedMenuItem::cut(&app, Some(&l.cut))?,
                &PredefinedMenuItem::copy(&app, Some(&l.copy))?,
                &PredefinedMenuItem::paste(&app, Some(&l.paste))?,
                &PredefinedMenuItem::select_all(&app, Some(&l.select_all))?,
            ],
        )?;
        app.set_menu(Menu::with_items(&app, &[&app_menu, &edit_menu])?)?;
        Ok(())
    };
    #[cfg(target_os = "macos")]
    return make_menu().map_err(|e| e.to_string());
    #[cfg(not(target_os = "macos"))]
    Ok(())
}

#[cfg(desktop)]
fn show(app: &tauri::AppHandle) {
    let _ = set_compact(app, false);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg(desktop)]
fn platform_recovery(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    #[cfg(target_os = "macos")]
    return builder.on_web_content_process_terminate(|view| {
        let _ = view.state::<Store>().reset_sync();
        let _ = view.reload();
    });
    #[cfg(not(target_os = "macos"))]
    builder
}

#[cfg(desktop)]
pub fn run() {
    let widget_wake = widgets::background_wake();
    let root = std::env::var_os("TIMEFLOW_DIR")
        .map(PathBuf::from)
        .or_else(|| widget_wake.as_ref().and_then(|w| w.workspace.clone()))
        .unwrap_or_else(|| {
            PathBuf::from(
                std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
                    .expect("Home directory unavailable"),
            )
            .join(".local/share/timeflow")
        });
    let root = if root.is_absolute() {
        root
    } else {
        std::env::current_dir()
            .expect("Working directory unavailable")
            .join(root)
    };
    let account = format!(
        "workspace-{:x}",
        Sha256::digest(root.to_string_lossy().as_bytes())
    );
    #[cfg(debug_assertions)]
    if smoke::enabled() {
        assert!(
            std::env::var_os("TIMEFLOW_DIR").is_some(),
            "Native smoke tests require an explicit isolated TIMEFLOW_DIR"
        );
        assert!(
            !root.join("manifest.json").exists(),
            "Native smoke tests require a new, empty workspace"
        );
    }
    #[cfg(debug_assertions)]
    let smoke_root = root.clone();
    let widget_path = root.join(".timeflow-local/widgets.json");
    let watcher_path = root.join(".timeflow-local/state.json");
    let mut context = tauri::generate_context!();
    // An interactive widget wakes the ordinary host without opening a window.
    // All edits still pass through its existing latest-state transaction.
    let background_widget = cfg!(target_os = "macos")
        && (widget_wake.is_some() || std::env::args().any(|a| a == "--widget-background"));
    if background_widget {
        for window in &mut context.config_mut().app.windows {
            window.visible = false;
        }
    }
    let launched_at = std::time::Instant::now();
    platform_recovery(tauri::Builder::default())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("local-navigation")
                .on_navigation(|_, url| {
                    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                        || (matches!(url.scheme(), "http" | "https")
                            && url.host_str() == Some("tauri.localhost"))
                        || (cfg!(debug_assertions)
                            && url.scheme() == "http"
                            && url.host_str() == Some("127.0.0.1")
                            && url.port() == Some(1420))
                })
                .build(),
        )
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if args.iter().any(|a| a == "--widget-background") {
                let _ = app.emit("desktop-widget-open", ());
            } else {
                show(app);
            }
            #[cfg(windows)]
            notifications::opened_from_arguments(app, &args);
            #[cfg(not(windows))]
            let _ = args;
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(Store::new(root.clone()))
        .manage(widgets::Widgets::new(widget_path, Some(root)))
        .manage(Vault {
            account,
            mutex: Mutex::new(()),
        })
        .manage(Lifecycle(AtomicBool::new(false)))
        .manage(CompactWindow(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            widgets::widget_operation,
            archives::archive_create,
            archives::archive_append,
            archives::archive_save,
            archives::archive_discard,
            git_cache::git_cache,
            git_cache::pick_git_folder,
            cli_link::cli_link_status,
            cli_link::cli_link_ensure,
            cli_link::cli_link_remove,
            workspace_transfer,
            core_command,
            workspace_manifest,
            workspace_read,
            workspace_commit,
            workspace_path,
            workspace_catalog,
            workspace_index,
            workspace_index_page,
            workspace_select,
            workspace_record,
            workspace_entry_sync,
            backups_list,
            backups_read,
            backups_create,
            sync_acquire,
            sync_release,
            credential_read,
            credential_write,
            export_file,
            send_reminder,
            notifications::reminder_system_status,
            notifications::reminder_system_reconcile,
            notifications::reminder_take_open_request,
            tray_update,
            desktop_set_language,
            open_external,
            show_window,
            window_set_compact,
            app_quit
        ])
        .on_page_load(|view, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                let _ = view.state::<Store>().reset_sync();
            }
            #[cfg(debug_assertions)]
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                smoke::loaded(view);
            }
        })
        .on_menu_event(|app, event| {
            // Use the same save guard for the macOS menu/shortcut and the tray.
            // A predefined native Quit item can terminate before the renderer
            // has had an opportunity to handle its unsaved draft.
            if event.id.as_ref() == "app-quit" {
                let _ = app.emit("desktop-action", "quit");
            }
        })
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            cli_link::ensure_on_launch(app.handle(), background_widget);

            notifications::setup(app.handle());
            #[cfg(debug_assertions)]
            smoke::setup(app.handle(), &smoke_root);
            let handle = app.handle();
            widgets::listen(handle);
            let show_item = MenuItem::with_id(handle, "show", "打开 LifeLog", true, None::<&str>)?;
            let compact_item =
                MenuItem::with_id(handle, "compact", "快捷记录小窗", true, None::<&str>)?;
            let summary =
                MenuItem::with_id(handle, "summary", "正在读取本机记录…", false, None::<&str>)?;
            let start = MenuItem::with_id(handle, "start", "开始计时", false, None::<&str>)?;
            let stop = MenuItem::with_id(handle, "stop", "结束计时", false, None::<&str>)?;
            let manual = MenuItem::with_id(handle, "quick-add", "补记时间…", true, None::<&str>)?;
            let sync = MenuItem::with_id(handle, "sync", "立即同步", true, None::<&str>)?;
            let quit = MenuItem::with_id(handle, "quit", "退出 LifeLog", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(handle)?;
            let menu = Menu::with_items(
                handle,
                &[
                    &show_item,
                    &compact_item,
                    &summary,
                    &separator,
                    &start,
                    &stop,
                    &manual,
                    &sync,
                    &separator,
                    &quit,
                ],
            )?;
            #[cfg(target_os = "macos")]
            let tray_icon = include_bytes!("../icons/tray.png").as_slice();
            #[cfg(not(target_os = "macos"))]
            let tray_icon = include_bytes!("../icons/32x32.png").as_slice();
            TrayIconBuilder::with_id("timeflow")
                .icon(tauri::image::Image::from_bytes(tray_icon)?)
                .icon_as_template(cfg!(target_os = "macos"))
                .tooltip("LifeLog · 时间记录与生活档案")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show(app),
                    "quick-add" => {
                        show(app);
                        let _ = app.emit("desktop-action", "quick-add");
                    }
                    "start" | "stop" | "sync" | "compact" | "quit" => {
                        let _ = app.emit("desktop-action", event.id.as_ref());
                    }
                    _ => {}
                })
                .build(app)?;
            app.manage(TrayState {
                show: show_item,
                compact: compact_item,
                manual,
                quit,
                start,
                stop,
                summary,
                sync,
            });
            #[cfg(target_os = "macos")]
            {
                let app_menu = Submenu::with_items(
                    handle,
                    "LifeLog",
                    true,
                    &[
                        &PredefinedMenuItem::about(handle, None, None)?,
                        &PredefinedMenuItem::separator(handle)?,
                        &PredefinedMenuItem::hide(handle, None)?,
                        &PredefinedMenuItem::hide_others(handle, None)?,
                        &PredefinedMenuItem::show_all(handle, None)?,
                        &PredefinedMenuItem::separator(handle)?,
                        &MenuItem::with_id(
                            handle,
                            "app-quit",
                            "退出 LifeLog",
                            true,
                            Some("CmdOrCtrl+Q"),
                        )?,
                    ],
                )?;
                let edit_menu = Submenu::with_items(
                    handle,
                    "编辑",
                    true,
                    &[
                        &PredefinedMenuItem::undo(handle, None)?,
                        &PredefinedMenuItem::redo(handle, None)?,
                        &PredefinedMenuItem::separator(handle)?,
                        &PredefinedMenuItem::cut(handle, None)?,
                        &PredefinedMenuItem::copy(handle, None)?,
                        &PredefinedMenuItem::paste(handle, None)?,
                        &PredefinedMenuItem::select_all(handle, None)?,
                    ],
                )?;
                app.set_menu(Menu::with_items(handle, &[&app_menu, &edit_menu])?)?;
            }
            let handle = handle.clone();
            std::thread::spawn(move || {
                let mut previous = None;
                let mut tick = 0;
                loop {
                    std::thread::sleep(Duration::from_secs(2));
                    if handle.state::<widgets::Widgets>().has_requests() {
                        let _ = handle.emit("desktop-widget-open", ());
                    }
                    let current = std::fs::metadata(&watcher_path)
                        .ok()
                        .and_then(|m| m.modified().ok().map(|t| (t, m.len())));
                    if current != previous {
                        previous = current;
                        let _ = handle.emit("desktop-data-changed", ());
                    }
                    tick += 1;
                    if tick % 15 == 0 {
                        let _ = handle.emit("desktop-wake", ());
                    }
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(context)
        .expect("LifeLog failed to launch")
        .run(move |app, event| match event {
            tauri::RunEvent::ExitRequested { api, .. } => {
                if !app.state::<Lifecycle>().0.load(Ordering::SeqCst) {
                    api.prevent_exit();
                    let _ = app.emit("desktop-action", "quit");
                }
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => {
                // LaunchServices reopens an app started without visible windows.
                // Keep a widget wake-up in the background; later Dock clicks still show it.
                if !background_widget || launched_at.elapsed().as_secs() >= 5 {
                    show(app);
                }
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Opened { urls } => widgets::opened(app, &urls),
            _ => {}
        });
}

#[cfg(mobile)]
#[tauri::mobile_entry_point]
pub fn run() {
    mobile::run();
}

#[cfg(test)]
mod core_command_tests {
    use super::core_command;
    use serde_json::json;

    #[test]
    fn webview_commands_reach_native_rules_without_opening_a_workspace() {
        tauri::async_runtime::block_on(async {
            let reply = core_command(json!({"op":"identify"}).to_string())
                .await
                .unwrap();
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(&reply).unwrap(),
                json!({"protocol":1,"target":"native"})
            );
            let reply =
                core_command(json!({"op":"publication","paths":101,"bytes":1}).to_string()).await;
            assert_eq!(reply, Ok("true".into()));
            assert_eq!(
                core_command("not-json".into()).await,
                Err("storage.journal")
            );
        });
    }
}
