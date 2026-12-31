//! What is said with a number may make it another one, or none in particular:
//! «32 y algo» is no 32, and an answer typed on the page has nobody else to
//! look at it. What is only a remark leaves the number as it is.

use math_check::{judge, parse_rational, Answer, Notation, Verdict};

fn verdict(answer: &str, language: &str, said: &str) -> Verdict {
    let notation = if language == "en" {
        Notation::DECIMAL_POINT
    } else {
        Notation::SPANISH_SPEECH
    };
    judge(
        &[Answer::any(parse_rational(answer).unwrap())],
        said,
        notation,
    )
    .verdict
}

/// Every sentence is told apart, so that one run says all that differ.
fn all_are(expected: Verdict, answer: &str, sentences: &[(&str, &str)]) {
    let other: Vec<_> = sentences
        .iter()
        .map(|(language, said)| (*said, verdict(answer, language, said)))
        .filter(|(_, verdict)| *verdict != expected)
        .collect();
    assert!(
        other.is_empty(),
        "for {answer}, not {expected:?}: {other:#?}"
    );
}

#[test]
fn a_number_and_more_is_not_judged() {
    all_are(
        Verdict::Unreadable,
        "32",
        &[
            ("es", "32 y algo"),
            ("es", "son 32 y algo"),
            ("es", "32, y algo"),
            ("es", "32... y pico"),
            ("es", "32 y pico"),
            ("es", "32 latas y pico"),
            ("es", "treinta y dos y pico"),
            ("es", "32 y un poco"),
            ("es", "32 y un poquito más"),
            ("es", "32 y tantos"),
            ("es", "32 más o menos"),
            ("es", "32, más o menos"),
            ("es", "más o menos 32"),
            ("es", "32 o así"),
            ("es", "32 o más"),
            ("es", "casi 32"),
            ("es", "casi son 32"),
            ("es", "me da casi 32"),
            ("es", "más de 32"),
            ("es", "un poco más de 32"),
            ("es", "menos de 32"),
            ("es", "al menos 32"),
            ("es", "cerca de 32"),
            ("es", "unos 32"),
            ("es", "son unos 32"),
            ("es", "aproximadamente 32"),
            ("es", "son 32 y 4 más"),
            ("es", "son 32, y medio"),
            ("es", "son 32 con 5"),
            ("es", "son 32 mil"),
            ("es", "32 o 33"),
            ("en", "32 and a bit"),
            ("en", "it's 32 and a bit"),
            ("en", "32, and a bit"),
            ("en", "32 and something"),
            ("en", "32 something"),
            ("en", "32 or so"),
            ("en", "32 cans or so"),
            ("en", "32-ish"),
            ("en", "almost 32"),
            ("en", "it is almost 32"),
            ("en", "more than 32"),
            ("en", "a bit more than 32"),
            ("en", "less than 32"),
            ("en", "about 32"),
            ("en", "it's about 32"),
            ("en", "around 32"),
            ("en", "it's 32 and 4 more"),
            ("en", "it's 32 thousand"),
        ],
    );
}

#[test]
fn another_number_is_not_the_answer() {
    all_are(
        Verdict::Incorrect,
        "32",
        &[
            ("es", "32 y medio"),
            ("es", "32 1/2"),
            ("es", "32 y 1/2"),
            ("es", "32,5"),
            ("es", "32/2"),
            ("es", "32 negativo"),
            ("es", "menos 32"),
            ("es", "-32"),
            ("en", "32 and a half"),
            ("en", "32 over 2"),
            ("en", "negative 32"),
            ("en", "minus 32"),
        ],
    );
}

#[test]
fn a_mixed_number_keeps_its_value() {
    all_are(
        Verdict::Correct,
        "65/2",
        &[
            ("es", "32 y medio"),
            ("es", "son 32 y medio"),
            ("es", "treinta y dos y medio"),
            ("es", "32 latas y media"),
            ("es", "32 1/2"),
            ("es", "32 y 1/2"),
            ("es", "32,5"),
            ("es", "32 coma 5"),
            ("en", "32 and a half"),
            ("en", "it's 32 and a half"),
            ("en", "32 1/2"),
            ("en", "32.5"),
        ],
    );
    all_are(
        Verdict::Unreadable,
        "65/2",
        &[("es", "32 y medio más o menos"), ("es", "casi 32 y medio")],
    );
}

#[test]
fn a_number_called_negative_is_below_zero() {
    let below = [
        ("es", "32 negativo"),
        ("es", "son 32 negativo"),
        ("es", "menos 32"),
        ("es", "-32"),
        ("en", "negative 32"),
        ("en", "it's negative 32"),
        ("en", "minus 32"),
    ];
    all_are(Verdict::Correct, "-32", &below);
    all_are(Verdict::Incorrect, "-32", &[("es", "32"), ("en", "32")]);
}

#[test]
fn a_remark_leaves_the_number_as_it_is() {
    all_are(
        Verdict::Correct,
        "32",
        &[
            ("es", "32"),
            ("es", "32 latas"),
            ("es", "32 soles"),
            ("es", "32 grados"),
            ("es", "32 jaja"),
            ("es", "32 y ya"),
            ("es", "32 y listo"),
            ("es", "32 y eso es todo"),
            ("es", "32, creo que no"),
            ("es", "creo que 32"),
            ("es", "como 32"),
            ("es", "me da como 32"),
            ("es", "casi me equivoco, 32"),
            ("es", "ya casi... 32"),
            ("es", "8 más de 24 son 32"),
            ("es", "24 más 8 son 32"),
            ("es", "treinta y dos"),
            ("en", "32 cans"),
            ("en", "32 haha"),
            ("en", "32 and that's it"),
            ("en", "32 and done"),
            ("en", "I think 32"),
            ("en", "it's like 32"),
            // The judge does not know what was asked: a percentage may be.
            ("es", "32 por ciento"),
            ("en", "32 percent"),
            // Nor whether something was left over.
            ("es", "son 32 y sobra 1"),
            ("es", "son 32 y 1 sobra"),
            ("es", "da 32 con resto 1"),
            ("en", "it's 32 remainder 1"),
            ("en", "it's 32 and 1 left over"),
        ],
    );
}

#[test]
fn a_sum_that_goes_on_is_read_to_its_end() {
    all_are(
        Verdict::Correct,
        "36",
        &[
            ("es", "son 32 y 4 más son 36"),
            ("es", "son 32, y 4 más son 36"),
            ("es", "casi 32, no, 36"),
            ("en", "it's 32 and 4 more is 36"),
        ],
    );
}
