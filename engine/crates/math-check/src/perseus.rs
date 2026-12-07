//! Scoring of a number written with digits, ported from Khan Academy's Perseus
//! (`packages/perseus-score/src/util/answer-types.ts`, the `predicate` and
//! `number` answer types, and `widgets/numeric-input/score-numeric-input.ts`).
//!
//! Copyright 2022 Khan Academy. Used under the MIT License; see
//! `PERSEUS-LICENSE` next to this crate.
//!
//! Where this differs from Perseus, and why:
//! - Values are exact rationals. Perseus compares floats within a tolerance.
//! - The text reaching here is already one reading: `read` has decided what a
//!   comma or a point means. Perseus tries both readings in a comma locale and
//!   accepts either, so "1.000" would be right for 1 and for 1000.
//! - The right value written in a form the exercise does not take is
//!   `WrongForm`, to try again. Perseus marks it wrong.
//! - No numbers with pi, no TeX, no ratios: not primary school.

use num_integer::Integer;

use crate::{Rational, Verdict};

/// A way of writing a number (Perseus `MathFormat`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Form {
    Integer,
    Decimal,
    /// A fraction below one: 3/4.
    Proper,
    /// A fraction of one or more: 7/4.
    Improper,
    /// A whole number and a fraction: 1 3/4.
    Mixed,
}

/// Every form; what an answer takes unless it is strict.
const DEFAULT_FORMS: [Form; 5] = [
    Form::Integer,
    Form::Decimal,
    Form::Proper,
    Form::Improper,
    Form::Mixed,
];

/// How an answer that is not in lowest terms counts (Perseus `simplify`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Simplify {
    /// It counts.
    Optional,
    /// It does not count yet: the student is asked to simplify.
    #[default]
    Required,
    /// It is wrong.
    Enforced,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Status {
    #[default]
    Correct,
    /// A known wrong answer, with a message that names the mistake.
    Wrong,
}

/// One answer of an exercise (Perseus `PerseusNumericInputAnswer`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Answer {
    pub value: Rational,
    pub status: Status,
    /// Forms this answer is taken in, besides the default ones unless `strict`.
    pub forms: Vec<Form>,
    pub strict: bool,
    pub simplify: Simplify,
    pub message: Option<String>,
}

impl Answer {
    /// The right answer in any form, simplified or not.
    pub fn any(value: Rational) -> Self {
        Self {
            value,
            status: Status::Correct,
            forms: Vec::new(),
            strict: false,
            simplify: Simplify::Optional,
            message: None,
        }
    }
}

struct Transformed {
    value: Rational,
    /// Written the simplest way for its form.
    exact: bool,
}

fn int(text: &str) -> Option<i64> {
    let digits = text.strip_prefix(['+', '-']).unwrap_or(text);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

/// A number with a point for the decimals: `12`, `-0.25`, `.08`.
fn decimal(text: &str) -> Option<Rational> {
    let (negative, body) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    };
    let (whole, fraction) = body.split_once('.').unwrap_or((body, ""));
    if whole.is_empty() && fraction.is_empty() {
        return None;
    }
    if !whole
        .bytes()
        .chain(fraction.bytes())
        .all(|b| b.is_ascii_digit())
        || body.ends_with('.')
    {
        return None;
    }
    let scale = 10i64.checked_pow(u32::try_from(fraction.len()).ok()?)?;
    let digits: i64 = format!("{whole}{fraction}").parse().ok()?;
    let value = Rational::new(digits, scale);
    Some(if negative { -value } else { value })
}

/// `num/denom`, the fraction transformer of Perseus.
fn fraction(text: &str) -> Vec<Transformed> {
    if let Some((top, bottom)) = text.split_once('/') {
        let (Some(num), Some(denom)) = (int(top.trim()), int(bottom.trim())) else {
            return Vec::new();
        };
        if denom == 0 {
            return Vec::new();
        }
        let exact = denom > 0 && denom != 1 && num.gcd(&denom) == 1;
        return vec![Transformed {
            value: Rational::new(num, denom),
            exact,
        }];
    }
    int(text)
        .map(|n| Transformed {
            value: Rational::from_integer(n),
            exact: true,
        })
        .into_iter()
        .collect()
}

