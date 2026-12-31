//! macOS desktop terminal readiness for the bundled `lifelog` CLI.
//!
//! DMGs have no installer/uninstaller hooks (Windows NSIS manages the per-user
//! Path itself), so on interactive launch from an installed bundle we:
//! - maintain an owned symlink `~/.local/bin/lifelog` -> `<bundle>/Resources/cli/lifelog`
//! - append an idempotent, clearly delimited PATH block to the user's zsh
//!   profile (and an existing bash profile) when they do not already add
//!   `~/.local/bin` to PATH
//! - record what we touched (home-relative paths only) so removal leaves no
//!   dangling links or profile edits behind.
//! Foreign files/links at `~/.local/bin/lifelog` are never overwritten; profile
//! edits only ever touch our own marked block. Windows installs manage PATH via
//! NSIS (reported here as installer-managed).
use serde::{Deserialize, Serialize};
use serde_json::Value;
#[cfg(unix)]
use std::fs;
use std::path::{Path, PathBuf};

pub const BLOCK_BEGIN: &str = "# >>> lifelog-cli >>>";
pub const BLOCK_END: &str = "# <<< lifelog-cli <<<";
const MANAGED_SUFFIX: &str = "/LifeLog.app/Contents/Resources/cli/lifelog";
const PROFILE_NAMES: [&str; 2] = [".zprofile", ".bash_profile"];
const USER_PATH_HINT_FILES: [&str; 5] =
    [".zprofile", ".zshrc", ".zshenv", ".bash_profile", ".bashrc"];

#[derive(Clone, Debug, Serialize)]
pub struct CliLinkReport {
    pub supported: bool,
    pub managed_by: &'static str,
    /// linked | blocked | unlinked | transient | unavailable | unsupported
    pub state: &'static str,
    pub bundle_available: bool,
    pub link_present: bool,
    pub link_owned: bool,
    pub transient_location: bool,
    /// Home-relative profile names carrying our managed PATH block (no absolute
    /// home paths over IPC).
    pub managed_profiles: Vec<String>,
    /// Static reason code when blocked (e.g. "foreign-link", "bin-not-dir").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
}

#[derive(Deserialize, Serialize, Default)]
struct StateFile {
    link: String,
    target: String,
    profiles: Vec<String>,
}

pub fn managed_block() -> String {
    [
        BLOCK_BEGIN,
        "# Adds the bundled LifeLog CLI (lifelog) to PATH; managed by the LifeLog app.",
        "if [ -d \"$HOME/.local/bin\" ]; then",
        "  case \":$PATH:\" in",
        "    *\":$HOME/.local/bin:\"*) ;;",
        "    *) export PATH=\"$HOME/.local/bin:$PATH\" ;;",
        "  esac",
        "fi",
        BLOCK_END,
        "",
    ]
    .join("\n")
}

pub fn has_block(text: &str) -> bool {
    let mut open = false;
    for line in text.lines() {
        let t = line.trim();
        if t == BLOCK_BEGIN {
            open = true;
        } else if t == BLOCK_END && open {
            return true;
        }
    }
    false
}

pub fn add_block(text: &str) -> String {
    if has_block(text) {
        return text.to_owned();
    }
    // Invariant (for exact round-trip in remove_block): text without a trailing
    // newline gets only the newline we need; newline-terminated text gets a
    // blank separator line when it does not already have one.
    let mut out = text.to_owned();
    if !out.is_empty() {
        if !out.ends_with('\n') {
            out.push('\n');
        } else if !out.ends_with("\n\n") {
            out.push('\n');
        }
    }
    out.push_str(&managed_block());
    out
}

pub fn remove_block(text: &str) -> String {
    let mut out: Vec<&str> = Vec::new();
    let mut open = false;
    let mut dropped_blank = true;
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    for raw in lines {
        let t = raw.trim();
        if !open && t == BLOCK_BEGIN {
            open = true;
            if let Some(last) = out.last() {
                if last.trim().is_empty() {
                    // Blank separator (we add one for newline-terminated files).
                    out.pop();
                    dropped_blank = true;
                } else {
                    // We appended a newline directly after unterminated text.
                    dropped_blank = false;
                }
            }
            continue;
        }
        if open {
            if t == BLOCK_END {
                open = false;
            }
            continue;
        }
        out.push(raw);
    }
    let joined = out.concat();
    if !dropped_blank && joined.ends_with('\n') && !joined[..joined.len() - 1].is_empty() {
        joined[..joined.len() - 1].to_owned()
    } else {
        joined
    }
}

