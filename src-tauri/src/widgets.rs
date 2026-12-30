//! Native display cache + durable request queue. Widgets never open the workspace or vault.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};
use tauri::{Emitter, Manager};

#[derive(Default, Serialize, Deserialize)]
struct Cache {
    view: Option<Value>,
    token: String,
    pending: Vec<Value>,
    #[serde(default)]
    workspace_token: String,
    #[serde(default)]
    timer_tokens: Vec<String>,
}
#[derive(Deserialize)]
struct Configuration {
    path: PathBuf,
    scheme: String,
}
pub struct Widgets {
    path: PathBuf,
    workspace: Option<PathBuf>,
    lock: Mutex<()>,
    published: Mutex<Option<Value>>,
    failed: AtomicBool,
    config: Option<Configuration>,
}
impl Widgets {
    pub fn new(path: PathBuf, workspace: Option<PathBuf>) -> Self {
        Self {
            path,
            workspace,
            lock: Mutex::new(()),
            published: Mutex::new(None),
            failed: AtomicBool::new(false),
            config: configuration(),
        }
    }
    fn read(&self) -> Result<Cache, String> {
        match fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "widget.cache".into()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Cache::default()),
            Err(_) => Err("widget.cache".into()),
        }
    }
    fn save(&self, cache: &Cache) -> Result<(), String> {
        atomic(
            &self.path,
            &serde_json::to_vec(cache).map_err(|_| "widget.cache")?,
        )
    }
    fn publish(&self, view: Value) -> Result<(), String> {
        let Some(config) = &self.config else {
            return Ok(());
        }; // Ordinary unsigned builds remain fully usable.
        if view["workspaceId"].as_str().is_none()
            || serde_json::to_vec(&view).map_err(|_| "widget.cache")?.len() > 60000
        {
            return Err("widget.cache".into());
        }
        let _guard = self.lock.lock().map_err(|_| "widget.cache")?;
        let mut published = self.published.lock().map_err(|_| "widget.cache")?;
        let mut visible = view.clone();
        if let Some(stats) = visible.get_mut("statistics").and_then(Value::as_object_mut) {
            stats.remove("asOf"); // Publication timestamp is not displayed by macOS cards.
        }
        let mut cache = self.read()?;
        // A delayed publication from another window must not bring back a
        // title removed by a more recent privacy setting.
        if cache.view.as_ref().is_some_and(|old| {
            old["workspaceId"] == view["workspaceId"]
                && old["revision"].as_u64() > view["revision"].as_u64()
        }) {
            return Ok(());
        }
        if published.as_ref() == Some(&visible) && cache.view.is_some() {
            return Ok(());
        }
        if cache.workspace_token.is_empty()
            || cache
                .view
                .as_ref()
                .is_none_or(|old| old["workspaceId"] != view["workspaceId"])
        {
            cache.workspace_token = uuid::Uuid::new_v4().to_string();
        }
        // Tokens follow immutable commands even when pins reorder the list.
        // A changed start instant, template binding or workspace revokes it.
        let prior = cache
            .view
            .as_ref()
            .filter(|old| old["workspaceId"] == view["workspaceId"]);
        let commands = view["timers"]["commands"].as_array();
        if let Some(rows) = commands {
            if rows.is_empty()
                || rows.len() > 5
                || rows.iter().any(|r| {
                    r["workspaceId"] != view["workspaceId"]
                        || !matches!(r["kind"].as_str(), Some("start" | "stop"))
                })
            {
                return Err("widget.cache".into());
            }
            let old = prior.and_then(|old| old["timers"]["commands"].as_array());
            cache.timer_tokens = rows
                .iter()
                .map(|row| {
                    old.and_then(|rows| rows.iter().position(|r| r == row))
                        .and_then(|i| cache.timer_tokens.get(i).cloned())
                        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string())
                })
                .collect();
            cache.token = cache.timer_tokens[0].clone();
        } else {
            if cache.token.is_empty()
                || !cache.timer_tokens.is_empty()
                || !prior.is_some_and(|old| {
                    old["entryId"] == view["entryId"] && old["startedAt"] == view["startedAt"]
                })
            {
                cache.token = uuid::Uuid::new_v4().to_string();
            }
            cache.timer_tokens.clear();
        }
        cache.view = Some(view);
        self.save(&cache)?; // Persist target before publishing a button that can invoke it.
        atomic(
            &config.path.join("lifelog-widget-snapshot.json"),
            &serde_json::to_vec(
                &json!({"view":cache.view,"token":cache.token,"timerTokens":cache.timer_tokens,"workspaceToken":cache.workspace_token,"scheme":config.scheme}),
            )
            .map_err(|_| "widget.cache")?,
        )?;
        // A background wake-up launched by LaunchServices starts with a clean
        // environment, so publish the active workspace for it to reopen.
        if let Some(workspace) = &self.workspace {
            atomic(
                &config.path.join("lifelog-widget-workspace.json"),
                &serde_json::to_vec(&json!({"directory":workspace})).map_err(|_| "widget.cache")?,
            )?;
        }
        // Call WidgetKit with the containing app's identity, after publication.
        #[cfg(all(target_os = "macos", not(test)))]
        unsafe {
            unsafe extern "C" {
                fn tf_widgets_reload() -> bool;
            }
            if !tf_widgets_reload() {
                return Err("widget.cache".into());
            }
        }
        *published = Some(visible);
        Ok(())
    }
    fn accept(&self, url: &tauri::Url, now: &str, zone: &str) -> Result<bool, String> {
        let Some(config) = &self.config else {
            return Ok(false);
        };
        if url.scheme() != config.scheme
            || url.host_str() != Some("widget")
            || url.port().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
        {
            return Ok(false);
        }
        let _guard = self.lock.lock().map_err(|_| "widget.cache")?;
        let mut cache = self.read()?;
        let kind = url.path().trim_start_matches('/');
        let request = if kind == "toggle" {
            let mut pairs = url.query_pairs();
            let Some((name, token)) = pairs.next() else {
                return Ok(false);
            };
            if name != "token" || token.is_empty() || pairs.next().is_some() {
                return Ok(false);
            }
            let Some(view) = &cache.view else {
                return Ok(false);
            };
            let mut target = if let Some(slot) =
                cache.timer_tokens.iter().position(|key| *key == token)
            {
                let item = &view["timers"]["commands"][slot];
                if item["workspaceId"] != view["workspaceId"]
                    || !matches!(item["kind"].as_str(), Some("start" | "stop"))
                {
                    return Ok(false);
                }
                item.clone()
            } else if cache.timer_tokens.is_empty() && cache.token == token {
                json!({"workspaceId":view["workspaceId"],"entryId":view["entryId"],"expectedStart":view["startedAt"],"kind":if view["entryId"].is_null(){"start"}else{"stop"}})
            } else {
                return Ok(false);
            };
            target["id"] = json!(token);
            target["at"] = json!(now);
            target["timeZone"] = json!(zone);
            target
        } else {
            if ![
                "quick",
                "timers",
                "note",
                "notes",
                "statistics",
                "manual",
                "calendar",
                "new-plan",
                "new-task",
                "habits",
            ]
            .contains(&kind)
            {
                return Ok(false);
            }
            json!({"id":uuid::Uuid::new_v4().to_string(),"kind":kind,"at":now,"timeZone":zone})
        };
        if cache.pending.iter().any(|r| r["id"] == request["id"]) || cache.pending.len() >= 8 {
            return Ok(true);
        }
        cache.pending.push(request);
        self.save(&cache)?;
        Ok(true)
    }
    /// A bounded inbox in the signed App Group. The extension cannot read the
    /// workspace, and the host never trusts a projected progress total.
    fn import_requests(&self) -> Result<(), String> {
        let Some(config) = &self.config else {
            return Ok(());
        };
        let directory = config.path.join("habit-requests");
        let paths = match fs::read_dir(&directory) {
            Ok(paths) => paths,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err("widget.cache".into()),
        };
        let _guard = self.lock.lock().map_err(|_| "widget.cache")?;
        let mut cache = self.read()?;
        let mut files: Vec<_> = paths
            .filter_map(Result::ok)
            .map(|p| p.path())
            .filter(|p| p.extension().is_some_and(|x| x == "json"))
            .take(32)
            .collect();
        files.sort_by_key(|p| fs::symlink_metadata(p).ok().and_then(|m| m.modified().ok()));
        for path in files {
            let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if uuid::Uuid::parse_str(id).is_err() {
                continue;
            }
            let metadata = fs::symlink_metadata(&path).map_err(|_| "widget.cache")?;
            if !metadata.is_file() || metadata.len() > 8192 {
                self.respond(id, Some("小组件操作无效"))?;
                fs::remove_file(path).map_err(|_| "widget.cache")?;
                continue;
            }
            let mut request: Value =
                serde_json::from_slice(&fs::read(&path).map_err(|_| "widget.cache")?)
                    .unwrap_or(Value::Null);
            let allowed = [
                "habit-check",
                "habit-increment",
                "habit-start",
                "habit-stop",
                "habit-undo",
            ];
            let valid = request["id"] == id
                && request["token"] == cache.workspace_token
                && !cache.workspace_token.is_empty()
                && cache
                    .view
                    .as_ref()
                    .is_some_and(|view| view["workspaceId"] == request["workspaceId"])
                && request["kind"]
                    .as_str()
                    .is_some_and(|k| allowed.contains(&k));
            if !valid {
                self.respond(id, Some("工作区已变化，请重新打开快捷记录"))?;
            } else if !cache.pending.iter().any(|r| r["id"] == id) {
                if cache.pending.len() >= 8 {
                    break;
                }
                if let Some(object) = request.as_object_mut() {
                    object.remove("token");
                }
                cache.pending.push(request);
                self.save(&cache)?;
            }
            fs::remove_file(path).map_err(|_| "widget.cache")?;
        }
        Ok(())
    }
    fn respond(&self, id: &str, error: Option<&str>) -> Result<(), String> {
        if uuid::Uuid::parse_str(id).is_err() {
            return Err("widget.cache".into());
        }
        let Some(config) = &self.config else {
            return Ok(());
        };
        let directory = config.path.join("habit-results");
        atomic(
            &directory.join(format!("{id}.json")),
            &serde_json::to_vec(&json!({"ok":error.is_none(),"error":error}))
                .map_err(|_| "widget.cache")?,
        )?;
        if let Ok(files) = fs::read_dir(directory) {
            for file in files.flatten() {
                if file
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|age| age.as_secs() > 172800)
                {
                    let _ = fs::remove_file(file.path());
                }
            }
        }
        Ok(())
    }
    pub fn has_requests(&self) -> bool {
        if self.config.is_none() {
            return false;
        }
        // Requests already imported into the durable local queue also need a
        // wake-up after an app restart or a temporarily busy transaction.
        self.read().is_ok_and(|c| {
            c.pending
                .iter()
                .any(|r| r["kind"].as_str().is_some_and(|k| k.starts_with("habit-")))
        }) || self
            .config
            .as_ref()
            .and_then(|c| fs::read_dir(c.path.join("habit-requests")).ok())
            .is_some_and(|files| {
                files.flatten().any(|f| {
                    f.path().extension().is_some_and(|e| e == "json")
                        && f.path()
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
                })
            })
    }
}
pub struct BackgroundWake {
    pub workspace: Option<PathBuf>,
}
/// A sandboxed macOS extension cannot pass launch arguments or environment
/// variables through LaunchServices. It writes its request into the App Group
/// inbox before waking the host, so a just-written request identifies a
/// background wake-up together with the workspace that must service it.
#[cfg(target_os = "macos")]
pub fn background_wake() -> Option<BackgroundWake> {
    let config = configuration()?;
    let fresh = fs::read_dir(config.path.join("habit-requests"))
        .ok()?
        .flatten()
        .any(|file| {
            file.path().extension().is_some_and(|e| e == "json")
                && file
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|age| age.as_secs() < 20)
        });
    if !fresh {
        return None;
    }
    let workspace = fs::read(config.path.join("lifelog-widget-workspace.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .and_then(|v| v["directory"].as_str().map(PathBuf::from))
        .filter(|p| p.is_absolute() && p.is_dir());
    Some(BackgroundWake { workspace })
}
#[cfg(not(target_os = "macos"))]
pub fn background_wake() -> Option<BackgroundWake> {
    None
}
fn atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let parent = path.parent().ok_or("widget.cache")?;
    fs::create_dir_all(parent).map_err(|_| "widget.cache")?;
    let temporary = parent.join(format!(".widget-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> std::io::Result<()> {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&temporary, path)?;
        #[cfg(unix)]
        fs::File::open(parent)?.sync_all()?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result.map_err(|_| "widget.cache".into())
}
#[cfg(target_os = "macos")]
fn configuration() -> Option<Configuration> {
    unsafe extern "C" {
        fn tf_widgets_configuration() -> *mut std::ffi::c_char;
        fn tf_widgets_free(p: *mut std::ffi::c_char);
    }
    unsafe {
        let p = tf_widgets_configuration();
        if p.is_null() {
            return None;
        }
        let result = serde_json::from_slice(std::ffi::CStr::from_ptr(p).to_bytes()).ok();
        tf_widgets_free(p);
        result
    }
}
#[cfg(not(target_os = "macos"))]
fn configuration() -> Option<Configuration> {
    None
}
fn zone() -> String {
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            fn tf_widgets_timezone() -> *mut std::ffi::c_char;
            fn tf_widgets_free(p: *mut std::ffi::c_char);
        }
        unsafe {
            let p = tf_widgets_timezone();
            if !p.is_null() {
                let z = std::ffi::CStr::from_ptr(p).to_string_lossy().into_owned();
                tf_widgets_free(p);
                return z;
            }
        }
    }
    "UTC".into()
}
pub fn opened(app: &tauri::AppHandle, urls: &[tauri::Url]) {
    let state = app.state::<Widgets>();
    for url in urls {
        match state.accept(url, &chrono::Utc::now().to_rfc3339(), &zone()) {
            Ok(true) => {
                super::show(app);
                let _ = app.emit("desktop-widget-open", ());
            }
            Err(_) => {
                state.failed.store(true, Ordering::Release);
                super::show(app);
                let _ = app.emit("desktop-widget-open", ());
            }
            _ => {}
        }
    }
}
pub fn listen(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
        extern "C" fn wake() {
            if let Some(app) = APP.get() {
                if app.state::<Widgets>().has_requests() {
                    let _ = app.emit("desktop-widget-open", ());
                }
            }
        }
        if app.state::<Widgets>().config.is_some() && APP.set(app.clone()).is_ok() {
            unsafe extern "C" {
                fn tf_widgets_listen(wake: extern "C" fn());
            }
            unsafe {
                tf_widgets_listen(wake);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}
#[tauri::command]
pub async fn widget_operation(
    state: tauri::State<'_, Widgets>,
    operation: String,
    payload: Value,
) -> Result<Value, String> {
    match operation.as_str() {
        "widgetPublish" => {
            state.publish(payload["view"].clone())?;
            Ok(Value::Null)
        }
        "widgetPin" => {
            if state.config.is_some() {
                Ok(json!({"value":false}))
            } else {
                Err("widget.unavailable".into())
            }
        }
        "widgetPeek" => {
            if state.failed.swap(false, Ordering::AcqRel) {
                return Err("widget.cache".into());
            }
            state.import_requests()?;
            let _guard = state.lock.lock().map_err(|_| "widget.cache")?;
            Ok(json!({"value":state.read()?.pending.first()}))
        }
        "widgetAck" => {
            let id = payload["id"].as_str().ok_or("widget.cache")?;
            let _guard = state.lock.lock().map_err(|_| "widget.cache")?;
            let mut cache = state.read()?;
            if cache.pending.iter().any(|r| {
                r["id"] == id && r["kind"].as_str().is_some_and(|k| k.starts_with("habit-"))
            }) {
                state.respond(id, payload["error"].as_str())?;
            }
            cache.pending.retain(|r| r["id"].as_str() != Some(id));
            state.save(&cache)?;
            Ok(Value::Null)
        }
        _ => Err("widget.cache".into()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn fixture(dir: &Path) -> Widgets {
        Widgets {
            path: dir.join("local/cache.json"),
            workspace: Some(dir.join("workspace")),
            lock: Mutex::new(()),
            published: Mutex::new(None),
            failed: AtomicBool::new(false),
            config: Some(Configuration {
                path: dir.join("group"),
                scheme: "lifelog-qa".into(),
            }),
        }
    }
    #[test]
    fn publication_records_the_workspace_for_sandboxed_background_wake() {
        let d = tempfile::tempdir().unwrap();
        let s = fixture(d.path());
        s.publish(json!({"workspaceId":"qa","entryId":null}))
            .unwrap();
        let recorded: Value = serde_json::from_slice(
            &fs::read(d.path().join("group/lifelog-widget-workspace.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(recorded["directory"], json!(d.path().join("workspace")));
    }
    #[test]
    fn duplicate_publications_do_not_rewrite_but_failed_publication_retries() {
        let d = tempfile::tempdir().unwrap();
        let s = fixture(d.path());
        let view = json!({"workspaceId":"qa","entryId":null,"statistics":{"asOf":"first","totalText":"1:00"}});
        fs::write(d.path().join("group"), "blocked").unwrap();
        assert!(s.publish(view.clone()).is_err());
        assert!(s.published.lock().unwrap().is_none());
        fs::remove_file(d.path().join("group")).unwrap();
        s.publish(view.clone()).unwrap();
        let snapshot = d.path().join("group/lifelog-widget-snapshot.json");
        let before = fs::read(&snapshot).unwrap();
        let modified = fs::metadata(&snapshot).unwrap().modified().unwrap();
        let mut duplicate = view.clone();
        duplicate["statistics"]["asOf"] = json!("second");
        s.publish(duplicate).unwrap();
        assert_eq!(fs::read(&snapshot).unwrap(), before);
        assert_eq!(
            fs::metadata(&snapshot).unwrap().modified().unwrap(),
            modified
        );
        let mut changed = view;
        changed["statistics"]["totalText"] = json!("2:00");
        s.publish(changed).unwrap();
        assert_ne!(fs::read(&snapshot).unwrap(), before);
    }
    #[test]
    fn timer_tokens_follow_the_target_across_reordering_but_not_a_new_start() {
        let d = tempfile::tempdir().unwrap();
        let s = fixture(d.path());
        let first = json!({"kind":"stop","workspaceId":"qa","entryId":"first","expectedStart":"a"});
        let mut other =
            json!({"kind":"stop","workspaceId":"qa","entryId":"other","expectedStart":"b"});
        let start = json!({"kind":"start","workspaceId":"qa","templateId":"sample","templateUpdatedAt":"v","expectedRevision":4});
        s.publish(
            json!({"workspaceId":"qa","entryId":"first","timers":{"commands":[first,other,start]}}),
        )
        .unwrap();
        let tokens = s.read().unwrap().timer_tokens;
        let url = |i: usize| {
            format!("lifelog-qa://widget/toggle?token={}", tokens[i])
                .parse()
                .unwrap()
        };
        s.publish(
            json!({"workspaceId":"qa","entryId":"other","timers":{"commands":[other,first,start]}}),
        )
        .unwrap();
        assert!(s.accept(&url(1), "tap", "UTC").unwrap());
        assert!(s.accept(&url(2), "tap", "UTC").unwrap());
        assert_eq!(s.read().unwrap().pending[0]["entryId"], "other");
        assert_eq!(s.read().unwrap().pending[0]["expectedStart"], "b");
        assert_eq!(s.read().unwrap().pending[1]["templateId"], "sample");
        other["expectedStart"] = json!("new");
        s.publish(
            json!({"workspaceId":"qa","entryId":"other","timers":{"commands":[other,first]}}),
        )
        .unwrap();
        assert!(!s.accept(&url(1), "late", "UTC").unwrap());
        assert!(!s.accept(&url(2), "late", "UTC").unwrap());
        assert!(!s
            .accept(&format!("{}&row=0", url(0)).parse().unwrap(), "late", "UTC")
            .unwrap());
    }

    #[test]
    fn stale_or_forged_actions_do_not_write_and_navigation_is_only_a_request() {
        let d = tempfile::tempdir().unwrap();
        let s = fixture(d.path());
        s.publish(json!({"workspaceId":"qa","entryId":null}))
            .unwrap();
        let token = s.read().unwrap().token;
        assert!(!s
            .accept(
                &"lifelog-qa://widget/toggle?token=forged".parse().unwrap(),
                "2026-09-28T00:00:00Z",
                "UTC"
            )
            .unwrap());
        let url = format!("lifelog-qa://widget/toggle?token={token}")
            .parse()
            .unwrap();
        assert!(s.accept(&url, "2026-09-28T00:00:00Z", "UTC").unwrap());
        assert!(s.accept(&url, "2026-09-28T00:01:00Z", "UTC").unwrap());
        assert_eq!(s.read().unwrap().pending.len(), 1);
        s.publish(json!({"workspaceId":"qa","entryId":"running"}))
            .unwrap();
        assert!(!s.accept(&url, "2026-09-28T00:02:00Z", "UTC").unwrap());
        let reopened = fixture(d.path());
        let pending = reopened.read().unwrap().pending;
        assert_eq!(pending[0]["kind"], "start");
        assert_eq!(pending[0]["at"], "2026-09-28T00:00:00Z");
        assert!(reopened
            .accept(
                &"lifelog-qa://widget/new-task".parse().unwrap(),
                "2026-09-28T00:02:00Z",
                "UTC"
            )
            .unwrap());
        assert!(reopened.read().unwrap().pending[1]
            .get("workspaceId")
            .is_none());
        assert!(!reopened
            .accept(&"other://widget/new-task".parse().unwrap(), "now", "UTC")
            .unwrap());
    }
    #[test]
    fn workspace_change_clears_old_display_and_corruption_is_not_overwritten() {
        let d = tempfile::tempdir().unwrap();
        let s = fixture(d.path());
        s.publish(json!({"workspaceId":"a","entryId":null,"latestNote":{"text":"old"}}))
            .unwrap();
        let token = s.read().unwrap().token;
        s.publish(json!({"workspaceId":"b","entryId":null}))
            .unwrap();
        let snapshot: Value = serde_json::from_slice(
            &fs::read(d.path().join("group/lifelog-widget-snapshot.json")).unwrap(),
        )
        .unwrap();
        assert!(snapshot["view"].get("latestNote").is_none());
        assert_ne!(snapshot["token"], token);
        fs::write(&s.path, b"broken").unwrap();
        assert!(s
            .publish(json!({"workspaceId":"b","entryId":null}))
            .is_err());
        assert_eq!(fs::read(&s.path).unwrap(), b"broken");
    }
    fn inbox(s: &Widgets, id: &str, token: &str, workspace: &str) -> PathBuf {
        let path = s
            .config
            .as_ref()
            .unwrap()
            .path
            .join(format!("habit-requests/{id}.json"));
        atomic(
            &path,
            &serde_json::to_vec(
                &json!({"id":id,"token":token,"workspaceId":workspace,"kind":"habit-increment"}),
            )
            .unwrap(),
        )
        .unwrap();
        path
    }
    #[test]
    fn habit_queue_is_durable_deduplicated_and_wakes_after_import() {
        let dir = tempfile::tempdir().unwrap();
        let s = fixture(dir.path());
        s.publish(json!({"workspaceId":"qa"})).unwrap();
        let token = s.read().unwrap().workspace_token;
        let id = uuid::Uuid::new_v4().to_string();
        let path = inbox(&s, &id, &token, "qa");
        assert!(s.has_requests());
        s.import_requests().unwrap();
        assert!(!path.exists());
        assert!(s.has_requests());
        let reopened = fixture(dir.path());
        assert_eq!(reopened.read().unwrap().pending.len(), 1);
        assert!(reopened.read().unwrap().pending[0].get("token").is_none());
        inbox(&reopened, &id, &token, "qa");
        reopened.import_requests().unwrap();
        assert_eq!(reopened.read().unwrap().pending.len(), 1);
    }
    #[test]
    fn habit_workspace_token_survives_timer_change_but_not_workspace_change() {
        let dir = tempfile::tempdir().unwrap();
        let s = fixture(dir.path());
        s.publish(json!({"workspaceId":"a","entryId":null}))
            .unwrap();
        let token = s.read().unwrap().workspace_token;
        s.publish(json!({"workspaceId":"a","entryId":"running"}))
            .unwrap();
        assert_eq!(s.read().unwrap().workspace_token, token);
        s.publish(json!({"workspaceId":"b","entryId":null}))
            .unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        inbox(&s, &id, &token, "a");
        s.import_requests().unwrap();
        assert!(s.read().unwrap().pending.is_empty());
        let response: Value = serde_json::from_slice(
            &fs::read(dir.path().join(format!("group/habit-results/{id}.json"))).unwrap(),
        )
        .unwrap();
        assert_eq!(response["ok"], false);
    }
    #[test]
    fn malformed_inbox_does_not_block_later_requests_and_results_are_durable() {
        let dir = tempfile::tempdir().unwrap();
        let s = fixture(dir.path());
        s.publish(json!({"workspaceId":"qa"})).unwrap();
        let token = s.read().unwrap().workspace_token;
        let broken = uuid::Uuid::new_v4().to_string();
        let path = inbox(&s, &broken, &token, "qa");
        fs::write(path, b"not json").unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        inbox(&s, &id, &token, "qa");
        s.import_requests().unwrap();
        assert_eq!(s.read().unwrap().pending.len(), 1);
        s.respond(&id, None).unwrap();
        let response: Value = serde_json::from_slice(
            &fs::read(dir.path().join(format!("group/habit-results/{id}.json"))).unwrap(),
        )
        .unwrap();
        assert_eq!(response["ok"], true);
        assert!(s.respond("../not-a-uuid", None).is_err());
    }
    #[test]
    fn full_habit_queue_keeps_unconsumed_requests_in_inbox() {
        let dir = tempfile::tempdir().unwrap();
        let s = fixture(dir.path());
        s.publish(json!({"workspaceId":"qa"})).unwrap();
        let token = s.read().unwrap().workspace_token;
        for _ in 0..10 {
            inbox(&s, &uuid::Uuid::new_v4().to_string(), &token, "qa");
        }
        s.import_requests().unwrap();
        assert_eq!(s.read().unwrap().pending.len(), 8);
        assert_eq!(
            fs::read_dir(dir.path().join("group/habit-requests"))
                .unwrap()
                .count(),
            2
        );
    }
}
