//! How a session moves through an exercise: find out first, teach if needed,
//! practise until it holds.
//!
//! The rules come from the tutoring demo that preceded this platform, where a
//! rule engine and not a language model decided the course of it. They are adapted to
//! a tutor that speaks and makes up its own exercises:
//!
//! - Before teaching a skill, ask a couple of questions with no hints and no
//!   "right" or "wrong", to see what the student can already do.
//! - If those go well the skill is known: move on. If not, teach, then practise.
//! - In practice, give a targeted hint, show the problem a different way,
//!   then work a similar example with other numbers. The exercise stays open.
//! - When hints run out, the exercise is worked out together and the idea is
//!   taught again, and practice starts over.
//! - Practice is done after a few exercises solved, each from a different angle.
//!
//! The tutor is told what to do next in a sentence; it is never told the
//! answer of an exercise that is still open.

use math_check::Notation;
use serde::Serialize;

use crate::algebra::{Problem, Shape};
use crate::exercise::{
    Exercise, Form, Misconception, Reading, Verdict, answers_with_a_power, check, is_about_something_else,
};

/// Questions asked to find the level, per skill and session.
pub const PROBES: usize = 2;
/// Exercises to solve before a skill is done for the session.
pub const PRACTICE_TARGET: usize = 3;
/// A hint, another representation, then a worked example with other numbers.
pub const HINTS: i32 = 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Open,
    Correct,
    Failed,
    Dropped,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    /// Finding out what the student can do.
    Diagnose,
    Practice,
    /// Nothing more to do on this skill today.
    Done,
}

impl Stage {
    pub(super) fn for_open_exercise(probe: bool) -> Self {
        if probe { Self::Diagnose } else { Self::Practice }
    }

    pub(super) fn opening_instruction(self) -> &'static str {
        match self {
            Stage::Diagnose => "To see what they can do: ask it plainly, with no hints.",
            Stage::Practice => "Ask it and wait. Report their answer; never give the answer yourself.",
            Stage::Done => "Enough of this skill today; prefer the next skill in the plan.",
        }
    }
}

/// An exercise of this session on one skill, as far as the rules care.
#[derive(Clone, Copy, Debug)]
pub struct Past {
    pub probe: bool,
    pub status: Status,
}

/// Where a skill stands in the session, from the exercises done on it.
pub fn stage(past: &[Past]) -> Stage {
    let resolved = |item: &&Past| matches!(item.status, Status::Correct | Status::Failed);
    let probes: Vec<&Past> = past.iter().filter(|item| item.probe).filter(resolved).collect();
    if probes.len() < PROBES {
        return Stage::Diagnose;
    }
    if probes.iter().all(|probe| probe.status == Status::Correct) {
        return Stage::Done;
    }
    // Solved since the last one that had to be worked out together.
    let solved = past
        .iter()
        .filter(|item| !item.probe)
        .filter(resolved)
        .rev()
        .take_while(|item| item.status == Status::Correct)
        .count();
    if solved >= PRACTICE_TARGET { Stage::Done } else { Stage::Practice }
}

/// What the tutor does next. The names are what the agent reads, so
/// `NextExercise` keeps its word.
#[allow(clippy::enum_variant_names)]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Next {
    /// No number was understood: ask for the answer again.
    AskAgain,
    /// Same value, other form: ask for the form.
    FixForm,
    /// Ask another question to find the level.
    Probe,
    Hint,
    /// Change how the same exercise is shown. Its answer is still the one to check.
    Reframe,
    WorkedExample,
    /// Teach the idea, then practise.
    Teach,
    NextExercise,
    /// This skill is done for today.
    MoveOn,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Directive {
    pub stage: Stage,
    pub next: Next,
    /// What to do, said to the tutor.
    pub say: String,
    /// The answer, only once the exercise is closed and it helps to have it.
    pub reveal: Option<String>,
}

/// What changes on the exercise, and what the tutor is told.
#[derive(Clone, Debug, PartialEq)]
pub struct Outcome {
    pub status: Status,
    pub attempts: i32,
    pub hints: i32,
    pub first_try: Option<bool>,
    pub directive: Directive,
}

