//! Judges the shared expression cases in `contracts/math-answers/expressions.json`,
//! and checks what must hold for every expression, not only the ones someone
//! wrote down: equal ones are found equal however they are written, and one
//! changed in any coefficient is not.

use math_check::{judge_expression, Considered, ExpressionAnswer, Reason, Verdict};
use serde_json::Value;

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

fn reason(reason: Option<Reason>) -> Option<&'static str> {
    reason.map(|reason| match reason {
        Reason::OtherForm => "other_form",
        Reason::NotSimplified => "not_simplified",
        Reason::LetterCase => "letter_case",
        Reason::OtherLetter => "other_letter",
        Reason::Approximation => "approximation",
        Reason::PlaceValue => "place_value",
        Reason::MissingPercent => "missing_percent",
    })
}

fn form(form: &Value) -> ExpressionAnswer {
    let considered = match form["considered"].as_str() {
        None | Some("correct") => Considered::Correct,
        Some("wrong") => Considered::Wrong,
        Some("ungraded") => Considered::Ungraded,
        Some(other) => panic!("unknown considered {other}"),
    };
    let value = form["value"].as_str().unwrap();
    ExpressionAnswer::parse(
        value,
        form["form"].as_bool().unwrap_or(false),
        form["simplify"].as_bool().unwrap_or(false),
        considered,
        form["message"].as_str().map(String::from),
    )
    .unwrap_or_else(|problem| panic!("answer form {value}: {problem:?}"))
}

