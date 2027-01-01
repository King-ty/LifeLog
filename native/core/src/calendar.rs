//! Wall dates are calendar values. Persisted instants have an explicit offset.
//! An instant is assigned to a day only after applying that offset.
use chrono::{DateTime, Datelike, NaiveDate};

const DAY: i64 = 86_400_000;
pub const MINUTE: f64 = 60_000.;

/// A compact YYYYMMDD value for passing a calendar day across the boundary.
/// Zero denotes an invalid or out-of-range day (including extended years).
pub(crate) fn pack(date: NaiveDate) -> u32 {
    if !(0..=9999).contains(&date.year()) {
        return 0;
    }
    date.year() as u32 * 10000 + date.month() * 100 + date.day()
}

pub(crate) fn unpack(value: u32) -> Option<NaiveDate> {
    if value > 99991231 {
        return None;
    }
    NaiveDate::from_ymd_opt((value / 10000) as i32, (value / 100) % 100, value % 100)
}

pub fn utc_date(ms: f64) -> u32 {
    if !ms.is_finite() {
        return 0;
    }
    DateTime::from_timestamp_millis(ms as i64)
        .map(|t| pack(t.date_naive()))
        .unwrap_or(0)
}

pub fn shift_date(value: u32, days: i32) -> u32 {
    unpack(value)
        .and_then(|date| date.checked_add_signed(chrono::TimeDelta::days(i64::from(days))))
        .map(pack)
        .unwrap_or(0)
}

pub fn valid_date(value: u32) -> bool {
    unpack(value).is_some()
}

fn digits(text: &[u8]) -> Option<u32> {
    text.iter().try_fold(0u32, |v, c| {
        if !c.is_ascii_digit() {
            return None;
        }
        Some(v * 10 + u32::from(c - b'0'))
    })
}

/// The shared wire format. Preserve the instant, truncating fractional seconds
/// to the same millisecond used by Date. Never infer a local time zone.
pub fn parse_instant(text: &[u8]) -> Option<i64> {
    if text.len() < 17
        || text[4] != b'-'
        || text[7] != b'-'
        || !matches!(text[10], b'T' | b't' | b' ')
        || text[13] != b':'
    {
        return None;
    }
    let day = NaiveDate::from_ymd_opt(
        digits(&text[..4])? as i32,
        digits(&text[5..7])?,
        digits(&text[8..10])?,
    )?;
    let hour = digits(&text[11..13])?;
    let minute = digits(&text[14..16])?;
    let mut rest = &text[16..];
    let (mut second, mut fraction) = (0u32, 0u32);
    let mut has_fraction = false;
    if rest.first() == Some(&b':') {
        second = digits(rest.get(1..3)?)?;
        rest = &rest[3..];
        if let Some(tail) = rest.strip_prefix(b".") {
            let len = tail.iter().take_while(|b| b.is_ascii_digit()).count();
            if len == 0 {
                return None;
            }
            has_fraction = tail[..len].iter().any(|&b| b != b'0');
            let n = len.min(3);
            fraction = digits(&tail[..n])? * 10u32.pow(3 - n as u32);
            rest = &tail[len..];
        }
    }
    if hour > 24
        || minute > 59
        || second > 59
        || (hour == 24 && (minute > 0 || second > 0 || has_fraction))
    {
        return None;
    }
    let offset = match rest {
        [b'Z' | b'z'] => 0,
        [sign @ (b'+' | b'-'), h1, h2, b':', m1, m2] | [sign @ (b'+' | b'-'), h1, h2, m1, m2] => {
            let h = digits(&[*h1, *h2])?;
            let m = digits(&[*m1, *m2])?;
            if h > 23 || m > 59 {
                return None;
            }
            i64::from(h * 60 + m) * if *sign == b'-' { -1 } else { 1 }
        }
        _ => return None,
    };
    let base = day.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis();
    let value = base
        + (i64::from(hour * 60 + minute) - offset) * 60_000
        + i64::from(second * 1000 + fraction);
    (utc_date(value as f64) != 0).then_some(value)
}

/// Match a civil time to a single instant using the zone offsets supplied by
/// the platform (Intl or system tzdata). The second number is the real offset
/// observed when converting the candidate instant back into the same zone.
pub fn resolve_wall(nominal: i64, observations: &[(i64, i64)]) -> Result<i64, WallError> {
    let mut instant = None;
    for &(guess, actual) in observations {
        if guess != actual || guess.abs_diff(0) >= DAY as u64 {
            continue;
        }
        let candidate = nominal.checked_sub(guess).ok_or(WallError::Missing)?;
        if instant.is_some_and(|prev| prev != candidate) {
            return Err(WallError::Ambiguous);
        }
        instant = Some(candidate);
    }
    instant.ok_or(WallError::Missing)
}
#[derive(PartialEq, Debug)]
pub enum WallError {
    Missing,
    Ambiguous,
}

