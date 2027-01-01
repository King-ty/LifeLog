**[简体中文](CHANGELOG.zh-CN.md)**

# Changelog

## Unreleased

Nothing recorded yet.

## 0.5.0 — prepared (not released yet; pending review)

Since 0.4.1 this covers recording, goals and statistics (parallel timers, activity templates, dial and timeline editing, quick restart, reminders and widget privacy, and targets), daily-file storage, the ZIP backup format, native Git sync, the shared-backend `lifelog` CLI, installer bundling and agent tooling. **This entry prepares a release candidate only: no tag, release or website deployment has been made yet.** Read the [upgrade instructions](docs/en/INSTALL.md) first, especially before upgrading a repository branch used by several devices.

### Recording, goals and interface

- Parallel timers on one device, explicit stop and switch targets, atomic activity switching with undo, cross-device switch-or-parallel handling, and cross-midnight rollover. Timers save actual start/stop times and round after summing; short timers offer continue, keep actual duration or discard; clock rollback is handled and reminders stay available.
- Activity templates (content synced via Git; display preferences stay local), pinned and frequent categories, backfill prefill for gaps, unified backfill/edit with neighbour linking, timeline quick-restart, a dial-based daily distribution view, and per-device layout, reminder and widget privacy choices.
- Goals track direct links, categories or tags (minimum, maximum or range), count live timers, and share an entry point with habits; the statistics home shows daily trends and category rankings.

### Storage, backups and sync

