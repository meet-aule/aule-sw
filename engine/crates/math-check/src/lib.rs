//! Judges a student's answer to a number exercise, or an expression they
//! typed.
//!
//! What the student said is read into the one number they gave for an answer
//! (`read`), written with digits (`number`), and scored against the
//! exercise's answers the way Khan Academy's Perseus scores its numeric input
//! (`perseus`), with exact rationals instead of floating point. An expression
//! or an equation typed on the board is scored as Perseus's expression widget
//! does (`expression`), by its value at many exact values of its letters. The
//! shared cases in `contracts/math-answers` say what the verdict should be.
//!
//! No IO, no model and nothing that fails on what a student can say: a turn
//! that cannot be judged is `Unreadable`, and the tutor asks again.

mod expression;
mod help;
mod number;
mod perseus;
mod read;
pub mod say;

pub use expression::{AnswerProblem, Considered, Expression, ExpressionAnswer, Relation};
pub use number::{Mark, Notation};
pub use perseus::{Answer, Form, Simplify, Status};
pub use read::{hear, hear_result, results, whole_number, Heard};

mod rational;
pub use rational::Rational;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Correct,
    /// The right value, not the way the exercise asks for it: it does not
    /// count as a try. `Reason` says what to ask for.
    WrongForm,
    Incorrect,
    /// No answer could be made out: ask again, it does not count.
    Unreadable,
    /// A plain request for help with the exercise.
    DontKnow,
    /// The number has two readings and only one of them is right: "1.250"
    /// when it is not known whether the point groups thousands or marks the
    /// decimals. Ask which was meant, it does not count.
    Ambiguous,
    /// It matched an answer that counts neither way, or it uses a letter the
    /// exercise does not: its message or `Reason` is told and the student
    /// tries again (Perseus scores it "invalid").
    Ungraded,
}

/// Why a verdict was given, when there is something to tell the student.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    /// The right value as a fraction that is not in lowest terms.
    NotSimplified,
    /// The right value in a form the exercise does not take: a decimal where
    /// it asks for a fraction, an improper fraction where it asks for a mixed
    /// number.
    OtherForm,
    /// A decimal that rounds or cuts short a fraction with no end: 0,33 for 1/3.
    Approximation,
    /// The right digits with the decimal mark or the zeros in the wrong
    /// place: ten, a hundred or a thousand times off.
    PlaceValue,
    /// The right percentage written without its sign: 75 for 75%.
    MissingPercent,
    /// An expression with a capital where the answer has the small letter: 2X.
    LetterCase,
    /// An expression with a letter the answer does not have and the keypad
    /// does not offer.
    OtherLetter,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Judgement {
    /// The number that was understood, written with digits.
    pub read: Option<String>,
    /// Its other reading, when the verdict is `Ambiguous`.
    pub other: Option<String>,
    pub verdict: Verdict,
    pub reason: Option<Reason>,
    /// The message of the answer it matched: a named mistake, for one.
    pub message: Option<String>,
}

/// Judges what the student said against the exercise's answers. `notation`
/// tells what a comma and a point mean in `said` when that is known.
pub fn judge(answers: &[Answer], said: &str, notation: Notation) -> Judgement {
    let unjudged = |verdict| Judgement {
        read: None,
        other: None,
        verdict,
        reason: None,
        message: None,
    };
    let (text, other) = match hear(said, notation) {
        Heard::Number { text, other } => (text, other),
        Heard::DontKnow => return unjudged(Verdict::DontKnow),
        Heard::Nothing => return unjudged(Verdict::Unreadable),
    };
    let (verdict, reason, message) = perseus::score(answers, &text);
    let differs = other
        .as_deref()
        .is_some_and(|other| perseus::score(answers, other).0 != verdict);
    if differs {
        return Judgement {
            read: Some(text),
            other,
            verdict: Verdict::Ambiguous,
            reason: None,
            message: None,
        };
    }
    Judgement {
        read: Some(text),
        other: None,
        verdict,
        reason,
        message,
    }
}

/// Judges an expression or an equation the student typed against the
/// exercise's answer forms. `keys` are the letters the keypad offered;
/// `decimal_comma`, that a comma marks decimals in what they typed. `read` is
/// what was understood, written plainly: "2x + 3".
pub fn judge_expression(
    answers: &[ExpressionAnswer],
    typed: &str,
    keys: &[char],
    decimal_comma: bool,
) -> Judgement {
    let (read, verdict, reason, message) = expression::score(answers, typed, keys, decimal_comma);
    Judgement {
        read,
        other: None,
        verdict,
        reason,
        message,
    }
}

/// What a student typed in a box for a coefficient, as Perseus's numeric
/// input with `coefficient` reads it: an empty box is 1 and a lone minus -1.
pub fn coefficient(typed: &str) -> &str {
    match typed.trim() {
        "" => "1",
        "-" | "−" => "-1",
        _ => typed,
    }
}

/// Reads an exercise's answer as it is written in content: `8`, `-7/4`,
/// `2 1/4`, `2.5`.
pub fn parse_rational(text: &str) -> Option<Rational> {
    number::value(text.trim())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_coefficient_is_one_and_a_lone_minus_is_minus_one() {
        assert_eq!(coefficient(""), "1");
        assert_eq!(coefficient("  "), "1");
        assert_eq!(coefficient("-"), "-1");
        assert_eq!(coefficient("−"), "-1");
        assert_eq!(coefficient("-3"), "-3");
        let answers = [Answer::any(parse_rational("-1").unwrap())];
        let judged = judge(&answers, coefficient("-"), Notation::DECIMAL_POINT);
        assert_eq!(judged.verdict, Verdict::Correct);
    }
}