fn mentions_local_bin(text: &str) -> bool {
    text.lines().any(|line| {
        let l = line.trim_start();
        !l.starts_with('#') && l.contains(".local/bin")
    })
}

#[cfg(unix)]
fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension(format!("lifelog-{}.tmp", std::process::id()));
    fs::write(&tmp, bytes).map_err(|_| "cli-link.write".to_string())?;
    fs::rename(&tmp, path).map_err(|_| {
        let _ = fs::remove_file(&tmp);
        "cli-link.write".to_string()
    })
}

#[cfg(unix)]
fn is_managed_target(target: &Path) -> bool {
    target.to_string_lossy().ends_with(MANAGED_SUFFIX)
}

#[cfg(unix)]
enum LinkOwnership {
    Missing,
    CurrentBundle,
    ManagedElsewhere,
    ForeignFile,
    ForeignSymlink,
}

#[cfg(unix)]
fn link_ownership(link: &Path, bundle_cli: &Path) -> LinkOwnership {
    let Ok(meta) = fs::symlink_metadata(link) else {
        return LinkOwnership::Missing;
    };
    if !meta.file_type().is_symlink() {
        return LinkOwnership::ForeignFile;
    }
    match fs::read_link(link) {
        Ok(target) if target == bundle_cli => LinkOwnership::CurrentBundle,
        Ok(target) if is_managed_target(&target) => LinkOwnership::ManagedElsewhere,
        _ => LinkOwnership::ForeignSymlink,
    }
}

#[cfg(unix)]
fn create_symlink_atomically(link: &Path, target: &Path) -> Result<(), String> {
    let tmp = link.with_file_name(format!(".lifelog-{}.tmp", std::process::id()));
    let _ = fs::remove_file(&tmp);
    std::os::unix::fs::symlink(target, &tmp).map_err(|_| "cli-link.symlink".to_string())?;
    fs::rename(&tmp, link).map_err(|_| {
        let _ = fs::remove_file(&tmp);
        "cli-link.symlink".to_string()
    })
}

#[cfg(unix)]
fn bin_dir(home: &Path) -> PathBuf {
    home.join(".local/bin")
}

#[cfg(unix)]
fn state_path(home: &Path) -> PathBuf {
    home.join(".local/state/lifelog/cli-link.json")
}