/// The exercise an answer is for.
#[derive(Clone, Copy, Debug)]
pub struct Current<'a> {
    pub probe: bool,
    /// The student's own problem, from their homework, or any exercise of a
    /// session over their exam: never a probe, and with no exercise of the
    /// tutor's to follow it.
    pub settled: bool,
    pub attempts: i32,
    pub hints: i32,
    pub answer: &'a str,
    pub form: Form,
}

const ANGLES: [&str; 4] = [
    "a direct calculation",
    "a short word problem from something they like",
    "a worked answer with one mistake in it, for them to find",
    "the same kind of sum with one number missing",
];

fn aimed_at(misconception: Option<Misconception>) -> &'static str {
    match misconception {
        Some(Misconception::AddedAcross) => {
            "They added tops and bottoms: ask what the bottom number tells us."
        }
        Some(Misconception::KeptOneDenominator) => {
            "They kept one bottom number: ask if both are cut into pieces of the same size."
        }
        Some(Misconception::Inverted) => {
            "They gave it upside down: ask which number counts the pieces in the whole."
        }
        Some(Misconception::MultipliedInstead) => {
            "They multiplied: ask how many times one fits in the other."
        }
        Some(Misconception::DividedInstead) => "They divided: ask what 'of' or 'times' means here.",
        Some(Misconception::WrongSign) => "They did the opposite operation: have them read it again aloud.",
        Some(Misconception::TransposedSign) => {
            "A term crossed the '=' without changing its sign: ask what undoes '+ 3' on the other side."
        }
        Some(Misconception::DividedBackwards) => {
            "They divided the wrong way round: ask what number times the coefficient gives the other side."
        }
        Some(Misconception::ForgotCrossTerms) => {
            "The middle products are missing: have them multiply each term of the first bracket by each of the second."
        }
        Some(Misconception::MissingSolution) => {
            "Only part of the solution: ask whether another value works too."
        }
        None => "Ask one short question that points at the first step.",
    }
}

fn reframe(misconception: Option<Misconception>) -> &'static str {
    match misconception {
        Some(Misconception::AddedAcross | Misconception::KeptOneDenominator) => {
            "Draw equal-length bars for the fractions and compare piece sizes."
        }
        Some(Misconception::MultipliedInstead | Misconception::DividedInstead) => {
            "Show equal groups and label the known quantities."
        }
        Some(Misconception::TransposedSign | Misconception::DividedBackwards) => {
            "Show the same inverse operation on both sides of the equation."
        }
        _ => "Show the first step differently with a sketch or familiar objects.",
    }
}