pub fn rounded_minutes(ms: f64) -> f64 {
    if ms <= 0. {
        return -1.;
    }
    if ms < MINUTE / 2. {
        return 0.;
    }
    (ms / MINUTE).round()
}

pub fn is_future(end: f64, now: f64) -> bool {
    end > now + MINUTE
}
pub fn floor_minute(ms: f64) -> f64 {
    (ms / MINUTE).floor() * MINUTE
}

/// JS adapters use NaN for a missing candidate and positive infinity for an
/// ambiguous one. Real instants are finite, integer milliseconds.
pub fn wall_result(nominal: f64, pairs: &[f64]) -> f64 {
    if !nominal.is_finite()
        || pairs.len() > 14
        || pairs.len() & 1 != 0
        || !pairs.iter().all(|x| x.is_finite())
    {
        return f64::NAN;
    }
    let mut offsets = [(0i64, 0i64); 7];
    for (i, target) in offsets.iter_mut().take(pairs.len() / 2).enumerate() {
        *target = (pairs[i * 2] as i64, pairs[i * 2 + 1] as i64);
    }
    match resolve_wall(nominal as i64, &offsets[..pairs.len() / 2]) {
        Ok(value) => value as f64,
        Err(WallError::Ambiguous) => f64::INFINITY,
        Err(WallError::Missing) => f64::NAN,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn day_math_has_no_local_zone_or_special_handling_for_years_under_100() {
        assert_eq!(utc_date(-1.), 19691231);
        assert_eq!(utc_date(-0.5), 19700101);
        assert_eq!(utc_date(f64::NAN), 0);
        assert_eq!(utc_date(8.64e15), 0);
        assert_eq!(shift_date(20000228, 1), 20000229);
        assert_eq!(shift_date(19000228, 1), 19000301);
        assert_eq!(shift_date(20260301, -1), 20260228);
        assert_eq!(shift_date(101, -1), 0);
        assert_eq!(shift_date(99991231, 1), 0);
        assert_eq!(shift_date(20260229, 1), 0);
        assert_eq!(shift_date(20260101, i32::MAX), 0);
    }
    #[test]
    fn timestamps_use_the_utc_start_without_normalizing_impossible_dates() {
        for (text, expected) in [
            ("2024-03-01T00:00:01+05:45", 20240229),
            ("2024-02-29T23:59-0100", 20240301),
            ("2024-02-29T24:00:00.000Z", 20240301),
            ("2024-02-29 10:00:00.123456Z", 20240229),
            ("2024-02-29t03:00z", 20240229),
            ("0000-01-01T00:00Z", 101),
        ] {
            assert_eq!(
                utc_date(parse_instant(text.as_bytes()).unwrap() as f64),
                expected
            );
        }
        assert_eq!(parse_instant(b"1969-12-31T23:59:59.99999Z"), Some(-1));
        for s in [
            "2024-02-29T24:00:00.0001Z",
            "2026-02-29T12:00Z",
            "2024-02-29T10:00+08",
            "2016-12-31T23:59:60Z",
            "2024-02-29T12:00",
            "2024-02-29T12:00:00.Z",
            "2024-02-29T12:00+24:00",
            "2024-02-29T12:00+00:60",
            "2024-02-29T12:00:",
            "0000-01-01T00:00+0100",
            "9999-12-31T24:00Z",
        ] {
            assert_eq!(parse_instant(s.as_bytes()), None, "{s}");
        }
    }
    #[test]
    fn wall_time_may_be_missing_or_ambiguous() {
        let a = -18_000_000;
        let b = -14_400_000;
        assert_eq!(resolve_wall(0, &[(a, b), (b, a)]), Err(WallError::Missing));
        assert_eq!(
            resolve_wall(0, &[(a, a), (b, b)]),
            Err(WallError::Ambiguous)
        );
        assert_eq!(resolve_wall(0, &[(a, a), (b, a), (a, a)]), Ok(-a));
    }
    #[test]
    fn minute_tolerance_and_display_rounding_are_distinct() {
        assert_eq!(rounded_minutes(0.), -1.);
        assert_eq!(rounded_minutes(29_999.), 0.);
        assert_eq!(rounded_minutes(30_000.), 1.);
        assert_eq!(rounded_minutes(90_000.), 2.);
        assert!(is_future(60_001., 0.));
        assert!(!is_future(60_000., 0.));
        assert_eq!(floor_minute(-1.), -60_000.);
    }
}