#[cfg(unix)]
fn read_state(home: &Path) -> StateFile {
    fs::read(state_path(home))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

#[cfg(unix)]
fn write_state(home: &Path, state: &StateFile) -> Result<(), String> {
    let path = state_path(home);
    if let Some(parent) = path.parent() {
        if fs::symlink_metadata(parent)
            .map(|m| m.file_type().is_symlink())
            .unwrap_or(false)
        {
            return Err("cli-link.symlinked-state-dir".into());
        }
        fs::create_dir_all(parent).map_err(|_| "cli-link.write".to_string())?;
    }
    atomic_write(
        &path,
        &serde_json::to_vec(state).map_err(|_| "cli-link.write")?,
    )
}

#[cfg(unix)]
fn managed_profiles(home: &Path) -> Vec<String> {
    let mut names: Vec<String> = PROFILE_NAMES
        .iter()
        .filter(|name| {
            fs::read_to_string(home.join(name))
                .map(|t| has_block(&t))
                .unwrap_or(false)
        })
        .map(|s| s.to_string())
        .collect();
    for extra in read_state(home).profiles {
        if PROFILE_NAMES.contains(&extra.as_str()) && !names.contains(&extra) {
            if fs::read_to_string(home.join(&extra))
                .map(|t| has_block(&t))
                .unwrap_or(false)
            {
                names.push(extra);
            }
        }
    }
    names
}

#[cfg(unix)]
fn user_configures_local_bin(home: &Path, shell_file: &str) -> bool {
    USER_PATH_HINT_FILES
        .iter()
        .filter(|name| match shell_file {
            ".zprofile" => {
                name.ends_with(".zprofile") || name.ends_with(".zshrc") || name.ends_with(".zshenv")
            }
            _ => {
                name.ends_with(".bash_profile")
                    || name.ends_with(".bashrc")
                    || name.ends_with(".profile")
            }
        })
        .any(|name| {
            fs::read_to_string(home.join(name))
                .map(|t| mentions_local_bin(&remove_block(&t)))
                .unwrap_or(false)
        })
}

#[cfg(unix)]
fn bundle_ready(bundle_cli_dir: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    ["lifelog", "lifelog-host"].iter().all(|name| {
        fs::metadata(bundle_cli_dir.join(name))
            .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    })
}

#[cfg(unix)]
fn report_for(home: &Path, bundle_cli_dir: &Path, transient: bool) -> CliLinkReport {
    let link = bin_dir(home).join("lifelog");
    let bundle_cli = bundle_cli_dir.join("lifelog");
    let ownership = link_ownership(&link, &bundle_cli);
    let available = bundle_ready(bundle_cli_dir);
    let profiles = managed_profiles(home);
    let (state, owned, reason) = match ownership {
        LinkOwnership::CurrentBundle => ("linked", true, None),
        LinkOwnership::ManagedElsewhere => ("unlinked", true, Some("stale-bundle")),
        LinkOwnership::Missing => {
            if !available {
                ("unavailable", false, Some("bundle-cli-missing"))
            } else if transient {
                ("transient", false, Some("run-from-install-location"))
            } else {
                ("unlinked", false, None)
            }
        }
        LinkOwnership::ForeignFile => ("blocked", false, Some("foreign-file")),
        LinkOwnership::ForeignSymlink => ("blocked", false, Some("foreign-symlink")),
    };
    let state = if state == "linked" && !available {
        "unavailable"
    } else {
        state
    };
    CliLinkReport {
        supported: true,
        managed_by: "app",
        state,
        bundle_available: available,
        link_present: !matches!(link_ownership(&link, &bundle_cli), LinkOwnership::Missing),
        link_owned: owned,
        transient_location: transient,
        managed_profiles: profiles,
        reason,
    }
}

/// Ensure owned symlink + guarded PATH block. Never overwrites foreign entries.
#[cfg(unix)]
pub fn ensure_link(
    home: &Path,
    bundle_cli_dir: &Path,
    transient: bool,
) -> Result<CliLinkReport, String> {
    if !bundle_ready(bundle_cli_dir) {
        return Ok(report_for(home, bundle_cli_dir, transient));
    }
    if transient {
        return Ok(report_for(home, bundle_cli_dir, true));
    }
    let dir = bin_dir(home);
    if let Ok(meta) = fs::symlink_metadata(&dir) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            let mut r = report_for(home, bundle_cli_dir, false);
            r.state = "blocked";
            r.reason = Some("bin-not-dir");
            return Ok(r);
        }
    } else {
        fs::create_dir_all(&dir).map_err(|_| "cli-link.mkdir".to_string())?;
    }
    let link = dir.join("lifelog");
    let target = bundle_cli_dir.join("lifelog");
    match link_ownership(&link, &target) {
        LinkOwnership::Missing | LinkOwnership::ManagedElsewhere => {
            create_symlink_atomically(&link, &target)?;
        }
        LinkOwnership::CurrentBundle => {}
        LinkOwnership::ForeignFile | LinkOwnership::ForeignSymlink => {
            return Ok(report_for(home, bundle_cli_dir, false));
        }
    }
    let mut updated_profiles: Vec<String> = Vec::new();
    for name in PROFILE_NAMES {
        let path = home.join(name);
        let exists = fs::symlink_metadata(&path)
            .map(|m| !m.file_type().is_symlink() && m.is_file())
            .unwrap_or(false);
        // Only create/edit .zprofile proactively; touch .bash_profile if present.
        if name != ".zprofile" && !exists {
            continue;
        }
        if let Ok(meta) = fs::symlink_metadata(&path) {
            if meta.file_type().is_symlink() {
                // Respect user-managed linked dotfiles rather than replacing the link.
                continue;
            }
        }
        let text = fs::read_to_string(&path).unwrap_or_default();
        if has_block(&text) || user_configures_local_bin(home, name) {
            continue;
        }
        let next = add_block(&text);
        if next != text {
            atomic_write(&path, next.as_bytes())?;
        }
        updated_profiles.push(name.to_owned());
    }
    let state = StateFile {
        link: ".local/bin/lifelog".into(),
        target: target.to_string_lossy().into_owned(),
        profiles: updated_profiles,
    };
    write_state(home, &state)?;
    Ok(report_for(home, bundle_cli_dir, false))
}

