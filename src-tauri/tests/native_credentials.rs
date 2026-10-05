//! Explicit native-OS integration check; never uses the application's real vault.
#![cfg(not(any(target_os = "android", target_os = "ios")))]

struct TemporaryEntry(keyring::Entry);

impl Drop for TemporaryEntry {
    fn drop(&mut self) {
        let _ = self.0.delete_credential();
    }
}

#[test]
#[ignore = "Requires an explicitly authorized, unlocked OS credential service"]
fn native_vault_roundtrip_replace_and_delete() {
    assert_eq!(
        std::env::var("TIMEFLOW_NATIVE_CREDENTIAL_QA").as_deref(),
        Ok("1"),
        "Run only in an isolated native credential QA session"
    );
    let account = format!("qa-{}", uuid::Uuid::new_v4());
    let temporary =
        TemporaryEntry(keyring::Entry::new("app.timeflow.native-credential-qa", &account).unwrap());
    assert!(matches!(
        temporary.0.get_password(),
        Err(keyring::Error::NoEntry)
    ));
    temporary.0.set_password("synthetic-中文-🌊").unwrap();
    let reopened = keyring::Entry::new("app.timeflow.native-credential-qa", &account).unwrap();
    assert_eq!(reopened.get_password().unwrap(), "synthetic-中文-🌊");
    reopened.set_password("synthetic-replaced").unwrap();
    assert_eq!(temporary.0.get_password().unwrap(), "synthetic-replaced");
    reopened.delete_credential().unwrap();
    assert!(matches!(
        temporary.0.get_password(),
        Err(keyring::Error::NoEntry)
    ));
}
