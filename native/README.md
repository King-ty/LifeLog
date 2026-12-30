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

Some ARM64 emulator images report SVE2 without supporting the SVE probe in
OpenSSL. If an emulator stops with SIGILL in the OpenSSL CPU probe while
loading the app or on its first Git request, use the portable build below
for debugging. It uses the same locked OpenSSL source and system certificates. Set `NDK_HOME` first. The example uses Bash on a Mac.

```bash
set -eu
cargo fetch --locked --manifest-path native/git-cache/Cargo.toml --target aarch64-linux-android
src=$(cargo metadata --locked --format-version 1 --manifest-path native/git-cache/Cargo.toml --filter-platform aarch64-linux-android |
  node -e 'const p=JSON.parse(require("fs").readFileSync(0)).packages.find(p=>p.name==="openssl-src"); console.log(require("path").dirname(p.manifest_path))')
out=$(mktemp -d)
tools="$NDK_HOME/toolchains/llvm/prebuilt/darwin-x86_64/bin"
mkdir -p "$out"/{build,lib,include}
(
  cd "$out/build"
  export CC="$tools/aarch64-linux-android26-clang" AR="$tools/llvm-ar" RANLIB="$tools/llvm-ranlib"
  perl "$src/openssl/Configure" linux-aarch64 no-shared no-asm no-tests no-module no-legacy no-docs -fPIC -Os --prefix=/usr/local --openssldir=/etc/ssl
  make -s -j2 build_libs
  cp libcrypto.a libssl.a "$out/lib/"
  cp -R "$src/openssl/include/openssl" "$out/include/"
  cp -R include/openssl/. "$out/include/openssl/"
)
AARCH64_LINUX_ANDROID_OPENSSL_DIR="$out" AARCH64_LINUX_ANDROID_OPENSSL_NO_VENDOR=1 AARCH64_LINUX_ANDROID_OPENSSL_STATIC=1 npm run android:build -- --debug --ci
```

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
