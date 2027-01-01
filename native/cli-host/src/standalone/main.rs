//! Dispatch native commands before constructing the compatibility runtime.
//! Both entry points use the same Host and on-disk transaction protocol.
mod calendar;
mod codec;
mod commands;
mod files;
mod http;

use lifelog_cli_host::Host;
use rquickjs::{function::Func, Context, Ctx, Function, Module, Runtime};
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    io::{self, IsTerminal, Write},
    time::{Duration, Instant},
};

thread_local! {
    static SESSION: RefCell<Option<Host>> = const {RefCell::new(None)};
}
fn session(dir: String, cache: String, ephemeral: bool) {
    SESSION.with(|slot| {
        *slot.borrow_mut() = Some(Host::new(Some(dir.into()), Some(cache.into()), ephemeral))
    });
}
fn finish() {
    SESSION.with(|slot| slot.borrow_mut().take());
}

fn invoke(command: String, args: String) -> String {
    SESSION.with(|slot| {
        let session = slot.borrow();
        match session
            .as_ref()
            .ok_or_else(|| "host.stopped".to_string())
            .and_then(|host| {
                let payload =
                    serde_json::from_str(&args).map_err(|_| "invalid.arguments".to_string())?;
                host.call(&command, payload)
            }) {
            Ok(data) => data.to_string(),
            Err(error) => format!("!{}", error),
        }
    })
}

fn environment() -> String {
    let mut vars = serde_json::Map::new();
    for key in [
        "LANG",
        "LC_ALL",
        "LC_MESSAGES",
        "TIMEFLOW_LANG",
        "TIMEFLOW_DIR",
        "LIFELOG_SYNC_TOKEN",
        "TIMEFLOW_GITHUB_TOKEN",
        "LIFELOG_HOST_TRACE",
        "LIFELOG_HOST_EPHEMERAL_VAULT",
        "NODE_ENV",
    ] {
        if let Ok(v) = std::env::var(key) {
            vars.insert(key.to_owned(), Value::String(v));
        }
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(std::path::PathBuf::from)
        .or_else(std::env::home_dir);
    vars.insert("HOME".into(), json!(home));
    let platform = match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    };
    json!({"env":vars,"platform":platform,"arch":if cfg!(target_arch="aarch64"){"arm64"}else{"x64"},
        "argv":std::env::args_os().map(|s|s.to_string_lossy().into_owned()).collect::<Vec<_>>(),
        "pid":std::process::id(),"cwd":std::env::current_dir().ok(),"tmp":std::env::temp_dir(),
        "ttyIn":io::stdin().is_terminal(),"ttyOut":io::stdout().is_terminal(),"ttyErr":io::stderr().is_terminal(),
        "timeZone":jiff::tz::TimeZone::system().iana_name().unwrap_or("UTC")
    }).to_string()
}

fn output(stderr: bool, text: String) -> rquickjs::Result<()> {
    if stderr {
        io::stderr().lock().write_all(text.as_bytes())?;
    } else {
        io::stdout().lock().write_all(text.as_bytes())?;
    }
    Ok(())
}
fn line() -> rquickjs::Result<String> {
    io::stderr().flush()?;
    let mut s = String::new();
    io::stdin().read_line(&mut s)?;
    Ok(s.trim_end_matches(['\r', '\n']).into())
}
fn run(ctx: Ctx<'_>) -> rquickjs::Result<i32> {
    let globals = ctx.globals();
    let now = Instant::now();
    globals.set("__environment", Func::from(environment))?;
    globals.set("__session", Func::from(session))?;
    globals.set("__finish", Func::from(finish))?;
    globals.set("__invoke", Func::from(invoke))?;
    globals.set("__output", Func::from(output))?;
    globals.set("__line", Func::from(line))?;
    globals.set(
        "__now",
        Func::from(move || now.elapsed().as_secs_f64() * 1000.0),
    )?;
    globals.set(
        "__wait",
        Func::from(|ms: u32| std::thread::sleep(Duration::from_millis(u64::from(ms.min(1000))))),
    )?;
    calendar::register(&ctx)?;
    codec::register(&ctx)?;
    files::register(&ctx)?;
    http::register(&ctx)?;
    // SAFETY: build.rs creates this immutable image from the bundled CLI
    // with the identical engine and endianness. No files or user input
    // can supply bytecode at run time.
    let image = include_bytes!(concat!(env!("OUT_DIR"), "/lifelog.qbc"));
    let module = unsafe { Module::load(ctx.clone(), image) }?;
    let (_module, pending) = module.eval()?;
    pending.finish::<()>()?;
    let tick = globals.get::<_, Function>("__tick")?;
    loop {
        ctx.drain_jobs().map_err(|_| rquickjs::Error::Exception)?;
        if let Some(code) = globals.get::<_, Option<i32>>("__exitCode")? {
            return Ok(code);
        }
        if !tick.call::<_, bool>(())? {
            return Err(rquickjs::Error::Unknown);
        }
    }
}

fn execute() -> rquickjs::Result<i32> {
    if let Some(reply) = commands::dispatch() {
        if std::env::var("LIFELOG_HOST_TRACE").as_deref() == Ok("1") {
            eprintln!("[lifelog-cli] native");
        }
        return Ok(reply.finish());
    }
    let rt = Runtime::new()?;
    rt.set_max_stack_size(4 * 1024 * 1024);
    let context = Context::full(&rt)?;
    context.with(run)
}
fn main() {
    // Windows' default executable stack can be smaller than the VM limit.
    let result = std::thread::Builder::new()
        .stack_size(12 * 1024 * 1024)
        .spawn(execute)
        .ok()
        .and_then(|h| h.join().ok())
        .and_then(Result::ok);
    let _ = io::stdout().flush();
    std::process::exit(result.unwrap_or_else(|| {
        eprintln!("lifelog: cli.runtime");
        2
    }));
}
