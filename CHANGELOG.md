**[简体中文](CHANGELOG.zh-CN.md)**

# Changelog

## Unreleased

- Web, desktop and mobile ask before upgrading an old workspace on startup. You can defer the change. Manual sync asks separately before converting a remote branch.
- The CLI rejects unknown options. Replacement imports and snapshot restores require a preview and confirmation. Exporting the current workspace first is optional.
- Documentation now separates English and Simplified Chinese guides. Read the [upgrade instructions](docs/en/INSTALL.md) first. The v0.4.1 CLI ignores the new restore preview option.
- Time entries use one file per UTC start date. Views and reports split intervals in the selected time zone. [Preview migration](docs/en/INSTALL.md#daily-file-migration) before converting legacy directories. Startup and recording use on-demand reads and rebuildable month indexes.
- Graphical clients export and restore chunked ZIP backups. Review the differences, optionally export the current workspace before replacement, then reconnect explicitly.
- The [agent CLI](docs/en/AGENT-CLI.md) supports queries, previews, authorized writes and receipt lookup. The [LifeLog skill](docs/en/AGENT-SKILL.md) requires consent before acting on suggestions.
- Added offline ZIP fixtures and cross-device, day file and agent scenarios to the [device test plan in Chinese](docs/testing/ACCEPTANCE.md).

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
