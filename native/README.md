# TimeFlow mobile host

In-repository Tauri plugin for Android and iOS. Business rules, data files,
GitHub/Gitee sync and conflict resolution remain in the shared TypeScript/Rust layers.

Android uses Android Keystore AES-GCM, Storage Access Framework, AlarmManager and
NotificationManager. iOS uses Keychain, UIDocumentPicker, NWPathMonitor and
UNUserNotificationCenter. Credentials never enter the workspace or JSON exports.

Run `npm run android:prepare` or `npm run ios:prepare` from the repository root.
Generated projects and build products stay ignored. The preparation script installs
shared brand icons and fixes the relative CLI invocation in the generated project.

Android instrumented tests in `android-tests` are copied into the generated app.
Run them only on a disposable QA emulator: `connectedArm64DebugAndroidTest`.
They exercise real Keystore authentication, real OS alarm delivery/cancellation,
and system-bar/cutout/keyboard inset dispatch;
the alarm test grants permissions only to the isolated test app. They are not a
substitute for manufacturer-specific background behavior and physical-device UI QA.

See [platform build guide](../docs/ALL-PLATFORMS.zh-CN.md) for build prerequisites, artifacts and verification.

Android now provides statistics + record, agenda, and note AppWidgets; legacy
receiver identities remain upgrade-compatible. See
[widget architecture](../docs/WIDGETS.zh-CN.md).
The separate [macOS WidgetKit extension](macos-widgets/README.md) supports
compile-only checks without an Apple account.
