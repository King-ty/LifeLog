**[简体中文](../zh-CN/BUILD.md)**

# Build LifeLog

All graphical builds compile the portable Rust calculations to WebAssembly. Install stable Rust and run `rustup target add wasm32-unknown-unknown` once for the active toolchain. After `npm ci`, both `npm run dev` and `npm run build` build the module automatically. Run `npm run core:check` to compare interval coverage, times and dates with TypeScript. Restart the dev server after editing Rust. Deploy the entire `dist-web` directory, including the hashed Wasm asset, and serve `.wasm` as `application/wasm`. Visitors need only a browser.

Start with Node.js 22.13+, npm and Git. Run `npm ci` at the repository root. Native builds require Rust and the platform SDKs. Building the Git module on macOS, iOS, Android and HarmonyOS also needs Perl, Make and a C compiler. Linux requires OpenSSL and D-Bus development headers and pkg-config (`libssl-dev libdbus-1-dev pkg-config` on Ubuntu). Keep SDK paths, signing material and packages outside source control.

| Target | Command | Requirements |
| --- | --- | --- |
| Web | `npm run dev` or `npm run build`, then `npm run start` to preview | Browser |
| macOS 14+ | `npm run desktop:build` | Apple command line tools and Rust. [System widgets](../../native/macos-widgets/README.md) require full Xcode and matching identities. |
| Windows x64 | `npm run windows:build` | MSVC C++ tools, Windows SDK, Rust and WebView2. Cross-checks with cargo-xwin on macOS do not replace the Windows installer build. |
| Android 8+ arm64 | `npm run android:build` | JDK, Android SDK and NDK, Rust targets. Run `npm run mobile:doctor -- --target android`. |
| iOS 16.4+ | `npm run ios:prepare` followed by `npm run ios:build -- --debug --target aarch64-sim --ci` | macOS, Xcode, Simulator runtime, XcodeGen, CocoaPods and Rust targets. Widgets require iOS 17+. |
| HarmonyOS NEXT | `npm run harmony:prepare`, then build `harmonyos` with DevEco | DevEco Studio or official CLI, HarmonyOS SDK, device signing and capabilities. Check `harmonyos/build-profile.json5` for API levels. |
| CLI | `npm run cli:build -- <target>` | Rust and a C toolchain. Use LLVM clang-cl with MSVC on Windows. Install pkg-config and the D-Bus development headers on Linux. |

Use `npm run android:build -- --debug --apk` for a debug APK. The build and development commands select the NDK's `llvm-ranlib` for arm64 on a clean build. Set `NDK_HOME` to pin an NDK. Explicit `RANLIB` overrides take precedence.

Use the standard debug APK on ARM64 Android SDK emulators. LifeLog selects the portable CPU path there before the native library loads. Physical devices keep automatic CPU detection. See [Android acceptance](../testing/ANDROID.md) for cold-start and native Git checks.

Use the right frontend for each host. The generated projects and assets live in `src-tauri/gen`, `dist-web`, `dist-desktop`, `dist-mobile` and `harmonyos/entry/src/main/resources/rawfile/web`. Rebuild after shared UI changes. See [mobile hosts](../../native/README.md), [iOS signing and widgets](../../native/ios/README.md) and [HarmonyOS](../../harmonyos/README.md).

The [metadata generator](../../scripts/build-cli-contract.mjs) reads the shared help, protocol and translations at build time. The [standalone CLI](../../native/cli-host/src/standalone/main.rs) compiles the commands and shared backend into one Rust executable. It includes no script engine. Use `node --experimental-strip-types scripts/build-cli-contract.mjs` before a direct Cargo build with the `standalone` feature. The npm build runs this step automatically. Build on the target OS. For a universal macOS bundle, install both Rust targets with `rustup target add aarch64-apple-darwin x86_64-apple-darwin` and run `node scripts/bundle-gui-cli.mjs macos`. Windows uses `node scripts/bundle-gui-cli.mjs windows`. On Debian or Ubuntu, install `pkg-config` and `libdbus-1-dev` for the system keyring.

CLI targets include `macos-arm64`, `macos-x64`, `linux-x64` and `windows-x64`. To run from source, build the native host with `cargo build --locked --manifest-path native/cli-host/Cargo.toml`, then run `npm run cli -- help`. Rebuild the host after native changes. The source CLI prefers the most recently modified local debug or release host. You can pin a specific build with `LIFELOG_HOST_BIN` or `--host-bin`. The standalone CLI embeds its own host. Try the examples in `outputs/releases/<version>/cli/README.txt` from a new empty directory. See [installation and migration](INSTALL.md) and [skill discovery](AGENT-SKILL.md).

The following developer test manuals are in Chinese. [Acceptance fixtures](../testing/ACCEPTANCE.md) · [Performance](../testing/PERFORMANCE.md) · [Web](../testing/WEB.md) · [macOS](../testing/MACOS.md) · [Windows](../testing/WINDOWS.md) · [Android](../testing/ANDROID.md) · [iOS](../testing/IOS.md) · [HarmonyOS](../testing/HARMONYOS.md).

## Web deployment

The default base path is `./`. For a project site, substitute its actual subpath in this example.

```sh
TIMEFLOW_WEB_BASE=/LifeLog/ npm run build
npm run build:check -- dist-web
```

Publishing requires separate approval. To use the repository's Pages setup, select GitHub Actions as the source and manually start the [Pages workflow](../../.github/workflows/pages.yml). It derives the base from the repository name. On another static host, publish only the verified contents of `dist-web`. Include `.nojekyll` on a separate Pages branch. Compare `buildId` in the deployed `lifelog-build.json` with the local artifact. Check updates and offline relaunch in an isolated browser profile.

Projects under the same origin share site storage. Use a dedicated domain or avoid saving tokens on a shared origin. Before deploying, seed a workspace with the currently deployed release and verify it after switching builds. See the [Web upgrade check in Chinese](../testing/WEB.md#从已发布版本升级).

## Release maintenance

Keep platform versions aligned with `release-candidate.json`. Run `npm run verify` for a candidate and record native builds and device checks separately. Follow the [contribution guide](../../CONTRIBUTING.md).

Run the [release workflow](../../.github/workflows/release.yml) manually on the branch under review to rehearse the Windows x64, universal macOS and CLI builds. The manual run checks the v0.4.1 Windows upgrade and produces a temporary `verified-packages` workflow artifact with installers, CLI binaries, install scripts, notices and checksums. It has read-only repository permissions and skips publishing. Only pushing a `v*` tag matching the package version enables the separate publish job. Deploy Web separately. Sign Android locally and verify version, certificate and checksums. Keep signing files outside the repository. Provide `LIFELOG_RELEASE_KEYSTORE`, `LIFELOG_RELEASE_PASSWORD_FILE` and `LIFELOG_RELEASE_KEY_ALIAS` to the [signing script](../../scripts/sign-android-release.mjs). HarmonyOS distribution goes through AppGallery. iOS requires signing and review. Publish notes in both languages, link to documentation at the actual release tag and check `SHA256SUMS.txt` against the attached files.
