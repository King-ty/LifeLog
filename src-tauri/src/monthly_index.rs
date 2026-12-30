//! Only derived data lives in entry-months/. The global envelope is a fast
//! path. A miss there must never call snapshot() or read an entry body.
use super::*;
use std::io::Read;

#[derive(Serialize)]
pub struct CatalogRead {
    pub stamp: String,
    pub body: Option<String>,
    pub repair: Option<Repair>,
    pub fresh: bool,
}

#[derive(Serialize)]
pub struct Repair {
    files: BTreeMap<String, String>,
    pub months: BTreeMap<String, Month>,
}

#[derive(Serialize)]
pub struct Month {
    pub stamp: String,
    pub body: Option<String>,
}

#[derive(Serialize)]
pub struct IndexPage {
    pub files: BTreeMap<String, String>,
    pub more: bool,
}

#[derive(Deserialize, Serialize)]
struct Envelope {
    body: String,
    sha: String,
    #[serde(default)]
    monthly: bool,
}

fn workspace_id(raw: &str) -> Result<String, String> {
    let manifest: Value = serde_json::from_str(raw).map_err(display)?;
    manifest["workspaceId"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "storage.journal".to_owned())
}

fn month_stamp(workspace: &str, folder: &str, ns: u128) -> String {
    digest(&["entry-month-v1", workspace, folder, &ns.to_string()])
}

fn valid_month(month: &str) -> bool {
    month.len() == 7
        && data_directory(&format!("entries/{month}"))
        && ("01"..="12").contains(&&month[5..])
}

impl Store {
    fn month_path(&self, month: &str) -> Result<PathBuf, String> {
        if !valid_month(month) {
            return Err("storage.path".into());
        }
        Ok(self
            .local()
            .join("entry-months")
            .join(format!("{}.json", month.replace('/', "-"))))
    }

    fn save_index(&self, path: &Path, stamp: &str, body: &str) -> Result<(), String> {
        let raw = serde_json::to_string(&Envelope {
            body: body.into(),
            sha: digest(&[stamp, body]),
            monthly: true,
        })
        .map_err(display)?;
        self.atomic(path, &raw)
    }

