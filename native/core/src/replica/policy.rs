//! An eager projection of the finite decisions used by a host transaction.
//! The application fetches this once before opening storage. No user fields
//! or tag values cross the bridge, even on a large three-way merge.
use super::{
    blob, choose, restore_kind, review, Comparison, Fields, CONFLICT, DELETED, LOCAL, REMOTE,
};
use serde_json::{json, Value};

fn flags(mask: usize) -> (bool, bool, bool) {
    (mask & 4 != 0, mask & 2 != 0, mask & 1 != 0)
}

pub(crate) fn decisions() -> Value {
    // Packed in the order of choose's arguments. A row has two base
    // states, three states per side, eight equality masks and three orders.
    let mut rows = Vec::with_capacity(432);
    for base in [false, true] {
        for local in 0..=DELETED {
            for remote in 0..=DELETED {
                for (equal, same_left, same_right) in (0..8).map(flags) {
                    for log in LOCAL..=REMOTE {
                        rows.push(choose(
                            base, local, remote, equal, same_left, same_right, log,
                        ));
                    }
                }
            }
        }
    }
    let mut fields = Vec::new();
    let mut blobs = Vec::new();
    let mut guards = Vec::new();
    let mut tags = Vec::new();
    for (a, b, c) in (0..8).map(flags) {
        fields.push(
            Comparison {
                equal: a,
                local_unchanged: b,
                remote_unchanged: c,
            }
            .side()
            .unwrap_or(CONFLICT),
        );
        blobs.push(blob(a, b, c));
        guards.push(review(a, b, c));
        tags.push(
            Fields {
                timing: None,
                fields: Vec::new(),
                tags: vec![[a, b, c]],
            }
            .resolve()
            .is_some_and(|plan| !plan.tags.is_empty()),
        );
    }
    let restore: Vec<_> = (0..=DELETED)
        .flat_map(|l| (0..=DELETED).map(move |r| restore_kind(l, r)))
        .collect();
    json!({
        "rows":rows, "fields":fields, "tags":tags, "blobs":blobs,
        "review":guards, "restore":restore
    })
}
