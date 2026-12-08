//! The platform's homework check without a server or database: a proposed
//! result compared with the verifier's calculation (`verify_homework`, as
//! `/v1/agent/session/homework/verify`), or a result read from a student's
//! words (`homework_result`, as `/v1/agent/session/homework/read`). One JSON
//! request on stdin, or a list of them; the answers come out the same way.
#![allow(dead_code)]
#[path = "../../../../../../platform/src/exercise.rs"]
mod exercise;

use serde::Deserialize;
use serde_json::{Value, json};
use std::io;

#[derive(Deserialize)]
#[serde(untagged)]
enum Request {
    Verify {
        expression: String,
        cross_check: String,
        proposed: String,
        #[serde(default)]
        rounding: exercise::Rounding,
    },
    Read {
        said: String,
    },
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Input {
    One(Request),
    Many(Vec<Request>),
}

fn answer(request: &Request) -> Value {
    match request {
        Request::Verify { expression, cross_check, proposed, rounding } => {
            json!(exercise::verify_homework(expression, cross_check, proposed, *rounding))
        }
        Request::Read { said } => json!(exercise::homework_result(said)),
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let input: Input = serde_json::from_reader(io::stdin().lock())?;
    let output = match input {
        Input::One(request) => answer(&request),
        Input::Many(requests) => Value::Array(requests.iter().map(answer).collect()),
    };
    println!("{output}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("../../../fixtures/homework-results.json");

    // Regression: #525. The platform's half of the chain the agent's tests run on the same
    // cases (`apps/agent/tests/test_homework_results.py`): what it reads in
    // the words the agent sends, and what the verifier finds of that number.
    #[test]
    fn what_the_agent_sends_is_read_and_compared_as_the_cases_say() {
        let cases: Value = serde_json::from_str(CASES).unwrap();
        let mut checked = 0;
        for case in cases["cases"].as_array().unwrap() {
            let id = case["id"].as_str().unwrap();
            let Some(said) = case["said"].as_str() else {
                continue;
            };
            let read = exercise::homework_result(said);
            assert_eq!(read.as_deref(), case["read"].as_str(), "{id}");
            let Some(read) = read else {
                continue;
            };
            let problem = &cases["problems"][case["problem"].as_str().unwrap()];
            let (expression, cross_check) =
                (problem["expression"].as_str().unwrap(), problem["cross_check"].as_str().unwrap());
            let rounding = serde_json::from_value(problem["rounding"].clone()).unwrap_or_default();
            assert_eq!(
                exercise::verify_homework(expression, cross_check, &read, rounding),
                case["correct"].as_bool(),
                "{id}"
            );
            checked += 1;
        }
        assert!(checked >= 15, "only {checked} cases reached the comparison");
    }

    #[test]
    fn one_request_or_a_list() {
        let read = Request::Read { said: "Me salen 165 cajas.".into() };
        assert_eq!(answer(&read), json!("165"));
        let verify = Request::Verify {
            expression: "15 * 11".into(),
            cross_check: "165".into(),
            proposed: "165".into(),
            rounding: exercise::Rounding::None,
        };
        assert_eq!(answer(&verify), json!(true));
        let many: Input = serde_json::from_str(
            r#"[{"said": "Tengo 8 años."}, {"expression": "15 * 11", "cross_check": "165", "proposed": "166"}]"#,
        )
        .unwrap();
        let Input::Many(requests) = many else { panic!("a list is many requests") };
        assert_eq!(requests.iter().map(answer).collect::<Vec<_>>(), vec![json!(null), json!(false)]);
    }
}