    fn load_index(&self, path: &Path, stamp: &str) -> Option<Envelope> {
        // A corrupt or unreadable cache, even invalid UTF-8, is disposable.
        // Do not follow a link or open a special file as a cache.
        if self.check_components(path).is_err()
            || !fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file())
        {
            return None;
        }
        fs::read_to_string(path)
            .ok()
            .and_then(|text| serde_json::from_str::<Envelope>(&text).ok())
            .filter(|e| e.sha == digest(&[stamp, &e.body]))
    }

    pub(super) fn save_catalog(&self, stamp: &str, body: &str) -> Result<(), String> {
        self.save_index(&self.local().join("entry-catalog.json"), stamp, body)
    }

    pub(super) fn cached_body(&self, stamp: &str) -> Option<String> {
        self.load_index(&self.local().join("entry-catalog.json"), stamp)
            .filter(|e| e.monthly)
            .map(|e| e.body)
    }

    pub(super) fn save_months(&self, guard: &Guard, parts: &BTreeMap<String, String>, reuse: bool) {
        let Ok(id) = workspace_id(&guard.manifest) else {
            return;
        };
        for (month, body) in parts {
            let folder = format!("entries/{month}");
            if let (Some(ns), Ok(path)) = (guard.folders.get(&folder), self.month_path(month)) {
                let stamp = month_stamp(&id, &folder, *ns);
                if reuse
                    && self
                        .load_index(&path, &stamp)
                        .is_some_and(|e| e.body == *body)
                {
                    continue;
                }
                let _ = self.save_index(&path, &stamp, body);
            }
        }
    }

    pub fn catalog(&self, rebuild: bool) -> Result<Option<CatalogRead>, String> {
        let _lock = self.catalog_lock()?;
        let Some(guard) = self.index_guard()? else {
            return Ok(None);
        };
        let cache = if rebuild || guard.meta.is_null() {
            None
        } else {
            self.load_index(&self.local().join("entry-catalog.json"), &guard.stamp)
        };
        let repair = if cache.as_ref().is_some_and(|envelope| envelope.monthly) {
            None
        } else {
            let id = workspace_id(&guard.manifest)?;
            let mut months = BTreeMap::new();
            for (folder, ns) in &guard.folders {
                let month = &folder[8..];
                let stamp = month_stamp(&id, folder, *ns);
                let body = self
                    .load_index(&self.month_path(month)?, &stamp)
                    .map(|e| e.body);
                months.insert(month.to_owned(), Month { stamp, body });
            }
            // An interrupted checkout has not yet passed the cross-month ID
            // check. Check filenames on resume: compact checkpoints do not
            // keep ordinary IDs, and re-reading healthy bodies is unnecessary.
            if guard.meta.is_null() && months.values().any(|m| m.body.is_some()) {
                let mut names = std::collections::HashSet::new();
                for folder in guard.folders.keys() {
                    for name in self.list_month(folder)? {
                        if !names.insert(name) {
                            return Err("storage.journal".into());
                        }
                    }
                }
            }
            let mut files = BTreeMap::new();
            self.scan(&self.root, "", &mut files, false)?;
            Some(Repair { files, months })
        };
        Ok(Some(CatalogRead {
            fresh: guard.meta.is_null(),
            stamp: guard.stamp,
            body: cache.map(|e| e.body),
            repair,
        }))
    }

    // Each page checks one physical month. Rechecking the entire directory
    // layout for every 256 rows would make recovery quadratic in years.
    fn current_month(&self, month: &str) -> Result<Option<String>, String> {
        if !valid_month(month) {
            return Err("storage.path".into());
        }
        let Some(manifest) = self.read_text(&self.root.join("manifest.json"))? else {
            return Ok(None);
        };
        let folder = format!("entries/{month}");
        let path = self.root.join(&folder);
        self.check_components(&path)?;
        let stat = match fs::symlink_metadata(&path) {
            Ok(v) if v.is_dir() => v,
            Ok(_) => return Err("storage.path".into()),
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(display(e)),
        };
        let ns = stat
            .modified()
            .map_err(display)?
            .duration_since(UNIX_EPOCH)
            .map_err(display)?
            .as_nanos();
        Ok(Some(month_stamp(&workspace_id(&manifest)?, &folder, ns)))
    }

    fn list_month(&self, folder: &str) -> Result<Vec<String>, String> {
        let mut names = Vec::new();
        for item in fs::read_dir(self.root.join(folder)).map_err(display)? {
            let name = item
                .map_err(display)?
                .file_name()
                .into_string()
                .map_err(|_| "storage.path")?;
            let path = format!("{folder}/{name}");
            if data_path(&path) {
                if file_id(&path).is_none() {
                    return Err("storage.path".into());
                }
                names.push(name);
            }
        }
        names.sort_unstable();
        Ok(names)
    }

    pub fn index_page(
        &self,
        stamp: &str,
        month: &str,
        offset: usize,
    ) -> Result<Option<IndexPage>, String> {
        const ROWS: usize = 256;
        const BYTES: u64 = 1024 * 1024;
        let _lock = self.catalog_lock()?;
        if self.current_month(month)?.as_deref() != Some(stamp) {
            return Ok(None);
        }
        let folder = format!("entries/{month}");
        let mut listing = self.index_paths.lock().map_err(|_| "storage.busy")?;
        if listing.as_ref().is_none_or(|(key, _)| key != stamp) {
            *listing = Some((stamp.to_owned(), self.list_month(&folder)?));
        }
        let (_, names) = listing.as_ref().ok_or("storage.journal")?;
        if offset > names.len() {
            return Ok(None);
        }
        // The parent chain has already been checked by current_month. Pin
        // the directory on Unix, then open leaf names relative to it. Avoid
        // walking and re-statting all ancestors once per historical row.
        #[cfg(unix)]
        let directory = {
            use std::os::unix::fs::OpenOptionsExt;
            OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
                .open(self.root.join(&folder))
                .map_err(display)?
        };
        let mut files = BTreeMap::new();
        let mut size = 0;
        for name in names.iter().skip(offset).take(ROWS) {
            let path = format!("{folder}/{name}");
            #[cfg(unix)]
            let mut file = open_entry(&directory, name)?;
            #[cfg(not(unix))]
            let mut file = {
                let target = self.root.join(&path);
                self.check_components(&target)?;
                File::open(&target).map_err(display)?
            };
            let stat = file.metadata().map_err(display)?;
            if !stat.is_file() {
                return Err("storage.path".into());
            }
            if !files.is_empty() && size + stat.len() > BYTES {
                break;
            }
            let mut text = String::with_capacity(stat.len().min(BYTES) as usize);
            file.read_to_string(&mut text).map_err(display)?;
            if text.len() as u64 != stat.len() {
                return Ok(None);
            }
            size += stat.len();
            files.insert(path, text);
        }
        let more = offset + files.len() < names.len();
        if !more {
            *listing = None;
        }
        Ok(Some(IndexPage { more, files }))
    }

    pub fn cache_catalog(&self, stamp: &str, month: &str, body: &str) -> Result<bool, String> {
        let _lock = self.catalog_lock()?;
        if month.is_empty() {
            let Some(guard) = self.index_guard()? else {
                return Ok(false);
            };
            if guard.stamp != stamp {
                return Ok(false);
            }
            if guard.meta.is_null() {
                // Attach only after the client has validated the checkout.
                // The portable files stay byte-for-byte intact. A new guard
                // is required because the local state is part of its stamp.
                let state = serde_json::json!({
                    "version": 1, "deviceId": Uuid::new_v4().to_string(),
                    "revision": 0, "localRevision": 0, "conflicts": []
                })
                .to_string();
                self.ensure_gitignore()?;
                self.atomic(&self.local().join("state.json"), &state)?;
                let next = digest(&[&state, &guard.manifest, &guard.directories]);
                let _ = self.save_catalog(&next, body);
            } else {
                let _ = self.save_catalog(stamp, body);
            }
        } else {
            if self.current_month(month)?.as_deref() != Some(stamp) {
                return Ok(false);
            }
            let _ = self.save_index(&self.month_path(month)?, stamp, body);
        }
        Ok(true)
    }
}

#[cfg(unix)]
fn open_entry(directory: &File, name: &str) -> Result<File, String> {
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd};
    // list_month only admits an ID plus ".json", never a relative path.
    let name = CString::new(name).map_err(|_| "storage.path")?;
    // SAFETY: both the directory descriptor and the nul-terminated name
    // outlive openat. No creation flag is used. Reject symlinks and do not
    // block on a special file before its metadata is checked.
    let fd = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
        )
    };
    if fd < 0 {
        return Err(display(std::io::Error::last_os_error()));
    }
    // SAFETY: a successful openat returns a new owned descriptor.
    Ok(unsafe { File::from_raw_fd(fd) })
}
