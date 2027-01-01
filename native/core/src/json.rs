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
/// Compare business values independently of replica-local edit times.
/// Missing properties still differ from explicit nulls in objects.
pub fn same_content(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Object(l), Value::Object(r)) => {
            l.keys().filter(|k| k.as_str() != "updatedAt").count()
                == r.keys().filter(|k| k.as_str() != "updatedAt").count()
                && l.iter().all(|(key, v)| {
                    key == "updatedAt" || r.get(key).is_some_and(|w| same_content(v, w))
                })
        }
        (Value::Array(l), Value::Array(r)) => {
            l.len() == r.len() && l.iter().zip(r).all(|(a, b)| same_content(a, b))
        }
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        _ => left == right,
    }
}
pub fn canonical(data: &Value) -> Option<String> {
    format_value(data, None)
}
/// Values must be supplied in ASCII ID order. Day files have a single
/// canonical record per line so edits leave adjacent records untouched.
pub fn day_file<'a>(values: impl IntoIterator<Item = &'a Value>) -> Option<String> {
    let mut out = String::from("[");
    for row in values {
        if out.len() > 1 {
            out.push(',');
        }
        out.push_str("\n  ");
        out.push_str(&canonical(row)?);
    }
    if out.len() > 1 {
        out.push('\n');
    }
    out.push_str("]\n");
    Some(out)
}
pub fn data_file(data: &Value) -> Option<String> {
    Some(format!("{}\n", format_value(data, Some(0))?))
}
fn format_value(data: &Value, pretty: Option<usize>) -> Option<String> {
    let next = pretty.map(|n| n + 1);
    let group = |left: &str, right: &str, fields: Vec<String>| {
        if let Some(n) = pretty.filter(|_| !fields.is_empty()) {
            let indent = "  ".repeat(n);
            let delimiter = format!(",\n{indent}  ");
            format!(
                "{left}\n{indent}  {}\n{indent}{right}",
                fields.join(&delimiter)
            )
        } else {
            format!("{left}{}{right}", fields.join(","))
        }
    };
    match data {
        Value::Object(map) => {
            let mut keys = map.keys().collect::<Vec<_>>();
            keys.sort_unstable_by(|a, b| {
                index(a)
                    .cmp(&index(b))
                    .then_with(|| a.encode_utf16().cmp(b.encode_utf16()))
            });
            let sep = if pretty.is_some() { ": " } else { ":" };
            let fields = keys
                .into_iter()
                .map(|k| {
                    Some(format!(
                        "{}{sep}{}",
                        serde_json::to_string(k).ok()?,
                        format_value(&map[k], next)?
                    ))
                })
                .collect::<Option<Vec<_>>>()?;
            Some(group("{", "}", fields))
        }
        Value::Array(items) => {
            let fields = items
                .iter()
                .map(|x| format_value(x, next))
                .collect::<Option<Vec<_>>>()?;
            Some(group("[", "]", fields))
        }
        Value::Number(n) => number(n),
        other => Some(other.to_string()),
    }
}

// The shortest round-tripping digits come from serde_json's float writer.
// The protocol specifies JS decimal notation on [1e-6,1e21) including its
// handling of -0. Large integers must have an exact double representation.
fn number(n: &serde_json::Number) -> Option<String> {
    if let Some(i) = n.as_i64() {
        if i.unsigned_abs() <= 9_007_199_254_740_991 {
            return Some(i.to_string());
        }
        if i as f64 as i128 != i128::from(i) {
            return None;
        }
    } else if let Some(i) = n.as_u64() {
        if i as f64 as u128 != u128::from(i) {
            return None;
        }
    }
    let f = n.as_f64()?;
    if f == 0. {
        return Some("0".to_owned());
    }
    let text = serde_json::to_string(&f.abs()).ok()?;
    let (mantissa, exponent) = if let Some((x, e)) = text.split_once('e') {
        (x, e.parse::<i32>().ok()?)
    } else {
        (text.as_str(), 0)
    };
    let mut place = mantissa.find('.').unwrap_or(mantissa.len()) as i32 + exponent;
    let digits = mantissa.replace('.', "");
    let trimmed = digits.trim_start_matches('0');
    place -= (digits.len() - trimmed.len()) as i32;
    let significant = trimmed.trim_end_matches('0');
    let sign = if f < 0. { "-" } else { "" };
    let len = significant.len() as i32;
    let magnitude = match place {
        -5..=0 => format!("0.{}{}", "0".repeat((-place) as usize), significant),
        1..=21 if len <= place => format!("{}{}", significant, "0".repeat((place - len) as usize)),
        1..=21 => format!(
            "{}.{}",
            &significant[..place as usize],
            &significant[place as usize..]
        ),
        _ => {
            let (first, tail) = significant.split_at(1);
            let dot = if tail.is_empty() { "" } else { "." };
            format!("{first}{dot}{tail}e{:+}", place - 1)
        }
    };
    Some(format!("{sign}{magnitude}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replica_time_is_ignored_but_entity_shape_is_not() {
        let a = serde_json::json!({"id":"test","data":[{"updatedAt":5,"n":0.0}]});
        let b = serde_json::json!({"id":"test","data":[{"n":0}],"updatedAt":1});
        assert!(same_content(&a, &b));
        assert!(!same_content(
            &a,
            &serde_json::json!({"id":"test","data":[{"n":0,"optional":null}]})
        ));
    }
    #[test]
    fn js_notation_is_stable_across_decimal_boundaries() {
        for (raw, expected) in [
            ("-0.0", "0"),
            ("0.125", "0.125"),
            ("1e-6", "0.000001"),
            ("1e-7", "1e-7"),
            ("1.21e+21", "1.21e+21"),
            ("1e20", "100000000000000000000"),
            ("-3.000", "-3"),
            ("5e-324", "5e-324"),
            ("1.02e10", "10200000000"),
        ] {
            assert_eq!(
                canonical(&serde_json::from_str(raw).unwrap()).as_deref(),
                Some(expected)
            );
        }
        assert!(canonical(&serde_json::json!(9007199254740993u64)).is_none());
    }
}
