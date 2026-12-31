//! Line-oriented JSON bridge over the git-cache transport (for verification
//! scripts and headless hosts). Reads one request (`{target, command}`) per
//! stdin line and prints `REPLY {"data": ...}` or `REPLY {"failure": code}`.
use serde_json::{json, Value};
use std::io::{BufRead, Write};

fn main() {
    let root = std::env::var("LIFELOG_GIT_CACHE_ROOT")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir().join("lifelog-git-cache-stdio"));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).expect("create cache root");
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    for line in std::io::stdin().lock().lines() {
        let line = line.expect("read stdin");
        let response = match serde_json::from_str::<Value>(&line) {
            Ok(request) => match lifelog_git_cache::execute(&root, request, None) {
                Ok(data) => json!({"data": data}),
                Err(code) => json!({"failure": code}),
            },
            Err(_) => json!({"failure": "git.invalidRequest"}),
        };
        writeln!(out, "REPLY {response}").expect("write reply");
        out.flush().expect("flush");
    }
    let _ = std::fs::remove_dir_all(&root);
}
