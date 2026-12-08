//! Checks the shared cases in `contracts/math-answers` through the platform's
//! grading, in each language a session can have, and compares them with what
//! is already known of it. A new difference, or one that got fixed, fails the
//! test and says what to write in `known`.
//!
//! A case is judged in the language whose hearing writes numbers in its
//! notation: `spanish-speech` and `comma` in Spanish, `point` in English. A
//! case with no notation is judged in both.

use aule_platform::exercise::{Exercise, Form, Verdict, check};
use serde_json::Value;

fn form(name: &str) -> Option<Form> {
    match name {
        "any" => Some(Form::Any),
        "simplified" => Some(Form::Simplified),
        "mixed" => Some(Form::Mixed),
        "improper" | "integer" => None,
        other => panic!("unknown form {other}"),
    }
}

fn verdict(verdict: Verdict) -> &'static str {
    match verdict {
        Verdict::Correct => "correct",
        Verdict::WrongForm => "wrong_form",
        Verdict::Incorrect => "incorrect",
        Verdict::Unreadable => "unreadable",
        Verdict::DontKnow => "dont_know",
        Verdict::NotAnAnswer => "not_an_answer",
        Verdict::Ambiguous => "ambiguous",
    }
}

fn languages(case: &Value) -> &'static [&'static str] {
    match case["notation"].as_str() {
        None => &["es", "en"],
        Some("spanish-speech" | "comma") => &["es"],
        Some("point") => &["en"],
        Some(other) => panic!("unknown notation {other}"),
    }
}

#[test]
fn shared_cases_give_what_is_known() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../contracts/math-answers/cases.json");
    let corpus: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut differences = Vec::new();
    let mut tally = std::collections::BTreeMap::<(&str, &str), usize>::new();
    for case in corpus["cases"].as_array().unwrap() {
        let id = case["id"].as_str().unwrap();
        for language in languages(case) {
            let checker = format!("platform-{language}");
            let given = match (
                Exercise::parse(case["answer"].as_str().unwrap()),
                form(case["form"].as_str().unwrap()),
            ) {
                (Some(exercise), Some(form)) => {
                    verdict(check(&exercise, form, case["said"].as_str().unwrap(), language).verdict)
                }
                _ => "unsupported",
            };
            *tally.entry((language, given)).or_default() += 1;
            let right = case["verdict"].as_str().unwrap();
            let expected = case["known"][&checker].as_str().unwrap_or(right);
            if given != expected {
                let known = if given == right { "remove".to_string() } else { format!("\"{given}\"") };
                differences.push(format!("{id}: {checker} = {known}"));
            }
        }
    }
    // What the run gave, for the record: `cargo test -- --nocapture`.
    println!("{tally:?}");
    assert!(differences.is_empty(), "known for the platform does not match:\n{}", differences.join("\n"));
}
