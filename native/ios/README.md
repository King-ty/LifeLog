# iOS host

The plugin uses Keychain for credentials, document pickers for portable backups,
NWPathMonitor for connectivity and UserNotifications for scheduled reminders.

The application requires iOS 16.4 or later and full Xcode. `swiftc -frontend -parse`
only checks Swift syntax; it does not verify UIKit APIs, linking or signing.
Build and device acceptance are tracked in [the platform guide](../../docs/ALL-PLATFORMS.zh-CN.md).

Current scope: prepare and validate iOS locally. Publishing a Release,
changing repository visibility and TestFlight distribution are deferred.

The iOS 17+ WidgetKit extension provides record/statistics, agenda, note,
today-habits and single-habit cards. Start/stop and habit actions commit in the
extension without opening the app; editing links use a durable navigation inbox.
Both signed targets need the `group.app.timeflow.mobile` App Group. Workspace
migration copies once into that group before opening the Rust store, retaining
the private copy for recovery; credentials remain in the app's Keychain.
No widget networking or background Git credential access is added.

`ios:prepare` generates and embeds the extension, bundles the shared transaction
code for JavaScriptCore and configures the Rust static-library build phase.
The standalone harness can be run with
`node --experimental-strip-types scripts/check-ios-widget-runtime.mjs`; it uses
temporary synthetic files and compiles only for the local Mac host. This does
not establish iPhone gallery interaction or physical-device signing acceptance.
See [widget architecture](../../docs/WIDGETS.zh-CN.md) for architecture and remaining boundaries.

Project preparation uses XcodeGen, CocoaPods, libimobiledevice and (without
Xcode devicectl) ios-deploy on PATH. Run `npm run mobile:doctor -- --target ios`
to inspect prerequisites. Install an iOS Simulator runtime as well as the SDK;
Tauri checks the runtime even before a device build. `npm run ios:prepare`
refreshes the generated project and its brand assets without replacing signing
settings. This preparation step alone is not an iOS compilation result.

With Xcode and the tools above installed, build locally with:

```sh
export DEVELOPER_DIR="/path/to/Xcode.app/Contents/Developer"
npm run ios:build -- --debug --target aarch64-sim --ci
```

The build wrapper keeps Xcode's tools on PATH for Tauri subprocesses, without
changing global `xcode-select`. The app appears in
`src-tauri/gen/apple/build/arm64-sim/LifeLog.app`.
Keep Xcode's normal Simulator signing enabled: `--no-sign` omits simulated
application entitlements and makes real Keychain calls fail with -34018.
Do not manually add restricted device entitlements to an ad-hoc signature;
Xcode embeds the appropriate simulated entitlements during linking.

For the debug Simulator build, `scripts/smoke-ios.mjs SIMULATOR_UDID APP REPORT_DIR`
checks actual WKWebView rendering, native storage, Keychain, timer start/stop
and two process relaunches. It requires a dedicated, booted simulator whose
name starts with `LifeLog QA`. The driver is excluded from device and release
builds and rejects existing records/credentials. Do not run it against user data.

Physical-device acceptance and document/notification UI checks are tracked
separately from the simulated smoke results. Future public signing is described
in the deferred plan at [release status](../../docs/PUBLIC-RELEASE.zh-CN.md).
