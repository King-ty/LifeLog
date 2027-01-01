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
        read_roots(folder, add_android_root)?;
    }
    #[cfg(target_env = "ohos")]
    install_roots(_root, _system_roots.ok_or_else(super::invalid)?)?;
    READY.set(()).map_err(|_| super::invalid())?;
    Ok(())
}

// Read only the platform's public system CA store. No app-supplied certificate
// or peer-verification callback can grant trust to a server.
#[cfg(any(target_os = "android", target_env = "ohos", test))]
fn read_roots(folder: &Path, mut add: impl FnMut(&[u8]) -> Result<()>) -> Result<()> {
    use std::fs;
    if !folder.is_absolute() || !folder.is_dir() {
        return Err(super::invalid());
    }
    let mut count = 0;
    for item in fs::read_dir(folder)? {
        let item = item?;
        if !item.file_type()?.is_file() || item.metadata()?.len() > 128 * 1024 {
            continue;
        }
        let pem = fs::read(item.path())?;
        if pem.starts_with(b"-----BEGIN CERTIFICATE-----") {
            add(&pem)?;
            count += 1;
        }
    }
    if count == 0 {
        return Err(super::invalid());
    }
    Ok(())
}

// Android stores one PEM certificate per file, followed by a text dump.
// The Android build of openssl-src sets OPENSSL_NO_STDIO. Keep TLS peer and
// hostname checks in libgit2 and feed its X509 store from a memory BIO.
#[cfg(target_os = "android")]
fn add_android_root(pem: &[u8]) -> Result<()> {
    use openssl_sys as ssl;
    use std::ptr::null_mut;
    let len = i32::try_from(pem.len())?;
    // SAFETY: initialize holds SERIAL. The read-only BIO borrows pem only
    // until BIO_free_all. The parsed X509 owns its data and the store takes
    // a reference on success, so our reference is freed on either outcome.
    unsafe {
        let bio = ssl::BIO_new_mem_buf(pem.as_ptr().cast(), len);
        if bio.is_null() {
            return Err(super::invalid());
        }
        let cert = ssl::PEM_read_bio_X509(bio, null_mut(), None, null_mut());
        ssl::BIO_free_all(bio);
        if cert.is_null() {
            return Err(super::invalid());
        }
        let rc = libgit2_sys::git_libgit2_opts(libgit2_sys::GIT_OPT_ADD_SSL_X509_CERT as i32, cert);
        ssl::X509_free(cert);
        if rc != 0 {
            return Err(super::invalid());
        }
    }
    Ok(())
}

#[cfg(target_env = "ohos")]
fn install_roots(root: &Path, folder: &Path) -> Result<()> {
    use std::{fs, io::Write};
    fs::create_dir_all(root)?;
    let file = root.join("system-ca.pem");
    if file.is_symlink() {
        return Err(super::invalid());
    }
    let mut out = fs::File::create(&file)?;
    let written = read_roots(folder, |pem| {
        out.write_all(pem)?;
        out.write_all(b"\n")?;
        Ok(())
    });
    drop(out);
    if let Err(err) = written {
        let _ = fs::remove_file(file);
        return Err(err);
    }
    // SAFETY: initialize() holds the process-wide libgit2 mutex.
    let installed = unsafe { git2::opts::set_ssl_cert_file(&file) };
    let _ = fs::remove_file(file);
    installed?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::read_roots;
    use std::fs;

    #[test]
    fn root_reader_rejects_empty_stores_and_propagates_installation_failures() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("ignored"), "not a PEM file").unwrap();
        let mut oversized = b"-----BEGIN CERTIFICATE-----".to_vec();
        oversized.resize(128 * 1024 + 1, 0);
        fs::write(root.join("oversized"), oversized).unwrap();
        assert!(read_roots(root, |_| panic!("unexpected root")).is_err());

        // Only the reader is under test. No synthetic root is installed.
        let pem = b"-----BEGIN CERTIFICATE-----\nfixture\n-----END CERTIFICATE-----\n";
        fs::write(root.join("root.0"), pem).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("root.0"), root.join("alias")).unwrap();
        let mut seen = 0;
        read_roots(root, |bytes| {
            assert_eq!(bytes, pem);
            seen += 1;
            Ok(())
        })
        .unwrap();
        assert_eq!(seen, 1);
        assert!(read_roots(root, |_| Err("install failed".into())).is_err());
    }
}
