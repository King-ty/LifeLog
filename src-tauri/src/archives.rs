//! Private, short-lived ZIP spools. Webviews exchange opaque handles and
//! bounded blocks only. Document locations come exclusively from a picker.
//! Pure I/O lives in `lifelog_store::archive_spool`; this file only binds it to
//! Tauri commands, pickers and mobile document intents.
use lifelog_store::archive_spool as spool;
use tauri::Manager;

const ERROR: &str = "storage.write";

fn staging(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|_| ERROR)?
        .join("zip-staging"))
}

#[tauri::command]
pub async fn archive_create(app: tauri::AppHandle) -> Result<String, String> {
    spool::create(&staging(&app)?)
}
#[tauri::command]
pub async fn archive_append(id: String, data: String) -> Result<(), String> {
    spool::append(&id, &data)
}
#[tauri::command]
pub async fn archive_discard(id: String) -> Result<(), String> {
    spool::discard(&id)
}

#[tauri::command]
pub async fn archive_save(app: tauri::AppHandle, id: String, name: String) -> Result<(), String> {
    if !name.ends_with(".zip")
        || name.len() > 180
        || name.contains(['/', '\\'])
        || name.chars().any(char::is_control)
    {
        return Err(ERROR.into());
    }
    let from = spool::path(&id)?;
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let target = app
            .dialog()
            .file()
            .set_file_name(&name)
            .add_filter("LifeLog ZIP", &["zip"])
            .blocking_save_file()
            .ok_or("file.cancelled")?
            .into_path()
            .map_err(|_| ERROR)?;
        spool::save_copy(&from, &target)
    }
    #[cfg(mobile)]
    {
        crate::mobile::perform(
            app,
            "exportFile",
            serde_json::json!({"name":name,"contents":"","archivePath":from}),
        )
        .await?;
        Ok(())
    }
}

#[cfg(mobile)]
#[tauri::command]
pub async fn archive_choose(app: tauri::AppHandle) -> Result<Option<serde_json::Value>, String> {
    let id = archive_create(app.clone()).await?;
    let selected = async {
        let file = spool::path(&id)?;
        let outcome =
            crate::mobile::perform(app, "importFile", serde_json::json!({"archivePath":file}))
                .await?;
        if outcome.get("value").and_then(|v| v.as_str()) != Some("zip") {
            return Ok(None);
        }
        let size = spool::spool_size(&id)?;
        Ok(Some(serde_json::json!({"id":id,"size":size})))
    }
    .await;
    if !matches!(selected, Ok(Some(_))) {
        spool::discard(&id)?;
    }
    selected
}

#[cfg(mobile)]
#[tauri::command]
pub async fn archive_read(id: String, offset: u64, length: usize) -> Result<String, String> {
    spool::read(&id, offset, length)
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    const BLOCK: usize = 192 * 1024;
    #[test]
    fn binary_pages_are_bounded_and_opaque_and_failure_keeps_the_destination() {
        let root = tempfile::tempdir().unwrap();
        let id = spool::create(root.path()).unwrap();
        let first = vec![0xff; BLOCK];
        spool::append(&id, &STANDARD.encode(&first)).unwrap();
        spool::append(&id, &STANDARD.encode([0, 1, 0xff])).unwrap();
        assert_eq!(
            spool::read(&id, BLOCK as u64 - 1, 4).unwrap(),
            STANDARD.encode([0xff, 0, 1, 0xff])
        );
        assert!(spool::read(&id, 0, BLOCK + 1).is_err());
        assert!(spool::append(&id, &STANDARD.encode(vec![0; BLOCK + 1])).is_err());
        assert!(spool::path("../../outside").is_err());
        let target = root.path().join("fixture.zip");
        std::fs::write(&target, b"previous").unwrap();
        assert!(spool::save_copy(&root.path().join("missing"), &target).is_err());
        assert_eq!(std::fs::read(&target).unwrap(), b"previous");
        let source = spool::path(&id).unwrap();
        spool::save_copy(&source, &target).unwrap();
        assert_eq!(
            std::fs::metadata(&target).unwrap().len(),
            (BLOCK + 3) as u64
        );
        spool::discard(&id).unwrap();
        assert!(!source.exists());
    }
}
