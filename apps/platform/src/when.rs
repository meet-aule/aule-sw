//! Instants and their text, on `time` (chrono is unmaintained, RUSTSEC-2026-0543).
//!
//! Every instant the platform keeps is a `time::OffsetDateTime` in UTC. Its
//! text is written here by hand, character for character as chrono wrote it,
//! so the JSON the playground, the console, the agent and the stored rows read
//! does not change: `time`'s own serde is left off, and an instant that reaches
//! JSON without passing through here does not compile.

use time::format_description::FormatItem;
use time::macros::format_description;
use time::{Date, Duration, Month, OffsetDateTime, UtcOffset};

const SECONDS: &[FormatItem<'static>] = format_description!("[year]-[month]-[day]T[hour]:[minute]:[second]");

/// Now, in UTC.
pub fn now() -> OffsetDateTime {
    OffsetDateTime::now_utc()
}

/// The fraction as chrono's `AutoSi` wrote it: none, or 3, 6 or 9 digits.
fn fraction(at: OffsetDateTime) -> String {
    let nanos = at.nanosecond();
    if nanos == 0 {
        String::new()
    } else if nanos.is_multiple_of(1_000_000) {
        format!(".{:03}", nanos / 1_000_000)
    } else if nanos.is_multiple_of(1_000) {
        format!(".{:06}", nanos / 1_000)
    } else {
        format!(".{nanos:09}")
    }
}

fn utc(at: OffsetDateTime) -> OffsetDateTime {
    at.to_offset(UtcOffset::UTC)
}

/// "2026-11-25T15:04:05.123456Z": chrono's serde form, and
/// `to_rfc3339_opts(SecondsFormat::AutoSi, true)`.
pub fn rfc3339(at: OffsetDateTime) -> String {
    let at = utc(at);
    format!("{}{}Z", at.format(SECONDS).expect("an instant always formats"), fraction(at))
}

/// "2026-11-25T15:04:05.123456+00:00": chrono's `to_rfc3339()`.
pub fn rfc3339_offset(at: OffsetDateTime) -> String {
    let at = utc(at);
    format!("{}{}+00:00", at.format(SECONDS).expect("an instant always formats"), fraction(at))
}

/// "2026-11-25T15:04:05Z": chrono's `to_rfc3339_opts(SecondsFormat::Secs, true)`.
pub fn seconds(at: OffsetDateTime) -> String {
    format!("{}Z", utc(at).format(SECONDS).expect("an instant always formats"))
}

/// An RFC 3339 instant with any offset, in UTC.
pub fn parse(text: &str) -> Option<OffsetDateTime> {
    OffsetDateTime::parse(text, &time::format_description::well_known::Rfc3339).ok().map(utc)
}

/// Microseconds since the Unix epoch, as chrono's `timestamp_micros()`.
pub fn micros(at: OffsetDateTime) -> i64 {
    (at.unix_timestamp_nanos() / 1_000) as i64
}

/// Milliseconds since the Unix epoch, as chrono's `timestamp_millis()`.
pub fn millis(at: OffsetDateTime) -> i64 {
    (at.unix_timestamp_nanos() / 1_000_000) as i64
}

/// The instant `micros` microseconds after the Unix epoch.
pub fn from_micros(micros: i64) -> Option<OffsetDateTime> {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(micros) * 1_000).ok()
}

/// The instant `seconds` seconds after the Unix epoch.
pub fn from_seconds(seconds: i64) -> Option<OffsetDateTime> {
    OffsetDateTime::from_unix_timestamp(seconds).ok()
}

/// `months` calendar months later, as chrono's `checked_add_months`: a day the
/// later month lacks becomes its last day (31 January and a month is 28 or 29
/// February).
pub fn add_months(at: OffsetDateTime, months: u32) -> Option<OffsetDateTime> {
    let date = at.date();
    let index = i64::from(date.year()) * 12 + i64::from(u8::from(date.month())) - 1 + i64::from(months);
    let year = i32::try_from(index.div_euclid(12)).ok()?;
    let month = Month::try_from(u8::try_from(index.rem_euclid(12) + 1).ok()?).ok()?;
    let day = date.day().min(month.length(year));
    Some(at.replace_date(Date::from_calendar_date(year, month, day).ok()?))
}

/// A whole number of seconds as a `Duration`.
pub fn secs(seconds: i64) -> Duration {
    Duration::seconds(seconds)
}

/// An instant, or none, for `json!`: chrono's serde form, or null.
pub fn json(at: impl Into<Option<OffsetDateTime>>) -> serde_json::Value {
    at.into().map_or(serde_json::Value::Null, |at| serde_json::Value::String(rfc3339(at)))
}

/// For `#[serde(with = "crate::when::rfc3339")]`: chrono's serde form.
pub mod rfc3339 {
    use serde::{Deserialize, Deserializer, Serializer, de::Error};
    use time::OffsetDateTime;

