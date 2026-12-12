//! Scoring of a number written with digits, ported from Khan Academy's Perseus
//! (`packages/perseus-score/src/util/answer-types.ts`, the `predicate` and
//! `number` answer types, and `widgets/numeric-input/score-numeric-input.ts`).
//!
//! Copyright 2022 Khan Academy. Used under the MIT License; see
//! `PERSEUS-LICENSE` next to this crate.
//!
//! Where this differs from Perseus, and why:
//! - Values are exact rationals of any size. Perseus compares floats within a
//!   tolerance.
//! - The text reaching here is one reading: `number` has decided what a comma
//!   or a point means. Perseus tries both in a comma locale and takes either.
//! - A verdict says why, as Perseus's error codes do: the right value not
//!   simplified, or in a form the exercise does not take, is `WrongForm`, to
//!   try again. Perseus marks the second wrong.
//! - Two reasons come from STACK's numerical tests: a decimal that cuts a
//!   fraction with no end short, and the right digits in the wrong place.
//! - A percentage is exact when it was typed with its sign, whatever the
//!   forms: Perseus reads "50%" as 0.5 before the forms, so an answer that
//!   takes only the percent form never matches it.
//! - No numbers with pi, no TeX, no ratios: not primary school.

use num_bigint::BigInt;
use num_integer::Integer;
use num_traits::{One, Zero};

use crate::number::{self, decimal};
use crate::{Rational, Reason, Verdict};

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
    /// A percentage: 75% for 3/4. Never a default form: it is there to tell
    /// a student who wrote 75 that the sign is missing.
    Percent,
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
    /// An answer that counts neither way: its message is said and the student
    /// tries again (`Verdict::Ungraded`).
    Ungraded,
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
    /// How far from `value` a number may be and still match it (Perseus
    /// `maxError`): 2.3 and 2.6 match 2.45 within 0.15. None is exactly.
    pub max_error: Option<Rational>,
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
            max_error: None,
        }
    }

    /// Whether a number matches this answer. Perseus adds 2^-42 to the
    /// allowance against floating point; exact, the edge is in.
    fn matches(&self, guess: &Rational) -> bool {
        match &self.max_error {
            None => *guess == self.value,
            Some(error) => (guess.clone() + -self.value.clone()).abs() <= *error,
        }
    }
}

struct Transformed {
    value: Rational,
    /// Written the simplest way for its form.
    exact: bool,
}

fn signed(negative: bool, value: Rational) -> Rational {
    if negative {
        -value
    } else {
        value
    }
}

/// `num/denom`, the fraction transformer of Perseus. The reader has already
/// moved a minus below the bar to the front.
fn fraction(text: &str) -> Vec<Transformed> {
    let (negative, body) = number::sign(text);
    if body.contains('/') {
        let Some((top, bottom)) = number::parts(body) else {
            return Vec::new();
        };
        let exact = !bottom.is_one() && top.gcd(&bottom).is_one();
        let value = signed(negative, Rational::new(top, bottom));
        return vec![Transformed { value, exact }];
    }
    let whole = number::integer(body).map(|whole| Transformed {
        value: signed(negative, Rational::from_integer(whole)),
        exact: true,
    });
    whole.into_iter().collect()
}

/// `1 3/4`, with an optional sign.
fn mixed(text: &str) -> Vec<Transformed> {
    let (negative, body) = number::sign(text);
    let Some((whole, part)) = body.split_once(' ') else {
        return Vec::new();
    };
    let (Some(whole), Some((top, bottom))) = (number::integer(whole), number::parts(part)) else {
        return Vec::new();
    };
    let exact = top < bottom && top.gcd(&bottom).is_one();
    let value = signed(
        negative,
        Rational::from_integer(whole) + Rational::new(top, bottom),
    );
    vec![Transformed { value, exact }]
}

