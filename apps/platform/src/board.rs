//! What a student answered on the board, checked: a number typed in a box, a
//! cell of a matrix or of a table, or an expression typed on the keypad (the
//! `numeric_input`, `matrix`, `table` and `expression` drawings of
//! `contracts/visuals`). The agent keeps the drawing's answers, which never
//! reach a screen, and asks here as it asks `exercise` about a spoken answer:
//! the verdict is `math_check`'s, its port of Khan Academy's Perseus scoring,
//! never a model's. Nothing is stored, and nothing here knows the session
//! beyond its language.
//!
//! The answers themselves are checked first, and the agent asks with nothing
//! typed before the drawing goes up: answers no student could match, or an
//! expression this cannot read, come back as `problems`, each naming its
//! field, and the drawing is never put to a child. They are an answer, not a
//! refusal: the agent reads only the status of a refusal.

use axum::Json;
use math_check::{
    AnswerProblem, Considered, ExpressionAnswer, Form, Judgement, Notation, Reason, Simplify, Status, Verdict,
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::auth::{Agent, Input};
use crate::error::{ApiError, ApiResult};

/// A 6 × 6 matrix or table, the largest the board draws.
const MOST_ITEMS: usize = 36;
const MOST_ANSWERS: usize = 8;
const MOST_SAID: usize = 200;
/// A number as content writes one: "-12 3/4", "0.125".
const MOST_NUMBER: usize = 40;
const MOST_EXPRESSION: usize = 200;
const MOST_MESSAGE: usize = 300;
const MOST_KEYS: usize = 6;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CheckInput {
    /// Typed on the board, in the notation its keypad writes in the session's
    /// language (a decimal comma in Spanish), or said aloud, as the hearing
    /// writes it (`exercise::notation`).
    typed: bool,
    items: Vec<Item>,
}

/// One box: what the student gave, and what to score it against, numbers or
/// an expression.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Item {
    said: String,
    numbers: Option<Numbers>,
    expression: Option<Expression>,
}

