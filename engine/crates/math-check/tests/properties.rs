//! What must hold for every number, not only the ones someone thought of:
//! numbers are generated, said or written, and read back.

use math_check::{
    hear, judge, parse_rational, Answer, Form, Heard, Notation, Rational, Simplify, Verdict,
};

/// A small generator with a fixed seed: the same numbers on every run.
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, limit: u64) -> u64 {
        self.next() % limit
    }
}

const NOTATIONS: [Notation; 4] = [
    Notation::UNKNOWN,
    Notation::DECIMAL_COMMA,
    Notation::DECIMAL_POINT,
    Notation::SPANISH_SPEECH,
];

fn rational(numerator: u64, denominator: u64) -> Rational {
    Rational::new(numerator.into(), denominator.into())
}

/// The readings of what was said, as values.
fn values(said: &str, notation: Notation) -> Vec<Rational> {
    match hear(said, notation) {
        Heard::Number { text, other } => {
            let read = |text: &str| {
                parse_rational(text).unwrap_or_else(|| panic!("{said:?} was read as {text:?}"))
            };
            std::iter::once(read(&text))
                .chain(other.as_deref().map(read))
                .collect()
        }
        _ => Vec::new(),
    }
}

/// A whole number below a million as it is said in Spanish, with its accents.
fn spanish(n: u64) -> String {
    const UNITS: [&str; 30] = [
        "cero",
        "uno",
        "dos",
        "tres",
        "cuatro",
        "cinco",
        "seis",
        "siete",
        "ocho",
        "nueve",
        "diez",
        "once",
        "doce",
        "trece",
        "catorce",
        "quince",
        "dieciséis",
        "diecisiete",
        "dieciocho",
        "diecinueve",
        "veinte",
        "veintiuno",
        "veintidós",
        "veintitrés",
        "veinticuatro",
        "veinticinco",
        "veintiséis",
        "veintisiete",
        "veintiocho",
        "veintinueve",
    ];
    const TENS: [&str; 10] = [
        "",
        "",
        "",
        "treinta",
        "cuarenta",
        "cincuenta",
        "sesenta",
        "setenta",
        "ochenta",
        "noventa",
    ];
    const HUNDREDS: [&str; 10] = [
        "",
        "ciento",
        "doscientos",
        "trescientos",
        "cuatrocientos",
        "quinientos",
        "seiscientos",
        "setecientos",
        "ochocientos",
        "novecientos",
    ];
    match n {
        0..=29 => UNITS[n as usize].to_string(),
        30..=99 if n % 10 == 0 => TENS[(n / 10) as usize].to_string(),
        30..=99 => format!("{} y {}", TENS[(n / 10) as usize], UNITS[(n % 10) as usize]),
        100 => "cien".to_string(),
        101..=999 if n % 100 == 0 => HUNDREDS[(n / 100) as usize].to_string(),
        101..=999 => format!("{} {}", HUNDREDS[(n / 100) as usize], spanish(n % 100)),
        _ => {
            // "veintiún mil", "treinta y un mil": one loses its last letter before "mil".
            let thousands = match n / 1000 {
                1 => "mil".to_string(),
                count => {
                    let said = spanish(count);
                    let said = match said.strip_suffix("veintiuno") {
                        Some(start) => format!("{start}veintiún"),
                        None => said
                            .strip_suffix("uno")
                            .map_or(said.clone(), |start| format!("{start}un")),
                    };
                    format!("{said} mil")
                }
            };
            if n % 1000 == 0 {
                thousands
            } else {
                format!("{thousands} {}", spanish(n % 1000))
            }
        }
    }
}

/// A whole number below ten thousand as it is said in English.
fn english(n: u64) -> String {
    const UNITS: [&str; 20] = [
        "zero",
        "one",
        "two",
        "three",
        "four",
        "five",
        "six",
        "seven",
        "eight",
        "nine",
        "ten",
        "eleven",
        "twelve",
        "thirteen",
        "fourteen",
        "fifteen",
        "sixteen",
        "seventeen",
        "eighteen",
        "nineteen",
    ];
    const TENS: [&str; 10] = [
        "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
    ];
    match n {
        0..=19 => UNITS[n as usize].to_string(),
        20..=99 if n % 10 == 0 => TENS[(n / 10) as usize].to_string(),
        20..=99 => format!("{}-{}", TENS[(n / 10) as usize], UNITS[(n % 10) as usize]),
        100..=999 if n % 100 == 0 => format!("{} hundred", UNITS[(n / 100) as usize]),
        100..=999 => format!("{} hundred {}", UNITS[(n / 100) as usize], english(n % 100)),
        _ if n % 1000 == 0 => format!("{} thousand", english(n / 1000)),
        _ => format!("{} thousand {}", english(n / 1000), english(n % 1000)),
    }
}

