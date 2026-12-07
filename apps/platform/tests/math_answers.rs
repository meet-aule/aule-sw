//! Checks the shared cases in `contracts/math-answers` and compares them with
//! what is already known of this checker. A new difference, or one that got
//! fixed, fails the test and says what to write in `known`.

use aule_platform::exercise::{Exercise, Form, Verdict, check};
use serde_json::Value;

const CHECKER: &str = "platform";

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
    }
}

#[test]
fn shared_cases_give_what_is_known() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../contracts/math-answers/cases.json");
    let corpus: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut differences = Vec::new();
    for case in corpus["cases"].as_array().unwrap() {
        let id = case["id"].as_str().unwrap();
        let given =
            match (Exercise::parse(case["answer"].as_str().unwrap()), form(case["form"].as_str().unwrap())) {
                (Some(exercise), Some(form)) => {
                    verdict(check(&exercise, form, case["said"].as_str().unwrap()).verdict)
                }
                _ => "unsupported",
            };
        let expected = case["known"][CHECKER].as_str().unwrap_or_else(|| case["verdict"].as_str().unwrap());
        if given != expected {
            let right = case["verdict"].as_str().unwrap();
            let known = if given == right { "remove".to_string() } else { format!("\"{given}\"") };
            differences.push(format!("{id}: {CHECKER} = {known}"));
        }
    }
    assert!(differences.is_empty(), "known for {CHECKER} does not match:\n{}", differences.join("\n"));
}
