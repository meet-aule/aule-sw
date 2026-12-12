//! Judges the shared cases in `contracts/math-answers` and compares them with
//! what is already known of this checker. A new difference, or one that got
//! fixed, fails the test and says what to write in `known`.

use math_check::{judge, parse_rational, Answer, Form, Notation, Simplify, Verdict};
use serde_json::Value;

const CHECKER: &str = "math-check";

fn answer(value: &str, form: &str) -> Answer {
    let value = parse_rational(value).unwrap_or_else(|| panic!("unreadable answer {value}"));
    let strict = |forms: &[Form]| Answer {
        forms: forms.to_vec(),
        strict: true,
        simplify: Simplify::Required,
        ..Answer::any(value.clone())
    };
    match form {
        "any" => Answer::any(value),
        // A fraction in lowest terms, a mixed number or a whole number: not a decimal.
        "simplified" => strict(&[Form::Proper, Form::Improper, Form::Mixed, Form::Integer]),
        // Below one there is nothing to mix, and a whole number has no part.
        "mixed" => strict(&[Form::Mixed, Form::Proper, Form::Integer]),
        // A fraction with no whole part; whether it is simplified is not asked.
        "improper" => Answer {
            simplify: Simplify::Optional,
            ..strict(&[Form::Improper])
        },
        "integer" => strict(&[Form::Integer]),
        other => panic!("unknown form {other}"),
    }
}

fn notation(case: &Value) -> Notation {
    match case["notation"].as_str() {
        None => Notation::UNKNOWN,
        Some("comma") => Notation::DECIMAL_COMMA,
        Some("point") => Notation::DECIMAL_POINT,
        Some("spanish-speech") => Notation::SPANISH_SPEECH,
        Some(other) => panic!("unknown notation {other}"),
    }
}

fn verdict(verdict: Verdict) -> &'static str {
    match verdict {
        Verdict::Correct => "correct",
        Verdict::WrongForm => "wrong_form",
        Verdict::Incorrect => "incorrect",
        Verdict::Unreadable => "unreadable",
        Verdict::DontKnow => "dont_know",
        Verdict::Ambiguous => "ambiguous",
        Verdict::Ungraded => "ungraded",
    }
}

#[test]
fn shared_cases_give_what_is_known() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../contracts/math-answers/cases.json"
    );
    let corpus: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut differences = Vec::new();
    for case in corpus["cases"].as_array().unwrap() {
        let id = case["id"].as_str().unwrap();
        let answer = answer(
            case["answer"].as_str().unwrap(),
            case["form"].as_str().unwrap(),
        );
        let judgement = judge(&[answer], case["said"].as_str().unwrap(), notation(case));
        let given = verdict(judgement.verdict);
        let expected = case["known"][CHECKER]
            .as_str()
            .unwrap_or_else(|| case["verdict"].as_str().unwrap());
        if given != expected {
            let right = case["verdict"].as_str().unwrap();
            let known = if given == right {
                "remove".to_string()
            } else {
                format!("\"{given}\"")
            };
            differences.push(format!(
                "{id}: {CHECKER} = {known} (read {:?})",
                judgement.read
            ));
        }
    }
    assert!(
        differences.is_empty(),
        "known for {CHECKER} does not match:\n{}",
        differences.join("\n")
    );
}
