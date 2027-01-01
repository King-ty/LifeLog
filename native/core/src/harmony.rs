//! Synchronous ArkTS calls on the background card's selected action. No
//! filesystem, Git or application host is linked into this entry point.
use std::ffi::{c_char, CString};

/// # Safety
/// The caller keeps input readable for len bytes. Release a non-null
/// response exactly once using lifelog_rule_free.
#[no_mangle]
pub unsafe extern "C" fn lifelog_rule(input: *const u8, len: usize) -> *mut c_char {
    if input.is_null() || len > crate::rules::MAX_BYTES {
        return std::ptr::null_mut();
    }
    let request = unsafe { std::slice::from_raw_parts(input, len) };
    crate::rules::evaluate(request)
        .and_then(|v| CString::new(v.to_string()).ok())
        .map_or(std::ptr::null_mut(), CString::into_raw)
}

/// # Safety
/// The pointer must be null or an outstanding result of lifelog_rule.
#[no_mangle]
pub unsafe extern "C" fn lifelog_rule_free(value: *mut c_char) {
    if !value.is_null() {
        drop(unsafe { CString::from_raw(value) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::CStr;

    #[test]
    fn ffi_decodes_exactly_one_bounded_message() {
        let msg = br#"{"op":"links","selection":{"projectId":"focus"}}!"#;
        unsafe {
            let ptr = lifelog_rule(msg.as_ptr(), msg.len() - 1);
            assert!(!ptr.is_null());
            assert_eq!(CStr::from_ptr(ptr).to_bytes(), br#"{"projectId":"focus"}"#);
            lifelog_rule_free(ptr);
            assert!(lifelog_rule(msg.as_ptr(), msg.len()).is_null());
            assert!(lifelog_rule(std::ptr::null(), 0).is_null());
            lifelog_rule_free(std::ptr::null_mut());
        }
    }
}
