//! Private, short-lived ZIP spools (Tauri-independent, moved verbatim from
//! src-tauri archives.rs). Hosts exchange opaque handles and bounded blocks
//! only; document locations come from a host picker or explicit CLI path.
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    collections::HashMap,
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};
use tempfile::NamedTempFile;
use uuid::Uuid;

const ERROR: &str = "storage.write";
const BLOCK: usize = 192 * 1024;
static FILES: LazyLock<Mutex<HashMap<String, NamedTempFile>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn create(root: &Path) -> Result<String, String> {
    std::fs::create_dir_all(root).map_err(|_| ERROR)?;
    let file = NamedTempFile::new_in(root).map_err(|_| ERROR)?;
    let id = Uuid::new_v4().to_string();
    FILES.lock().map_err(|_| ERROR)?.insert(id.clone(), file);
    Ok(id)
}
pub fn path(id: &str) -> Result<PathBuf, String> {
    let files = FILES.lock().map_err(|_| ERROR)?;
    let file = files.get(id).ok_or(ERROR)?;
    file.as_file().sync_all().map_err(|_| ERROR)?;
    Ok(file.path().to_path_buf())
}
pub fn append(id: &str, encoded: &str) -> Result<(), String> {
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
pub fn discard(id: &str) -> Result<(), String> {
    FILES.lock().map_err(|_| ERROR)?.remove(id);
    Ok(())
}
pub fn save_copy(from: &Path, to: &Path) -> Result<(), String> {
    let mut temp = NamedTempFile::new_in(to.parent().ok_or(ERROR)?).map_err(|_| ERROR)?;
    let mut src = std::fs::File::open(from).map_err(|_| ERROR)?;
    std::io::copy(&mut src, &mut temp).map_err(|_| ERROR)?;
    temp.as_file().sync_all().map_err(|_| ERROR)?;
    temp.persist(to).map_err(|_| ERROR)?;
    Ok(())
}
pub fn read(id: &str, offset: u64, length: usize) -> Result<String, String> {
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
/// Headless hosts read an explicitly named ZIP file into a spool handle so the
/// shared archive reader streams bounded blocks just like picker flows.
pub fn import_copy(from: &Path, root: &Path) -> Result<String, String> {
    let id = create(root)?;
    let result = (|| -> Result<(), String> {
        let meta = std::fs::symlink_metadata(from).map_err(|_| ERROR)?;
        if !meta.is_file() || meta.file_type().is_symlink() {
            return Err(ERROR.into());
        }
        let temp = NamedTempFile::new_in(root).map_err(|_| ERROR)?;
        let mut src = std::fs::File::open(from).map_err(|_| ERROR)?;
        {
            let mut dst = temp.as_file();
            std::io::copy(&mut src, &mut dst).map_err(|_| ERROR)?;
            dst.sync_all().map_err(|_| ERROR)?;
        }
        FILES.lock().map_err(|_| ERROR)?.insert(id.clone(), temp);
        Ok(())
    })();
    if result.is_err() {
        let _ = discard(&id);
    }
    result.map(|_| id)
}
pub fn spool_size(id: &str) -> Result<u64, String> {
    std::fs::metadata(path(id)?)
        .map(|m| m.len())
        .map_err(|_| ERROR.into())
}