/// Remove our owned symlink (if owned) and our marked profile blocks.
#[cfg(unix)]
pub fn remove_link(home: &Path, bundle_cli_dir: &Path) -> Result<CliLinkReport, String> {
    let link = bin_dir(home).join("lifelog");
    if matches!(
        link_ownership(&link, &bundle_cli_dir.join("lifelog")),
        LinkOwnership::CurrentBundle | LinkOwnership::ManagedElsewhere
    ) {
        fs::remove_file(&link).map_err(|_| "cli-link.unlink".to_string())?;
    }
    for name in PROFILE_NAMES {
        let path = home.join(name);
        if let Ok(meta) = fs::symlink_metadata(&path) {
            if meta.file_type().is_symlink() {
                continue;
            }
        }
        if let Ok(text) = fs::read_to_string(&path) {
            if has_block(&text) {
                atomic_write(&path, remove_block(&text).as_bytes())?;
            }
        }
    }
    let _ = fs::remove_file(state_path(home));
    Ok(report_for(home, bundle_cli_dir, false))
}

/// True when the running executable is on a mounted DMG or under Gatekeeper's
/// App Translocation (links pointing there would break on eject/restart).
pub fn is_transient_location(exe: &Path) -> bool {
    let s = exe.to_string_lossy();
    s.starts_with("/Volumes/") || s.contains("/AppTranslocation/")
}

fn cli_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path()
        .resource_dir()
        .map(|p| p.join("cli"))
        .map_err(|_| "cli-link.unavailable".to_string())
}

fn home_dir() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .ok_or_else(|| "cli-link.no-home".to_string())
}

pub fn auto_setup_disabled() -> bool {
    matches!(
        std::env::var("LIFELOG_CLI_SETUP").as_deref(),
        Ok("off" | "0" | "false")
    ) || std::env::var_os("TIMEFLOW_DESKTOP_SMOKE").is_some()
}

