//! UTF-8, time zones, hashes and ZIP members. Large buffers cross the VM
//! boundary as typed arrays, never as integer lists or JS base64 loops.
use base64::{engine::general_purpose::STANDARD, Engine};
use rquickjs::{function::Func, Ctx, Error, Result, TypedArray};
use sha2::{Digest, Sha256};
use std::{
    cell::RefCell,
    collections::HashMap,
    io::{Read, Write},
};

type Bytes<'js> = TypedArray<'js, u8>;
const LIMIT: u64 = 16 * 1024 * 1024;

pub(super) fn copy(bytes: &Bytes<'_>) -> Result<Vec<u8>> {
    // SAFETY: take a copy before calling any JS or allocating in the VM.
    unsafe { bytes.as_bytes() }
        .map(<[u8]>::to_vec)
        .ok_or(Error::new_from_js("bytes", "codec"))
}
fn utf8<'js>(ctx: Ctx<'js>, text: String) -> Result<Bytes<'js>> {
    Bytes::new(ctx, text.into_bytes())
}
fn decode(data: Bytes<'_>, fatal: bool) -> Result<String> {
    let bytes = copy(&data)?;
    match String::from_utf8(bytes) {
        Ok(text) => Ok(text),
        Err(_) if fatal => Err(Error::new_from_js("bytes", "UTF-8")),
        Err(error) => Ok(String::from_utf8_lossy(error.as_bytes()).into_owned()),
    }
}
fn random<'js>(ctx: Ctx<'js>, len: u32) -> Result<Bytes<'js>> {
    if len > 65536 {
        return Err(Error::new_from_js("bytes", "codec"));
    }
    let mut bytes = vec![0; len as usize];
    getrandom::fill(&mut bytes).map_err(|_| Error::new_from_js("bytes", "codec"))?;
    Bytes::new(ctx, bytes)
}
fn digest<'js>(ctx: Ctx<'js>, name: String, data: Bytes<'js>) -> Result<Bytes<'js>> {
    let data = copy(&data)?;
    let bytes = match name.as_str() {
        "SHA-1" => sha1::Sha1::digest(data).to_vec(),
        "SHA-256" => Sha256::digest(data).to_vec(),
        _ => return Err(Error::new_from_js("bytes", "codec")),
    };
    Bytes::new(ctx, bytes)
}

thread_local! {
    static HASHES: RefCell<HashMap<u32,Sha256>> = RefCell::new(HashMap::new());
}
fn update(id: u32, data: Bytes<'_>) -> Result<()> {
    let data = copy(&data)?;
    HASHES.with(|m| m.borrow_mut().entry(id).or_default().update(data));
    Ok(())
}
fn finish(id: u32) -> String {
    let state = HASHES
        .with(|m| m.borrow_mut().remove(&id))
        .unwrap_or_default();
    format!("{:x}", state.finalize())
}
fn encode_base64(data: Bytes<'_>) -> Result<String> {
    Ok(STANDARD.encode(copy(&data)?))
}
fn decode_base64<'js>(ctx: Ctx<'js>, text: String) -> Result<Bytes<'js>> {
    Bytes::new(
        ctx,
        STANDARD
            .decode(text)
            .map_err(|_| Error::new_from_js("bytes", "codec"))?,
    )
}
fn deflate<'js>(ctx: Ctx<'js>, data: Bytes<'js>, inflate: bool) -> Result<Bytes<'js>> {
    let data = copy(&data)?;
    let bytes = if inflate {
        let mut out = Vec::new();
        flate2::read::DeflateDecoder::new(&data[..])
            .take(LIMIT + 1)
            .read_to_end(&mut out)?;
        if out.len() as u64 > LIMIT {
            return Err(Error::new_from_js("bytes", "codec"));
        }
        out
    } else {
        if data.len() as u64 > LIMIT {
            return Err(Error::new_from_js("bytes", "codec"));
        }
        let mut writer = flate2::write::DeflateEncoder::new(vec![], flate2::Compression::new(3));
        writer.write_all(&data)?;
        writer.finish()?
    };
    Bytes::new(ctx, bytes)
}
fn date(zone: String, ms: f64) -> Result<Vec<i32>> {
    let invalid = || Error::new_from_js("date", "zoned");
    if !ms.is_finite() {
        return Err(invalid());
    }
    let zone = jiff::tz::TimeZone::get(&zone).map_err(|_| invalid())?;
    let t = jiff::Timestamp::from_millisecond(ms as i64)
        .map_err(|_| invalid())?
        .to_zoned(zone);
    Ok(vec![
        t.year() as i32,
        t.month() as i32,
        t.day() as i32,
        t.hour() as i32,
        t.minute() as i32,
        t.second() as i32,
        t.offset().seconds(),
    ])
}
// Must match lib/local-checksum.ts for non-BMP text and chained seeds too.
fn local_checksum(text: String, initial: u32) -> u32 {
    text.encode_utf16()
        .fold(initial, |h, u| (h ^ u32::from(u)).wrapping_mul(16777619))
}
pub fn register(ctx: &Ctx<'_>) -> Result<()> {
    let g = ctx.globals();
    g.set("__localChecksum", Func::from(local_checksum))?;
    g.set("__encode", Func::from(utf8))?;
    g.set("__decode", Func::from(decode))?;
    g.set("__random", Func::from(random))?;
    g.set("__uuid", Func::from(|| uuid::Uuid::new_v4().to_string()))?;
    g.set("__digest", Func::from(digest))?;
    g.set("__hashUpdate", Func::from(update))?;
    g.set("__hashFinish", Func::from(finish))?;
    g.set("__toBase64", Func::from(encode_base64))?;
    g.set("__fromBase64", Func::from(decode_base64))?;
    g.set("__deflate", Func::from(deflate))?;
    g.set("__date", Func::from(date))?;
    Ok(())
}
