use super::Result;
use std::{path::Path, sync::OnceLock};

static READY: OnceLock<()> = OnceLock::new();

pub(super) fn initialize(_root: &Path, _system_roots: Option<&Path>) -> Result<()> {
    if READY.get().is_some() {
        return Ok(());
    }
    // SAFETY: This crate is the only libgit2 caller in the app. Its process
    // mutex serializes all entrypoints and initialization precedes Git I/O.
    unsafe {
        git2::opts::set_server_connect_timeout_in_milliseconds(10_000)?;
        git2::opts::set_server_timeout_in_milliseconds(45_000)?;
    }
    #[cfg(target_os = "android")]
    {
        let folder = [
            "/apex/com.android.conscrypt/cacerts",
            "/system/etc/security/cacerts",
        ]
        .into_iter()
        .map(Path::new)
        .find(|p| p.is_dir())
        .ok_or_else(super::invalid)?;
        install_roots(_root, folder)?;
    }
    #[cfg(target_env = "ohos")]
    install_roots(_root, _system_roots.ok_or_else(super::invalid)?)?;
    READY.set(()).map_err(|_| super::invalid())?;
    Ok(())
}

// Read only the platform's public system CA store. No app-supplied certificate
// or peer-verification callback can grant trust to a server.
#[cfg(any(target_os = "android", target_env = "ohos"))]
fn install_roots(root: &Path, folder: &Path) -> Result<()> {
    use std::{fs, io::Write};
    if !folder.is_absolute() || !folder.is_dir() {
        return Err(super::invalid());
    }
    fs::create_dir_all(root)?;
    let file = root.join("system-ca.pem");
    if file.is_symlink() {
        return Err(super::invalid());
    }
    let mut out = fs::File::create(&file)?;
    let mut count = 0;
    for item in fs::read_dir(folder)? {
        let item = item?;
        if !item.file_type()?.is_file() || item.metadata()?.len() > 128 * 1024 {
            continue;
        }
        let pem = fs::read(item.path())?;
        if pem.starts_with(b"-----BEGIN CERTIFICATE-----") {
            out.write_all(&pem)?;
            out.write_all(b"\n")?;
            count += 1;
        }
    }
    if count == 0 {
        return Err(super::invalid());
    }
    drop(out);
    // SAFETY: initialize() holds the process-wide libgit2 mutex.
    let installed = unsafe { git2::opts::set_ssl_cert_file(&file) };
    let _ = fs::remove_file(file);
    installed?;
    Ok(())
}
