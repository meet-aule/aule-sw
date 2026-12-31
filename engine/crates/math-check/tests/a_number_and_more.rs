//! What is said with a number may make it another one, or none in particular:
//! «32 y algo» is no 32. Each is an answer to 24 + 8.

use math_check::{judge, parse_rational, Answer, Notation, Verdict};

const MORE_OR_LESS: &[(&str, &str)] = &[
    ("es", "32 y medio"),
    ("es", "32 y media"),
    ("es", "32 y algo"),
    ("es", "32 y pico"),
    ("es", "32 y un poco"),
    ("es", "32 y un poquito más"),
    ("es", "32 y tantos"),
    ("es", "32 con 5"),
    ("es", "32 coma 5"),
    ("es", "32 punto 5"),
    ("es", "32,5"),
    ("es", "32 mil"),
    ("es", "32 millones"),
    ("es", "32 y 4 más"),
    ("es", "32 más 4"),
    ("es", "32/2"),
    ("es", "32 entre 2"),
    ("es", "32 por ciento"),
    ("es", "32 décimos"),
    ("es", "32 y un cuarto"),
    ("es", "32 y sobra 1"),
    ("es", "32 con resto 1"),
    ("es", "32 negativo"),
    ("es", "casi 32"),
    ("es", "más de 32"),
    ("es", "menos de 32"),
    ("es", "un poco más de 32"),
    ("es", "treinta y dos y algo"),
    ("es", "treinta y dos y pico"),
    ("en", "32 and a half"),
    ("en", "32 and a bit"),
    ("en", "32 and something"),
    ("en", "32 something"),
    ("en", "32 or so"),
    ("en", "32 point 5"),
    ("en", "32 thousand"),
    ("en", "32 and 4 more"),
    ("en", "32 plus 4"),
    ("en", "32/2"),
    ("en", "32 over 2"),
    ("en", "32 percent"),
    ("en", "32 and a quarter"),
    ("en", "32 remainder 1"),
    ("en", "almost 32"),
    ("en", "more than 32"),
    ("en", "less than 32"),
    ("en", "a bit more than 32"),
];
const THE_NUMBER: &[(&str, &str)] = &[
    ("es", "32"),
    ("es", "32 latas"),
    ("es", "32 jaja"),
    ("es", "32 y ya"),
    ("es", "32 y listo"),
    ("es", "32 y eso es todo"),
    ("es", "32, creo que no"),
    ("es", "creo que 32"),
    ("es", "treinta y dos"),
    ("en", "32 cans"),
    ("en", "32 haha"),
    ("en", "32 and that's it"),
    ("en", "32 and done"),
    ("en", "I think 32"),
];

fn verdict(language: &str, said: &str) -> Verdict {
    let notation = if language == "en" { Notation::DECIMAL_POINT } else { Notation::SPANISH_SPEECH };
    judge(&[Answer::any(parse_rational("32").unwrap())], said, notation).verdict
}

#[test]
fn a_number_and_more_is_not_the_number() {
    let told: Vec<_> = MORE_OR_LESS
        .iter()
        .map(|(language, said)| (said, verdict(language, said)))
        .filter(|(_, verdict)| *verdict == Verdict::Correct)
        .collect();
    assert!(told.is_empty(), "told right: {told:#?}");
}

#[test]
fn a_remark_leaves_it_as_it_is() {
    for (language, said) in THE_NUMBER {
        assert_eq!(verdict(language, said), Verdict::Correct, "{said}");
    }
}
