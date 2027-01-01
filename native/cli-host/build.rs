// Compile only our own bundled source, once at build time. The build host and
// supported targets use the same pinned QuickJS version and byte order.
#[cfg(feature = "standalone")]
fn main() {
    use rquickjs::{Context, Module, Runtime, WriteOptions};
    use std::{env, fs, path::PathBuf};
    println!("cargo:rerun-if-changed=target/embedded/contract.json");
    let js = PathBuf::from("target/embedded/lifelog.js");
    println!("cargo:rerun-if-changed={}", js.display());
    assert_eq!(
        env::var("CARGO_CFG_TARGET_ENDIAN").unwrap(),
        if cfg!(target_endian = "little") {
            "little"
        } else {
            "big"
        }
    );
    let code = fs::read(js).expect("First run node scripts/bundle-cli-source.mjs");
    let rt = Runtime::new().unwrap();
    rt.set_max_stack_size(4 * 1024 * 1024);
    let context = Context::full(&rt).unwrap();
    let image = context.with(|ctx| {
        let module = Module::declare(ctx, "lifelog", code).expect("compile CLI");
        module
            .write(WriteOptions {
                strip_source: true,
                strip_debug: true,
                ..Default::default()
            })
            .unwrap()
    });
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("lifelog.qbc"),
        image,
    )
    .unwrap();
}
#[cfg(not(feature = "standalone"))]
fn main() {
    println!("cargo:rerun-if-changed=build.rs");
}
