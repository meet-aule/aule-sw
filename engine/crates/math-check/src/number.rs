//! Numbers written with digits: what a literal means, and its exact value.
//!
//! Peru writes numbers two ways. School books follow the SI: a comma for the
//! decimals and a space between thousands (1 250,5). Prices and receipts use a
//! point for the decimals and a comma between thousands (S/ 1,250.50). Most
//! literals read the same either way. One shape does not: a single mark
//! followed by exactly three digits, as in 1.250 or 1,250, is a thousand two
//! hundred and fifty in one notation and one and a quarter in the other. The
//! reader never guesses between them: it is told the notation, or it keeps
//! both readings and the judgement says so.

use num_bigint::BigInt;
use num_traits::{One, Zero};

use crate::Rational;

/// The longest number read. Longer is not an answer to anything here.
const MAX_CHARS: usize = 40;

/// Which mark the text uses for the decimals, when whoever wrote it is known.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Notation {
    /// Not known: a literal with two readings keeps both.
    #[default]
    Unknown,
    /// 1.250 is a thousand two hundred and fifty and 1,250 is one and a quarter.
    DecimalComma,
    /// 1,250 is a thousand two hundred and fifty and 1.250 is one and a quarter.
    DecimalPoint,
}

pub(crate) fn is_digits(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit())
}

/// Whether there is a minus in front, and the rest.
pub(crate) fn sign(text: &str) -> (bool, &str) {
    match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    }
}

/// Digits in groups of three: "1.234.567" with `.`. None when they are not.
fn grouped(text: &str, separator: char) -> Option<String> {
    let groups: Vec<&str> = text.split(separator).collect();
    let (first, rest) = groups.split_first()?;
    if !is_digits(first) {
        return None;
    }
    if rest.is_empty() {
        return Some((*first).to_string());
    }
    let fits = first.len() <= 3
        && !first.starts_with('0')
        && rest
            .iter()
            .all(|group| group.len() == 3 && is_digits(group));
    fits.then(|| groups.concat())
}

/// Digits with one kind of mark.
fn one_mark(body: &str, mark: char, notation: Notation) -> Option<(String, Option<String>)> {
    let parts: Vec<&str> = body.split(mark).collect();
    let [whole, decimals] = parts[..] else {
        // "1.234.567": a number has one decimal mark, so these group thousands.
        return grouped(body, mark).map(|whole| (whole, None));
    };
    if !is_digits(decimals) || !whole.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let as_decimal = format!("{whole}.{decimals}");
    let could_group =
        decimals.len() == 3 && (1..=3).contains(&whole.len()) && !whole.starts_with('0');
    if !could_group {
        return Some((as_decimal, None));
    }
    let as_thousands = format!("{whole}{decimals}");
    let decimal_mark = match notation {
        Notation::DecimalComma => ',',
        Notation::DecimalPoint => '.',
        // Said aloud, a thousand is far more common than three decimals: it goes first.
        Notation::Unknown => return Some((as_thousands, Some(as_decimal))),
    };
    let text = if mark == decimal_mark {
        as_decimal
    } else {
        as_thousands
    };
    Some((text, None))
}

/// What digits with points and commas mean, as plain digits with a point for
/// the decimals, and the other reading when the notation leaves two. None when
/// they are not a number: "2.3.4", "1,5,3".
pub(crate) fn plain(body: &str, notation: Notation) -> Option<(String, Option<String>)> {
    let known = |b: u8| b.is_ascii_digit() || b == b'.' || b == b',';
    if body.len() > MAX_CHARS
        || !body.bytes().all(known)
        || !body.bytes().any(|b| b.is_ascii_digit())
    {
        return None;
    }
    match (body.contains('.'), body.contains(',')) {
        (false, false) => Some((body.to_string(), None)),
        (true, false) => one_mark(body, '.', notation),
        (false, true) => one_mark(body, ',', notation),
        (true, true) => {
            // Both marks: the last is the decimal mark and the other groups thousands before it.
            let at = body.rfind(['.', ','])?;
            let (whole, decimals) = (&body[..at], &body[at + 1..]);
            let (decimal, group) = if body[at..].starts_with('.') {
                ('.', ',')
            } else {
                (',', '.')
            };
            if body.matches(decimal).count() != 1 || !is_digits(decimals) {
                return None;
            }
            let whole = grouped(whole, group)?;
            Some((format!("{whole}.{decimals}"), None))
        }
    }
}

pub(crate) fn integer(text: &str) -> Option<BigInt> {
    if !is_digits(text) || text.len() > MAX_CHARS {
        return None;
    }
    text.parse().ok()
}

/// Numerator and denominator of "3/4". None for a zero denominator.
pub(crate) fn parts(text: &str) -> Option<(BigInt, BigInt)> {
    let (top, bottom) = text.split_once('/')?;
    let (top, bottom) = (integer(top.trim())?, integer(bottom.trim())?);
    (!bottom.is_zero()).then_some((top, bottom))
}

/// The value of plain digits with an optional point: "12", "-0.25", ".08".
pub(crate) fn decimal(text: &str) -> Option<Rational> {
    let (negative, body) = sign(text);
    let (whole, fraction) = body.split_once('.').unwrap_or((body, ""));
    let digits = format!("{whole}{fraction}");
    if body.len() > MAX_CHARS || body.ends_with('.') || !is_digits(&digits) {
        return None;
    }
    let scale = BigInt::from(10u32).pow(u32::try_from(fraction.len()).ok()?);
    let value = Rational::new(digits.parse().ok()?, scale);
    Some(if negative { -value } else { value })
}

