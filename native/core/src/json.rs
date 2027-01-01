//! Stable compact JSON for agent versions and one-record-per-line day files.
use serde_json::Value;

// A version includes updatedAt. It is deliberately distinct from merge
// equality. JavaScript sorts object keys by UTF-16 and prints index keys first.
fn index(key: &str) -> u32 {
    key.parse::<u32>()
        .ok()
        .filter(|i| i.to_string() == key)
        .unwrap_or(u32::MAX)
}
pub fn canonical(data: &Value) -> Option<String> {
    match data {
        Value::Object(map) => {
            let mut keys = map.keys().collect::<Vec<_>>();
            keys.sort_unstable_by(|a, b| {
                index(a)
                    .cmp(&index(b))
                    .then_with(|| a.encode_utf16().cmp(b.encode_utf16()))
            });
            let fields = keys
                .into_iter()
                .map(|key| {
                    Some(format!(
                        "{}:{}",
                        serde_json::to_string(key).ok()?,
                        canonical(&map[key])?
                    ))
                })
                .collect::<Option<Vec<_>>>()?;
            Some(format!("{{{}}}", fields.join(",")))
        }
        Value::Array(items) => {
            let parts = items.iter().map(canonical).collect::<Option<Vec<_>>>()?;
            Some(format!("[{}]", parts.join(",")))
        }
        // Until the full number codec is available, leave non-integral
        // extension data to the reference codec instead of emitting an
        // incompatible version token.
        Value::Number(n)
            if !n
                .as_i64()
                .is_some_and(|x| x.unsigned_abs() <= 9007199254740991) =>
        {
            None
        }
        other => Some(other.to_string()),
    }
}