/// `percent` is whether the student wrote the sign; `text` has been scaled
/// already when they did (`percent`).
fn transform(form: Form, text: &str, percent: bool) -> Vec<Transformed> {
    let one = Rational::one();
    let exactly = |value: Option<Rational>| -> Vec<Transformed> {
        value
            .map(|value| Transformed { value, exact: true })
            .into_iter()
            .collect()
    };
    match form {
        // Perseus takes a decimal whose value is whole: "3.0" is an integer.
        Form::Integer => exactly(decimal(text).filter(|value| value.is_integer())),
        Form::Decimal => exactly(decimal(text)),
        Form::Proper => fraction(text)
            .into_iter()
            .filter(|t| t.value.abs() < one)
            .collect(),
        // The answer key is in lowest terms, so without a fraction bar the
        // student did not write a fraction.
        Form::Improper if !text.contains('/') => Vec::new(),
        Form::Improper => fraction(text)
            .into_iter()
            .filter(|t| t.value.abs() >= one)
            .collect(),
        Form::Mixed => mixed(text),
        // With the sign, `text` is the part it stands for; without it, the
        // number read as a percentage is the right one written another way.
        Form::Percent if percent => exactly(number::value(text)),
        Form::Percent => decimal(text)
            .map(|value| Transformed {
                value: value / Rational::from_integer(BigInt::from(100u32)),
                exact: false,
            })
            .into_iter()
            .collect(),
    }
}

/// A percentage is a part of one only when every right answer is
/// (`maybeParsePercentInput` in Perseus): "50%" is 1/2 for 1/2 and 50 for 50.
fn percent(text: &str, answers: &[Answer]) -> Option<String> {
    let value = decimal(text.strip_suffix('%')?)?;
    let part = answers
        .iter()
        .filter(|answer| answer.status == Status::Correct)
        .all(|answer| answer.value.abs() <= Rational::one());
    let value = if part {
        value / Rational::from_integer(BigInt::from(100u32))
    } else {
        value
    };
    Some(number::written(&value))
}

enum Outcome {
    Correct,
    /// The right value, not simplified, and it must be.
    NeedsSimplifying,
    /// The right value as a percentage written without its sign.
    NeedsPercent,
    NoMatch,
}

/// The predicate validator of Perseus, for one answer.
fn validate(answer: &Answer, text: &str, percent: bool) -> Outcome {
    let mut forms: Vec<Form> = if answer.strict && !answer.forms.is_empty() {
        answer.forms.clone()
    } else {
        answer.forms.iter().copied().chain(DEFAULT_FORMS).collect()
    };
    // Last, as Perseus orders it: 0.75 is not a percentage missing its sign
    // when the answer takes decimals.
    if let Some(at) = forms.iter().position(|form| *form == Form::Percent) {
        forms.remove(at);
        forms.push(Form::Percent);
    }
    // Only the right answers ask for a form; a known mistake is a mistake however written.
    let simplify = if answer.status == Status::Correct {
        answer.simplify
    } else {
        Simplify::Optional
    };
    for form in forms {
        for t in transform(form, text, percent) {
            if !answer.matches(&t.value) {
                continue;
            }
            // In Perseus's order: an optional simplification takes a
            // percentage without its sign too.
            return match (t.exact, form, simplify) {
                (true, ..) | (_, _, Simplify::Optional) => Outcome::Correct,
                (false, Form::Percent, _) => Outcome::NeedsPercent,
                (false, _, Simplify::Required) => Outcome::NeedsSimplifying,
                (false, _, Simplify::Enforced) => Outcome::NoMatch,
            };
        }
    }
    Outcome::NoMatch
}

/// Whether a value can be written as a decimal that ends.
fn terminates(value: &Rational) -> bool {
    let mut denom = value.denom().clone();
    for factor in [2u32, 5] {
        let factor = BigInt::from(factor);
        while (&denom % &factor).is_zero() {
            denom = denom / &factor;
        }
    }
    denom.is_one()
}

