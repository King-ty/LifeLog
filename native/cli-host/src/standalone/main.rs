//! One native command per invocation, with a common file store and Git transport.
mod commands;
mod http;

use std::io::{self, Write};

fn execute() -> i32 {
    let reply = commands::dispatch();
    if std::env::var("LIFELOG_HOST_TRACE").as_deref() == Ok("1") {
        eprintln!("[lifelog-cli] native");
    }
    reply.finish()
}

fn main() {
    // Keep the same bounded stack on all targets, including Windows, when
    // validating deeply nested archives and conflict candidates.
    let result = std::thread::Builder::new()
        .stack_size(12 * 1024 * 1024)
        .spawn(execute)
        .ok()
        .and_then(|handle| handle.join().ok());
    let _ = io::stdout().flush();
    std::process::exit(result.unwrap_or_else(|| {
        eprintln!("lifelog: cli.runtime");
        2
    }));
}
