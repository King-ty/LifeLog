//! The repository and transaction are owned by the host. Only facts about
//! stable IDs, field equality, receipts and page sizes enter these decisions.
use serde::{Deserialize, Serialize};

mod policy;
pub(crate) use policy::decisions;

pub const LOCAL: i32 = -1;
pub const CONFLICT: i32 = 0;
pub const REMOTE: i32 = 1;
pub const FIELDS: i32 = 2;
pub const ABSENT: u32 = 0;
pub const LIVE: u32 = 1;
pub const DELETED: u32 = 2;

/// An absent row in a known base is an unsafe physical removal. The caller
/// must check all IDs in the base before accepting even an unchanged row.
pub fn choose(
    base: bool,
    local: u32,
    remote: u32,
    equal: bool,
    local_unchanged: bool,
    remote_unchanged: bool,
    same_log: i32,
) -> i32 {
    if base && (local == ABSENT || remote == ABSENT) {
        return CONFLICT;
    }
    if equal || remote == ABSENT {
        return LOCAL;
    }
    if local == ABSENT || (base && local_unchanged) {
        return REMOTE;
    }
    if base && remote_unchanged {
        return LOCAL;
    }
    if local != remote {
        return CONFLICT;
    }
    if base {
        return FIELDS;
    }
    if local == LIVE && matches!(same_log, LOCAL | REMOTE) {
        return same_log;
    }
    CONFLICT
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Comparison {
    pub(crate) equal: bool,
    pub(crate) local_unchanged: bool,
    pub(crate) remote_unchanged: bool,
}

impl Comparison {
    fn side(&self) -> Option<i32> {
        if self.equal || self.remote_unchanged {
            Some(LOCAL)
        } else if self.local_unchanged {
            Some(REMOTE)
        } else {
            None
        }
    }
}

/// The host preserves the actual extension values and object order. Even
/// very large notes and numbers need no second serialization through Wasm.
#[derive(Deserialize)]
pub struct Fields {
    pub(crate) timing: Option<Comparison>,
    pub(crate) fields: Vec<Comparison>,
    pub(crate) tags: Vec<[bool; 3]>,
}

#[derive(Serialize)]
pub struct Selection {
    pub(crate) fields: Vec<i32>,
    pub(crate) tags: Vec<usize>,
}

impl Fields {
    pub fn resolve(&self) -> Option<Selection> {
        if let Some(timing) = &self.timing {
            // A task's dates, local instants and reminders are one edit.
            timing.side()?;
        }
        let fields = self
            .fields
            .iter()
            .map(Comparison::side)
            .collect::<Option<_>>()?;
        let tags = self
            .tags
            .iter()
            .enumerate()
            .filter_map(|(position, &[old, left, right])| {
                // A removed base tag stays removed. Concurrent additions unite.
                let keep = if old { left && right } else { left || right };
                keep.then_some(position)
            })
            .collect();
        Some(Selection { fields, tags })
    }
}

/// Negative means remove the old day. Zero leaves the blob unchanged.
pub fn blob(old: bool, current: bool, equal: bool) -> i32 {
    match (old, current) {
        (true, false) => -1,
        (false, true) => 1,
        (true, true) if !equal => 1,
        _ => 0,
    }
}

/// Only the adapter's local synchronous time counts toward this window.
pub fn window(size: u32, rows: u32, elapsed: f64) -> u32 {
    if rows == 0 || !elapsed.is_finite() || elapsed < 0. {
        return size;
    }
    if elapsed > 12. {
        return (size / 2).max(8);
    }
    if elapsed < 4. && rows >= size {
        return size.saturating_add((size / 8).max(1)).min(1024);
    }
    size
}

pub fn restore_kind(local: u32, incoming: u32) -> i32 {
    match (local, incoming) {
        (ABSENT, _) | (DELETED, LIVE) => 1,
        (_, ABSENT) | (LIVE, DELETED) => -1,
        _ => 0,
    }
}

pub fn review(incomplete: bool, busy: bool, stale: bool) -> u32 {
    if incomplete {
        1
    } else if busy {
        2
    } else if stale {
        3
    } else {
        0
    }
}

pub const MAX_PART: u32 = 16 * 1024 * 1024;
pub const PAGE_BYTES: u32 = 512 * 1024;

/// Bytes include the comma or closing bracket. An oversized individual row
/// can occupy its own member. There is no maximum number of days or rows.
pub fn archive_page(rows: u32, used: u32, bytes: u32) -> i32 {
    if bytes >= MAX_PART {
        -1
    } else if rows > 0 && (rows >= 512 || used.saturating_add(bytes) > PAGE_BYTES) {
        1
    } else {
        0
    }
}

/// Return the indices that open a new ZIP member. Each length includes
/// a comma or closing bracket. The caller keeps the JSON and the partial
/// member across bounded input batches; this function never sees the text.
pub fn page_breaks(mut rows: u32, mut used: u32, sizes: &[u32]) -> Option<Vec<usize>> {
    if used == 0 || used > MAX_PART || rows > 512 {
        return None;
    }
    let mut breaks = Vec::new();
    for (position, &size) in sizes.iter().enumerate() {
        if size == 0 {
            return None;
        }
        match archive_page(rows, used, size) {
            0 => {}
            1 => {
                breaks.push(position);
                rows = 0;
                used = 1;
            }
            _ => return None,
        }
        rows += 1;
        used = used.checked_add(size)?;
    }
    Some(breaks)
}

/// Pending count never determines whether a delta is eligible. The host
/// first verifies repository identity and local index availability.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transfer {
    pub matching_head: bool,
    pub matching_remote: bool,
    pub conflicts: bool,
    pub busy: bool,
    pub recovering: bool,
    pub incomplete: bool,
    pub automatic: bool,
    pub enabled: bool,
    pub sending: bool,
    pub dirty: bool,
}
impl Transfer {
    pub fn eligible(&self) -> bool {
        self.matching_head
            && self.matching_remote
            && !self.conflicts
            && !self.busy
            && !self.recovering
            && !self.incomplete
            && (!self.automatic || self.enabled)
            && (!self.sending || self.dirty)
    }
}

