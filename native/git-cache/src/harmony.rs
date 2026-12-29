//! HarmonyOS calls these functions from a Node-API worker.
use std::ffi::{c_char, CStr, CString};
use std::path::Path;

/// # Safety
/// The host owns all three NUL-terminated strings for this call. The caller
/// must release a non-null result exactly once with lifelog_git_free.
#[no_mangle]
pub unsafe extern "C" fn lifelog_git_apply(
    root: *const c_char,
    ca: *const c_char,
    request: *const c_char,
) -> *mut c_char {
    std::panic::catch_unwind(|| {
        if root.is_null() || ca.is_null() || request.is_null() {
            return None;
        }
        let root = unsafe { CStr::from_ptr(root) }.to_str().ok()?;
        let ca = unsafe { CStr::from_ptr(ca) }.to_str().ok()?;
        let request = unsafe { CStr::from_ptr(request) }.to_bytes();
        let result = super::execute(
            Path::new(root),
            serde_json::from_slice(request).ok()?,
            Some(Path::new(ca)),
        )
        .ok()?;
        Some(CString::new(result.to_string()).ok()?.into_raw())
    })
    .ok()
    .flatten()
    .unwrap_or(std::ptr::null_mut())
}

/// # Safety
/// `value` must be null or an outstanding pointer from lifelog_git_apply.
#[no_mangle]
pub unsafe extern "C" fn lifelog_git_free(value: *mut c_char) {
    if !value.is_null() {
        drop(unsafe { CString::from_raw(value) });
    }
}
