//! File handles stay open across paged reads, legacy conversion and CSV
//! writes. All command-owned descriptors are dropped when the VM exits.
use super::codec::copy;
use rquickjs::{function::Func, Ctx, Result, TypedArray};
use std::{
    cell::RefCell,
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Component, PathBuf},
};

thread_local! {
    // When a read-only probe cannot handle a command, give the compatibility
    // reader the original bytes once, including invalid UTF-8 and whitespace.
    static INPUT:RefCell<Option<io::Cursor<Vec<u8>>>>=const {RefCell::new(None)};
    static FILES:RefCell<BTreeMap<u32,File>>=const {RefCell::new(BTreeMap::new())};
}
pub fn retain_input(bytes: Vec<u8>) {
    INPUT.with(|v| *v.borrow_mut() = Some(io::Cursor::new(bytes)));
}
fn open(id: u32, path: String, mode: String) -> Result<()> {
    let mut opts = OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let file = match mode.as_str() {
        "r" => opts.read(true),
        "r+" => opts.read(true).write(true),
        "w" => opts.create(true).write(true).truncate(true),
        "wx" => opts.create_new(true).write(true),
        "a" => opts.create(true).append(true),
        _ => return Err(rquickjs::Error::new_from_js("handle", "file")),
    }
    .open(path)?;
    FILES.with(|m| m.borrow_mut().insert(id, file));
    Ok(())
}
fn with_file<T>(id: u32, op: impl FnOnce(&mut File) -> io::Result<T>) -> Result<T> {
    FILES.with(|m| {
        let mut files = m.borrow_mut();
        let file = files
            .get_mut(&id)
            .ok_or(rquickjs::Error::new_from_js("handle", "file"))?;
        Ok(op(file)?)
    })
}
fn read<'js>(ctx: Ctx<'js>, id: u32, offset: f64, length: u32) -> Result<TypedArray<'js, u8>> {
    let mut bytes = vec![0; length.min(1024 * 1024) as usize];
    let n = if id == 0 {
        INPUT.with(|v| match &mut *v.borrow_mut() {
            Some(reader) => reader.read(&mut bytes),
            None => io::stdin().lock().read(&mut bytes),
        })?
    } else {
        with_file(id, |f| {
            if offset >= 0.0 {
                f.seek(SeekFrom::Start(offset as u64))?;
            }
            f.read(&mut bytes)
        })?
    };
    bytes.truncate(n);
    TypedArray::new(ctx, bytes)
}
fn write(id: u32, data: TypedArray<'_, u8>) -> Result<()> {
    let bytes = copy(&data)?;
    with_file(id, |f| f.write_all(&bytes))
}
fn path_op(op: String, src: String, dest: String) -> Result<String> {
    let path = PathBuf::from(src);
    match op.as_str() {
        "stat" | "lstat" => {
            let info = if op == "lstat" {
                path.symlink_metadata()?
            } else {
                path.metadata()?
            };
            return Ok(
                serde_json::json!([info.len(), info.is_file(), info.is_symlink()]).to_string(),
            );
        }
        "resolve" => {
            let mut normalized = PathBuf::new();
            for part in std::env::current_dir()?.join(path).components() {
                match part {
                    Component::CurDir => (),
                    Component::ParentDir => {
                        normalized.pop();
                    }
                    other => normalized.push(other.as_os_str()),
                }
            }
            return Ok(normalized.to_string_lossy().into_owned());
        }
        "parent" => {
            return Ok(path
                .parent()
                .unwrap_or(&path)
                .to_string_lossy()
                .into_owned())
        }
        "join" => return Ok(path.join(dest).to_string_lossy().into_owned()),
        "mkdir" => fs::create_dir_all(path)?,
        "temp" => {
            let p = format!("{}{}", path.display(), uuid::Uuid::new_v4());
            let mut b = fs::DirBuilder::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                b.mode(0o700);
            }
            b.create(&p)?;
            return Ok(p);
        }
        "rename" => fs::rename(path, dest)?,
        "link" => fs::hard_link(path, dest)?,
        "rm" | "rmdir" => {
            let result = if op == "rm" {
                fs::remove_file(path)
            } else {
                fs::remove_dir_all(path)
            };
            if let Err(error) = result {
                if error.kind() != io::ErrorKind::NotFound {
                    return Err(error.into());
                }
            }
        }
        _ => return Err(rquickjs::Error::new_from_js("handle", "file")),
    }
    Ok(String::new())
}
pub fn register(ctx: &Ctx<'_>) -> Result<()> {
    let g = ctx.globals();
    g.set("__path", Func::from(path_op))?;
    g.set("__open", Func::from(open))?;
    g.set("__read", Func::from(read))?;
    g.set("__write", Func::from(write))?;
    g.set(
        "__size",
        Func::from(|id: u32| with_file(id, |f| Ok(f.metadata()?.len() as f64))),
    )?;
    g.set(
        "__sync",
        Func::from(|id: u32| with_file(id, |f| f.sync_all())),
    )?;
    g.set(
        "__close",
        Func::from(|id: u32| {
            FILES.with(|m| m.borrow_mut().remove(&id));
        }),
    )?;
    Ok(())
}
