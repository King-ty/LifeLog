**[简体中文](CHANGELOG.zh-CN.md)**

# Changelog

## Unreleased

- The CLI and Agent commands now run in a native Rust executable. The command names and the on-disk format from v0.5.0 stay the same.
- The [shared Rust core](docs/en/RUST.md) handles timer transitions, conflict decisions and backup batches. A core startup error blocks workspace access and offers a retry.
- Existing v0.5.0 workspaces need no data conversion for these changes. The upgrade steps below apply to earlier formats.

## 0.5.0 — 2027-01-02

**Before upgrading**, [export a backup and update every client](docs/en/INSTALL.md) that uses the same repository. Local and remote upgrades require separate confirmation. Older clients cannot read the new format.

### Recording, goals and interface

- Parallel timers on one device, explicit stop and switch targets, atomic activity switching with undo, cross-device switch-or-parallel handling, and cross-midnight rollover. Timers save actual start/stop times and round after summing; short timers offer continue, keep actual duration or discard; clock rollback is handled and reminders stay available.
- Activity templates (content synced via Git; display preferences stay local), pinned and frequent categories, backfill prefill for gaps, unified backfill/edit with neighbour linking, timeline quick-restart, a dial-based daily distribution view, and per-device layout, reminder and widget privacy choices.
- Goals track direct links, categories or tags (minimum, maximum or range), count live timers, and share an entry point with habits; the statistics home shows daily trends and category rankings.

### Storage, backups and sync

- Syncing more than 100 pending time entries no longer triggers a full workspace scan solely because of the count. Edits to the same UTC day stay together and a batch produces one commit.
- Time entries use one file per UTC start date (`entries/YYYY/MM/DD.json`), maintained monthly indexes, and rebuildable local cache; views split intervals in the chosen time zone. Legacy per-entry directories need [previewed migration](docs/en/INSTALL.md#daily-file-migration), and clients ask before upgrading old workspaces or remote branches (deferral is allowed).
- Backups use checksummed ZIP files. Preview changes before restoring, optionally export the current workspace in the same dialog and stay offline after replacement. To convert a supported older JSON export, run `lifelog convert-backup OLD.json --output NEW.zip`. Review the resulting ZIP before restoring it.
- Installed clients prefer shallow Git. The web app uses the hosting API. Initial downloads and restores process records in batches. Initial uploads to an empty Git branch publish the verified batches in one commit. Sync handles branches whose latest commit has an empty tree.
- Routine sync checks the remote commit, changed directories and local edits. After editing local JSON outside LifeLog, run **Full check** in local storage settings or `lifelog --path DATA check --json`. Conflicts retain both candidates for review. Local Git folders work without a hosting token.

### Shared-backend CLI (`lifelog`), installers and agents

- The command is now `lifelog` (`lifelog.exe` on Windows), replacing `timeflow`. One offline executable includes the runtime and shares the desktop app’s storage, merge, sync, ZIP and credential handling. There is no separate Node.js download. Source development still supports Node.js.
- The CLI falls back to the hosting API on transport failures and reports authentication errors directly. It rejects unknown options, limits reads to the requested scope and uses `r2-` confirmation codes for batched restores. Generate a fresh preview if you have an older code.
- Explicit `--remember false` for hosted CLI sync (clears that workspace's stored token and persists connection metadata only; supply tokens per run via `--token` or `LIFELOG_SYNC_TOKEN`, or store them explicitly with `sync --remember true`).
- Desktop (macOS/Windows) and CLI support local Git repository folders and direct SSH/HTTPS Git remotes through the shared engine; mobile and HarmonyOS remain hosted-only (GitHub/Gitee).
- **Installers now bundle the CLI**: the Windows NSIS installer manages the user PATH entry (removing it on uninstall; keeping it on in-place upgrades), and the macOS app creates a managed `~/.local/bin/lifelog` link plus a reversible PATH block (status, repair and removal live under **Data & settings**; opt out with `LIFELOG_CLI_SETUP=off`). The download includes the CLI runtime.
- Standalone CLI installers for macOS, Linux and Windows (`lifelog-cli-install.sh` / `.ps1`) verify release SHA-256 digests, reuse the existing workspace and keychain, and offer hash-checked reversible uninstall.
- The [agent CLI](docs/en/AGENT-CLI.md) supports queries, previews, authorized writes, local replay protection and receipt lookup; the [LifeLog skill](docs/en/AGENT-SKILL.md) asks for consent before saving suggestions.

### Platform fixes and verification

- Clean Android arm64 builds now use the NDK's LLVM archive indexer when compiling OpenSSL, including on NDKs without the GNU tool name.
- HarmonyOS now delivers large replies through a message port and prepares date files in small batches to prevent freezes during restore. Native Git errors reach the app and users can recover an unresponsive ArkWeb page. Android loads system certificates for native Git and starts on affected ARM64 emulator images. Mobile startup reads less history. The iOS widget storage build now runs in CI.
- On iOS, credential reads and writes now run independently of notification scheduling. A pending notification query no longer delays access to saved credentials.
- Local storage publishes a complete write lock in one step so an interruption cannot leave a partial lock. The CLI counts linked time on both sides of UTC midnight when editing a past day's habit total.
- The [test plan](docs/testing/ACCEPTANCE.md) records checks on Chromium, Firefox, WebKit, macOS, Linux and Windows, including an in-place Windows upgrade from 0.4.1. Android, iOS and HarmonyOS tests used emulators or simulators, including GitHub sync with synthetic records.
- Physical mobile devices, live Gitee accounts and macOS system folder picker interaction remain unverified in this round. Guide updates are available in English and Simplified Chinese.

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