/// Applies the rules to one answer. `past` is every other exercise of this
/// session on the same skill. What the tutor is told is kept short: it is
/// paid for again on every later turn.
pub fn judge(current: Current<'_>, past: &[Past], reading: &Reading) -> Outcome {
    let keep = |next, say: &str, stage| Outcome {
        status: Status::Open,
        attempts: current.attempts,
        hints: current.hints,
        first_try: None,
        directive: Directive { stage, next, say: say.to_string(), reveal: None },
    };
    let now = Stage::for_open_exercise(current.probe);
    if reading.verdict == Verdict::Unreadable {
        return keep(
            Next::AskAgain,
            "No answer was understood. Ask them to say just their answer again.",
            now,
        );
    }
    if reading.verdict == Verdict::Ambiguous {
        // Said again, the number is heard the same way: the tutor asks for a
        // yes or a no, and writes the number they meant so that it has one reading.
        return keep(
            Next::AskAgain,
            "Their number can be read two ways: its point may group thousands or mark decimals. It was not \
             counted. Ask a yes-or-no question that says the number in words; once they confirm, call \
             check_answer with it in digits: no point for thousands (12500), a comma for decimals (12,5).",
            now,
        );
    }
    if reading.verdict == Verdict::NotAnAnswer {
        return keep(
            Next::AskAgain,
            "That was not an answer to this exercise: the student stated another calculation or asked \
             something of their own. It was not counted. Respond to what they actually said first, without \
             handing out its answer. If they ask to study a different topic, follow it. Otherwise resume the exercise.",
            now,
        );
    }
    // "No sé" is a request for help, not a wrong answer: in a probe it settles
    // that they cannot do it yet; in practice it gets the next hint.
    let dont_know = reading.verdict == Verdict::DontKnow;
    // The value decides whether they can do it; the form is a detail to fix.
    let right_value = matches!(reading.verdict, Verdict::Correct | Verdict::WrongForm);
    let with = |status: Status| {
        let mut all = past.to_vec();
        all.push(Past { probe: current.probe, status });
        stage(&all)
    };

    if current.probe {
        let status = if right_value { Status::Correct } else { Status::Failed };
        let after = with(status);
        let (next, say) = match after {
            // Right, the next probe reaches a little higher to find where they are.
            // A right answer is praised, and the screen plays its sound: a child who
            // solves every question to find the level otherwise never hears one
            // (2026-12-01). A wrong one is only noted: the probe teaches nothing. The
            // tutor is told so in English, with no word to say: it says it in the
            // session's language.
            Stage::Diagnose => (
                Next::Probe,
                if right_value {
                    "It was right: say so in a few words and ask one more of the same kind, a little harder; call pose_exercise before asking it. No hints."
                } else {
                    "Do not say if it was right. Say you noted it and ask one more of the same kind, no harder; call pose_exercise before asking it. No hints."
                }
                .to_string(),
            ),
            Stage::Done => (
                Next::MoveOn,
                "They can already do this. Say so warmly, then ask if they want something harder or the next topic, naming it and why, and wait."
                    .to_string(),
            ),
            Stage::Practice => (
                Next::Teach,
                format!(
                    "Teach it now: a worked example with other numbers, they explain it back, then an exercise posed with pose_exercise. {}",
                    aimed_at(reading.misconception)
                ),
            ),
        };
        return Outcome {
            status,
            attempts: current.attempts + 1,
            hints: 0,
            first_try: Some(right_value),
            directive: Directive { stage: after, next, say, reveal: None },
        };
    }

    if reading.verdict == Verdict::WrongForm {
        let form = match current.form {
            Form::Mixed => "a whole number and a fraction",
            Form::Expanded => "a sum with like terms together, no brackets",
            Form::Factored => "a product whose factors cannot be split further",
            Form::Any | Form::Simplified => "the simplest form",
        };
        let say =
            format!("Right amount. Say so and ask them to write it as {form}. Do not write it for them.");
        return keep(Next::FixForm, &say, Stage::Practice);
    }

    let attempts = current.attempts + i32::from(!dont_know);
    if reading.verdict == Verdict::Correct {
        let after = with(Status::Correct);
        let solved = past
            .iter()
            .filter(|item| !item.probe)
            .rev()
            .take_while(|item| item.status == Status::Correct)
            .count()
            + 1;
        // Right at once: the next one is a step harder. Right with help: the
        // same level again, until it comes at once.
        let first_try = attempts == 1 && current.hints == 0;
        // Their own problem is settled: what comes next is their homework's
        // next one, or the exam's next question, not an exercise a step harder.
        let (stage, next, say) = if current.settled {
            (Stage::Practice, Next::NextExercise, "Correct. Say so.".to_string())
        } else if after == Stage::Done {
            (
                after,
                Next::MoveOn,
                "Correct. Say what they did well in one sentence, then ask if they want the next topic, naming it, and wait."
                    .to_string(),
            )
        } else {
            let level = if first_try {
                "a step harder (bigger numbers or one more step)"
            } else {
                "at the same level"
            };
            (
                after,
                Next::NextExercise,
                format!(
                    "Correct. Say so briefly, then another one {level}, as {}; call pose_exercise before asking it.",
                    ANGLES[solved % ANGLES.len()]
                ),
            )
        };
        return Outcome {
            status: Status::Correct,
            attempts,
            hints: current.hints,
            first_try: Some(first_try),
            directive: Directive { stage, next, say, reveal: None },
        };
    }

    // Keep the original question open through all three kinds of help.
    let hints = current.hints + 1;
    let open = |next, say: String| Outcome {
        status: Status::Open,
        attempts,
        hints,
        first_try: None,
        directive: Directive { stage: Stage::Practice, next, say, reveal: None },
    };
    if hints < HINTS {
        let lead = if dont_know { "They asked for help" } else { "Not right yet" };
        let (next, cue) = if hints == 1 {
            (Next::Hint, aimed_at(reading.misconception))
        } else {
            (Next::Reframe, reframe(reading.misconception))
        };
        return open(next, format!("{lead}; do not give the answer. {cue} Same exercise again."));
    }
    if hints == HINTS {
        return open(
            Next::WorkedExample,
            "Work a similar one with other numbers, step by step. Then they retry theirs. Do not solve theirs."
                .to_string(),
        );
    }
    Outcome {
        status: Status::Failed,
        attempts,
        hints,
        first_try: Some(false),
        directive: Directive {
            // Their own problem leaves the skill's track where it was.
            stage: if current.settled { Stage::Practice } else { with(Status::Failed) },
            next: Next::Teach,
            say: "They are stuck; be kind. Work it out together to the answer given, re-explain the idea, then an easier one; call pose_exercise before asking it."
                .to_string(),
            reveal: Some(current.answer.to_string()),
        },
    }
}

