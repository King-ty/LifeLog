# LifeLog macOS WidgetKit cards

Native SwiftUI / WidgetKit extension for macOS 14 or later. It provides the same
three card roles as Android and HarmonyOS: statistics + record, agenda, and notes.
It also provides two configurable habit cards (three habits / one habit), now also implemented in the Android and HarmonyOS hosts.
This is a system widget extension, separate from the existing Tauri quick window.

## Compile without an Apple account

From the repository root, with full Xcode selected using `DEVELOPER_DIR` (AppIntents metadata requires Xcode):

```sh
python3 scripts/package-macos-widgets.py --output outputs/macos-widgets --arch universal
```

This compiles the extension and the in-process Swift reload bridge for Apple Silicon
and Intel. It does not install, register, sign with an Apple identity, or change
the day-to-day app. `result.json` records that distinction.

The extension must link with `-e _NSExtensionMain`, matching Xcode's
`com.apple.product-type.app-extension` entry point. `-application-extension`
alone only limits available APIs: it does not set up the XPC entry point.
Launching Swift's generated `main` directly crashed before descriptor discovery
on macOS 27 even though compilation, signing and PlugInKit registration passed.
Keep this linker option out of the dynamic reload library and render preview.

Synthetic SwiftUI render previews can be generated without reading a workspace:

```sh
xcrun swiftc -parse-as-library -target arm64-apple-macos14.0 -D WIDGET_PREVIEW \
  native/macos-widgets/LifeLogWidgets.swift native/macos-widgets/HabitWidgets.swift \
  native/macos-widgets/Preview.swift \
  -o outputs/macos-widgets/preview
outputs/macos-widgets/preview outputs/macos-widgets
```

These images validate native view rendering, not desktop gallery registration,
system sizing, App Group access, or cold-start links.

## Sign an explicit staging app

When a matching existing Apple signing identity is available, build the Tauri
host and copy its `.app` into an isolated staging directory, then run:

```sh
python3 scripts/package-macos-widgets.py --output outputs/macos-widgets-signed \
  --app /absolute/path/to/staging/LifeLog.app \
  --team YOURTEAMID --identity 'Your existing Apple signing identity'
```

The script rejects Applications directories and ad-hoc signing for embedding,
checks the identity's team, adds the extension under `Contents/PlugIns`, preserves
host entitlements, registers the `lifelog` URL scheme and verifies the staged
signatures. It does not install, notarize, upload, create a certificate or export
a key. Use `--bundle-id` and `--scheme` matching an isolated QA host when testing.

The macOS App Group is `TEAMID.app.timeflow.desktop.widgets`; host and extension
must share it. See Apple's [App Group container documentation](https://developer.apple.com/documentation/xcode/accessing-app-group-containers)
and [WidgetKit extension documentation](https://developer.apple.com/documentation/widgetkit/creating-a-widget-extension).
## Data and actions

- The host writes an atomic, bounded display snapshot into the shared container.
  The extension does not open workspace files, credentials, backups or Git.
- Timer links carry a target token. Rust validates it and durably queues the
  action; the existing shared transaction commits before acknowledgement.
  Navigation links only request a page/form. Draft protection remains shared.
- Habit AppIntents use a bounded App Group inbox and durable receipts. The host
  commits existing shared transactions before acknowledging. If fully closed,
  the host is launched without activating or showing its main window. The
  payload-free Darwin notification immediately wakes the host; the existing local
  watcher remains a recovery fallback. No new daemon or network loop.
- Xcode builds both Swift sources, extracts AppIntents metadata and bundles
  localized configuration strings. Packaging rejects missing metadata.
- The host loads its signed `Contents/Frameworks/LifeLogWidgetBridge.dylib` and
  calls WidgetCenter in the host process after publication. A separate executable
  was rejected with ChronoCore error 10 because it did not have the containing
  app's identity. Identical display projections skip repeated writes/reloads;
  failed publication remains retryable. The library adds no background process.
- Interactive habit controls use `invalidatableContent` while their transaction
  is in progress; displayed totals still come from committed data, not guesses.
- With the host fully closed, the last snapshot remains visible. The cards do
  not promise continuously ticking totals or independent midnight recomputation.
  Opening LifeLog refreshes the snapshot; WidgetKit controls redraw timing.
- Without a valid group configuration, the host keeps working normally and an
  add-widget request reports that this installation has not enabled widgets.

`cargo test --manifest-path src-tauri/Cargo.toml widgets::tests` checks durable
requests, duplicate/stale links, workspace changes, and preservation of a damaged
cache. Physical desktop behaviour is a separate later acceptance step.

Habit behavior, limits and current acceptance: [system widgets](../../docs/WIDGETS.zh-CN.md).

For a QA rebuild of the same release, `--build-number 63.1` can increase the
extension version. Before replacing an already registered QA extension, quit
the QA host and stop only its old extension process. Updating bundle files while
an old extension is retained may return old descriptors and cause WidgetKit's
“Bundle version did not match” error. Do not reset global LaunchServices or
terminate unrelated widget processes.
