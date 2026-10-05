# iOS widget store

Small C ABI static library for the WidgetKit extension. `src/lib.rs` includes
the host's existing `src-tauri/src/storage.rs` and `backups.rs` by path: edit
those canonical modules rather than creating a separate persistence protocol.

The ABI supports snapshot read and CAS commit with automatic backup. Returned
UTF-8 JSON is owned by Rust and must be released using `lifelog_widget_free`.
Pointers are provided only by the trusted Swift extension, never by the WebView.
No Tauri, credentials, network requests or background service is linked.

Xcode's pre-build phase uses `scripts/build-ios-widget.mjs --native` to select
the device/simulator target. `Cargo.lock` is checked in for reproducible builds.
Run `cargo test --manifest-path native/ios-widget-store/Cargo.toml --locked` for
the canonical store's existing tests. A few unused-host-method warnings are
expected because the extension exposes only read/commit, not Git locking APIs.