/// Without the accents, as children type.
fn unaccented(text: &str) -> String {
    text.replace('é', "e").replace('ó', "o").replace('ú', "u")
}

#[test]
fn every_whole_number_said_in_spanish_is_read_back() {
    let mut random = Random(0x5eed_0001);
    let sampled: Vec<u64> = (0..5_000).map(|_| 10_000 + random.below(990_000)).collect();
    for n in (0..10_000).chain(sampled) {
        let said = spanish(n);
        assert_eq!(values(&said, Notation::UNKNOWN), [rational(n, 1)], "{said}");
        let typed = unaccented(&said);
        assert_eq!(
            values(&typed, Notation::UNKNOWN),
            [rational(n, 1)],
            "{typed}"
        );
    }
}

#[test]
fn every_whole_number_said_in_english_is_read_back() {
    for n in 0..10_000 {
        let said = english(n);
        assert_eq!(values(&said, Notation::UNKNOWN), [rational(n, 1)], "{said}");
    }
}

#[test]
fn every_fraction_said_in_spanish_is_read_back() {
    let parts = [
        (2, "medio"),
        (3, "tercio"),
        (4, "cuarto"),
        (5, "quinto"),
        (6, "sexto"),
        (7, "séptimo"),
        (8, "octavo"),
        (9, "noveno"),
        (10, "décimo"),
        (11, "onceavo"),
        (12, "doceavo"),
        (15, "quinceavo"),
        (16, "dieciseisavo"),
        (20, "veinteavo"),
        (24, "veinticuatroavo"),
        (30, "treintavo"),
        (100, "centésimo"),
    ];
    for (denominator, name) in parts {
        assert_eq!(
            values(&format!("un {name}"), Notation::UNKNOWN),
            [rational(1, denominator)],
            "un {name}"
        );
        for numerator in 2..=40 {
            let said = format!("{} {name}s", spanish(numerator));
            assert_eq!(
                values(&said, Notation::UNKNOWN),
                [rational(numerator, denominator)],
                "{said}"
            );
            let said = format!("{numerator} {name}s");
            assert_eq!(
                values(&said, Notation::UNKNOWN),
                [rational(numerator, denominator)],
                "{said}"
            );
            // "tres enteros y dos quintos"
            let said = format!("tres enteros y {} {name}s", spanish(numerator));
            let mixed = rational(3 * denominator + numerator, denominator);
            assert_eq!(values(&said, Notation::UNKNOWN), [mixed], "{said}");
        }
    }
}

#[test]
fn every_decimal_said_in_spanish_is_read_back() {
    for whole in [0, 1, 7, 12, 30, 145] {
        for decimals in 0..100u64 {
            // "dos coma cero cinco", "dos coma veinticinco"
            let said = if decimals < 10 {
                format!("{} coma cero {}", spanish(whole), spanish(decimals))
            } else {
                format!("{} coma {}", spanish(whole), spanish(decimals))
            };
            let value = rational(whole * 100 + decimals, 100);
            assert_eq!(values(&said, Notation::UNKNOWN), [value.clone()], "{said}");
            let negative = format!("menos {said}");
            assert_eq!(values(&negative, Notation::UNKNOWN), [-value], "{negative}");
        }
    }
}

fn gcd(a: u64, b: u64) -> u64 {
    if b == 0 {
        a
    } else {
        gcd(b, a % b)
    }
}

/// Digits in groups of three from the right, joined by `separator`.
fn grouped(whole: u64, separator: &str) -> String {
    let digits = whole.to_string();
    let first = match digits.len() % 3 {
        0 => 3,
        length => length,
    };
    let mut groups = vec![&digits[..first.min(digits.len())]];
    let mut at = first;
    while at < digits.len() {
        groups.push(&digits[at..at + 3]);
        at += 3;
    }
    groups.join(separator)
}