    pub fn serialize<S: Serializer>(at: &OffsetDateTime, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&super::rfc3339(*at))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<OffsetDateTime, D::Error> {
        let text = String::deserialize(d)?;
        super::parse(&text).ok_or_else(|| D::Error::custom(format!("not an RFC 3339 instant: {text}")))
    }

    /// For `#[serde(default, with = "crate::when::rfc3339::option")]`.
    pub mod option {
        use serde::{Deserialize, Deserializer, Serializer, de::Error};
        use time::OffsetDateTime;

        pub fn serialize<S: Serializer>(at: &Option<OffsetDateTime>, s: S) -> Result<S::Ok, S::Error> {
            match at {
                Some(at) => s.serialize_some(&super::super::rfc3339(*at)),
                None => s.serialize_none(),
            }
        }

        pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<OffsetDateTime>, D::Error> {
            Option::<String>::deserialize(d)?
                .map(|text| {
                    super::super::parse(&text)
                        .ok_or_else(|| D::Error::custom(format!("not an RFC 3339 instant: {text}")))
                })
                .transpose()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> OffsetDateTime {
        parse(text).unwrap()
    }

    #[test]
    fn writes_instants_exactly_as_chrono_did() {
        // chrono 0.4.45's output for these instants, run on 2 December 2026.
        assert_eq!(rfc3339(at("2026-11-25T15:04:05Z")), "2026-11-25T15:04:05Z");
        assert_eq!(rfc3339(at("2026-11-25T15:04:05.120Z")), "2026-11-25T15:04:05.120Z");
        assert_eq!(rfc3339(at("2026-11-25T15:04:05.123456Z")), "2026-11-25T15:04:05.123456Z");
        assert_eq!(rfc3339(at("2026-11-25T15:04:05.100000Z")), "2026-11-25T15:04:05.100Z");
        assert_eq!(rfc3339(at("2026-11-25T15:04:05.000001Z")), "2026-11-25T15:04:05.000001Z");
        assert_eq!(rfc3339(at("2026-11-25T15:04:05.123456789Z")), "2026-11-25T15:04:05.123456789Z");
        assert_eq!(rfc3339(at("2026-11-25T10:04:05-05:00")), "2026-11-25T15:04:05Z");
        assert_eq!(rfc3339_offset(at("2026-11-20T05:00:00Z")), "2026-11-20T05:00:00+00:00");
        assert_eq!(seconds(at("2026-11-25T15:04:05.987Z")), "2026-11-25T15:04:05Z");
    }

    #[test]
    fn reads_back_what_it_writes_and_counts_time_as_chrono_did() {
        let t = at("2026-11-25T15:04:05.123456Z");
        assert_eq!(parse(&rfc3339(t)), Some(t));
        assert_eq!(micros(t), 1_795_619_045_123_456);
        assert_eq!(millis(t), 1_795_619_045_123);
        assert_eq!(from_micros(micros(t)), Some(t));
        assert_eq!(from_seconds(0).map(rfc3339).as_deref(), Some("1970-01-01T00:00:00Z"));
        assert_eq!(parse("2026-11-25 15:04:05"), None);
    }

    #[test]
    fn adds_months_as_chrono_did() {
        assert_eq!(
            add_months(at("2026-01-31T12:00:00Z"), 1).map(rfc3339).as_deref(),
            Some("2026-02-28T12:00:00Z")
        );
        assert_eq!(
            add_months(at("2028-01-31T12:00:00Z"), 1).map(rfc3339).as_deref(),
            Some("2028-02-29T12:00:00Z")
        );
        assert_eq!(
            add_months(at("2026-11-15T08:30:00Z"), 3).map(rfc3339).as_deref(),
            Some("2027-02-15T08:30:00Z")
        );
        assert_eq!(
            add_months(at("2026-12-02T00:00:00Z"), 12).map(rfc3339).as_deref(),
            Some("2027-12-02T00:00:00Z")
        );
    }

    #[test]
    fn serializes_through_serde_in_chrono_s_form() {
        #[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug)]
        struct Row {
            #[serde(with = "rfc3339")]
            at: OffsetDateTime,
            #[serde(default, with = "rfc3339::option")]
            seen: Option<OffsetDateTime>,
        }
        let row = Row { at: at("2026-11-25T15:04:05.5Z"), seen: None };
        let json = serde_json::to_string(&row).unwrap();
        assert_eq!(json, r#"{"at":"2026-11-25T15:04:05.500Z","seen":null}"#);
        assert_eq!(serde_json::from_str::<Row>(r#"{"at":"2026-11-25T10:04:05.5-05:00"}"#).unwrap(), row);
    }
}

/// Canary (do not merge): an instant straight into json!, and chrono compiled again.
pub fn canary() -> serde_json::Value {
    let _ = chrono::NaiveDate::from_ymd_opt(2026, 12, 3);
    serde_json::json!({ "at": now() })
}