/// The value of a number as the reader writes it: "8", "-7/4", "2 1/4",
/// "2.5", "50%".
pub(crate) fn value(text: &str) -> Option<Rational> {
    if let Some(number) = text.strip_suffix('%') {
        return Some(decimal(number)? / Rational::from_integer(BigInt::from(100u32)));
    }
    let (negative, body) = sign(text);
    let magnitude = if let Some((whole, part)) = body.split_once(' ') {
        let (top, bottom) = parts(part)?;
        Rational::from_integer(integer(whole)?) + Rational::new(top, bottom)
    } else if body.contains('/') {
        let (top, bottom) = parts(body)?;
        Rational::new(top, bottom)
    } else {
        decimal(body)?
    };
    Some(if negative { -magnitude } else { magnitude })
}

/// A value with a point for the decimals, or as a fraction when it has no end.
pub(crate) fn written(value: &Rational) -> String {
    let ten = BigInt::from(10u32);
    let mut scale = BigInt::one();
    for places in 0..=MAX_CHARS {
        if (&scale % value.denom()).is_zero() {
            let digits = value.numer() * (&scale / value.denom());
            let negative = digits < BigInt::zero();
            let digits = if negative {
                (-digits).to_string()
            } else {
                digits.to_string()
            };
            let digits = format!("{digits:0>width$}", width = places + 1);
            let (whole, fraction) = digits.split_at(digits.len() - places);
            let sign = if negative { "-" } else { "" };
            return if places == 0 {
                format!("{sign}{whole}")
            } else {
                format!("{sign}{whole}.{fraction}")
            };
        }
        scale = scale * &ten;
    }
    format!("{}/{}", value.numer(), value.denom())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(body: &str, notation: Notation) -> Option<(String, Option<String>)> {
        plain(body, notation)
    }

    fn one(text: &str) -> Option<(String, Option<String>)> {
        Some((text.to_string(), None))
    }

    #[test]
    fn most_literals_read_the_same_in_every_notation() {
        for notation in [
            Notation::Unknown,
            Notation::DecimalComma,
            Notation::DecimalPoint,
        ] {
            for (body, text) in [
                ("1250", "1250"),
                ("2,5", "2.5"),
                ("2.5", "2.5"),
                ("2.50", "2.50"),
                ("0,125", "0.125"),
                ("0.125", "0.125"),
                ("1,5000", "1.5000"),
                ("12345.678", "12345.678"),
                (".25", ".25"),
                ("1.234.567", "1234567"),
                ("1,234,567", "1234567"),
                ("1.234,56", "1234.56"),
                ("1,234.56", "1234.56"),
                ("16.500,00", "16500.00"),
                ("1.234,567", "1234.567"),
            ] {
                assert_eq!(read(body, notation), one(text), "{body} in {notation:?}");
            }
        }
    }

    #[test]
    fn one_mark_and_three_digits_follow_the_notation() {
        for (body, comma, point) in [
            ("1.250", "1250", "1.250"),
            ("1,250", "1.250", "1250"),
            ("12.500", "12500", "12.500"),
            ("999,999", "999.999", "999999"),
        ] {
            assert_eq!(read(body, Notation::DecimalComma), one(comma), "{body}");
            assert_eq!(read(body, Notation::DecimalPoint), one(point), "{body}");
            let (thousands, decimal) = if body.contains('.') {
                (comma, point)
            } else {
                (point, comma)
            };
            assert_eq!(
                read(body, Notation::Unknown),
                Some((thousands.to_string(), Some(decimal.to_string()))),
                "{body}"
            );
        }
    }

    #[test]
    fn what_has_no_reading_is_refused_and_never_cut_short() {
        for body in [
            "2.3.4",
            "1,5,3",
            "1,500,00",
            "1.5,3.2",
            "12.34.567",
            "0.123.456",
            "",
            ".",
            ",5,",
        ] {
            assert_eq!(read(body, Notation::Unknown), None, "{body}");
        }
    }

    #[test]
    fn values_are_exact() {
        let r = |n: i64, d: i64| Rational::new(n.into(), d.into());
        for (text, expected) in [
            ("8", r(8, 1)),
            ("-7/4", r(-7, 4)),
            ("2 1/4", r(9, 4)),
            ("-1 1/2", r(-3, 2)),
            ("2.50", r(5, 2)),
            (".08", r(2, 25)),
            ("-0", r(0, 1)),
            ("50%", r(1, 2)),
            ("12.5%", r(1, 8)),
        ] {
            assert_eq!(value(text), Some(expected), "{text}");
        }
        for text in ["7/0", "1 3/0", "1/2/3", "", "-", "1.", "a", "1 2"] {
            assert_eq!(value(text), None, "{text}");
        }
    }

    #[test]
    fn values_are_written_back_with_a_point() {
        let r = |n: i64, d: i64| Rational::new(n.into(), d.into());
        assert_eq!(written(&r(1, 2)), "0.5");
        assert_eq!(written(&r(-1, 40)), "-0.025");
        assert_eq!(written(&r(1, 3)), "1/3");
        assert_eq!(written(&r(12, 1)), "12");
        assert_eq!(written(&r(-5, 1)), "-5");
    }
}