/// `1 3/4`, with an optional sign.
fn mixed(text: &str) -> Vec<Transformed> {
    let (negative, body) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    };
    let Some((whole, part)) = body.split_once(' ') else {
        return Vec::new();
    };
    let Some((top, bottom)) = part.split_once('/') else {
        return Vec::new();
    };
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let (top, bottom) = (top.trim(), bottom.trim());
    if !digits(whole) || !digits(top) || !digits(bottom) {
        return Vec::new();
    }
    let (Ok(whole), Ok(num), Ok(denom)) = (
        whole.parse::<i64>(),
        top.parse::<i64>(),
        bottom.parse::<i64>(),
    ) else {
        return Vec::new();
    };
    if denom == 0 {
        return Vec::new();
    }
    let Some(total) = whole.checked_mul(denom).and_then(|w| w.checked_add(num)) else {
        return Vec::new();
    };
    let value = Rational::new(total, denom);
    let exact = num < denom && num.gcd(&denom) == 1;
    vec![Transformed {
        value: if negative { -value } else { value },
        exact,
    }]
}

fn transform(form: Form, text: &str) -> Vec<Transformed> {
    match form {
        // Perseus takes a decimal whose value is whole: "3.0" is an integer.
        Form::Integer => decimal(text)
            .filter(|value| value.is_integer())
            .map(|value| Transformed { value, exact: true })
            .into_iter()
            .collect(),
        Form::Decimal => decimal(text)
            .map(|value| Transformed { value, exact: true })
            .into_iter()
            .collect(),
        Form::Proper => fraction(text)
            .into_iter()
            .filter(|t| t.value.abs() < Rational::from_integer(1))
            .collect(),
        // The answer key is in lowest terms, so without a fraction bar the
        // student did not write a fraction.
        Form::Improper if !text.contains('/') => Vec::new(),
        Form::Improper => fraction(text)
            .into_iter()
            .filter(|t| t.value.abs() >= Rational::from_integer(1))
            .collect(),
        Form::Mixed => mixed(text),
    }
}

/// The value of a number in any form, for an answer written in content.
pub(crate) fn value(text: &str) -> Option<Rational> {
    DEFAULT_FORMS
        .iter()
        .find_map(|&form| transform(form, text).into_iter().next().map(|t| t.value))
}

/// A percentage is a part of one only when every right answer is
/// (`maybeParsePercentInput` in Perseus): "50%" is 1/2 for 1/2 and 50 for 50.
fn percent(text: &str, answers: &[Answer]) -> Option<String> {
    let number = text.strip_suffix('%')?.trim();
    let value = decimal(number)?;
    let part = answers
        .iter()
        .filter(|answer| answer.status == Status::Correct)
        .all(|answer| answer.value.abs() <= Rational::from_integer(1));
    let value = if part {
        value / Rational::from_integer(100)
    } else {
        value
    };
    Some(written(value))
}

/// A value with a point for the decimals, or as a fraction if it has none.
fn written(value: Rational) -> String {
    let denom = *value.denom();
    let decimals = (0..=18u32).find_map(|places| {
        let scale = 10i64.pow(places);
        (scale % denom == 0).then(|| {
            value
                .numer()
                .checked_mul(scale / denom)
                .map(|digits| (digits, places))
        })?
    });
    let Some((digits, places)) = decimals else {
        return format!("{}/{}", value.numer(), denom);
    };
    let sign = if digits < 0 { "-" } else { "" };
    let digits = digits.unsigned_abs().to_string();
    if places == 0 {
        return format!("{sign}{digits}");
    }
    let width = places as usize + 1;
    let digits = format!("{digits:0>width$}");
    let (whole, fraction) = digits.split_at(digits.len() - places as usize);
    format!("{sign}{whole}.{fraction}")
}

enum Outcome {
    Correct,
    /// The right value, not simplified, and it must be.
    NeedsSimplifying,
    /// The right value, not simplified, and that makes it wrong.
    NotSimplified,
    NoMatch,
}

/// The predicate validator of Perseus, for one answer.
fn validate(answer: &Answer, text: &str) -> Outcome {
    let forms: Vec<Form> = if answer.strict && !answer.forms.is_empty() {
        answer.forms.clone()
    } else {
        answer.forms.iter().copied().chain(DEFAULT_FORMS).collect()
    };
    // Only the right answers ask for a form; a known mistake is a mistake however written.
    let simplify = if answer.status == Status::Correct {
        answer.simplify
    } else {
        Simplify::Optional
    };
    for form in forms {
        for t in transform(form, text) {
            if t.value != answer.value {
                continue;
            }
            return match (t.exact, simplify) {
                (true, _) | (_, Simplify::Optional) => Outcome::Correct,
                (false, Simplify::Required) => Outcome::NeedsSimplifying,
                (false, Simplify::Enforced) => Outcome::NotSimplified,
            };
        }
    }
    Outcome::NoMatch
}

