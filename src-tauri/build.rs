fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/notifications.m");
        println!("cargo:rerun-if-changed=src/widgets.m");
        cc::Build::new()
            .file("src/notifications.m")
            .file("src/widgets.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("timeflow_notifications");
        for framework in ["Foundation", "AppKit", "UserNotifications"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    tauri_build::build()
}
