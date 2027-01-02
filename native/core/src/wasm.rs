//! Only transient command buffers are retained between calls.
use crate::rules;
use std::cell::RefCell;

// The caller receives a fresh pointer after evaluating a message. Growing a
// Vec may invalidate both the old pointer and the JavaScript memory view.
thread_local! {
    static MESSAGE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn rule_prepare(length: usize) -> *mut u8 {
    MESSAGE.with(|buffer| {
        let mut bytes = buffer.borrow_mut();
        bytes.clear();
        if length == 0 || length > rules::MAX_BYTES {
            return std::ptr::null_mut();
        }
        bytes.resize(length, 0);
        bytes.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn rule_run() -> usize {
    MESSAGE.with(|buffer| {
        let mut bytes = buffer.borrow_mut();
        let output = rules::evaluate(&bytes);
        bytes.clear();
        if let Some(value) = output {
            if serde_json::to_writer(&mut *bytes, &value).is_err() {
                bytes.clear();
            }
        }
        bytes.len()
    })
}

#[no_mangle]
pub extern "C" fn rule_result() -> *const u8 {
    MESSAGE.with(|buffer| buffer.borrow().as_ptr())
}