/// Scores a number written with digits against the exercise's answers
/// (`scoreNumericInput` in Perseus).
pub(crate) fn score(answers: &[Answer], text: &str) -> (Verdict, Option<String>) {
    let percent = percent(text, answers);
    let text = percent.as_deref().unwrap_or(text);
    for answer in answers {
        match (validate(answer, text), answer.status) {
            (Outcome::Correct, Status::Correct) => {
                return (Verdict::Correct, answer.message.clone())
            }
            (Outcome::Correct, Status::Wrong) => {
                return (Verdict::Incorrect, answer.message.clone())
            }
            (Outcome::NeedsSimplifying, Status::Correct) => return (Verdict::WrongForm, None),
            _ => {}
        }
    }
    let readings: Vec<Rational> = DEFAULT_FORMS
        .iter()
        .flat_map(|&form| transform(form, text))
        .map(|t| t.value)
        .collect();
    if readings.is_empty() {
        return (Verdict::Unreadable, None);
    }
    let right_value = answers
        .iter()
        .filter(|answer| answer.status == Status::Correct)
        .any(|answer| readings.contains(&answer.value) && answer.simplify != Simplify::Enforced);
    if right_value {
        (Verdict::WrongForm, None)
    } else {
        (Verdict::Incorrect, None)
    }
}

#[cfg(test)]
mod tests {
    //! The number tests of Perseus (`answer-types.test.ts`, desktop inputs).
    use super::*;

    fn r(n: i64, d: i64) -> Rational {
        Rational::new(n, d)
    }

    fn validate_fraction(value: Rational, guess: &str) -> bool {
        let answer = Answer {
            simplify: Simplify::Required,
            ..Answer::any(value)
        };
        score(&[answer], guess).0 == Verdict::Correct
    }

    fn validate_improper(value: Rational, guess: &str) -> bool {
        let answer = Answer {
            forms: vec![Form::Improper],
            strict: true,
            ..Answer::any(value)
        };
        score(&[answer], guess).0 == Verdict::Correct
    }

    #[test]
    fn negative_fractions() {
        assert!(validate_fraction(r(-5, 4), "-5/4"));
        assert!(!validate_fraction(r(-5, 4), "5/-4"));
        assert!(!validate_fraction(r(-5, 4), "-9/4"));
    }

    #[test]
    fn positive_fractions() {
        assert!(validate_fraction(r(1, 4), "1/4"));
        assert!(!validate_fraction(r(1, 4), "9/4"));
    }

    #[test]
    fn decimals() {
        assert!(validate_fraction(r(1, 4), "0.25"));
        assert!(!validate_fraction(r(1, 4), ".08"));
    }

    #[test]
    fn strict_improper() {
        assert!(!validate_improper(r(3, 1), "3"));
        assert!(validate_improper(r(3, 1), "9/3"));
    }

    #[test]
    fn a_known_mistake_carries_its_message() {
        let answers = [
            Answer::any(r(5, 6)),
            Answer {
                status: Status::Wrong,
                message: Some("added tops and bottoms".into()),
                ..Answer::any(r(2, 5))
            },
        ];
        assert_eq!(
            score(&answers, "2/5"),
            (Verdict::Incorrect, Some("added tops and bottoms".into()))
        );
        assert_eq!(score(&answers, "10/12").0, Verdict::Correct);
    }

    #[test]
    fn a_percentage_is_a_part_only_when_the_answer_is() {
        assert_eq!(score(&[Answer::any(r(1, 2))], "50%").0, Verdict::Correct);
        assert_eq!(score(&[Answer::any(r(50, 1))], "50%").0, Verdict::Correct);
    }

    #[test]
    fn values_are_written_back_with_a_point() {
        assert_eq!(written(r(1, 2)), "0.5");
        assert_eq!(written(r(-1, 40)), "-0.025");
        assert_eq!(written(r(1, 3)), "1/3");
        assert_eq!(written(r(12, 1)), "12");
    }

    #[test]
    fn nothing_here_panics_on_huge_or_zero_parts() {
        assert!(fraction("7/0").is_empty());
        assert!(mixed("1 3/0").is_empty());
        assert!(decimal("99999999999999999999").is_none());
        assert!(mixed("9223372036854775807 1/2").is_empty());
    }
}
