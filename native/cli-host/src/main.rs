//! Headless RPC host sharing the GUI's storage, Git transport, credentials and
//! ZIP spools. One JSON object per stdin line (`{id, cmd, args}`) yields
//! `{id, data}` or `{id, error}` (camelCase args, mirroring Tauri commands).
use lifelog_cli_host::Host;
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::PathBuf;

fn main() {
    let mut explicit = None;
    let mut cache = None;
    let mut ephemeral_vault = false;
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        match arg.to_string_lossy().as_ref() {
            "--dir" => explicit = args.next().map(PathBuf::from),
            "--cache-dir" => cache = args.next().map(PathBuf::from),
            "--ephemeral-vault" => ephemeral_vault = true,
            _ => {
                eprintln!("lifelog-host: unknown argument");
                std::process::exit(2);
            }
        }
    }
    let host = Host::new(explicit, cache, ephemeral_vault);
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    for line in std::io::stdin().lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        if line.trim().is_empty() {
            continue;
        }
        let request: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => {
                writeln!(out, "{}", json!({"id": null, "error": "invalid.request"})).ok();
                out.flush().ok();
                continue;
            }
        };
        let id = request.get("id").cloned().unwrap_or(Value::Null);
        let cmd = request.get("cmd").and_then(Value::as_str).unwrap_or("");
        let args = request.get("args").cloned().unwrap_or(Value::Null);
        let reply = match host.call(cmd, args) {
            Ok(data) => json!({"id": id, "data": data}),
            Err(error) => json!({"id": id, "error": error}),
        };
        if writeln!(out, "{reply}").and_then(|()| out.flush()).is_err() {
            break;
        }
    }
}
