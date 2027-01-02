use chrono::{DateTime, Duration, NaiveDate};
use lifelog_core::calendar::parse_instant;

#[test]
fn persisted_offsets_preserve_the_instant_across_day_boundaries() {
    for i in 0..4096 {
        let start = NaiveDate::from_ymd_opt(1900 + i % 200, (i % 12 + 1) as u32, 1)
            .unwrap()
            .and_hms_milli_opt((i % 24) as u32, (i % 60) as u32, 59, (i % 1000) as u32)
            .unwrap()
            + Duration::days(i64::from(i % 31));
        let offset: i64 = [-720, -480, -210, 0, 330, 345, 765, 840][i as usize % 8];
        let wall = start + Duration::minutes(offset);
        let value = format!(
            "{}{}{:02}{}{:02}",
            wall.format("%Y-%m-%dT%H:%M:%S%.3f"),
            if offset < 0 { '-' } else { '+' },
            offset.abs() / 60,
            if i % 3 == 0 { "" } else { ":" },
            offset.abs() % 60
        );
        assert_eq!(
            parse_instant(value.as_bytes()),
            Some(start.and_utc().timestamp_millis()),
            "{value}"
        );
    }
}

#[test]
fn persisted_instant_grammar_matches_the_existing_contract() {
    for (actual, normalized) in [
        ("2024-02-29T24:00:00Z", "2024-03-01T00:00:00Z"),
        ("2024-02-29t10:20:30.123456z", "2024-02-29T10:20:30.123Z"),
    ] {
        let expected = DateTime::parse_from_rfc3339(normalized).unwrap();
        assert_eq!(
            parse_instant(actual.as_bytes()),
            Some(expected.timestamp_millis())
        );
    }
    for value in [
        "2026-02-29T10:20:30Z",
        "2016-12-31T23:59:60Z",
        "2026-01-01T12:30+08",
        "2026-01-01T12:30",
        "2026-01-01T12:30+00:60",
        "2026-01-01T12:30Ł",
        &"x".repeat(80),
    ] {
        assert_eq!(parse_instant(value.as_bytes()), None, "{value}");
    }
}