/// Called on interactive app launch; failures are non-fatal to the GUI.
#[cfg(all(desktop, target_os = "macos"))]
pub fn ensure_on_launch(app: &tauri::AppHandle, background_widget: bool) {
    if background_widget || auto_setup_disabled() {
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let (Ok(home), Ok(dir)) = (home_dir(), cli_dir(app)) else {
        return;
    };
    let _ = ensure_link(&home, &dir, is_transient_location(&exe));
}

fn report(app: &tauri::AppHandle) -> Result<CliLinkReport, String> {
    #[cfg(all(unix, target_os = "macos"))]
    {
        let dir = cli_dir(app)?;
        let home = home_dir()?;
        let transient = std::env::current_exe()
            .map(|e| is_transient_location(&e))
            .unwrap_or(false);
        return Ok(report_for(&home, &dir, transient));
    }
    #[allow(unreachable_code)]
    {
        let _ = app;
        Ok(CliLinkReport {
            supported: false,
            managed_by: if cfg!(windows) { "installer" } else { "none" },
            state: if cfg!(windows) {
                "linked"
            } else {
                "unsupported"
            },
            bundle_available: cfg!(windows),
            link_present: false,
            link_owned: false,
            transient_location: false,
            managed_profiles: vec![],
            reason: None,
        })
    }
}

#[tauri::command]
pub fn cli_link_status(app: tauri::AppHandle) -> Result<Value, String> {
    serde_json::to_value(report(&app)?).map_err(|_| "cli-link.serialize".into())
}

#[tauri::command]
pub fn cli_link_ensure(app: tauri::AppHandle) -> Result<Value, String> {
    #[cfg(all(unix, target_os = "macos"))]
    {
        let dir = cli_dir(&app)?;
        let home = home_dir()?;
        let transient = std::env::current_exe()
            .map(|e| is_transient_location(&e))
            .unwrap_or(false);
        return serde_json::to_value(ensure_link(&home, &dir, transient)?)
            .map_err(|_| "cli-link.serialize".into());
    }
    #[allow(unreachable_code)]
    {
        serde_json::to_value(report(&app)?).map_err(|_| "cli-link.serialize".into())
    }
}

#[tauri::command]
pub fn cli_link_remove(app: tauri::AppHandle) -> Result<Value, String> {
    #[cfg(all(unix, target_os = "macos"))]
    {
        let dir = cli_dir(&app)?;
        let home = home_dir()?;
        return serde_json::to_value(remove_link(&home, &dir)?)
            .map_err(|_| "cli-link.serialize".into());
    }
    #[allow(unreachable_code)]
    {
        serde_json::to_value(report(&app)?).map_err(|_| "cli-link.serialize".into())
    }
}

#[cfg(not(unix))]
#[allow(dead_code)]
fn _non_unix_placeholder() {}

#[cfg(test)]
#[cfg(unix)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn fake_bundle(root: &Path, name: &str) -> PathBuf {
        let cli = root.join(name).join("Contents/Resources/cli");
        fs::create_dir_all(&cli).unwrap();
        for bin in ["lifelog", "lifelog-host"] {
            let p = cli.join(bin);
            fs::write(&p, b"#!/bin/sh\nexit 0\n").unwrap();
            fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
        }
        cli
    }

    #[test]
    fn profile_blocks_are_idempotent_and_preserve_user_lines() {
        let user = "export EDITOR=vim\n";
        let once = add_block(user);
        assert_eq!(add_block(&once), once);
        assert!(has_block(&once));
        assert!(mentions_local_bin(&once));
        assert_eq!(remove_block(&once), user);
        let no_nl = "alias a=b";
        assert_eq!(remove_block(&add_block(no_nl)), no_nl);
        let empty = add_block("");
        assert_eq!(remove_block(&empty), "");
        assert!(!has_block("echo hi\n"));
        // User's own PATH setup is respected (never duplicated).
        let tmp = tempfile::tempdir().unwrap();
        fs::write(
            tmp.path().join(".zshrc"),
            "export PATH=\"$HOME/.local/bin:$PATH\"\n",
        )
        .unwrap();
        assert!(user_configures_local_bin(tmp.path(), ".zprofile"));
    }

    #[test]
    fn ensure_repoints_stale_bundles_and_remove_cleans_only_owned_state() {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("home");
        fs::create_dir_all(&home).unwrap();
        fs::write(home.join(".zprofile"), "export EDITOR=vim\n").unwrap();
        let b1 = fake_bundle(root.path(), "A/LifeLog.app");
        let b2 = fake_bundle(root.path(), "B/LifeLog.app");
        let first = ensure_link(&home, &b1, false).unwrap();
        assert_eq!(first.state, "linked");
        assert_eq!(first.managed_profiles, vec![".zprofile".to_string()]);
        let link = home.join(".local/bin/lifelog");
        assert_eq!(fs::read_link(&link).unwrap(), b1.join("lifelog"));
        // Moving/reinstalling repoints; ensure stays idempotent.
        let second = ensure_link(&home, &b2, false).unwrap();
        assert_eq!(second.state, "linked");
        assert_eq!(fs::read_link(&link).unwrap(), b2.join("lifelog"));
        ensure_link(&home, &b2, false).unwrap();
        let z = fs::read_to_string(home.join(".zprofile")).unwrap();
        assert_eq!(z.matches(BLOCK_BEGIN).count(), 1);
        let removed = remove_link(&home, &b2).unwrap();
        assert_eq!(removed.state, "unlinked");
        assert!(!link.exists() && fs::symlink_metadata(&link).is_err());
        assert_eq!(
            fs::read_to_string(home.join(".zprofile")).unwrap(),
            "export EDITOR=vim\n"
        );
        assert!(!state_path(&home).exists());
    }

    #[test]
    fn foreign_files_links_transient_runs_and_missing_bundles_are_never_touched() {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("home");
        fs::create_dir_all(&home).unwrap();
        let bundle = fake_bundle(root.path(), "LifeLog.app");
        let transient = ensure_link(&home, &bundle, true).unwrap();
        assert_eq!(transient.state, "transient");
        assert!(!home.join(".zprofile").exists());
        // Foreign regular file at ~/.local/bin/lifelog is preserved.
        let bin = home.join(".local/bin");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("lifelog"), b"user-cli").unwrap();
        let blocked = ensure_link(&home, &bundle, false).unwrap();
        assert_eq!(blocked.state, "blocked");
        assert_eq!(blocked.reason, Some("foreign-file"));
        assert!(!home.join(".zprofile").exists());
        assert_eq!(fs::read(bin.join("lifelog")).unwrap(), b"user-cli");
        remove_link(&home, &bundle).unwrap();
        assert_eq!(fs::read(bin.join("lifelog")).unwrap(), b"user-cli");
        // Missing bundle reports unavailable and links nothing.
        let empty = root.path().join("empty");
        fs::create_dir_all(&empty).unwrap();
        let home2 = root.path().join("home2");
        fs::create_dir_all(&home2).unwrap();
        assert_eq!(
            ensure_link(&home2, &empty, false).unwrap().state,
            "unavailable"
        );
        // Transient paths recognized.
        assert!(is_transient_location(Path::new(
            "/Volumes/LifeLog/LifeLog.app/Contents/MacOS/timeflow-desktop"
        )));
        assert!(is_transient_location(Path::new(
            "/private/var/folders/Ab/AppTranslocation/123/LifeLog.app/Contents/MacOS/x"
        )));
        assert!(!is_transient_location(Path::new(
            "/Applications/LifeLog.app/Contents/MacOS/timeflow-desktop"
        )));
    }
}
