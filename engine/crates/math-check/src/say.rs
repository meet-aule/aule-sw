//! How numbers are said: for a line that says one back to the student, for
//! the tests and evaluations that give an answer the way a student says it
//! and read it back, and for `whole_number`, which takes only a number said
//! this way.

use crate::number::{is_digits, sign};

/// A whole number below a million as it is said in Spanish, with its accents.
pub fn spanish(n: u64) -> String {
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
            let thousands = match n / 1000 {
                1 => "mil".to_string(),
                count => format!("{} mil", before_noun(count)),
            };
            if n % 1000 == 0 {
                thousands
            } else {
                format!("{thousands} {}", spanish(n % 1000))
            }
        }
    }
}

/// The same before a noun, where one loses its last letter: "un cuarto",
/// "treinta y un mil".
fn before_noun(n: u64) -> String {
    let said = spanish(n);
    if let Some(start) = said.strip_suffix("veintiuno") {
        return format!("{start}veintiún");
    }
    if let Some(start) = said.strip_suffix("uno") {
        return format!("{start}un");
    }
    said
}

/// A whole number below a million as it is said in English.
pub fn english(n: u64) -> String {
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

/// The parts a denominator makes, as Spanish names one of them: the ones
/// with a name of their own, and some in «-avo». A fraction is said with the
/// plural: «tres cuartos», «cinco doceavos».
pub const SPANISH_PARTS: [(u64, &str); 17] = [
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

/// What Spanish calls one of the parts `denominator` makes, if it is in
/// `SPANISH_PARTS`.
pub fn spanish_part(denominator: u64) -> Option<&'static str> {
    SPANISH_PARTS
        .iter()
        .find(|(made, _)| *made == denominator)
        .map(|(_, name)| *name)
}

/// A fraction in words, when its parts have a name: "un cuarto", "tres cuartos".
pub fn spanish_fraction(numerator: u64, denominator: u64) -> Option<String> {
    let part = spanish_part(denominator)?;
    Some(if numerator == 1 {
        format!("un {part}")
    } else {
        format!("{} {part}s", before_noun(numerator))
    })
}

/// The whole part of a mixed number in words: "un entero", "dos enteros".
pub fn spanish_wholes(n: u64) -> String {
    let noun = if n == 1 { "entero" } else { "enteros" };
    format!("{} {noun}", before_noun(n))
}

/// A number the reader wrote with digits (`-3/8`, `2 1/4`, `2.05`, `50%`) as
/// Spanish says it, so that no voice has to guess what its marks mean. None
/// when it is not one, or has a part of a million or more.
pub fn spanish_number(written: &str) -> Option<String> {
    let whole = |digits: &str| {
        let n = is_digits(digits).then(|| digits.parse::<u64>().ok())??;
        (n < 1_000_000).then_some(n)
    };
    let (negative, body) = sign(written.trim());
    let (body, percent) = match body.strip_suffix('%') {
        Some(number) => (number.trim_end(), " por ciento"),
        None => (body, ""),
    };
    let said = if let Some((rest, denominator)) = body.split_once('/') {
        let (wholes, numerator) = rest.rsplit_once(' ').unwrap_or(("", rest));
        let (numerator, denominator) = (whole(numerator)?, whole(denominator)?);
        let part = spanish_fraction(numerator, denominator)
            .unwrap_or_else(|| format!("{} sobre {}", spanish(numerator), spanish(denominator)));
        if wholes.is_empty() {
            part
        } else {
            format!("{} y {part}", spanish_wholes(whole(wholes)?))
        }
    } else if let Some((units, decimals)) = body.split_once('.') {
        let units = if units.is_empty() { 0 } else { whole(units)? };
        // Every zero before the first other digit is said: "dos coma cero cinco".
        let rest = decimals.trim_start_matches('0');
        let mut words = vec!["cero".to_string(); decimals.len() - rest.len()];
        if !rest.is_empty() {
            words.push(spanish(whole(rest)?));
        }
        if words.is_empty() {
            return None;
        }
        format!("{} coma {}", spanish(units), words.join(" "))
    } else {
        spanish(whole(body)?)
    };
    let minus = if negative { "menos " } else { "" };
    Some(format!("{minus}{said}{percent}"))
}
