# LifeLog HarmonyOS host

Stage-model ArkUI host for HarmonyOS NEXT / 5 / 6. ArkWeb loads the bundled React UI. Native adapters provide sandbox files, Asset Store credentials, document pickers, network state, back navigation, reminders and system cards. Tokens never enter workspace backups.

Install Perl, Make, Rust and the DevEco SDK. Set `OHOS_NDK_HOME` to the SDK's `default/openharmony/native` directory and run `rustup target add aarch64-unknown-linux-ohos`. Run `npm run harmony:prepare` at the repository root, then `ohpm install --all` in this directory and open it in DevEco Studio. Without the SDK, preparation generates only the frontend and widget resources. Verify that the HAP contains `libs/arm64-v8a/liblifelog_git.so` before installing it. Git uses system CA certificates on API 18 and later. Hosts without access to that store use the provider API.

SDK/API targets are in `build-profile.json5`. The official DevEco CLI can build with `devecocli build`. Unsigned output is under `entry/build/default/outputs/default`. Generated resources and native binaries are ignored.

Configure your own developer account, device registration, signing profile and reminder capability. Note that DevEco's automatically generated signing profile does not include the agent reminder capability (`com.huawei.service.notification.agentreminder`); without it, scheduled reminders fail with `1700002`. Create a debug profile manually in the Huawei developer console after the capability is approved, and point `signingConfigs` at the downloaded `.p7b`. Signing configurations in source intentionally contain no identities. Use an ignored staging project for signing; do not commit private keys, certificates, profiles, passwords, device IDs or IDE-local paths. A device-bound debug HAP is not a universal public installer.

The host and cards reuse the shared transactions, stable IDs, local backup and durable action receipt mechanisms. Node bridge tests do not replace the HarmonyOS compiler or real device checks. See [platform builds](../docs/en/BUILD.md), [widgets](../docs/en/WIDGETS.md) and [HarmonyOS device testing](../docs/testing/HARMONYOS.md).
