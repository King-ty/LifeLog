//! Display time and wire serialization for the existing protocol. Preserve
//! millisecond precision, independent of the OS clock's finer resolution.
use jiff::{civil::Date, tz::TimeZone, Timestamp};
use serde_json::Value;
use sha2::{Digest, Sha256};

pub fn system_zone() -> String {
    TimeZone::system().iana_name().unwrap_or("UTC").to_owned()
}
pub fn instant(value: &Value) -> Option<i64> {
    lifelog_core::calendar::parse_instant(value.as_str()?.as_bytes())
}
pub fn iso(ms: i64) -> Option<String> {
    Some(format!("{:.3}", Timestamp::from_millisecond(ms).ok()?))
}
pub fn input(text: &str, zone: &TimeZone) -> Option<i64> {
    if text.ends_with('z') {
        return None;
    }
    if let Some(ms) = lifelog_core::calendar::parse_instant(text.as_bytes()) {
        return Some(ms);
    }
    if !text.is_ascii() || !matches!(text.len(), 16 | 19) || text.as_bytes().get(10) != Some(&b'T')
    {
        return None;
    }
    let local = text.parse::<jiff::civil::DateTime>().ok()?;
    let expected = if text.len() == 16 {
        format!("{text}:00")
    } else {
        text.to_owned()
    };
    if local.to_string() != expected {
        return None;
    }
    Some(
        zone.to_ambiguous_timestamp(local)
            .unambiguous()
            .ok()?
            .as_millisecond(),
    )
}
pub fn boundary(date: Date, zone: &TimeZone) -> Option<i64> {
    let start = date.at(0, 0, 0, 0);
    let value = zone.to_ambiguous_timestamp(start).unambiguous().ok()?;
    Some(value.as_millisecond())
}
pub fn dates(from: &str, to: &str, zone: &str) -> Option<(i64, i64)> {
    let tz = TimeZone::get(zone).ok()?;
    let day = from.parse::<Date>().ok()?;
    let last = to.parse::<Date>().ok()?;
    if day.to_string() != from || last.to_string() != to || day > last {
        return None;
    }
    Some((boundary(day, &tz)?, boundary(last.tomorrow().ok()?, &tz)?))
}

use lifelog_core::json::canonical;
pub fn digest(data: &Value) -> Option<String> {
    Some(format!("{:x}", Sha256::digest(canonical(data)?.as_bytes())))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn utc_precision_and_calendar_days() {
        assert_eq!(iso(-1).as_deref(), Some("1969-12-31T23:59:59.999Z"));
        let (start, end) = dates("2026-03-08", "2026-03-08", "America/New_York").unwrap();
        assert_eq!(end - start, 23 * 3600000);
        assert!(dates("2025-02-29", "2025-02-29", "UTC").is_none());
    }
    #[test]
    fn ordered_protocol_keys() {
        let v = serde_json::json!({"2":true,"10":false,"z":null,"a":{"2":"ok","01":0}});
        assert_eq!(
            canonical(&v).unwrap(),
            r#"{"2":true,"10":false,"a":{"2":"ok","01":0},"z":null}"#
        );
    }
}
