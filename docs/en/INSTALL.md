**[简体中文](../zh-CN/INSTALL.md)**

# Installation and upgrades

[Downloads](https://github.com/King-ty/LifeLog/releases) · [CLI](#cli) · [Backups](#backups) · [Daily file migration](#daily-file-migration)

**Check the version before opening existing data.** The [v0.4.1 release](https://github.com/King-ty/LifeLog/releases/tag/v0.4.1) uses JSON backups and one file per entry. Its CLI does not support ZIP restore, `migrate-paths` or `agent`. This guide also covers features in `main` being prepared for v0.5.0. Check the release tag, source commit and CLI help when the displayed version alone is ambiguous.

## Before an upgrade

1. Export from the original app, under **Data & settings** or **More → Sync & data** on mobile. Save outside the app and keep the original workspace. Test restoration on a separate instance of the matching version. Check IDs, running timers, links and deletion markers.
2. Old single-file JSON backups cannot be restored in the new graphical client. Renaming or compressing the file will not convert it. Try the matching old version on an isolated copy. The directory migration tool cannot convert a backup file.
3. Complete downloads, resolve conflicts and finish pending syncs in the old version. Stop other writers. Upgrade every device that shares this repository before using it again.

### Upgrade an existing workspace

On the web, desktop and mobile, an older workspace triggers **Upgrade local storage** on startup. A new or already converted workspace opens normally.

- **Not now** leaves the format unchanged and keeps editing closed. Close the app or use **Check workspace again**. In a browser, this check does not advance the database version. Keep the same site and browser profile.
- **Upgrade now** checks the data, keeps a local recovery copy and groups entries by UTC start date. It preserves stable IDs, running timers, time zones, deletion markers and unsynced edits. Older apps cannot open the new format. Check the results after restarting. The recovery copy is internal and does not replace an external backup.
- If the check fails, keep the workspace in place. Close other tabs or apps, free space if needed and check again. Resolve pending changes in the original client. If duplicate IDs are reported, compare the source copies before proceeding. Never clear site data to retry. Rolling back web files does not roll back a database already changed by another build.

### Upgrade a connected repository

Local conversion pauses automatic sync for a connected workspace. It does not write to the remote. Choose **Sync now** and check the repository, branch, visibility and counts. Cancel to leave the branch unchanged. **Upgrade repository** groups only existing remote entries in one Git commit. If the branch changes, review again. A local upload or merge has its own confirmation. Verify the result before turning automatic sync back on.

If only the Gitee API is available, use a client with native Git or [preview the Git operation in the CLI](#daily-file-migration). Per-file checks cannot rule out a new record on another device during conversion. The CLI also handles accessible directories. It cannot read browser storage or convert an old JSON backup.

Installing an update alone does not convert data. Uninstalling can remove private files, reminders and widget configuration.

## Verify downloads

Match the file to its entry in `SHA256SUMS.txt` on the same release. Run `shasum -a 256 FILE` on macOS, `sha256sum FILE` on Linux, or `Get-FileHash FILE -Algorithm SHA256` in PowerShell. Verify the source and signature status separately. Follow device policy and stop if the file or publisher is unexpected.

## macOS

For macOS 14 or later, open `LifeLog_<version>_universal.dmg` and drag LifeLog to Applications. The Intel and Apple silicon build is ad hoc signed and has no Apple notarization. After verifying the file, use the system's **Privacy & Security → Open Anyway** option if available. Use the menu bar shortcut or compact window. Public disk images omit system widgets, which require [matching signing identities and an App Group](../../native/macos-widgets/README.md#sign-an-explicit-staging-app). The former TimeFlow app identity and data location are preserved.

## Android

Choose `LifeLog-<version>-android-arm64.apk` for Android 8+ on arm64. Use the system installer with permission only for your chosen installation source. USB debugging is unnecessary. A differently signed debug build cannot be upgraded in place. Keep the original installation until you have verified a restore elsewhere. Add widgets again and grant only the reminder permissions you need.

The release may not include a separate certificate file. Use the Android SDK's `apksigner verify --print-certs FILE.apk` to compare the signer’s SHA-256 digest with this v0.4.1 release fingerprint.

```
19601d017e13151fa90cddb95b94798ca6409698d24e0891d01d2fbfce2f455e
```

## Windows

Use `LifeLog_<version>_x64-setup.exe` for x64 Windows with WebView2. The installer is unsigned. Edge and SmartScreen may both warn you. Check the release and hash before proceeding. Avoid disabling security features. Managed devices may prohibit installation.

## iOS

The project has no public installer yet. Check the release for a future TestFlight or App Store link. Simulator apps, unsigned IPA files and device-bound development builds cannot serve as general installers. See [building from source](BUILD.md) for Xcode requirements.

## HarmonyOS NEXT

Find LifeLog in [AppGallery](https://appgallery.huawei.com/app/C6917616652333600505) on a HarmonyOS device. Android APKs are incompatible. Updates depend on store review. Development HAPs are tied to specific devices.

## CLI

Choose `timeflow-macos-arm64`, `timeflow-macos-x64`, `timeflow-linux-x64` or `timeflow-windows-x64.exe`. Standalone builds include the runtime. The Mac CLI requires macOS 13+, and Linux x64 requires SSE4.2.

- On macOS or Linux, rename the verified executable to `timeflow`, run `chmod +x timeflow` and place it in a directory on your PATH. Check `command -v timeflow`.
- On Windows rename it to `timeflow.exe`, add its directory to your user PATH and open a new terminal. Check `Get-Command timeflow`.
- For the optional Node bundle, use Node.js 22.13+ and run `node timeflow-cli-node.mjs help`. For a source build see [Build](BUILD.md). Agents need a command named `timeflow` on PATH.

Read `timeflow help` first. The desktop app and CLI default to `~/.local/share/timeflow`. Specify `--path` on every call or set `TIMEFLOW_DIR` to avoid using the wrong workspace. Sync also requires Git and SSH or a credential helper. For [agent access](AGENT-SKILL.md), check `timeflow agent help` returns protocol 1 before granting access.

## Backups

**Never use a restore command to detect support.** In v0.4.1, `--format zip` can write JSON and `--preview` is ignored during replacement. An old CLI can overwrite the active workspace when given readable JSON even if the file ends in .zip.

With a compatible build, use **Export backup** and **Restore backup**. Review the changes before choosing to export current data and restore, restore directly or cancel. The ZIP contains readable JSON and a checksum manifest. Reconnect manually only after verifying the restored data and repository.

For a compatible CLI, use `timeflow --path DATA export --format zip --output FILE.zip` with a new filename outside the workspace. Use a copy for the first trial. Substitute the directory and backup path below. This macOS or Linux example checks support before requesting a preview. In PowerShell, check the same options in `timeflow --lang en help` before continuing.

```sh
(
  set -e
  help="$(timeflow --lang en help)"
  for option in 'restore-review-v1' 'json|csv|zip' '--preview' '--expect-review'; do
    case "$help" in
      *"$option"*) ;;
      *) echo "Incompatible CLI / CLI 版本不兼容" >&2; exit 1 ;;
    esac
  done
  timeflow --path DATA import FILE.zip --replace --preview
)
```

Proceed only when the result contains `preview: true`. Review the differences. To cancel, stop here. To confirm, use the same CLI, workspace and file and replace `--preview` with `--expect-review VERSION --backup BEFORE.zip`. Use the exact returned `version` and a new backup path. Preview again if anything changes.

For a direct restore, omit only `--backup BEFORE.zip`. An export failure stops the restore. Replacement disconnects local sync and leaves the remote unchanged. For a local snapshot, use `timeflow --path DATA backup restore ID --preview` and confirm the same way. Both replacements require a preview. File import without `--replace` still merges. The CLI rejects unknown options.

## Daily file migration

For experienced users with access to a directory or a configured Git branch. Do not point these commands at a browser database, backup file or app sandbox.

### Preview

Current clients require `entry-days-v1` in the manifest. The commands below explicitly convert the previous `entries/YYYY/MM/<id>.json` format. Finish syncing and resolving conflicts in the previous version, close all writers and keep an original copy. Rehearse on that copy. Replace `DATA` with the local workspace. Review and confirm the local directory and the configured Git branch separately. Offline users only need the local step.

```sh
timeflow --path DATA migrate-paths
timeflow --path DATA migrate-paths --git
```

Review the paths in `moves` and the entry count, tombstones, running timers and elapsed milliseconds in `summary`. If `blocked` is true, inspect the paths in `duplicates`. Even byte-identical duplicates require review. Preview leaves records and the remote branch unchanged.

### Apply

Replace `VERSION` with the `version` from that preview. These examples target Git. For local files omit `--git` and use the local preview version.

```sh
timeflow --path DATA migrate-paths --git --apply --expect-review VERSION
```

Optionally add `--backup BEFORE.zip` to export the logical data first. An export failure stops the operation. The local receipt under `.timeflow-local/path-backups/` contains paths and checksums. Keep the receipt, identified by `backup`, and preview output private. For Git, the tool creates a normal child commit from a temporary shallow checkout. Local conversion verifies the earlier merge base and preserves pending edits. The next sync rechecks the remote tree. Preview again after any change. Confirm zero remaining moves and matching counts and durations on each target. Resume syncing with upgraded clients.

### Reverse

Use the original `backup` value as `ID`. Review the reversal and confirm with the new version. Reversal requires unchanged data and byte-for-byte reconstruction of the original files. Keep original copies of any hand-formatted files. A reversed workspace needs the previous client. It preserves Git history. If another client edits files during interrupted recovery, preserve both copies and inspect those edits before proceeding. Keep the recovery journal intact.

```sh
timeflow --path DATA migrate-paths --git --rollback ID
timeflow --path DATA migrate-paths --git --rollback ID --apply --expect-review REVERSE_VERSION
```