/// An exercise the platform can check: arithmetic, or the algebra of secondary school.
#[derive(Debug, PartialEq)]
pub(super) enum Posed {
    Arithmetic(Exercise),
    Algebra(Problem),
}

impl Posed {
    /// Reads what the tutor stated, its numbers written in the session's `notation`.
    pub(super) fn parse(expression: &str, notation: Notation) -> Option<Self> {
        Exercise::parse_in(expression, notation)
            .map(Self::Arithmetic)
            .or_else(|| Problem::parse(expression).map(Self::Algebra))
    }

    pub(super) fn answer(&self) -> String {
        match self {
            Self::Arithmetic(exercise) => exercise.answer.to_string(),
            Self::Algebra(problem) => problem.answer(),
        }
    }

    /// How the answer must be written. Algebra says it by itself: an
    /// expanded polynomial is to be factored, anything else to be expanded.
    pub(super) fn form(&self, stage: Stage, asked: Form) -> Form {
        match self {
            Self::Arithmetic(_) if stage == Stage::Diagnose => Form::Any,
            Self::Arithmetic(_) => asked,
            Self::Algebra(problem) => match problem.shape() {
                Shape::Expanded => Form::Expanded,
                Shape::Factored => Form::Factored,
                Shape::Any => Form::Any,
            },
        }
    }

    /// Judges an answer, a number read as it is meant in the session's `language`.
    pub(super) fn check(&self, expression: &str, form: Form, said: &str, language: &str) -> Reading {
        match self {
            Self::Arithmetic(exercise) => {
                let reading = check(exercise, form, said, language);
                // A wrong number counts only if the learner was answering this exercise, and
                // «2 a la 7» is no 2.
                if reading.verdict == Verdict::Incorrect
                    && (is_about_something_else(expression, said)
                        || (expression.contains('^') && answers_with_a_power(said)))
                {
                    Reading { read: None, verdict: Verdict::NotAnAnswer, misconception: None }
                } else {
                    reading
                }
            }
            Self::Algebra(problem) => problem.check(said),
        }
    }