#[test]
fn a_number_written_in_a_notation_is_read_back_in_it() {
    let mut random = Random(0x5eed_0002);
    for _ in 0..20_000 {
        let whole = match random.below(4) {
            0 => random.below(10),
            1 => random.below(1_000),
            2 => random.below(1_000_000),
            _ => random.below(1_000_000_000),
        };
        let places = random.below(5) as u32;
        let decimals = format!(
            "{:0>width$}",
            random.below(10u64.pow(places)),
            width = places as usize
        );
        let value = match places {
            0 => rational(whole, 1),
            _ => rational(whole, 1) + rational(decimals.parse().unwrap(), 10u64.pow(places)),
        };
        // School books: a space between thousands and a comma for the decimals.
        // Prices: a comma between thousands and a point for the decimals.
        // And the two with a point or nothing between thousands.
        let written = [
            (grouped(whole, " "), ",", Notation::DECIMAL_COMMA),
            (grouped(whole, "."), ",", Notation::DECIMAL_COMMA),
            (whole.to_string(), ",", Notation::DECIMAL_COMMA),
            (grouped(whole, ","), ".", Notation::DECIMAL_POINT),
            (grouped(whole, " "), ".", Notation::DECIMAL_POINT),
            (whole.to_string(), ".", Notation::DECIMAL_POINT),
        ];
        // The one thing lost when the notation is not known: a whole number
        // written with three zeros for decimals is read as thousands.
        let zeros = places == 3 && decimals == "000" && (1..1000).contains(&whole);
        let thousands = rational(whole * 1000, 1);
        for (digits, mark, notation) in written {
            let text = if places == 0 {
                digits
            } else {
                format!("{digits}{mark}{decimals}")
            };
            assert_eq!(
                values(&text, notation),
                [value.clone()],
                "{text} in {notation:?}"
            );
            // When the notation is not known the value is still one of the
            // readings, and the first whenever there is only one.
            let readings = values(&text, Notation::UNKNOWN);
            if zeros && !text.contains(' ') {
                assert_eq!(readings, [thousands.clone()], "{text}");
            } else {
                assert!(readings.contains(&value), "{text}: {readings:?}");
            }
            assert!(readings.len() <= 2, "{text}: {readings:?}");
            // Speech in Spanish keeps what a comma says and doubts only the point.
            if notation == Notation::DECIMAL_COMMA {
                let heard = values(&text, Notation::SPANISH_SPEECH);
                assert!(heard.contains(&value), "{text} as speech: {heard:?}");
            }
        }
    }
}

#[test]
fn only_one_mark_and_three_digits_has_two_readings() {
    let mut random = Random(0x5eed_0003);
    for _ in 0..20_000 {
        let whole = random.below(100_000);
        let places = 1 + random.below(6) as usize;
        let decimals = format!("{:0>places$}", random.below(10u64.pow(places as u32)));
        for mark in [",", "."] {
            let text = format!("{whole}{mark}{decimals}");
            let two = places == 3 && (1..1000).contains(&whole) && decimals != "000";
            let readings = values(&text, Notation::UNKNOWN);
            assert_eq!(
                readings.len(),
                if two { 2 } else { 1 },
                "{text}: {readings:?}"
            );
            for notation in [Notation::DECIMAL_COMMA, Notation::DECIMAL_POINT] {
                assert_eq!(values(&text, notation).len(), 1, "{text} in {notation:?}");
            }
            // In Spanish speech only the point can be read two ways.
            let heard = values(&text, Notation::SPANISH_SPEECH).len();
            assert_eq!(
                heard,
                if two && mark == "." { 2 } else { 1 },
                "{text} as speech"
            );
        }
    }
}

#[test]
fn a_fraction_counts_however_it_is_written_and_says_when_it_is_not_simplified() {
    let simplified = |value: &Rational| Answer {
        forms: vec![Form::Proper, Form::Improper, Form::Mixed, Form::Integer],
        strict: true,
        simplify: Simplify::Required,
        ..Answer::any(value.clone())
    };
    let judged = |answer: Answer, said: &str| judge(&[answer], said, Notation::UNKNOWN).verdict;
    for denominator in 2..=30u64 {
        for numerator in 1..=60u64 {
            let value = rational(numerator, denominator);
            let lowest = gcd(numerator, denominator) == 1;
            let written = format!("{numerator}/{denominator}");
            assert_eq!(
                judged(Answer::any(value.clone()), &written),
                Verdict::Correct,
                "{written}"
            );
            let expected = if lowest || value.is_integer() {
                Verdict::Correct
            } else {
                Verdict::WrongForm
            };
            let whole = value.is_integer() && denominator != 1;
            if !whole {
                assert_eq!(
                    judged(simplified(&value), &written),
                    expected,
                    "{written} simplified"
                );
            }
            for times in 2..=4 {
                let unreduced = format!("{}/{}", numerator * times, denominator * times);
                assert_eq!(
                    judged(Answer::any(value.clone()), &unreduced),
                    Verdict::Correct,
                    "{unreduced}"
                );
                assert_eq!(
                    judged(simplified(&value), &unreduced),
                    Verdict::WrongForm,
                    "{unreduced} simplified"
                );
            }
            // The same value with its sign changed is never right.
            assert_eq!(
                judged(Answer::any(value.clone()), &format!("-{written}")),
                Verdict::Incorrect
            );
            assert_eq!(
                judged(Answer::any(-value.clone()), &format!("-{written}")),
                Verdict::Correct
            );
            assert_eq!(
                judged(Answer::any(-value.clone()), &written),
                Verdict::Incorrect
            );
            // As a mixed number, in digits and in words.
            if numerator > denominator && numerator % denominator != 0 {
                let (whole, rest) = (numerator / denominator, numerator % denominator);
                let mixed = format!("{whole} {rest}/{denominator}");
                assert_eq!(
                    judged(Answer::any(value.clone()), &mixed),
                    Verdict::Correct,
                    "{mixed}"
                );
                let only_mixed = Answer {
                    forms: vec![Form::Mixed],
                    strict: true,
                    ..Answer::any(value.clone())
                };
                assert_eq!(
                    judged(only_mixed.clone(), &mixed),
                    Verdict::Correct,
                    "{mixed} as mixed"
                );
                assert_eq!(
                    judged(only_mixed, &written),
                    Verdict::WrongForm,
                    "{written} as mixed"
                );
            }
        }
    }
}

