# LifeLog HarmonyOS host

Stage-model ArkUI host for HarmonyOS NEXT / 5 / 6. ArkWeb loads the bundled React UI. Native adapters provide sandbox files, Asset Store credentials, document pickers, network state, back navigation, reminders and system cards. Tokens never enter workspace backups.

Run `npm run harmony:prepare` at the repository root, then open this directory in DevEco Studio. SDK/API targets are in `build-profile.json5`. The official DevEco CLI can build with `devecocli build`; unsigned output is under `entry/build/default/outputs/default`. Frontend and widget runtime resources are generated and ignored.

Configure your own developer account, device registration, signing profile and reminder capability. Note that DevEco's automatically generated signing profile does not include the agent reminder capability (`com.huawei.service.notification.agentreminder`); without it, scheduled reminders fail with `1700002`. Create a debug profile manually in the Huawei developer console after the capability is approved, and point `signingConfigs` at the downloaded `.p7b`. Signing configurations in source intentionally contain no identities. Use an ignored staging project for signing; do not commit private keys, certificates, profiles, passwords, device IDs or IDE-local paths. A device-bound debug HAP is not a universal public installer.

The host and cards reuse the shared transactions, stable IDs, local backup and durable action receipt mechanisms. Node bridge tests do not replace the HarmonyOS compiler or real device checks. See [platform builds](../docs/ALL-PLATFORMS.zh-CN.md), [widgets](../docs/WIDGETS.zh-CN.md), [verified scope](../docs/STATUS.zh-CN.md) and [HarmonyOS device testing](../docs/HARMONYOS-TESTING.zh-CN.md).
