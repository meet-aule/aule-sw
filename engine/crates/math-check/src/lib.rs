//! Judges a student's answer to a number exercise.
//!
//! What the student said is read into one number written with digits
//! (`read`), then scored against the exercise's answers the way Khan Academy's
//! Perseus scores its numeric input (`perseus`), with exact rationals instead
//! of floating point. The shared cases in `contracts/math-answers` say what
//! the verdict should be.

mod perseus;
mod read;

pub use perseus::{Answer, Form, Simplify, Status};
pub use read::{read, says_dont_know};

/// An exact number. Every value here is one: no floating point.
pub type Rational = num_rational::Ratio<i64>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Correct,
    /// The right value, not written the way the exercise asks: try again.
    WrongForm,
    Incorrect,
    /// No number could be made out.
    Unreadable,
    /// "No sé": a request for help, not a wrong answer.
    DontKnow,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Judgement {
    /// The number that was understood, written with digits.
    pub read: Option<String>,
    pub verdict: Verdict,
    /// The message of the answer it matched: a named mistake, for one.
    pub message: Option<String>,
}

/// Judges what the student said against the exercise's answers.
pub fn judge(answers: &[Answer], said: &str) -> Judgement {
    let Some(read) = read(said) else {
        let verdict = if says_dont_know(said) {
            Verdict::DontKnow
        } else {
            Verdict::Unreadable
        };
        return Judgement {
            read: None,
            verdict,
            message: None,
        };
    };
    let (verdict, message) = perseus::score(answers, &read);
    Judgement {
        read: Some(read),
        verdict,
        message,
    }
}

/// Reads an exercise's answer as it is written in content: `8`, `-7/4`, `2.5`.
pub fn parse_rational(text: &str) -> Option<Rational> {
    perseus::value(text.trim())
}
