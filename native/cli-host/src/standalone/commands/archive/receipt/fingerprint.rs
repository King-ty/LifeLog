//! Older desktop transactions can store the sent and captured versions
//! using the JavaScript logical checksum. Recompute it without recreating
//! the full workspace string, then repack using the current file proofs.
use super::{document, Result, Snapshot, BASE};
use lifelog_core::json::canonical;
use serde_json::Value;
use std::cmp::Ordering;

fn radix(mut n: u64) -> String {
    let mut digits = vec![];
    loop {
        digits.push(char::from_digit((n % 36) as u32, 36).unwrap());
        n /= 36;
        if n == 0 {
            break;
        }
    }
    digits.into_iter().rev().collect()
}

struct Digest {
    units: u64,
    value: u32,
    folded: bool,
}
impl Digest {
    fn add(&mut self, s: &str) {
        for c in s.encode_utf16() {
            self.units += 1;
            self.value = (self.value ^ u32::from(c)).wrapping_mul(16777619);
        }
    }
    // Generated IDs and schema keys are ASCII. Native engines and the
    // embedded reader do not collate upper-case letters identically.
    fn compare(&self, a: &str, b: &str) -> Ordering {
        if self.folded {
            a.bytes()
                .map(|v| v.to_ascii_lowercase())
                .cmp(b.bytes().map(|v| v.to_ascii_lowercase()))
                .then_with(|| b.cmp(a))
        } else {
            a.encode_utf16().cmp(b.encode_utf16())
        }
    }
    fn fields(&self, v: &Value) -> Result<Vec<String>> {
        let mut keys = v
            .as_object()
            .ok_or(BASE)?
            .keys()
            .filter(|k| k.as_str() != "updatedAt")
            .cloned()
            .collect::<Vec<_>>();
        keys.sort_unstable_by(|a, b| self.compare(a, b));
        Ok(keys)
    }
    fn key(&mut self, k: &str, i: usize) -> Result<()> {
        if i > 0 {
            self.add(",");
        }
        self.add(&serde_json::to_string(k).map_err(|_| BASE)?);
        self.add(":");
        Ok(())
    }
    fn write(&mut self, v: &Value) -> Result<()> {
        match v {
            Value::Array(rows) => {
                self.add("[");
                for (i, row) in rows.iter().enumerate() {
                    if i > 0 {
                        self.add(",");
                    }
                    self.write(row)?;
                }
                self.add("]");
            }
            Value::Object(_) => {
                self.add("{");
                for (i, k) in self.fields(v)?.iter().enumerate() {
                    self.key(k, i)?;
                    self.write(&v[k])?;
                }
                self.add("}");
            }
            _ => self.add(&canonical(v).ok_or(BASE)?),
        }
        Ok(())
    }
    fn measure(mut self, source: &Snapshot) -> Result<String> {
        let mut value = document::catalog(&source.files)?;
        if value["templates"].as_array().is_some_and(Vec::is_empty) {
            value.as_object_mut().ok_or(BASE)?.remove("templates");
        }
        self.add("{");
        for (i, key) in self.fields(&value)?.iter().enumerate() {
            self.key(key, i)?;
            if key == "entries" {
                let mut ids = source.rows.ids().collect::<Vec<_>>();
                ids.sort_unstable_by(|a, b| self.compare(a, b));
                self.add("[");
                for (i, id) in ids.into_iter().enumerate() {
                    if i > 0 {
                        self.add(",");
                    }
                    self.write(&source.rows.get(id)?.ok_or(BASE)?)?;
                }
                self.add("]");
            } else {
                if let Some(rows) = value[key].as_array_mut() {
                    rows.sort_unstable_by(|a, b| {
                        self.compare(
                            a["id"].as_str().unwrap_or_default(),
                            b["id"].as_str().unwrap_or_default(),
                        )
                    });
                }
                self.write(&value[key])?;
            }
        }
        self.add("}");
        Ok(format!(
            "{}-{}",
            radix(self.units),
            radix(self.value as u64)
        ))
    }
}
pub fn verify(source: &Snapshot, expected: &str) -> Result<()> {
    for folded in [true, false] {
        let digest = Digest {
            units: 0,
            value: 2166136261,
            folded,
        };
        if digest.measure(source)? == expected {
            return Ok(());
        }
    }
    Err(BASE.into())
}
