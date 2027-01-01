# TimeFlow mobile host

In-repository Tauri plugin for Android and iOS. Business rules, data files,
GitHub/Gitee sync and conflict resolution remain in the shared TypeScript/Rust layers.

Android uses Android Keystore AES-GCM, Storage Access Framework, AlarmManager and
NotificationManager. iOS uses Keychain, UIDocumentPicker, NWPathMonitor and
UNUserNotificationCenter. Credentials never enter the workspace or JSON exports.

Run `npm run android:prepare` or `npm run ios:prepare` from the repository root.
Generated projects and build products stay ignored. The preparation script installs
shared brand icons and fixes the relative CLI invocation in the generated project.

### Git transport

The installed apps use [the shared Rust cache](git-cache/src/lib.rs).
Run `cargo test --locked --manifest-path native/git-cache/Cargo.toml --lib`
and `node --experimental-strip-types scripts/verify-native-git.mjs` from the
repository root. The second command starts a disposable Git HTTP server on
loopback. Only the test build accepts this endpoint. Use a blank simulator
for app tests.

Use the standard ARM64 debug APK for the Android SDK emulator. On ARM64
ranchu SDK images the application selects the portable OpenSSL CPU path
before the main activity or a cold widget can load the native library.
Physical devices keep normal CPU feature detection. The locked Android
OpenSSL build disables stdio. The native Git transport reads only the
platform system CA directory and registers its roots in memory. TLS
certificate and hostname verification stay enabled.

Android instrumented tests in `android-tests` are copied into the generated app.
Run them only on a disposable QA emulator: `connectedArm64DebugAndroidTest`.
They exercise real Keystore authentication, real OS alarm delivery/cancellation,
and system-bar/cutout/keyboard inset dispatch;
the alarm test grants permissions only to the isolated test app. They are not a
substitute for manufacturer-specific background behavior and physical-device UI QA.

See [platform build guide](../docs/en/BUILD.md) for build prerequisites, artifacts and verification.

Android now provides statistics + record, agenda, and note AppWidgets; legacy
receiver identities remain upgrade-compatible. See
[widget architecture](../docs/en/WIDGETS.md).
The separate [macOS WidgetKit extension](macos-widgets/README.md) supports
compile-only checks without an Apple account.