/// A decimal that rounds a fraction with no end, or cuts it short: 0.33 or
/// 0.3 for 1/3, 0.67 or 0.66 for 2/3. STACK's `numexactp` draws the same
/// line: only a decimal that ends can equal a fraction.
fn approximates(text: &str, answer: &Rational) -> bool {
    let (_, body) = number::sign(text);
    let Some((_, decimals)) = body.split_once('.') else {
        return false;
    };
    let (Some(guess), Ok(places)) = (decimal(text), u32::try_from(decimals.len())) else {
        return false;
    };
    if terminates(answer) {
        return false;
    }
    let scale = Rational::from_integer(BigInt::from(10u32).pow(places));
    let exact = answer * &scale;
    let guess = guess * scale;
    guess == exact.round() || guess == exact.trunc()
}

/// The right digits with the decimal mark or the zeros in the wrong place:
/// ten, a hundred or a thousand times the answer, or that much less. STACK's
/// `NumDecPlacesWrong`.
fn misplaced(guess: &Rational, answer: &Rational) -> bool {
    if guess.is_zero() || answer.is_zero() {
        return false;
    }
    let power_of_ten = |n: &BigInt| {
        let ten = BigInt::from(10u32);
        let mut n = n.clone();
        if n < ten {
            return false;
        }
        while (&n % &ten).is_zero() {
            n = n / &ten;
        }
        n.is_one()
    };
    let ratio = guess / answer;
    (ratio.denom().is_one() && power_of_ten(ratio.numer()))
        || (ratio.numer().is_one() && power_of_ten(ratio.denom()))
}

