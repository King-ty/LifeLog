**[简体中文](../zh-CN/INSTALL.md)**

# Installation and upgrades

[Downloads](https://github.com/King-ty/LifeLog/releases) · [CLI](#cli) · [Backups](#backups) · [Daily file migration](#daily-file-migration)

**Check the version before opening existing data.** The [v0.4.1 release](https://github.com/King-ty/LifeLog/releases/tag/v0.4.1) uses JSON backups and one file per entry. Its CLI does not support ZIP restore, `migrate-paths` or `agent`. This guide also covers features in `main` being prepared for v0.5.0. Check the release tag, source commit and CLI help when the displayed version alone is ambiguous.

## Before an upgrade

1. Export from the original app, under **Data & settings** or **More → Sync & data** on mobile. Save outside the app and keep the original workspace. Test restoration on a separate instance of the matching version. Check IDs, running timers, links and deletion markers.
2. For a single JSON backup from v0.4.1 or earlier, keep the original. Run `lifelog convert-backup OLD.json --output NEW.zip` on a copy with the v0.5.0 CLI. Preview and restore the resulting ZIP in the app or CLI. Renaming or manually compressing a JSON file will not convert it.
3. Complete downloads, resolve conflicts and finish pending syncs in the old version. Stop other writers. Upgrade every device that shares this repository before using it again.

### Upgrade an existing workspace

On the web, desktop and mobile, an older workspace triggers **Upgrade local storage** on startup. A new or already converted workspace opens normally.

- **Not now** leaves the format unchanged and keeps editing closed. Close the app or use **Check workspace again**. In a browser, this check does not advance the database version. Keep the same site and browser profile.
- **Upgrade now** checks the data, keeps a local recovery copy and groups entries by UTC start date. It preserves stable IDs, running timers, time zones, deletion markers and unsynced edits. Older apps cannot open the new format. Check the results after restarting. The recovery copy is internal and does not replace an external backup.
- If the check fails, keep the workspace in place. Close other tabs or apps, free space if needed and check again. Resolve pending changes in the original client. If duplicate IDs are reported, compare the source copies before proceeding. Never clear site data to retry. Rolling back web files does not roll back a database already changed by another build.

### Upgrade a connected repository

Local conversion pauses automatic sync for a connected workspace. It does not write to the remote. Choose **Sync now** and check the repository, branch, visibility and counts. Cancel to leave the branch unchanged. **Upgrade repository** groups only existing remote entries in one Git commit. If the branch changes, review again. A local upload or merge has its own confirmation. Verify the result before turning automatic sync back on.

If only the Gitee API is available, use a client with native Git. Per-file checks cannot rule out a new record on another device during conversion. Use the graphical app to [upgrade the working directory](#daily-file-migration) or browser storage. The CLI converts exported JSON backups only.

Installing an update alone does not convert data. Uninstalling can remove private files, reminders and widget configuration.

## Verify downloads

Match the file to its entry in `SHA256SUMS.txt` on the same release. Run `shasum -a 256 FILE` on macOS, `sha256sum FILE` on Linux, or `Get-FileHash FILE -Algorithm SHA256` in PowerShell. Verify the source and signature status separately. Follow device policy and stop if the file or publisher is unexpected.

## macOS

For macOS 14 or later, open `LifeLog_<version>_universal.dmg` and drag LifeLog to Applications. The Intel and Apple silicon build is ad hoc signed and has no Apple notarization. After verifying the file, use the system's **Privacy & Security → Open Anyway** option if available. Use the menu bar shortcut or compact window. Public disk images omit system widgets, which require [matching signing identities and an App Group](../../native/macos-widgets/README.md#sign-an-explicit-staging-app). The former TimeFlow app identity and data location are preserved.

The disk image also bundles the `lifelog` CLI (and its sidecar), which shares the default workspace and OS keychain with the desktop app. Launching the app from Applications installs an owned `~/.local/bin/lifelog` link (never overwriting other tools) and appends a marked PATH block to your zsh profile if you have not configured `~/.local/bin` yourself (review, repair or remove it under Settings → Command-line interface (CLI); running directly from a mounted DMG does not create links). Dragging an app to Trash runs no uninstall hooks, so remove the terminal entry from Settings first, or delete that link and the `# >>> lifelog-cli >>>` block manually (workspace data is untouched). Set `LIFELOG_CLI_SETUP=off` to disable launch-time setup.

## Android

Choose `LifeLog-<version>-android-arm64.apk` for Android 8+ on arm64. Use the system installer with permission only for your chosen installation source. USB debugging is unnecessary. A differently signed debug build cannot be upgraded in place. Keep the original installation until you have verified a restore elsewhere. Add widgets again and grant only the reminder permissions you need.

The release may not include a separate certificate file. Use the Android SDK's `apksigner verify --print-certs FILE.apk` to compare the signer’s SHA-256 digest with this v0.4.1 release fingerprint.

```
19601d017e13151fa90cddb95b94798ca6409698d24e0891d01d2fbfce2f455e
```

## Windows

Use `LifeLog_<version>_x64-setup.exe` for x64 Windows with WebView2. The installer is unsigned. Edge and SmartScreen may both warn you. Check the release and hash before proceeding. Avoid disabling security features. Managed devices may prohibit installation.

The installer also bundles the `lifelog` CLI and its sidecar and adds them to your user PATH (writing the registry directly and keeping existing entries; takes effect in newly opened terminals). Uninstalling removes the entry and bundled files; in-place upgrades keep the PATH entry.

## iOS

The project has no public installer yet. Check the release for a future TestFlight or App Store link. Simulator apps, unsigned IPA files and device-bound development builds cannot serve as general installers. See [building from source](BUILD.md) for Xcode requirements.

## HarmonyOS NEXT

Find LifeLog in [AppGallery](https://appgallery.huawei.com/app/C6917616652333600505) on a HarmonyOS device. Android APKs are incompatible. Updates depend on store review. Development HAPs are tied to specific devices.

## CLI

macOS (universal) and Windows installers already bundle the `lifelog` command (see those sections above); on Linux install the CLI directly. The steps below cover standalone installs from release assets.

The v0.5.0 CLI runs on the shared backend (file storage, merge and sync engine) through a small native sidecar. Choose `lifelog-macos-arm64`, `lifelog-macos-x64`, `lifelog-linux-x64` or `lifelog-windows-x64.exe` together with the matching `lifelog-host-*` sidecar from the release. Standalone builds include the runtime. The Mac CLI requires macOS 13+, and Linux x64 requires SSE4.2.

Single-install scripts (recommended; available for macOS, Linux and Windows) verify published SHA-256 digests, reuse the default workspace and OS keychain, and never modify workspace data or credentials:

- macOS / Linux: download `lifelog-cli-install.sh` from the release (check its digest) and run `bash lifelog-cli-install.sh`. Installs into `~/.local/bin` and writes an exactly removable managed PATH block to zsh/bash/`.profile` configs (skipped when you already configure the directory or the desktop app manages the link). Options: `--tag vX.Y.Z`, `--check` (dry run), `--dir DIR`, `--overwrite`; remove with `bash lifelog-cli-install.sh --uninstall`, deleting only hash-matching owned files and managed blocks — desktop-managed links and other tools' files are never overwritten.
- Windows PowerShell: download `lifelog-cli-install.ps1` and run `powershell -ExecutionPolicy Bypass -File lifelog-cli-install.ps1`. Installs to `%LOCALAPPDATA%\LifeLog\cli-standalone`, separate from the desktop installer's bundled CLI; manages the user PATH directly in the registry (preserving existing entries and `REG_EXPAND_SZ`; skipped when the desktop CLI is already on PATH unless `-ForcePath`). Options: `-Tag`, `-Check`, `-Dir`, `-Overwrite`, `-Uninstall`. Open a new terminal afterwards.
- Manual install: on macOS or Linux rename the verified executable and sidecar to `lifelog` and `lifelog-host` in the same folder, `chmod +x lifelog lifelog-host`, add the folder to PATH and check `command -v lifelog`; on Windows rename them to `lifelog.exe` and `lifelog-host.exe`, add the folder to your user PATH, open a new terminal and check `Get-Command lifelog`.
- Agents need a command named `lifelog` on PATH. The standalone CLI needs no preinstalled Node.js. Developers can also [run from source](BUILD.md).

Read `lifelog help` first. The desktop app and CLI default to `~/.local/share/timeflow` and share storage, merge/sync engine and OS-keychain credentials for the same workspace path. Specify `--path` on every call or set `TIMEFLOW_DIR` to avoid using the wrong workspace. Sync follows the GUI: hosted GitHub/Gitee repositories (`lifelog remote set OWNER/REPO --token TOKEN`, remembered in the OS keychain by default; an explicit `--remember false` clears that workspace's stored token and persists only the connection (nothing written to disk), so syncs supply `--token T` or `LIFELOG_SYNC_TOKEN` per run (stored only with `sync --remember true`), while a remembered token keeps serving plain `sync`; Git-first with API fallback on transport failures, never on auth/permission errors) or local repository folders and self-hosted SSH/HTTPS Git URLs (via your SSH agent or Git credential helpers; direct targets never fall back to hosting APIs). Sync review prompts ask interactively on a terminal; pass `--yes` only for authorized non-interactive runs, and `--merge-workspace` when joining another workspace. For [agent access](AGENT-SKILL.md), check `lifelog agent help` returns protocol 1 before granting access.

## Backups

Current builds export ZIP archives (streaming entries in bounded batches; existing output files are never overwritten) and restore them through preview + batched confirmation. Older v0.4.1 single-file JSON backups are not imported directly; convert them on explicit request with `lifelog convert-backup OLD.json --output NEW.zip` (streaming through local disk spools), then import the ZIP. Use a copy for the first trial and check `lifelog --lang en help` before starting. This macOS or Linux example previews a replacement import (in PowerShell run the same arguments):

```sh
(
  set -e
  help="$(lifelog --lang en help)"
  for option in '--preview' '--expect-review' 'convert-backup'; do
    case "$help" in
      *"$option"*) ;;
      *) echo "Incompatible CLI / CLI 版本不兼容" >&2; exit 1 ;;
    esac
  done
  lifelog --path DATA import FILE.zip --replace --preview
)
```

Proceed only when the result contains `preview: true` and an `r2-` confirmation code in `version` (legacy confirmation codes are not accepted). Review the batched diff summary. To cancel, stop here. To confirm, use the same CLI, workspace and file and replace `--preview` with `--expect-review r2-... --backup BEFORE.zip`. Use the exact returned `version` and a new backup path (replacement runs require that code; preview again if anything changes — the code is bound to the source file bytes and workspace state).

For a direct restore, omit only `--backup BEFORE.zip`. An export failure stops the restore. Replacement disconnects local sync and leaves the remote unchanged. For a local snapshot, use `lifelog --path DATA backup restore ID --preview` and confirm the same way. Importing a ZIP of the same workspace identity without `--replace` merges it in bounded batches (cross-identity merges are refused). The CLI rejects unknown options; conflicts exit with code 6, busy storage exits with 3.

## Checking edited files

Use **Data & settings → Local storage → Full check** or `lifelog --path DATA check --json` after editing local JSON outside LifeLog. Daily sync checks the branch and known changes, so it can skip unchanged history. A full check reads the complete local workspace, calculates its size and rebuilds the file index on file-based clients. Keep the repository accessible if the previous synced version needs to be verified. The check itself never uploads. Sync separately to send changes. If an entire file is missing, restore it first and use LifeLog to delete individual records.

## Daily file migration

Workspaces from clients older than `entry-days-v1` convert through the shared startup conversion flow in the GUI (with preview and confirmation); the remote repository conversion runs through the shared native Git sync path. The standalone CLI keeps its surface focused: it refuses legacy per-entry workspace layouts with guidance rather than carrying a separate conversion loop (`migrate-paths` and `backup compact` from earlier development builds were removed). Export an archive from the GUI when you need a portable copy of an older workspace.