- Time entries use one file per UTC start date (`entries/YYYY/MM/DD.json`), maintained monthly indexes, and rebuildable local cache; views split intervals in the chosen time zone. Legacy per-entry directories need [previewed migration](docs/en/INSTALL.md#daily-file-migration), and clients ask before upgrading old workspaces or remote branches (deferral is allowed).
- Chunked ZIP backups with checksums, previewed restore (optionally exporting the current workspace first) and staying offline afterwards. Graphical clients accept compatible ZIP archives only; legacy single-file JSON backups are converted explicitly (see CLI below).
- Installed builds prefer shallow native Git (with ranged local reads and IndexedDB/native paging for first downloads and restores); the web app keeps using the hosting API. Initial downloads continue verified changes and cross-device timers live; conflicts pause per record/scope and keep both candidates.
- First-sync merge and resume gaps for native stores were verified; a slow first upload on 330k-entry workspaces was fixed by memoizing state parsing/digesting, and large initial downloads were fixed by using `file-months-v2` sparse bases across day-file targets. Remaining observation: incremental sync on a 330k branch is slow and memory-heavy (~104 s, ~7.7 GiB peak in one CLI run).

### Shared-backend CLI (`lifelog`), installers and agents

- Command renamed from `timeflow` to `lifelog` (`lifelog.exe` on Windows), shipped with a `lifelog-host` sidecar on the same storage, merge, sync and ZIP engine and OS-keychain credentials as the GUI. Git-first with API fallback on transport failures (never on auth errors), scoped/bounded reads, `r2-` batched restore review codes (old whole-store codes retired), unknown options rejected, and legacy JSON backups not imported directly — convert on request with `lifelog convert-backup OLD.json --output NEW.zip`.
- Explicit `--remember false` for hosted CLI sync (clears that workspace's stored token and persists connection metadata only; supply tokens per run via `--token` or `LIFELOG_SYNC_TOKEN`, or store them explicitly with `sync --remember true`).
- Desktop (macOS/Windows) and CLI support local Git repository folders and direct SSH/HTTPS Git remotes through the shared engine; mobile and HarmonyOS remain hosted-only (GitHub/Gitee).
- **Installers now bundle the CLI**: the Windows NSIS installer manages the user PATH entry (removing it on uninstall; keeping it on in-place upgrades), and the macOS app creates a managed `~/.local/bin/lifelog` link plus a reversible PATH block (status, repair and removal live under **Data & settings**; opt out with `LIFELOG_CLI_SETUP=off`). Expect larger installers: the Windows NSIS bundle grows to ~37 MB (from ~4 MB at 0.4.1) and the universal macOS DMG to ~74 MiB (from ~8 MiB).
- Standalone CLI installers for macOS, Linux and Windows (`lifelog-cli-install.sh` / `.ps1`) verify release SHA-256 digests, reuse the existing workspace and keychain, and offer hash-checked reversible uninstall.
- The [agent CLI](docs/en/AGENT-CLI.md) supports queries, previews, authorized writes, local replay protection and receipt lookup; the [LifeLog skill](docs/en/AGENT-SKILL.md) asks for consent before saving suggestions.
- **HarmonyOS fixes**: native Git bridge failure/lost-receipt fixes, manual ArkWeb recovery, and mobile startup reading fewer historical entries. The iOS widget-store build was fixed to depend on `lifelog-store` and added to CI.
- Docs now separate English and Simplified Chinese guides ([device test plan in Chinese](docs/testing/ACCEPTANCE.md)).

### Verification scope and limitations (honest summary)

- Validated on browser E2E (Chromium/Firefox/WebKit), unit/Rust tests, CI, and managed GitHub runners (Ubuntu/macOS/Windows — including Windows NSIS/CLI install-upgrade-uninstall and CLI flows; no local Windows VM), real GitHub sync against the private QA repository, a 330k-entry CLI end-to-end run, and Android/iOS/HarmonyOS emulators/simulators (no physical-device testing this round).
- Not yet verified: physical-device installs on HarmonyOS/Android/iOS, live Gitee accounts, macOS GUI folder-picker click-through for the local Git mode (manual check pending), and end-to-end hosted sync on the HarmonyOS emulator (local UI flows passed; automated sync-form driving was blocked by ArkWeb IME/scroll automation limits — neither proven nor disproven here; pending manual or real-device check).

## 0.4.1 — 2026-12-28

Changes for the first HarmonyOS store review. The data protocol stayed the same.

- HarmonyOS shows the native privacy notice and full policy before mounting its WebView. Declining exits without accessing records. Consent stays local and is renewed after material changes. The build derives the policy from `public/privacy.html`.
- Timer displays now use the local tap time consistently across the main timer, stop button, habits, tasks and tray. The release still stored whole minutes.
- HarmonyOS now supplies native safe areas to ArkWeb and updates them on folding and rotation to prevent status bar overlap.

## 0.4.0 — 2026-12-28

- Added system, light and dark appearance options. The device-local setting lives in desktop data settings and under language and appearance on mobile.
- Replaced fixed colors with semantic variables for categories, events and the rest of the interface. Apple, Android and HarmonyOS widgets follow system appearance.
- Updated the example sync repository to `LifeLog-data`. Added theme tests and dark-mode browser coverage.

## 0.3.3 — 2026-12-27

- Fixed Windows scheduled reminders by limiting `ScheduledToastNotification.Id` to 15 characters instead of 16. Failures now include an error code. Windows users on earlier versions should upgrade.
- Aligned the HarmonyOS version with 0.3.3 and configured release signing and proxy reminder capabilities.
- Extended Windows VM tests for offline sync, conflicts and scheduled notifications. Expanded iOS Simulator tests for reminders, large datasets, offline sync, widgets, background timing and restore. Added XCUITest support through `scripts/ios-uitest.mjs`.

## 0.3.2 — 2026-12-27

- Fixed first-use Windows notifications, protocol registration for `timeflow://` and opening the reminder center from a notification.
- Fixed clipped category menus in macOS and iOS WebKit.
- Recover invalid write-lock PID files after a power interruption. Extended desktop lock waits from two to ten seconds to avoid false busy errors at startup.
- Fixed the iOS app icon and widget localization. Expanded Windows 11 VM and iOS Simulator test guides, including backup, high DPI and installer checks.

## 0.3.1 — 2026-12-26

- Added the optional `timeflow-cli-node.mjs` bundle for systems with Node.js 22+. Standalone executables continue to include a runtime.
- Added Windows silent install, first launch and in-place upgrade checks. Updated the installer template for Tauri CLI 2.12.1 and accepted CRLF in version checks.

## 0.3.0 — 2026-12-26

First public source release with a GitHub Pages web app. See the [distribution notes at this tag](https://github.com/King-ty/LifeLog/blob/v0.3.0/docs/PUBLIC-RELEASE.zh-CN.md). Data and sync remained compatible with 0.2.0-preview.70.

- New timers aligned to whole minutes while the local stopwatch started at the tap. Short stops captured the tap while the user chose to continue, round up where possible or discard. Widgets and quick switches rounded up automatically. The CLI gained `--round-up` and `--discard`. Existing second-resolution records remained readable.
- Added inline category creation with colors, icons, style and parent selection across timer, editor, plan, habit, task and bulk actions.
- Displayed timers from other devices and allowed stopping them locally. Added device names, a confirmation before starting alongside a remote timer and overlap warnings after sync.
- Grouped pending reminders from recurring events, simplified overlapping calendar rows and preserved complete details for hover and accessibility.
- Consolidated notifications at the bottom of the screen. Added sync size indicators, shared-origin token warnings and a safe reload prompt for web updates.
- Separated frequently changed browser state from merge bases, kept typing drafts local, reduced serialization and loaded English on demand.
- Fixed Mac widget wake-up and menu text, plus Android build issues. Moved Web to static Vite builds, added project subpath deployment, browser automation and Rust checks, and tightened the initial script budget.

## 0.2.0-preview.70 — 2026-10-05

First independent source candidate, before public installers.

- Added timers, backfill, categories and tags, task dates, recurring events, budgets, notes and habits.
- Added charts, comparisons, heatmaps, search and daily review.
- Provided JSON, CSV and TXT exports, snapshots, restore, Trash, GitHub and Gitee sync, standard Git for CLI and persistent conflicts.
- Included Web, macOS, Windows, Android, iOS and HarmonyOS hosts. Widget and reminder capabilities varied by platform.
- Cached formatters, reused Gitee upload preparation, checked iOS widget capacity and skipped redundant snapshot writes.
- Added source checks and clean exports with MIT licensing and third-party notices. Private development history and device logs were excluded.