/// Scores a number written with digits against the exercise's answers
/// (`scoreNumericInput` in Perseus): the verdict, why, and the message of
/// the answer it matched.
pub(crate) fn score(answers: &[Answer], text: &str) -> (Verdict, Option<Reason>, Option<String>) {
    let scaled = percent(text, answers);
    let percent = scaled.is_some();
    let text = scaled.as_deref().unwrap_or(text);
    for answer in answers {
        match (validate(answer, text, percent), answer.status) {
            (Outcome::Correct, Status::Correct) => {
                return (Verdict::Correct, None, answer.message.clone())
            }
            (Outcome::Correct, Status::Wrong) => {
                return (Verdict::Incorrect, None, answer.message.clone())
            }
            (Outcome::Correct, Status::Ungraded) => {
                return (Verdict::Ungraded, None, answer.message.clone())
            }
            (Outcome::NeedsSimplifying, Status::Correct) => {
                return (Verdict::WrongForm, Some(Reason::NotSimplified), None)
            }
            (Outcome::NeedsPercent, Status::Correct) => {
                return (Verdict::WrongForm, Some(Reason::MissingPercent), None)
            }
            _ => {}
        }
    }
    let Some(guess) = number::value(text) else {
        return (Verdict::Unreadable, None, None);
    };
    let right = || {
        answers
            .iter()
            .filter(|answer| answer.status == Status::Correct)
    };
    if right().any(|answer| answer.matches(&guess) && answer.simplify != Simplify::Enforced) {
        return (Verdict::WrongForm, Some(Reason::OtherForm), None);
    }
    if right().any(|answer| approximates(text, &answer.value)) {
        return (Verdict::WrongForm, Some(Reason::Approximation), None);
    }
    if right().any(|answer| misplaced(&guess, &answer.value)) {
        return (Verdict::Incorrect, Some(Reason::PlaceValue), None);
    }
    (Verdict::Incorrect, None, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(n: i64, d: i64) -> Rational {
        Rational::new(n.into(), d.into())
    }

    fn verdict(answers: &[Answer], text: &str) -> Verdict {
        score(answers, text).0
    }

    fn reason(answers: &[Answer], text: &str) -> Option<Reason> {
        score(answers, text).1
    }

    // The number tests of Perseus (`answer-types.test.ts`, desktop inputs).

    fn validate_fraction(value: Rational, guess: &str) -> bool {
        let answer = Answer {
            simplify: Simplify::Required,
            ..Answer::any(value)
        };
        verdict(&[answer], guess) == Verdict::Correct
    }

    fn validate_improper(value: Rational, guess: &str) -> bool {
        let answer = Answer {
            forms: vec![Form::Improper],
            strict: true,
            ..Answer::any(value)
        };
        verdict(&[answer], guess) == Verdict::Correct
    }

    #[test]
    fn negative_fractions() {
        assert!(validate_fraction(r(-5, 4), "-5/4"));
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

    // What this port adds.

    #[test]
    fn a_known_mistake_carries_its_message() {
        let mistake = Answer {
            status: Status::Wrong,
            message: Some("added tops and bottoms".into()),
            ..Answer::any(r(2, 5))
        };
        let answers = [Answer::any(r(5, 6)), mistake];
        assert_eq!(
            score(&answers, "2/5"),
            (
                Verdict::Incorrect,
                None,
                Some("added tops and bottoms".into())
            )
        );
        assert_eq!(verdict(&answers, "10/12"), Verdict::Correct);
    }

    #[test]
    fn a_percentage_is_a_part_only_when_the_answer_is() {
        assert_eq!(verdict(&[Answer::any(r(1, 2))], "50%"), Verdict::Correct);
        assert_eq!(verdict(&[Answer::any(r(50, 1))], "50%"), Verdict::Correct);
        assert_eq!(verdict(&[Answer::any(r(1, 8))], "12.5%"), Verdict::Correct);
    }

    #[test]
    fn the_right_value_says_why_it_does_not_count() {
        let simplified = Answer {
            simplify: Simplify::Required,
            ..Answer::any(r(1, 2))
        };
        assert_eq!(
            score(&[simplified], "2/4"),
            (Verdict::WrongForm, Some(Reason::NotSimplified), None)
        );
        let fraction = Answer {
            forms: vec![Form::Proper, Form::Improper, Form::Mixed, Form::Integer],
            strict: true,
            ..Answer::any(r(1, 2))
        };
        assert_eq!(
            score(&[fraction], "0.5"),
            (Verdict::WrongForm, Some(Reason::OtherForm), None)
        );
        let enforced = Answer {
            simplify: Simplify::Enforced,
            ..Answer::any(r(1, 2))
        };
        assert_eq!(score(&[enforced], "2/4"), (Verdict::Incorrect, None, None));
    }

    #[test]
    fn a_decimal_cannot_stand_for_a_fraction_with_no_end() {
        let third = [Answer::any(r(1, 3))];
        for guess in ["0.3", "0.33", "0.333", "0.3333333"] {
            assert_eq!(
                score(&third, guess),
                (Verdict::WrongForm, Some(Reason::Approximation), None),
                "{guess}"
            );
        }
        assert_eq!(reason(&third, "0.34"), None);
        assert_eq!(reason(&third, "0.4"), None);
        let two_thirds = [Answer::any(r(-2, 3))];
        assert_eq!(reason(&two_thirds, "-0.67"), Some(Reason::Approximation));
        assert_eq!(reason(&two_thirds, "-0.66"), Some(Reason::Approximation));
        assert_eq!(reason(&two_thirds, "0.67"), None);
        // A decimal that ends is either the answer or it is not.
        assert_eq!(
            score(&[Answer::any(r(1, 8))], "0.13"),
            (Verdict::Incorrect, None, None)
        );
    }

    #[test]
    fn the_right_digits_in_the_wrong_place_are_named() {
        let answer = [Answer::any(r(5, 2))];
        for guess in ["25", "250", "0.25", "0.025"] {
            assert_eq!(
                score(&answer, guess),
                (Verdict::Incorrect, Some(Reason::PlaceValue), None),
                "{guess}"
            );
        }
        assert_eq!(reason(&answer, "5"), None);
        assert_eq!(reason(&answer, "-25"), None);
        assert_eq!(reason(&[Answer::any(r(0, 1))], "10"), None);
    }

    // Perseus's numeric input options this port adds (`score-numeric-input.test.ts`).

    #[test]
    fn a_number_within_max_error_matches() {
        let near = Answer {
            strict: true,
            max_error: Some(r(1, 5)),
            ..Answer::any(r(1, 1))
        };
        assert_eq!(verdict(&[near.clone()], "1.12"), Verdict::Correct);
        assert_eq!(verdict(&[near.clone()], "1.3"), Verdict::Incorrect);
        // Exact, the edge is in: Perseus adds 2^-42 to reach it in floats.
        assert_eq!(verdict(&[near.clone()], "1.2"), Verdict::Correct);
        assert_eq!(verdict(&[near], "4/5"), Verdict::Correct);
    }

    #[test]
    fn answers_are_tried_in_order() {
        let four = Answer {
            status: Status::Wrong,
            ..Answer::any(r(4, 1))
        };
        let around_ten = Answer {
            max_error: Some(r(10, 1)),
            ..Answer::any(r(10, 1))
        };
        let answers = [four, around_ten];
        assert_eq!(verdict(&answers, "4"), Verdict::Incorrect);
        assert_eq!(verdict(&answers, "14"), Verdict::Correct);
        assert_eq!(verdict(&answers, "21"), Verdict::Incorrect);
    }

    #[test]
    fn an_ungraded_answer_counts_neither_way() {
        let other_question = Answer {
            status: Status::Ungraded,
            message: Some("that is the perimeter; the question asks for the area".into()),
            ..Answer::any(r(16, 1))
        };
        let answers = [Answer::any(r(15, 1)), other_question];
        assert_eq!(
            score(&answers, "16"),
            (
                Verdict::Ungraded,
                None,
                Some("that is the perimeter; the question asks for the area".into())
            )
        );
        assert_eq!(verdict(&answers, "15"), Verdict::Correct);
    }

    #[test]
    fn a_percentage_without_its_sign_is_asked_again() {
        let percent = Answer {
            forms: vec![Form::Percent],
            simplify: Simplify::Required,
            ..Answer::any(r(3, 4))
        };
        assert_eq!(
            score(&[percent.clone()], "75"),
            (Verdict::WrongForm, Some(Reason::MissingPercent), None)
        );
        assert_eq!(verdict(&[percent.clone()], "75%"), Verdict::Correct);
        assert_eq!(verdict(&[percent.clone()], "0.75"), Verdict::Correct);
        // Only a percentage, and written with its sign: Perseus misses it.
        let strict = Answer {
            strict: true,
            ..percent
        };
        assert_eq!(verdict(&[strict.clone()], "75%"), Verdict::Correct);
        assert_eq!(
            score(&[strict], "0.75"),
            (Verdict::WrongForm, Some(Reason::OtherForm), None)
        );
        // Perseus takes the number when simplifying is optional.
        let optional = Answer {
            forms: vec![Form::Percent],
            ..Answer::any(r(3, 4))
        };
        assert_eq!(verdict(&[optional], "75"), Verdict::Correct);
    }

    #[test]
    fn nothing_here_fails_on_huge_or_zero_parts() {
        let answer = [Answer::any(r(31, 1))];
        assert_eq!(verdict(&answer, "7/0"), Verdict::Unreadable);
        assert_eq!(verdict(&answer, "1 3/0"), Verdict::Unreadable);
        assert_eq!(verdict(&answer, "99999999999999999999"), Verdict::Incorrect);
        assert_eq!(
            verdict(&answer, "9223372036854775807 1/2"),
            Verdict::Incorrect
        );
        assert_eq!(verdict(&answer, &"9".repeat(200)), Verdict::Unreadable);
    }
}