#[test]
fn a_decimal_that_ends_equals_its_fraction_and_no_other() {
    for denominator in [2u64, 4, 5, 8, 10, 16, 20, 25, 40, 50, 100, 125, 1000] {
        for numerator in 0..=(2 * denominator) {
            let value = rational(numerator, denominator);
            // Three decimals at least, so the text never has two readings.
            let thousandths = numerator * 10_000 / denominator;
            assert_eq!(
                thousandths * denominator,
                numerator * 10_000,
                "{numerator}/{denominator}"
            );
            for mark in [",", "."] {
                let said = format!("{}{mark}{:04}", thousandths / 10_000, thousandths % 10_000);
                let judged = judge(&[Answer::any(value.clone())], &said, Notation::UNKNOWN);
                assert_eq!(
                    judged.verdict,
                    Verdict::Correct,
                    "{said} for {numerator}/{denominator}"
                );
                let other = rational(numerator + 1, denominator);
                let judged = judge(&[Answer::any(other)], &said, Notation::UNKNOWN);
                assert_eq!(
                    judged.verdict,
                    Verdict::Incorrect,
                    "{said} for {}/{denominator}",
                    numerator + 1
                );
            }
        }
    }
}

#[test]
fn nothing_a_student_can_type_makes_it_fail() {
    const PIECES: &[&str] = &[
        "0", "1", "2", "5", "7", "12", "000", "250", "999", "1000", ".", ",", "/", "-", "%", " ",
        "  ", "\n", "?", "¿", "!", "…", "...", "'", ":", "=", "+", "*", "×", "÷", "−", "½", "¾",
        "３", "\u{202f}", "😀", "no", "sé", "es", "o", "un", "una", "tres", "cuartos", "y",
        "medio", "sobre", "coma", "menos", "mil", "porque", "pista", "x", "son", "avos", "entero",
        "por", "ciento", "digo", "o sea", "S/", "kg", "é", "ñ",
    ];
    let answers = [
        Answer::any(rational(3, 4)),
        Answer {
            simplify: Simplify::Required,
            ..Answer::any(rational(5, 1))
        },
    ];
    let mut random = Random(0x5eed_0004);
    for _ in 0..20_000 {
        let length = 1 + random.below(14);
        let said: String = (0..length)
            .map(|_| PIECES[random.below(PIECES.len() as u64) as usize])
            .collect();
        for notation in NOTATIONS {
            // Every number it reports is one that can be parsed back.
            let readings = values(&said, notation);
            let judgement = judge(&answers, &said, notation);
            assert_eq!(judgement.read.is_some(), !readings.is_empty(), "{said:?}");
            assert_eq!(
                judgement.other.is_some(),
                judgement.verdict == Verdict::Ambiguous,
                "{said:?}"
            );
        }
    }
    // And what is far too long is not read at all.
    let long = "9".repeat(5_000);
    assert_eq!(
        judge(&answers, &long, Notation::UNKNOWN).verdict,
        Verdict::Unreadable
    );
    let digits = "9".repeat(300);
    assert_eq!(
        judge(&answers, &digits, Notation::UNKNOWN).verdict,
        Verdict::Unreadable
    );
    assert_eq!(
        judge(&answers, &format!("1/{digits}"), Notation::UNKNOWN).verdict,
        Verdict::Unreadable
    );
}