#[test]
fn shared_cases_give_their_verdict() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../contracts/math-answers/expressions.json"
    );
    let corpus: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut wrong = Vec::new();
    for case in corpus["cases"].as_array().unwrap() {
        let forms: Vec<ExpressionAnswer> = case["forms"].as_array().unwrap().iter().map(form).collect();
        let keys: Vec<char> = case["keys"]
            .as_array()
            .unwrap()
            .iter()
            .map(|key| key.as_str().unwrap().chars().next().unwrap())
            .collect();
        let comma = case["comma"].as_bool().unwrap_or(false);
        let judged = judge_expression(&forms, case["typed"].as_str().unwrap(), &keys, comma);
        let given = (
            verdict(judged.verdict),
            reason(judged.reason),
            judged.message.as_deref(),
        );
        let expected = (
            case["verdict"].as_str().unwrap(),
            case["reason"].as_str(),
            case["message"].as_str(),
        );
        if given != expected {
            wrong.push(format!("{}: {given:?}, expected {expected:?}", case["id"]));
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// A small generator with a fixed seed: the same expressions on every run.
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    /// A whole number from `low` to `high`, both in.
    fn int(&mut self, low: i64, high: i64) -> i64 {
        low + i64::try_from(self.next() % u64::try_from(high - low + 1).unwrap()).unwrap()
    }
}

/// `n` written as a term's coefficient before `rest`: "3x", "-x", "x".
fn term(n: i64, rest: &str) -> String {
    match (n, rest) {
        (1, rest) if !rest.is_empty() => rest.to_string(),
        (-1, rest) if !rest.is_empty() => format!("-{rest}"),
        (n, rest) => format!("{n}{rest}"),
    }
}

/// Terms joined with their signs: ["2x^2", "-3x", "5"] is "2x^2 - 3x + 5".
fn joined(terms: &[String]) -> String {
    let mut out = String::new();
    for (i, term) in terms.iter().enumerate() {
        match (i, term.strip_prefix('-')) {
            (0, _) => out.push_str(term),
            (_, Some(rest)) => out.push_str(&format!(" - {rest}")),
            (_, None) => out.push_str(&format!(" + {term}")),
        }
    }
    out
}

/// k(x − a)(x − b) and the same expanded: kx² − k(a + b)x + kab, leaving
/// out a term whose coefficient is zero.
fn quadratic(k: i64, a: i64, b: i64) -> (String, String, [i64; 3]) {
    let factor = |root: i64| match root {
        0 => "x".to_string(),
        r if r > 0 => format!("(x - {r})"),
        r => format!("(x + {})", -r),
    };
    let leading = if k == 1 { String::new() } else if k == -1 { "-".to_string() } else { k.to_string() };
    let product = format!("{leading}{}{}", factor(a), factor(b));
    let coefficients = [k, -k * (a + b), k * a * b];
    (product, expanded(coefficients), coefficients)
}

fn expanded([a, b, c]: [i64; 3]) -> String {
    let terms: Vec<String> = [(a, "x^2"), (b, "x"), (c, "")]
        .into_iter()
        .filter(|(n, _)| *n != 0)
        .map(|(n, rest)| term(n, rest))
        .collect();
    if terms.is_empty() {
        "0".to_string()
    } else {
        joined(&terms)
    }
}

fn answer(value: &str, form: bool, simplify: bool) -> ExpressionAnswer {
    ExpressionAnswer::parse(value, form, simplify, Considered::Correct, None)
        .unwrap_or_else(|problem| panic!("{value}: {problem:?}"))
}

fn judged(answer: &ExpressionAnswer, typed: &str) -> (Verdict, Option<Reason>) {
    let judgement = judge_expression(std::slice::from_ref(answer), typed, &['x'], true);
    (judgement.verdict, judgement.reason)
}

#[test]
fn a_product_and_its_expansion_are_one_expression_in_two_forms() {
    let mut random = Random(0x0b0a_4d01);
    for _ in 0..300 {
        let k = [1, -1, 2, -2, 3, 5][usize::try_from(random.int(0, 5)).unwrap()];
        let (a, b) = (random.int(-9, 9), random.int(-9, 9));
        let (product, plain, coefficients) = quadratic(k, a, b);
        let case = format!("{product} and {plain}");
        // Same value, whichever is the answer.
        assert_eq!(judged(&answer(&plain, false, false), &product).0, Verdict::Correct, "{case}");
        assert_eq!(judged(&answer(&product, false, false), &plain).0, Verdict::Correct, "{case}");
        // Expanded, it is simplified; as a product of two sums it is not.
        let simplified = answer(&plain, false, true);
        assert_eq!(judged(&simplified, &plain), (Verdict::Correct, None), "{case}");
        assert_eq!(
            judged(&simplified, &product),
            (Verdict::WrongForm, Some(Reason::NotSimplified)),
            "{case}"
        );
        // Asked as a product, the factors in either order are the form; the
        // expansion is the right value in another form.
        let (swapped, _, _) = quadratic(k, b, a);
        let factored = answer(&product, true, false);
        assert_eq!(judged(&factored, &swapped).0, Verdict::Correct, "{case}");
        if a != 0 && b != 0 {
            assert_eq!(
                judged(&factored, &plain),
                (Verdict::WrongForm, Some(Reason::OtherForm)),
                "{case}"
            );
        }
        // One coefficient off by one is another expression.
        let at = usize::try_from(random.int(0, 2)).unwrap();
        let mut off = coefficients;
        off[at] += if random.int(0, 1) == 0 { 1 } else { -1 };
        let changed = expanded(off);
        assert_eq!(judged(&answer(&plain, false, false), &changed).0, Verdict::Incorrect, "{case}: {changed}");
    }
}

#[test]
fn an_equation_is_the_same_times_any_number_and_turned_round() {
    let mut random = Random(0x0e9a_7105);
    for _ in 0..300 {
        let (a, b, c) = (random.int(1, 9), random.int(-9, 9), random.int(-9, 9));
        let m = [2, 3, -1, -2, 5][usize::try_from(random.int(0, 4)).unwrap()];
        let equation = format!("{} = {c}", joined(&[term(a, "x"), b.to_string()]));
        let scaled = format!("{} = {}", joined(&[term(m * a, "x"), (m * b).to_string()]), m * c);
        let turned = format!("{c} = {}", joined(&[term(a, "x"), b.to_string()]));
        let right = answer(&equation, false, false);
        assert_eq!(judged(&right, &scaled).0, Verdict::Correct, "{equation} ⇔ {scaled}");
        assert_eq!(judged(&right, &turned).0, Verdict::Correct, "{equation} ⇔ {turned}");
        assert_eq!(
            judged(&right, &format!("{} = {}", joined(&[term(a, "x"), b.to_string()]), c + 1)).0,
            Verdict::Incorrect,
            "{equation}"
        );
        // An inequality keeps its direction only for a positive multiple.
        let less = answer(&format!("{} < {c}", joined(&[term(a, "x"), b.to_string()])), false, false);
        let multiplied = |sign: &str| {
            format!("{} {sign} {}", joined(&[term(m * a, "x"), (m * b).to_string()]), m * c)
        };
        let (kept, flipped) = if m > 0 { ("<", ">") } else { (">", "<") };
        assert_eq!(judged(&less, &multiplied(kept)).0, Verdict::Correct, "{m}: {}", multiplied(kept));
        assert_eq!(judged(&less, &multiplied(flipped)).0, Verdict::Incorrect, "{m}: {}", multiplied(flipped));
    }
}

#[test]
fn what_is_read_is_written_back_the_same() {
    let mut random = Random(0x7e4d_ba0c);
    for _ in 0..300 {
        let (k, a, b) = (random.int(-5, 5), random.int(-9, 9), random.int(-9, 9));
        if k == 0 {
            continue;
        }
        let (product, plain, _) = quadratic(k, a, b);
        for typed in [product, plain] {
            let read = judge_expression(&[answer("x", false, false)], &typed, &['x'], true)
                .read
                .unwrap_or_else(|| panic!("{typed} was not read"));
            // Written back and read again, it is the same expression, written alike.
            let again = answer(&typed, true, false);
            assert_eq!(judged(&again, &read).0, Verdict::Correct, "{typed} → {read}");
        }
    }
}