/// Perseus's numeric input: the answers in the order they are tried.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Numbers {
    answers: Vec<NumberAnswer>,
    /// An empty box is 1 and a lone minus -1 (Perseus `coefficient`).
    #[serde(default)]
    coefficient: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NumberAnswer {
    /// Written as content writes it: "3/4", "-2.5", "1 1/2".
    value: String,
    #[serde(default)]
    status: StatusName,
    message: Option<String>,
    #[serde(default)]
    simplify: SimplifyName,
    #[serde(default)]
    strict: bool,
    #[serde(default)]
    forms: Vec<FormName>,
    /// How far from `value` still matches, written as `value` is.
    max_error: Option<String>,
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
enum StatusName {
    #[default]
    Correct,
    Wrong,
    Ungraded,
}

/// Perseus's default is to ask for a fraction in lowest terms.
#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
enum SimplifyName {
    #[default]
    Required,
    Optional,
    Enforced,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum FormName {
    Integer,
    Decimal,
    Proper,
    Improper,
    Mixed,
    Percent,
}

/// Perseus's expression widget: the answer forms in the order they are tried.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Expression {
    forms: Vec<ExpressionForm>,
    /// The letters the keypad offers besides the forms' own (Perseus `extraKeys`).
    #[serde(default)]
    keys: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExpressionForm {
    value: String,
    #[serde(default)]
    form: bool,
    #[serde(default)]
    simplify: bool,
    #[serde(default)]
    considered: ConsideredName,
    message: Option<String>,
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
enum ConsideredName {
    #[default]
    Correct,
    Wrong,
    Ungraded,
}

/// What to score one box against, read and checked.
enum Rubric {
    Numbers { answers: Vec<math_check::Answer>, coefficient: bool },
    Expression { forms: Vec<ExpressionAnswer>, keys: Vec<char> },
}

fn too_long(text: &str, most: usize) -> bool {
    text.chars().count() > most
}

fn message(message: Option<String>, at: &str) -> Result<Option<String>, String> {
    match message {
        Some(text) if too_long(&text, MOST_MESSAGE) => {
            Err(format!("{at}.message: at most {MOST_MESSAGE} characters"))
        }
        Some(text) if text.trim().is_empty() => Ok(None),
        other => Ok(other),
    }
}

fn number(text: &str, at: &str) -> Result<math_check::Rational, String> {
    if too_long(text, MOST_NUMBER) {
        return Err(format!("{at}: at most {MOST_NUMBER} characters"));
    }
    math_check::parse_rational(text).ok_or_else(|| format!("{at}: not a number such as 3/4, -2.5 or 1 1/2"))
}

fn numbers(numbers: Numbers, at: &str) -> Result<Rubric, String> {
    if numbers.answers.is_empty() || numbers.answers.len() > MOST_ANSWERS {
        return Err(format!("{at}.answers: from 1 to {MOST_ANSWERS} answers"));
    }
    let mut answers = Vec::with_capacity(numbers.answers.len());
    for (index, answer) in numbers.answers.into_iter().enumerate() {
        let at = format!("{at}.answers[{index}]");
        let value = number(&answer.value, &format!("{at}.value"))?;
        let max_error = match answer.max_error {
            Some(text) => {
                let error = number(&text, &format!("{at}.max_error"))?;
                if error < math_check::Rational::from_integer(0.into()) {
                    return Err(format!("{at}.max_error: not below 0"));
                }
                Some(error)
            }
            None => None,
        };
        let status = match answer.status {
            StatusName::Correct => Status::Correct,
            StatusName::Wrong => Status::Wrong,
            StatusName::Ungraded => Status::Ungraded,
        };
        let simplify = match answer.simplify {
            SimplifyName::Required => Simplify::Required,
            SimplifyName::Optional => Simplify::Optional,
            SimplifyName::Enforced => Simplify::Enforced,
        };
        let forms = answer
            .forms
            .iter()
            .map(|form| match form {
                FormName::Integer => Form::Integer,
                FormName::Decimal => Form::Decimal,
                FormName::Proper => Form::Proper,
                FormName::Improper => Form::Improper,
                FormName::Mixed => Form::Mixed,
                FormName::Percent => Form::Percent,
            })
            .collect();
        answers.push(math_check::Answer {
            value,
            status,
            forms,
            strict: answer.strict,
            simplify,
            message: message(answer.message, &at)?,
            max_error,
        });
    }
    if !answers.iter().any(|answer| answer.status == Status::Correct) {
        return Err(format!("{at}.answers: none of them is correct"));
    }
    Ok(Rubric::Numbers { answers, coefficient: numbers.coefficient })
}

fn expression(expression: Expression, at: &str) -> Result<Rubric, String> {
    if expression.forms.is_empty() || expression.forms.len() > MOST_ANSWERS {
        return Err(format!("{at}.forms: from 1 to {MOST_ANSWERS} forms"));
    }
    if expression.keys.len() > MOST_KEYS {
        return Err(format!("{at}.keys: at most {MOST_KEYS} letters"));
    }
    let mut keys = Vec::with_capacity(expression.keys.len());
    for (index, key) in expression.keys.iter().enumerate() {
        let mut chars = key.chars();
        match (chars.next(), chars.next()) {
            (Some(letter), None) if letter.is_ascii_alphabetic() => keys.push(letter),
            _ => return Err(format!("{at}.keys[{index}]: one letter, a to z")),
        }
    }
    let mut forms = Vec::with_capacity(expression.forms.len());
    for (index, form) in expression.forms.into_iter().enumerate() {
        let at = format!("{at}.forms[{index}]");
        if too_long(&form.value, MOST_EXPRESSION) {
            return Err(format!("{at}.value: at most {MOST_EXPRESSION} characters"));
        }
        let considered = match form.considered {
            ConsideredName::Correct => Considered::Correct,
            ConsideredName::Wrong => Considered::Wrong,
            ConsideredName::Ungraded => Considered::Ungraded,
        };
        let message = message(form.message, &at)?;
        let parsed = ExpressionAnswer::parse(&form.value, form.form, form.simplify, considered, message)
            .map_err(|problem| match problem {
                AnswerProblem::Unreadable => format!(
                    "{at}.value: not an expression the board's keypad writes (numbers, letters, + - * /, \
                     brackets, whole powers, one = < > <= >=)"
                ),
                AnswerProblem::NotSimplified => {
                    format!("{at}.value: asks for a simplified answer and is not simplified itself")
                }
            })?;
        forms.push(parsed);
    }
    if !forms.iter().any(|form| form.considered == Considered::Correct) {
        return Err(format!("{at}.forms: none of them is correct"));
    }
    Ok(Rubric::Expression { forms, keys })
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

fn reason(reason: Reason) -> &'static str {
    match reason {
        Reason::NotSimplified => "not_simplified",
        Reason::OtherForm => "other_form",
        Reason::Approximation => "approximation",
        Reason::PlaceValue => "place_value",
        Reason::MissingPercent => "missing_percent",
        Reason::LetterCase => "letter_case",
        Reason::OtherLetter => "other_letter",
    }
}

/// The notation of a number typed on the board's keypad: it writes the
/// session's decimal mark and never groups thousands.
fn typed_notation(language: &str) -> Notation {
    if language == "en" { Notation::DECIMAL_POINT } else { Notation::DECIMAL_COMMA }
}

/// One box scored: what was read, the verdict, why, and the matched answer's message.
fn scored(said: &str, rubric: &Rubric, typed: bool, language: &str) -> Value {
    let Judgement { read, verdict: found, reason: why, message, .. } = match rubric {
        Rubric::Numbers { answers, coefficient } => {
            let notation = if typed { typed_notation(language) } else { crate::exercise::notation(language) };
            let said = if *coefficient { math_check::coefficient(said) } else { said };
            math_check::judge(answers, said, notation)
        }
        // A comma marks decimals in Spanish however the expression came.
        Rubric::Expression { forms, keys } => {
            math_check::judge_expression(forms, said, keys, language != "en")
        }
    };
    json!({
        "verdict": verdict(found),
        "reason": why.map(reason),
        "read": read,
        "message": message,
    })
}

/// Scores each item against its answers, in order, and says for each what was
/// read, the verdict, why, and the matched answer's message. Answers that are
/// not a rubric (no right one, a value that is not a number, an expression
/// form no student could match) are told as `problems` before anything is
/// scored, the first naming its field, so the agent refuses the drawing they
/// came with.
pub async fn check(Agent(session): Agent, Input(body): Input<CheckInput>) -> ApiResult<Json<Value>> {
    if session.status == "ended" {
        return Err(ApiError::Conflict("the session has ended"));
    }
    if body.items.is_empty() || body.items.len() > MOST_ITEMS {
        return Err(ApiError::bad_request(format!("items: from 1 to {MOST_ITEMS} items")));
    }
    let mut items = Vec::with_capacity(body.items.len());
    for (index, item) in body.items.into_iter().enumerate() {
        let at = format!("items[{index}]");
        if too_long(&item.said, MOST_SAID) {
            return Err(ApiError::bad_request(format!("{at}.said: at most {MOST_SAID} characters")));
        }
        let rubric = match (item.numbers, item.expression) {
            (Some(given), None) => numbers(given, &format!("{at}.numbers")),
            (None, Some(given)) => expression(given, &format!("{at}.expression")),
            _ => return Err(ApiError::bad_request(format!("{at}: give either numbers or expression"))),
        };
        match rubric {
            Ok(rubric) => items.push((item.said, rubric)),
            Err(problem) => return Ok(Json(json!({ "problems": [problem] }))),
        }
    }
    let judged: Vec<Value> =
        items.iter().map(|(said, rubric)| scored(said, rubric, body.typed, &session.language)).collect();
    Ok(Json(json!({ "items": judged })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rubric(value: Value) -> Result<Rubric, String> {
        let item: Item = serde_json::from_value(value).unwrap();
        match (item.numbers, item.expression) {
            (Some(given), None) => numbers(given, "items[0].numbers"),
            (None, Some(given)) => expression(given, "items[0].expression"),
            _ => Err("items[0]: give either numbers or expression".into()),
        }
    }

    fn refused(value: Value) -> String {
        match rubric(value) {
            Err(message) => message,
            Ok(_) => panic!("taken"),
        }
    }

    #[test]
    fn a_rubric_no_student_could_match_is_refused_naming_its_field() {
        let number = |answers: Value| json!({ "said": "", "numbers": { "answers": answers } });
        assert!(refused(number(json!([]))).starts_with("items[0].numbers.answers:"));
        assert!(
            refused(number(json!([{ "value": "tres" }]))).starts_with("items[0].numbers.answers[0].value:")
        );
        assert!(
            refused(number(json!([{ "value": "1", "max_error": "-1" }])))
                .starts_with("items[0].numbers.answers[0].max_error:")
        );
        assert!(
            refused(number(json!([{ "value": "4", "status": "wrong" }]))).contains("none of them is correct")
        );
        let forms = |forms: Value| json!({ "said": "", "expression": { "forms": forms } });
        assert!(
            refused(forms(json!([{ "value": "2x +" }]))).starts_with("items[0].expression.forms[0].value:")
        );
        assert!(
            refused(forms(json!([{ "value": "2(x + 1)", "simplify": true }])))
                .contains("is not simplified itself")
        );
        assert!(
            refused(json!({ "said": "", "expression": { "forms": [{ "value": "x" }], "keys": ["xy"] } }))
                .starts_with("items[0].expression.keys[0]:")
        );
        assert!(refused(json!({ "said": "" })).contains("either numbers or expression"));
        let too_many: Vec<Value> = (0..9).map(|n| json!({ "value": n.to_string() })).collect();
        assert!(refused(number(Value::Array(too_many))).starts_with("items[0].numbers.answers:"));
    }

    /// The examples of contracts/board/answers whose answer is Perseus's
    /// rubric, scored as the agent sends them: the visual's answer with the
    /// platform's names, each response typed in Spanish.
    #[test]
    fn the_contract_examples_score_as_their_responses_are_meant() {
        let example = |name: &str| -> Value {
            let path = format!("{}/../../contracts/board/answers/{name}.json", env!("CARGO_MANIFEST_DIR"));
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
        };
        let verdicts = |name: &str, field: &str, rubric: Value| -> Vec<String> {
            let example = example(name);
            let mut item = serde_json::Map::new();
            item.insert("said".into(), json!(""));
            item.insert(field.into(), rubric);
            let item: Item =
                serde_json::from_value(Value::Object(item)).unwrap_or_else(|error| panic!("{name}: {error}"));
            let rubric = match (item.numbers, item.expression) {
                (Some(given), None) => numbers(given, "numbers"),
                (None, Some(given)) => expression(given, "expression"),
                _ => unreachable!(),
            }
            .unwrap();
            example["responses"]
                .as_array()
                .unwrap()
                .iter()
                .map(|response| {
                    let said = response["state"]["text"].as_str().unwrap();
                    scored(said, &rubric, true, "es")["verdict"].as_str().unwrap().to_string()
                })
                .collect()
        };
        // Perseus's names in visual.v1, the platform's here.
        let answers: Vec<Value> = example("numeric_input.typed")["visual"]["answer"]["answers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|answer| {
                let mut answer = answer.as_object().unwrap().clone();
                if let Some(forms) = answer.remove("answerForms") {
                    answer.insert("forms".into(), forms);
                }
                if let Some(error) = answer.remove("maxError") {
                    answer.insert("max_error".into(), error);
                }
                Value::Object(answer)
            })
            .collect();
        let numbers_rubric = json!({ "answers": answers });
        assert_eq!(
            verdicts("numeric_input.typed", "numbers", numbers_rubric),
            ["correct", "incorrect", "wrong_form"]
        );
        let forms = example("expression.typed")["visual"]["answer"]["forms"].clone();
        assert_eq!(
            verdicts("expression.typed", "expression", json!({ "forms": forms, "keys": ["x"] })),
            ["correct", "incorrect", "wrong_form"]
        );
    }

    #[test]
    fn an_unknown_field_is_not_taken() {
        let item = serde_json::from_value::<Item>(
            json!({ "said": "1", "numbers": { "answers": [{ "value": "1", "maxError": "1" }] } }),
        );
        assert!(item.is_err());
    }
}
