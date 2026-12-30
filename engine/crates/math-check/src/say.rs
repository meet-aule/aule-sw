//! How whole numbers and fractions are said, for the tests and evaluations
//! that give an answer the way a student says it and read it back, and for
//! `whole_number`, which takes only a number said this way.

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
