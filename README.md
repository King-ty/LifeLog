**[简体中文](README.zh-CN.md)**

# LifeLog

Track your time. Keep your story.

LifeLog is a local-first time tracker, planner, and journal. It works offline without an account. To sync across devices, connect your own Git repository.

**[Try online](https://king-ty.github.io/LifeLog/) · [Download](https://github.com/King-ty/LifeLog/releases) · [AppGallery](https://appgallery.huawei.com/app/C6917616652333600505)**

<p align="center">
  <a href="docs/screenshots/time-dial.en.png"><img src="docs/screenshots/time-dial.en.png" width="32%" alt="Day clock showing a reading timer at 27 minutes and two overlapping morning activities"></a>
  <a href="docs/screenshots/time-goals.en.png"><img src="docs/screenshots/time-goals.en.png" width="32%" alt="Daily goals showing 57 minutes of reading toward an hour and 57 minutes of exercise"></a>
  <a href="docs/screenshots/daily-stats.en.png"><img src="docs/screenshots/daily-stats.en.png" width="32%" alt="Stacked bars comparing time spent in each category over seven days"></a>
</p>

<p align="center">Track time · Set goals · See trends</p>

<details>
<summary>See the desktop layout in dark mode</summary>

![Day clock on the left, with a reading timer and upcoming events on the right](docs/screenshots/desktop-dark.en.png)

All screenshots show the web app with sample data.

</details>

## What you can do

- **Track time.** Start a timer or log an activity after the fact. Edit entries, add tags, and choose a color and icon for each category. LifeLog flags overlaps and lets you keep them.
- **Plan your day.** Schedule tasks, set deadlines and reminders, and create recurring events. View a day, week, or month. Start a timer from a task or event to compare planned and actual time.
- **Build habits.** Set weekly time budgets for long-term tasks. Track habits by completion, quantity, or time spent. Check in, undo a check-in, or link a time goal to entries. Compare weeks and see your history on a heatmap.
- **Keep a journal.** Write plain-text notes, search across your records, review a day, or revisit the same date in previous years.
- **Explore your time.** Use the day clock, category charts, trends, stacked bars, time maps, and yearly heatmaps. Compare periods or open the entries behind a chart.
- **Use widgets and shortcuts.** Track time, see upcoming plans, write notes, or check in on a habit. Availability depends on the platform and signing setup. The Mac app also has a menu bar shortcut and a compact window.
- **Take your data with you.** Export a full ZIP backup, restore it offline, or export CSV and TXT files. Recover deleted items from Trash and review sync conflicts individually.
- **Work from the terminal.** Use the [CLI and agent tools](#cli-and-agents) to log time, search, manage tasks, events and habits, run reports, back up data, and sync.

LifeLog currently has no image attachments, WebDAV sync, Outlook integration, multi-user permissions, or end-to-end encryption. **Keep personal records in a private repository.** Anyone with access to the repository can read the JSON files.

## Platforms and downloads

LifeLog supports English and Simplified Chinese. The [web app](https://king-ty.github.io/LifeLog/) follows your system language by default. To switch languages, open **Data & settings** and choose **Interface language**. This preference stays on the device.

Check [Releases](https://github.com/King-ty/LifeLog/releases) for available downloads. The macOS disk image uses an ad hoc signature and has not been notarized by Apple. The Windows installer is unsigned and may trigger SmartScreen. See the [installation and upgrade guide](docs/INSTALL.zh-CN.md) and [release notes by platform](docs/PUBLIC-RELEASE.zh-CN.md), both in Chinese.

| Platform           | Availability and testing                                                                                                                                                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web                | The mobile and desktop layouts support local storage and offline use. You can also host the static build yourself.                                                                                                                                                                                                        |
| macOS 14+          | Tested on Apple silicon. The universal build also supports Intel. System widgets require matching Apple signing credentials.                                                                                                                                                                                              |
| Android 8+ (arm64) | Tested on a realme phone running Android 16 and on an emulator. On realme, swiping the app away from Recents can clear reminders. The public APK uses a dedicated release key. [Test notes in Chinese](docs/ANDROID-TESTING.zh-CN.md)                                                                                     |
| Windows x64        | Automated checks cover installation, credentials, and the CLI. Core workflows, notifications, the system tray, and timers across sleep were tested in a Windows 11 VM. Physical PC feedback is still welcome. [Test notes in Chinese](docs/WINDOWS-TESTING.zh-CN.md)                                                      |
| HarmonyOS NEXT     | Available on [Huawei AppGallery](https://appgallery.huawei.com/app/C6917616652333600505). Tested on a P70 with service cards and system reminders. Device-specific debug packages are private.                                                                                                                            |
| iOS 16.4+          | No public installer yet. Smoke tests passed in the iOS 27.3 simulator. Widgets compile for iOS 17+. Physical device testing is still pending. Public distribution through TestFlight or the App Store requires a paid Apple Developer membership, signing, and review. [Test notes in Chinese](docs/IOS-TESTING.zh-CN.md) |
| Linux              | The CLI is the primary supported interface. The graphical desktop app receives limited testing and maintenance.                                                                                                                                                                                                           |

Some results cover earlier versions. The deployed web app and released installers may lag behind this branch. See the [current test coverage](docs/STATUS.zh-CN.md), [device test plan](docs/DEVICE-ACCEPTANCE-PLAN.zh-CN.md), and [changelog](CHANGELOG.md) in Chinese.

## Timers and widgets

The mobile home screen brings together the timer, daily breakdown, and upcoming plans. Tap **+** to track another activity in parallel. **Switch activity** stops the selected timer and starts the next one at the same instant. Other timers keep running. Use the day clock to inspect overlaps, fill gaps, and schedule events.

**How does overlapping time count?** If you read for 30 minutes during a 60-minute commute, LifeLog shows 90 minutes under **Total time logged** and 60 minutes under **Time coverage**. It keeps the original start and end times, adds up the durations, and then rounds to the nearest minute. A goal can count entries linked directly to it or matched by category or tag.

Small, medium, and large timer widgets show up to one, two, and four activities respectively. Pinned activities and widget template choices stay on the device. Notifications and widgets show full details by default. Adjust them separately under **Lock screen and widget privacy**. See [widget actions and refresh limits](docs/WIDGETS.zh-CN.md) in Chinese.

## Your data and Git sync

Use a separate Git repository for your personal records. The app can connect to GitHub or Gitee. Expand the setup guide in **Data & settings** for instructions. Testing with a live Gitee account is still pending. The CLI uses standard Git and also supports self-hosted remotes.

- **Save locally first.** The app syncs on launch, when connectivity returns, and after key actions. Sync pauses when the app closes or the system suspends it.
- **Check the destination.** Before uploading, verify the provider, repository, branch, and visibility. If both sides contain data, you can export a ZIP first, proceed with the merge, or cancel.
- **Resolve conflicts.** LifeLog uses stable IDs, deletion markers, and a three-way merge against a common base. It merges independent edits automatically. When edits conflict, it keeps both versions so you can choose individual fields or merge them manually later.
- **Manage credentials.** LifeLog keeps access tokens out of entries, backups, and the data repository. Native apps use platform credential storage. Browsers keep remembered tokens in site storage, which you can clear. See the [privacy and permissions guide](docs/PRIVACY.zh-CN.md) in Chinese.

### History, storage, and backups

The timer reads and writes local data as needed. On the first sync, the app prioritizes recent entries and any running timers it can locate, then downloads older months. The CLI fetches a shallow Git history by default. This includes all the years of data in the current snapshot. Clearing the cache preserves downloaded records and pending edits.

Each UTC date with entries has one JSON array at `entries/YYYY/MM/DD.json`, with no limit on the number of entries per day. The actual start time determines the file. An entry that crosses midnight is stored once. Changing the display time zone leaves the files in place.

If your workspace still uses one file per entry, [test the offline conversion on a copy](docs/ENTRY-PATHS.md) and verify the result before migrating. Upgrade all connected devices together. Saving your first activity template also requires compatible versions on all devices. Delete synced entries through the app or CLI so other devices receive the deletion markers.

**Backups work offline.** Use **Export backup** to create a ZIP containing JSON files and a checksum manifest. **Restore backup** accepts compatible ZIP archives only. Review the differences, then export the current data before restoring, restore directly, or cancel. After a restore, reconnect explicitly when you want to sync. Regular tracking and sync do not create periodic snapshots, so keep a separate backup.

The [upgrade guide](docs/INSTALL.zh-CN.md), [storage and sync design](docs/ARCHITECTURE.zh-CN.md), and [benchmarks with synthetic data](docs/benchmarks/README.md) are in Chinese.

## CLI and agents

LifeLog was originally called TimeFlow. The command is still `timeflow` on macOS and Linux, or `timeflow.exe` on Windows.

[Install the LifeLog skill](docs/AGENT-SKILL.md#english) to ask your agent to “Log my reading from 8 to 8:30 last night” or “Show me gaps in today’s timeline.” The skill uses your existing local workspace and CLI. If the agent suggests an entry, it must ask for your approval before saving it. Run `timeflow agent help` to check support. The [agent CLI guide](docs/AGENT-CLI.md#english) covers queries, previews, approved changes, and how to check a request if its receipt goes missing.

### Try the CLI in a temporary workspace

From a [source checkout with dependencies installed](#run-from-source), run the following in a macOS or Linux shell. The example uses a new temporary directory and leaves your usual workspace untouched. `--keep` saves the actual duration even if you stop the timer in under a minute.

```sh
(
  set -e
  demo="$(mktemp -d)"
  export TIMEFLOW_DIR="$demo/workspace"
  export TIMEFLOW_LANG=en
  npm run cli -- init
  npm run cli -- start --text "Reading"
  npm run cli -- stop --keep --text "Reading and taking notes"
  npm run cli -- list
  npm run cli -- report --week
  npm run cli -- note add --text "An idea from today's reading"
  npm run cli -- export --format zip --output "$demo/backup.zip"
  npm run cli -- import "$demo/backup.zip" --replace --preview
)
```

The temporary settings expire when the subshell exits. The files stay in the temporary directory. The default directory is `~/.local/share/timeflow`. Set `TIMEFLOW_DIR` or pass `--path` to choose a workspace, including on Windows. The desktop app and CLI can share one local workspace. Phones and browsers keep their own local copies.

### Sync from the CLI

Check your workspace, data repository, and branch first. Install Git and configure SSH or a credential helper. Replace the example remote with your own private repository before running these commands.

```sh
npm run cli -- remote set git@github.com:YOUR_NAME/my-life-data.git --branch main
npm run cli -- sync
npm run cli -- conflicts list
```

When combining two existing workspaces, explicitly pass `sync --merge-workspace`. Add `--backup BEFORE.zip` to a merge, restore, bulk edit, or directory migration to write a backup to a new file first.

## Run from source

Install Node.js 22.13 or later and npm. From the project root, run these commands and open the URL printed in the terminal.

```sh
npm ci
npm run dev
```

React, TypeScript, and Vite power the web app. The desktop, Android, and iOS apps use Tauri. HarmonyOS uses an ArkTS host. All clients share time calculations, data formats, transactions, and merge logic.

Native builds also require the appropriate platform SDKs and toolchains. Tauri builds require Rust. Choose the commands for your target.

```sh
npm run desktop:dev
npm run android:prepare
npm run android:build
npm run ios:prepare
npm run ios:build
npm run harmony:prepare
```

Run `npm run mobile:doctor -- --target android` to check the toolchain. You can also specify `ios` or `harmonyos`. Keep signing keys out of the source tree. With Bun installed, `npm run cli:build` creates a standalone CLI that runs without Node.js.

Run `npm run verify` for the shared checks and frontend builds. Native compilation and physical device testing are separate. See the [platform build guide](docs/ALL-PLATFORMS.zh-CN.md), [contribution guide](CONTRIBUTING.md), and [source checks](docs/SOURCE-CHECKS.zh-CN.md) in Chinese.

## Feedback and license

[Open an issue](https://github.com/King-ty/LifeLog/issues) with the app version, operating system, steps to reproduce, and expected behavior. Omit tokens, private backups, signing material, and screenshots that reveal personal information.

LifeLog is available under the [MIT license](LICENSE). Third-party components retain their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.md).