#[derive(Deserialize)]
pub struct Publication {
    paths: usize,
    bytes: usize,
}
impl Publication {
    pub fn stage(&self) -> bool {
        self.paths > 100 || self.bytes > PAGE_BYTES as usize
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tombstone_against_a_concurrent_edit_requires_review() {
        assert_eq!(
            choose(true, LIVE, DELETED, false, false, false, 0),
            CONFLICT
        );
        assert_eq!(choose(true, LIVE, DELETED, false, true, false, 0), REMOTE);
        assert_eq!(choose(false, LIVE, LIVE, false, false, false, LOCAL), LOCAL);
        assert_eq!(
            choose(false, DELETED, DELETED, false, false, false, LOCAL),
            CONFLICT
        );
        assert_eq!(choose(true, LIVE, LIVE, false, false, false, 0), FIELDS);
        assert_eq!(choose(true, ABSENT, LIVE, false, true, false, 0), CONFLICT);
        assert_eq!(restore_kind(DELETED, LIVE), 1);
        assert_eq!(restore_kind(LIVE, DELETED), -1);
        assert_eq!(restore_kind(DELETED, DELETED), 0);
    }

    #[test]
    fn limits_bound_one_page_or_window_only() {
        assert_eq!(window(16, 16, 3.), 18);
        assert_eq!(window(8, 2, 12.1), 8);
        assert_eq!(window(1024, 1024, 1.), 1024);
        assert_eq!(archive_page(0, 1, MAX_PART - 1), 0);
        assert_eq!(archive_page(1, 2, MAX_PART), -1);
        assert_eq!(archive_page(512, 42, 1), 1);
        assert_eq!(archive_page(1, 2, PAGE_BYTES - 2), 0);
        assert_eq!(archive_page(1, 2, PAGE_BYTES - 1), 1);
        assert_eq!(review(true, true, true), 1);
        assert_eq!(review(false, true, true), 2);
        assert_eq!(review(false, false, true), 3);
    }
}
