//! Private, short-lived ZIP spools. Webviews exchange opaque handles and
//! bounded blocks only. Document locations come exclusively from a picker.
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    collections::HashMap,
    io::Write,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};
use tauri::Manager;
use tempfile::NamedTempFile;
use uuid::Uuid;

const ERROR: &str = "storage.write";
const BLOCK: usize = 192 * 1024;
static FILES: LazyLock<Mutex<HashMap<String, NamedTempFile>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn create(root: &Path) -> Result<String, String> {
    std::fs::create_dir_all(root).map_err(|_| ERROR)?;
    let file = NamedTempFile::new_in(root).map_err(|_| ERROR)?;
    let id = Uuid::new_v4().to_string();
    FILES.lock().map_err(|_| ERROR)?.insert(id.clone(), file);
    Ok(id)
}
fn path(id: &str) -> Result<PathBuf, String> {
    let files = FILES.lock().map_err(|_| ERROR)?;
    let file = files.get(id).ok_or(ERROR)?;
    file.as_file().sync_all().map_err(|_| ERROR)?;
    Ok(file.path().to_path_buf())
}
fn append(id: &str, encoded: &str) -> Result<(), String> {
    if encoded.len() > BLOCK * 4 / 3 {
        return Err(ERROR.into());
    }
    let data = STANDARD.decode(encoded).map_err(|_| ERROR)?;
    let mut files = FILES.lock().map_err(|_| ERROR)?;
    files
        .get_mut(id)
        .ok_or(ERROR)?
        .write_all(&data)
        .map_err(|_| ERROR.into())
}

#[tauri::command]
pub async fn archive_create(app: tauri::AppHandle) -> Result<String, String> {
    create(
        &app.path()
            .app_cache_dir()
            .map_err(|_| ERROR)?
            .join("zip-staging"),
    )
}
#[tauri::command]
pub async fn archive_append(id: String, data: String) -> Result<(), String> {
    append(&id, &data)
}
#[tauri::command]
pub async fn archive_discard(id: String) -> Result<(), String> {
    FILES.lock().map_err(|_| ERROR)?.remove(&id);
    Ok(())
}

#[cfg(desktop)]
fn save_copy(from: &Path, to: &Path) -> Result<(), String> {
    let mut temp = NamedTempFile::new_in(to.parent().ok_or(ERROR)?).map_err(|_| ERROR)?;
    let mut src = std::fs::File::open(from).map_err(|_| ERROR)?;
    std::io::copy(&mut src, &mut temp).map_err(|_| ERROR)?;
    temp.as_file().sync_all().map_err(|_| ERROR)?;
    temp.persist(to).map_err(|_| ERROR)?;
    Ok(())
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
    let from = path(&id)?;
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
        save_copy(&from, &target)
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
        let file = path(&id)?;
        let outcome =
            crate::mobile::perform(app, "importFile", serde_json::json!({"archivePath":file}))
                .await?;
        if outcome.get("value").and_then(|v| v.as_str()) != Some("zip") {
            return Ok(None);
        }
        let size = std::fs::metadata(file).map_err(|_| ERROR)?.len();
        Ok(Some(serde_json::json!({"id":id,"size":size})))
    }
    .await;
    if !matches!(selected, Ok(Some(_))) {
        archive_discard(id).await?;
    }
    selected
}

#[cfg(any(mobile, test))]
fn read(id: &str, offset: u64, length: usize) -> Result<String, String> {
    use std::io::{Read, Seek, SeekFrom};
    if length > BLOCK {
        return Err(ERROR.into());
    }
    let files = FILES.lock().map_err(|_| ERROR)?;
    let mut file = std::fs::File::open(files.get(id).ok_or(ERROR)?.path()).map_err(|_| ERROR)?;
    let mut bytes = vec![0; length];
    file.seek(SeekFrom::Start(offset)).map_err(|_| ERROR)?;
    file.read_exact(&mut bytes).map_err(|_| ERROR)?;
    Ok(STANDARD.encode(bytes))
}
#[cfg(mobile)]
#[tauri::command]
pub async fn archive_read(id: String, offset: u64, length: usize) -> Result<String, String> {
    read(&id, offset, length)
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;
    #[test]
    fn binary_pages_are_bounded_and_opaque_and_failure_keeps_the_destination() {
        let root = tempfile::tempdir().unwrap();
        let id = create(root.path()).unwrap();
        let first = vec![0xff; BLOCK];
        append(&id, &STANDARD.encode(&first)).unwrap();
        append(&id, &STANDARD.encode([0, 1, 0xff])).unwrap();
        assert_eq!(
            read(&id, BLOCK as u64 - 1, 4).unwrap(),
            STANDARD.encode([0xff, 0, 1, 0xff])
        );
        assert!(read(&id, 0, BLOCK + 1).is_err());
        assert!(append(&id, &STANDARD.encode(vec![0; BLOCK + 1])).is_err());
        assert!(path("../../outside").is_err());
        let target = root.path().join("fixture.zip");
        std::fs::write(&target, b"previous").unwrap();
        assert!(save_copy(&root.path().join("missing"), &target).is_err());
        assert_eq!(std::fs::read(&target).unwrap(), b"previous");
        let source = path(&id).unwrap();
        save_copy(&source, &target).unwrap();
        assert_eq!(
            std::fs::metadata(&target).unwrap().len(),
            (BLOCK + 3) as u64
        );
        FILES.lock().unwrap().remove(&id);
        assert!(!source.exists());
    }
}