    pub(super) fn is_given_away_by(&self, expression: &str, said: &str) -> bool {
        match self {
            Self::Arithmetic(exercise) => exercise.is_given_away_by(expression, said),
            Self::Algebra(problem) => problem.is_given_away_by(said),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PROBE_RIGHT: Past = Past { probe: true, status: Status::Correct };
    const PROBE_WRONG: Past = Past { probe: true, status: Status::Failed };
    const SOLVED: Past = Past { probe: false, status: Status::Correct };
    const STUCK: Past = Past { probe: false, status: Status::Failed };

    fn reading(verdict: Verdict, misconception: Option<Misconception>) -> Reading {
        Reading { read: Some("x".into()), verdict, misconception }
    }

    fn practice(attempts: i32, hints: i32) -> Current<'static> {
        Current { probe: false, settled: false, attempts, hints, answer: "7/8", form: Form::Any }
    }

    const PROBE: Current<'static> =
        Current { probe: true, settled: false, attempts: 0, hints: 0, answer: "7/8", form: Form::Any };

    #[test]
    fn arithmetic_uses_the_requested_form_in_practice_and_grades_the_current_question() {
        let expression = "3 x 4";
        let exercise = Posed::parse(expression, Notation::SPANISH_SPEECH).unwrap();
        assert_eq!(exercise.form(Stage::Diagnose, Form::Simplified), Form::Any);
        assert_eq!(exercise.form(Stage::Practice, Form::Simplified), Form::Simplified);
        assert_eq!(
            exercise.check(expression, Form::Any, "siete por ocho es 54", "es").verdict,
            Verdict::NotAnAnswer
        );
        assert_eq!(
            exercise.check(expression, Form::Any, "tres por cuatro es 11", "es").verdict,
            Verdict::Incorrect
        );
    }

    // Regression: #1066. «Es 2 a la 7» is a step of 5 × 2^8, and no 2.
    #[test]
    fn a_power_is_no_wrong_answer_to_an_exercise_with_one() {
        let verdict = |expression: &str, said: &str| {
            let exercise = Posed::parse(expression, Notation::SPANISH_SPEECH).unwrap();
            exercise.check(expression, Form::Any, said, "es").verdict
        };
        assert_eq!(verdict("5 × 2^8", "son 1280"), Verdict::Correct);
        assert_eq!(verdict("5 × 2^8", "1000"), Verdict::Incorrect);
        assert_ne!(verdict("5 × 2^8", "es 2^7"), Verdict::Incorrect);
        assert_eq!(verdict("3^2", "3 al cuadrado es 6"), Verdict::Incorrect);
        // Algebra goes on as it was.
        assert!(matches!(
            Posed::parse("(a + 1)^2", Notation::SPANISH_SPEECH),
            None | Some(Posed::Algebra(_))
        ));
    }

    #[test]
    fn a_skill_is_diagnosed_before_anything_else() {
        assert_eq!(stage(&[]), Stage::Diagnose);
        assert_eq!(stage(&[PROBE_RIGHT]), Stage::Diagnose);
        // An exercise left behind or still open is not an answer.
        assert_eq!(stage(&[PROBE_RIGHT, Past { probe: true, status: Status::Dropped }]), Stage::Diagnose);
        assert_eq!(stage(&[PROBE_RIGHT, Past { probe: true, status: Status::Open }]), Stage::Diagnose);
        // Both right: there is nothing to teach.
        assert_eq!(stage(&[PROBE_RIGHT, PROBE_RIGHT]), Stage::Done);
        // One wrong: practice, until enough are solved in a row since the last time they were stuck.
        assert_eq!(stage(&[PROBE_RIGHT, PROBE_WRONG]), Stage::Practice);
        assert_eq!(stage(&[PROBE_WRONG, PROBE_WRONG, SOLVED, SOLVED]), Stage::Practice);
        assert_eq!(stage(&[PROBE_WRONG, PROBE_WRONG, SOLVED, SOLVED, SOLVED]), Stage::Done);
        assert_eq!(
            stage(&[PROBE_WRONG, PROBE_WRONG, SOLVED, SOLVED, STUCK, SOLVED, SOLVED]),
            Stage::Practice
        );
        assert_eq!(stage(&[PROBE_WRONG, PROBE_WRONG, SOLVED, STUCK, SOLVED, SOLVED, SOLVED]), Stage::Done);
    }

    #[test]
    fn a_probe_gets_no_hint_and_no_right_or_wrong() {
        let first = judge(PROBE, &[], &reading(Verdict::Incorrect, Some(Misconception::AddedAcross)));
        assert_eq!((first.status, first.first_try, first.hints), (Status::Failed, Some(false), 0));
        assert_eq!((first.directive.stage, first.directive.next), (Stage::Diagnose, Next::Probe));
        assert!(first.directive.say.contains("Do not say if it was right"));
        // Regression: #577, the tutor was told to say «anotado», and said it in a
        // session in English: what it is told names no word of any language.
        assert!(first.directive.say.contains("Say you noted it"), "{}", first.directive.say);
        assert!(!first.directive.say.contains("anotado"));
        assert_eq!(first.directive.reveal, None);

        // The second one settles it: wrong before, so it is taught, aimed at the mistake.
        let second =
            judge(PROBE, &[PROBE_WRONG], &reading(Verdict::Incorrect, Some(Misconception::AddedAcross)));
        assert_eq!((second.directive.stage, second.directive.next), (Stage::Practice, Next::Teach));
        assert!(second.directive.say.contains("tops and bottoms"));
        let known = judge(PROBE, &[PROBE_RIGHT], &reading(Verdict::Correct, None));
        assert_eq!(
            (known.status, known.directive.stage, known.directive.next),
            (Status::Correct, Stage::Done, Next::MoveOn)
        );

        // The right amount in another form shows they can do it.
        let form = judge(PROBE, &[PROBE_RIGHT], &reading(Verdict::WrongForm, None));
        assert_eq!((form.status, form.directive.next), (Status::Correct, Next::MoveOn));
        // What nobody could read is asked again and does not count.
        let unread = judge(PROBE, &[], &reading(Verdict::Unreadable, None));
        let two_ways = judge(PROBE, &[], &reading(Verdict::Ambiguous, None));
        assert_eq!(
            (two_ways.status, two_ways.attempts, two_ways.directive.next),
            (Status::Open, 0, Next::AskAgain)
        );
        assert_eq!(
            (unread.status, unread.attempts, unread.directive.next),
            (Status::Open, 0, Next::AskAgain)
        );
    }

    // Regression: #701. A second request for help used to repeat the first hint.
    #[test]
    fn repeated_help_changes_the_explanation_without_counting_a_wrong_answer() {
        for (expression, language, said) in [
            ("3/4 + 1/8", "es", "no entiendo"),
            ("3/4 + 1/8", "en", "I don't know"),
            ("2x = 8", "es", "no lo entiendo"),
            ("2x = 8", "en", "I don't get it"),
        ] {
            let exercise = Posed::parse(expression, crate::exercise::notation(language)).unwrap();
            let help = exercise.check(expression, Form::Any, said, language);
            assert_eq!(help.verdict, Verdict::DontKnow, "{expression}: {said}");
            let current = Current { answer: &exercise.answer(), ..practice(0, 0) };
            let first = judge(current, &[], &help);
            let next = Current { attempts: first.attempts, hints: first.hints, ..current };
            let second = judge(next, &[], &help);
            assert_ne!(first.directive.say, second.directive.say);
            assert!(second.directive.say.contains("sketch"));
            assert_eq!((first.directive.next, second.directive.next), (Next::Hint, Next::Reframe));
            assert_eq!((second.status, second.attempts, second.hints), (Status::Open, 0, 2));
            assert_eq!(second.directive.reveal, None);
        }
    }

    #[test]
    fn a_technical_problem_does_not_consume_the_next_explanation() {
        let expression = "2x = 8";
        let problem = Posed::parse(expression, Notation::UNKNOWN).unwrap();
        let current = Current { answer: &problem.answer(), ..practice(0, 1) };
        for (lang, said) in [("es", "no se ve la pantalla"), ("en", "I can't hear you")] {
            let outcome = judge(current, &[], &problem.check(expression, Form::Any, said, lang));
            assert_eq!((outcome.directive.next, outcome.attempts, outcome.hints), (Next::AskAgain, 0, 1));
        }
    }

    #[test]
    fn a_wrong_answer_in_practice_gets_a_hint_then_a_new_representation_then_an_example() {
        let taught = [PROBE_WRONG, PROBE_WRONG];
        let wrong = reading(Verdict::Incorrect, Some(Misconception::KeptOneDenominator));
        let mut current = practice(0, 0);
        let mut steps = Vec::new();
        for _ in 0..4 {
            let outcome = judge(current, &taught, &wrong);
            steps.push((outcome.status, outcome.directive.next, outcome.directive.reveal.clone()));
            current = Current { attempts: outcome.attempts, hints: outcome.hints, ..current };
        }
        assert_eq!(
            steps,
            [
                (Status::Open, Next::Hint, None),
                (Status::Open, Next::Reframe, None),
                (Status::Open, Next::WorkedExample, None),
                // Only now, with the exercise closed, does the tutor get the answer.
                (Status::Failed, Next::Teach, Some("7/8".to_string())),
            ]
        );
        let hint = judge(practice(0, 0), &taught, &wrong);
        assert!(hint.directive.say.contains("kept one bottom number"));
        assert!(hint.directive.say.contains("do not give the answer"));

        // "No sé" changes the explanation without a wrong mark, and in a probe settles it.
        let asked = judge(practice(1, 1), &taught, &reading(Verdict::DontKnow, None));
        assert_eq!(
            (asked.status, asked.attempts, asked.hints, asked.directive.next),
            (Status::Open, 1, 2, Next::Reframe)
        );
        assert!(asked.directive.say.starts_with("They asked for help"));
        let probe = judge(PROBE, &[PROBE_RIGHT], &reading(Verdict::DontKnow, None));
        assert_eq!((probe.status, probe.directive.next), (Status::Failed, Next::Teach));

        // Every instruction is short: it is paid for on each later turn.
        for outcome in [&hint, &asked, &probe] {
            assert!(outcome.directive.say.split_whitespace().count() <= 30, "{}", outcome.directive.say);
        }
    }

    #[test]
    fn solving_moves_to_another_angle_and_then_on() {
        let taught = [PROBE_WRONG, PROBE_WRONG];
        let right = reading(Verdict::Correct, None);
        let first = judge(practice(0, 0), &taught, &right);
        assert_eq!(
            (first.status, first.first_try, first.directive.next),
            (Status::Correct, Some(true), Next::NextExercise)
        );
        assert!(first.directive.say.contains("word problem"));
        // Right at once: a step harder. Right with help: the same level.
        assert!(first.directive.say.contains("a step harder"), "{}", first.directive.say);
        // Solved after a hint is solved, but not at the first try.
        let helped = judge(practice(1, 1), &[PROBE_WRONG, PROBE_WRONG, SOLVED], &right);
        assert_eq!(
            (helped.first_try, helped.attempts, helped.directive.next),
            (Some(false), 2, Next::NextExercise)
        );
        assert!(helped.directive.say.contains("one mistake in it"));
        assert!(helped.directive.say.contains("at the same level"), "{}", helped.directive.say);
        for outcome in [&first, &helped] {
            assert!(outcome.directive.say.split_whitespace().count() <= 30, "{}", outcome.directive.say);
        }
        // In the diagnosis, a right answer is followed by a harder question, a wrong one by one no harder.
        let probed = judge(PROBE, &[], &right);
        assert_eq!(probed.directive.next, Next::Probe);
        assert!(probed.directive.say.contains("a little harder"), "{}", probed.directive.say);
        let missed = judge(PROBE, &[], &reading(Verdict::Incorrect, None));
        assert!(missed.directive.say.contains("no harder"), "{}", missed.directive.say);
        let last = judge(practice(0, 0), &[PROBE_WRONG, PROBE_WRONG, SOLVED, SOLVED], &right);
        assert_eq!((last.directive.stage, last.directive.next), (Stage::Done, Next::MoveOn));
    }

    #[test]
    fn the_students_own_problem_gets_a_verdict_and_no_exercise_of_the_tutors_after_it() {
        let own = |attempts, hints| Current { settled: true, ..practice(attempts, hints) };
        // Right, in a session that has diagnosed nothing yet: said to be right, and no more.
        let right = judge(own(0, 0), &[], &reading(Verdict::Correct, None));
        assert_eq!((right.status, right.first_try), (Status::Correct, Some(true)));
        assert_eq!(right.directive.say, "Correct. Say so.");
        assert_eq!((right.directive.stage, right.directive.reveal.clone()), (Stage::Practice, None));
        // The same after a slip: the second try is right, and is told so.
        let fixed = judge(own(1, 1), &[PROBE_RIGHT], &reading(Verdict::Correct, None));
        assert_eq!((fixed.status, fixed.first_try, fixed.attempts), (Status::Correct, Some(false), 2));
        assert_eq!(fixed.directive.say, "Correct. Say so.");
        // Wrong is helped as any exercise is, and never answered for them.
        let wrong = judge(own(0, 0), &[], &reading(Verdict::Incorrect, None));
        assert_eq!((wrong.status, wrong.directive.next), (Status::Open, Next::Hint));
        assert!(wrong.directive.say.contains("do not give the answer"));
        // Stuck on it, it is worked out together, and the skill's own track stays where it was.
        let stuck = judge(own(3, 3), &[PROBE_WRONG, PROBE_WRONG], &reading(Verdict::Incorrect, None));
        assert_eq!((stuck.status, stuck.directive.stage), (Status::Failed, Stage::Practice));
        assert_eq!(stuck.directive.reveal.as_deref(), Some("7/8"));
    }

    #[test]
    fn the_right_amount_in_another_form_costs_nothing() {
        let current = Current { form: Form::Simplified, ..practice(1, 1) };
        let outcome = judge(current, &[PROBE_WRONG, PROBE_WRONG], &reading(Verdict::WrongForm, None));
        assert_eq!((outcome.status, outcome.attempts, outcome.hints), (Status::Open, 1, 1));
        assert_eq!(outcome.directive.next, Next::FixForm);
        assert!(outcome.directive.say.contains("simplest form"));
    }
}
