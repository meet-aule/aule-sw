//! What a student said, as the one number they gave for an answer.
//!
//! A turn is more than a number: "sumé 5 más 7 es 12, más 9 es 21", "seis… no,
//! cinco", "me salió 4/16, o sea un cuarto", "no sé, ¿un medio?". Reading it
//! takes three steps.
//!
//! 1. The text becomes tokens. Numbers are read whole, in digits or in words,
//!    in Spanish or English: a fraction ("tres cuartos", "3/4", "tres partes
//!    de cuatro"), a mixed number ("dos enteros y un cuarto", "1 1/2"), a
//!    decimal ("dos coma cinco", "0,5"), a percentage. Cardinal words go to
//!    `text2num`; the rest is read here first, because `text2num` takes
//!    "cuartos" or "doceavos" for ordinals and changes the value.
//! 2. The answer is picked: what a marker points at ("es", "me da", "="), after
//!    what was taken back ("no, cinco") and without what only explains
//!    ("porque…") or is part of a calculation ("5 más 7").
//! 3. When nothing tells which number is meant, none is picked: two numbers
//!    joined by "o", a claim denied, digits that are not a number, a number
//!    that is not quite the one said ("32 y algo", "casi 32"). A turn that is
//!    not judged costs the student nothing; a wrong guess would.
//!
//! The rules for picking come from what the agent, the platform and the
//! session engine each did before this crate, and from their tests
//! (`contracts/math-answers`).

use text2num::{text2digits, Language};

use crate::help::{self, Said};
use crate::number::{self, Notation};
use crate::say;

/// A turn longer than this is not an answer.
const MAX_SAID: usize = 2000;
/// The longest number in words: "novecientos noventa y nueve mil novecientos
/// noventa y nueve" is nine.
const MAX_WORDS: usize = 12;

/// What was understood of a turn.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Heard {
    /// A number, written with digits: `8`, `-3/4`, `2 1/4`, `2.5`, `50%`.
    /// `other` is its second reading when the notation leaves two.
    Number { text: String, other: Option<String> },
    /// A plain request for help with the exercise, and nothing else.
    DontKnow,
    /// Nothing to judge.
    Nothing,
}

/// A piece of the text, before words are read.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Raw {
    /// Digits with the marks that belong inside a number.
    Digits(String),
    /// Digits that are not a number: a date.
    Bad,
    Word(String),
    Slash,
    /// A minus, and whether a digit follows it at once.
    Dash {
        tight: bool,
    },
    Op,
    Equals,
    Percent,
    Pause {
        end: bool,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Tok {
    Num {
        text: String,
        other: Option<String>,
    },
    /// Digits that are not a number: "7/0", "2.3.4", a date, "veinte avos".
    Bad,
    Word(String),
    /// A sign or its word between two numbers: they are part of a calculation.
    Op,
    /// "es", "me da", "=": what follows is the answer.
    Marker,
    /// "o sea", "that is": the same answer said another way.
    Restate,
    Or,
    No,
    /// "digo", "perdón": what was said before is taken back.
    Rather,
    /// "porque", "because": the rest of the sentence explains.
    Reason,
    Pause {
        end: bool,
    },
    /// The number before it is not quite the one said: "casi 32", "32 y algo".
    Loose,
}

const MARKERS: &[&str] = &[
    "es",
    "son",
    "da",
    "dan",
    "dio",
    "dieron",
    "sale",
    "salen",
    "salio",
    "salieron",
    "queda",
    "quedan",
    "quedo",
    "quedaron",
    "igual",
    "resultado",
    "respuesta",
    "obtuve",
    "obtengo",
    "entonces",
    "creo",
    "is",
    "its",
    "equals",
    "makes",
    "got",
    "gives",
];

/// Small words that may stand between a marker and the number it points at:
/// "es un 5", "me da como 12", "is it 31".
const FILLERS: &[&str] = &[
    "a", "al", "un", "una", "el", "la", "los", "las", "que", "como", "de", "del", "me", "te", "le",
    "nos", "eh", "mmm", "um", "uh", "pues", "este", "it", "that", "the", "about", "like", "just",
];

const PRONOUNS: &[&str] = &["me", "te", "le", "nos", "les", "lo"];

/// Lower case, without accents, and with the many ways of typing a digit, a
/// minus or a fraction bar brought to one.
fn normal(said: &str) -> Vec<char> {
    let mut out = Vec::with_capacity(said.len());
    for c in said.chars() {
        let vulgar = match c {
            '½' => "1/2",
            '⅓' => "1/3",
            '⅔' => "2/3",
            '¼' => "1/4",
            '¾' => "3/4",
            '⅕' => "1/5",
            '⅛' => "1/8",
            '⅜' => "3/8",
            '⅝' => "5/8",
            '⅞' => "7/8",
            _ => "",
        };
        if !vulgar.is_empty() {
            // "1½" is one and a half.
            out.push(' ');
            out.extend(vulgar.chars());
            out.push(' ');
            continue;
        }
        for c in c.to_lowercase() {
            out.push(match c {
                'á' | 'à' | 'ä' | 'â' => 'a',
                'é' | 'è' | 'ë' | 'ê' => 'e',
                'í' | 'ì' | 'ï' | 'î' => 'i',
                'ó' | 'ò' | 'ö' | 'ô' => 'o',
                'ú' | 'ù' | 'ü' | 'û' => 'u',
                'ñ' => 'n',
                '\u{2212}' | '\u{2013}' => '-',
                '\u{2044}' | '\u{2215}' => '/',
                '×' | '·' | '\u{22c5}' | '\u{2219}' => '*',
                '…' => '.',
                '\u{ff10}'..='\u{ff19}' => {
                    char::from_u32(c as u32 - 0xff10 + u32::from(b'0')).unwrap_or(c)
                }
                c => c,
            });
        }
    }
    out
}

fn scan(said: &str) -> Vec<Raw> {
    let chars = normal(said);
    let digit = |at: usize| chars.get(at).is_some_and(|c| c.is_ascii_digit());
    let letter = |at: usize| chars.get(at).is_some_and(|c| c.is_alphabetic());
    let mut raw = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        // ".25", but not the last of "seis...5".
        let leading_point = c == '.' && digit(i + 1) && !(i > 0 && chars[i - 1] == '.');
        if c.is_ascii_digit() || leading_point {
            let start = i;
            i += 1;
            while i < chars.len() {
                let inside = match chars[i] {
                    c if c.is_ascii_digit() => true,
                    '.' | ',' => digit(i + 1),
                    '/' => digit(i + 1) || (chars.get(i + 1) == Some(&'-') && digit(i + 2)),
                    // A minus below the bar, or the dashes of a date.
                    '-' => digit(i + 1) && (chars[i - 1] == '/' || chars[i - 1].is_ascii_digit()),
                    _ => false,
                };
                if !inside {
                    break;
                }
                i += 1;
            }
            let run: String = chars[start..i].iter().collect();
            let dashes: Vec<usize> = run
                .char_indices()
                .filter(|&(at, c)| c == '-' && !run[..at].ends_with('/'))
                .map(|(at, _)| at)
                .collect();
            match dashes[..] {
                [] => raw.push(Raw::Digits(run)),
                // "5-3": a subtraction written tight.
                [at] => {
                    raw.push(Raw::Digits(run[..at].to_string()));
                    raw.push(Raw::Op);
                    raw.push(Raw::Digits(run[at + 1..].to_string()));
                }
                // "30-11-2026"
                _ => raw.push(Raw::Bad),
            }
            continue;
        }
        if c.is_alphabetic() {
            let start = i;
            while letter(i) || (matches!(chars.get(i), Some('\'' | '\u{2019}')) && letter(i + 1)) {
                i += 1;
            }
            let word: String = chars[start..i]
                .iter()
                .filter(|c| c.is_alphabetic())
                .collect();
            // "S/ 2.50", "S/. 2.50": soles.
            if word == "s" && chars.get(i) == Some(&'/') {
                i += 1;
                if chars.get(i) == Some(&'.') {
                    i += 1;
                }
                continue;
            }
            raw.push(Raw::Word(word));
            continue;
        }
        match c {
            '/' => raw.push(Raw::Slash),
            '+' | '*' | '÷' => raw.push(Raw::Op),
            '=' => raw.push(Raw::Equals),
            '%' => raw.push(Raw::Percent),
            // A hyphen inside a word joins it: "twenty-one".
            '-' if i > 0 && letter(i - 1) && letter(i + 1) => {}
            '-' => {
                let tight = digit(i + 1) || (chars.get(i + 1) == Some(&'.') && digit(i + 2));
                raw.push(Raw::Dash { tight });
            }
            // "10 : 3" divides; "o sea un cuarto: puse..." pauses.
            ':' => {
                let next = chars[i + 1..].iter().find(|c| !c.is_whitespace());
                let divides = matches!(raw.last(), Some(Raw::Digits(_)))
                    && next.is_some_and(|c| c.is_ascii_digit());
                raw.push(if divides {
                    Raw::Op
                } else {
                    Raw::Pause { end: false }
                });
            }
            ',' | ';' => raw.push(Raw::Pause { end: false }),
            '.' | '?' | '!' | '\n' => raw.push(Raw::Pause { end: true }),
            _ => {}
        }
        i += 1;
    }
    raw
}

/// What a run of digits and marks means. None when it is not a number.
fn digits_number(run: &str, notation: Notation) -> Option<(String, Option<String>)> {
    let Some((top, bottom)) = run.split_once('/') else {
        return number::plain(run, notation);
    };
    // "5/-4": a minus below the bar goes in front.
    let (negative, bottom) = number::sign(bottom);
    number::parts(&format!("{top}/{bottom}"))?;
    let sign = if negative { "-" } else { "" };
    Some((format!("{sign}{top}/{bottom}"), None))
}

/// "10 000", "1 234,5": thousands apart, as school books in Peru write them.
/// The first group has one to three digits and every other exactly three.
fn spaced_groups(raw: &[Raw], at: usize) -> Option<(String, usize)> {
    let Some(Raw::Digits(first)) = raw.get(at) else {
        return None;
    };
    if !number::is_digits(first) || first.len() > 3 || first.starts_with('0') {
        return None;
    }
    let mut text = first.clone();
    let mut next = at + 1;
    while let Some(Raw::Digits(group)) = raw.get(next) {
        if group.len() == 3 && number::is_digits(group) {
            text.push_str(group);
            next += 1;
            continue;
        }
        // The last group carries the decimals.
        if let Some((head, decimals)) = group.split_once([',', '.']) {
            if head.len() == 3 && number::is_digits(head) && number::is_digits(decimals) {
                text = format!("{text}{head}.{decimals}");
                next += 1;
            }
        }
        break;
    }
    (next > at + 1).then_some((text, next))
}

fn negated(tok: Tok) -> Tok {
    fn flip(text: String) -> String {
        match text.strip_prefix('-') {
            Some(rest) => rest.to_string(),
            None => format!("-{text}"),
        }
    }
    match tok {
        Tok::Num { text, other } => Tok::Num {
            text: flip(text),
            other: other.map(flip),
        },
        tok => tok,
    }
}

/// "32 negativo" is -32, and so is "menos 32 negativo".
fn below_zero(tok: Tok) -> Tok {
    match &tok {
        Tok::Num { text, .. } if !text.starts_with('-') => negated(tok),
        _ => tok,
    }
}

fn is_num(tok: &Tok) -> bool {
    matches!(tok, Tok::Num { .. })
}

struct Reader<'a> {
    raw: &'a [Raw],
    notation: Notation,
    languages: [Language; 2],
}

impl Reader<'_> {
    fn word(&self, at: usize) -> Option<&str> {
        match self.raw.get(at) {
            Some(Raw::Word(word)) => Some(word.as_str()),
            _ => None,
        }
    }

    /// The value of cardinal words, in either language: "treinta y uno" is 31.
    fn cardinal(&self, words: &[&str]) -> Option<String> {
        // "unos" is some, not one; "a" and "an" are articles; and "o" is "or"
        // in Spanish, which `text2num` reads as the zero of "five o five".
        let not_a_number = |word: &&str| {
            word.is_empty() || matches!(*word, "unos" | "unas" | "a" | "an" | "o" | "oh")
        };
        if words.is_empty() || words.iter().any(not_a_number) {
            return None;
        }
        let read = |text: &str| {
            self.languages.iter().find_map(|language| {
                text2digits(text, language)
                    .ok()
                    .filter(|digits| number::is_digits(digits))
            })
        };
        // The accents come off before words reach here, and `text2num` reads
        // these two only with theirs: without it, it takes the last "s" for a
        // plural. "Veintiún" is how twenty-one is said before "mil".
        let spelled: Vec<&str> = words
            .iter()
            .flat_map(|word| match *word {
                "veintidos" => vec!["veintidós"],
                "veintitres" => vec!["veintitrés"],
                "veintiun" => vec!["veintiuno"],
                // "veintemil", "dosmil": the thousands written as one word.
                word => match word.strip_suffix("mil") {
                    Some(count) if !count.is_empty() && read(count).is_some() => vec![count, "mil"],
                    _ => vec![word],
                },
            })
            .collect();
        read(&spelled.join(" ")).or_else(|| match words {
            // "cincos", "doces": a number said in the plural.
            [word] if word.len() > 3 => word.strip_suffix('s').and_then(|singular| read(singular)),
            _ => None,
        })
    }

    /// How many parts a fraction word names: "cuartos" 4, "doceavos" 12.
    fn denominator(&self, word: &str) -> Option<String> {
        let singular = word.strip_suffix('s').unwrap_or(word);
        let known = match singular {
            "medio" | "media" | "mitad" | "mitade" | "half" | "halve" => 2,
            "tercio" | "tercera" | "third" => 3,
            "cuarto" | "cuarta" | "quarter" | "fourth" => 4,
            "quinto" | "quinta" | "fifth" => 5,
            "sexto" | "sexta" | "sixth" => 6,
            "septimo" | "septima" | "setimo" | "seventh" => 7,
            "octavo" | "octava" | "eighth" => 8,
            "noveno" | "novena" | "ninth" => 9,
            "decimo" | "decima" | "tenth" => 10,
            "eleventh" => 11,
            "twelfth" => 12,
            "centesimo" | "centesima" | "hundredth" => 100,
            "milesimo" | "milesima" | "thousandth" => 1000,
            _ => 0,
        };
        if known != 0 {
            return Some(known.to_string());
        }
        // "onceavos", "veinteavos", "veintavos", "treintavos": a number above ten with "avo".
        let stem = singular
            .strip_suffix("avo")
            .filter(|stem| !stem.is_empty())?;
        ["", "e", "a"]
            .iter()
            .find_map(|ending| {
                let base = format!("{stem}{ending}");
                self.cardinal(&[base.as_str()])
            })
            .filter(|parts| parts.parse::<u64>().is_ok_and(|parts| parts > 10))
    }

    /// The longest run of cardinal words at `at`, as digits, and where it ends.
    fn cardinal_at(&self, at: usize) -> Option<(String, usize)> {
        let mut words: Vec<&str> = Vec::new();
        while words.len() < MAX_WORDS {
            match self.word(at + words.len()) {
                Some(word) if self.denominator(word).is_none() => words.push(word),
                _ => break,
            }
        }
        (1..=words.len()).rev().find_map(|length| {
            if matches!(words[length - 1], "y" | "and") {
                return None;
            }
            self.cardinal(&words[..length])
                .map(|digits| (digits, at + length))
        })
    }

    /// A whole number at `at`, in digits or in words.
    fn whole_at(&self, at: usize) -> Option<(String, usize)> {
        let Some(Raw::Digits(digits)) = self.raw.get(at) else {
            return self.cardinal_at(at);
        };
        match spaced_groups(self.raw, at) {
            Some((text, next)) if number::is_digits(&text) => Some((text, next)),
            _ => number::is_digits(digits).then(|| (digits.clone(), at + 1)),
        }
    }

    /// What is said after "coma": "cinco", "cero cinco", "veinticinco".
    fn decimals_at(&self, at: usize) -> Option<(String, usize)> {
        if let Some(Raw::Digits(digits)) = self.raw.get(at) {
            return number::is_digits(digits).then(|| (digits.clone(), at + 1));
        }
        let (mut decimals, mut next) = self.cardinal_at(at)?;
        // Said digit by digit: "cero cero cinco".
        while next == at + decimals.len() {
            let Some(digit) = self.word(next).and_then(|word| self.cardinal(&[word])) else {
                break;
            };
            if digit.len() != 1 {
                break;
            }
            decimals.push_str(&digit);
            next += 1;
        }
        Some((decimals, next))
    }

    /// The fraction of a mixed number at `at`: "3/4", "un cuarto", "medio".
    /// In words it needs something that joins it to the whole: "y", "enteros".
    fn part_at(&self, at: usize, joined: bool) -> Option<(String, usize)> {
        if let Some(Raw::Digits(run)) = self.raw.get(at) {
            if run.contains('/') {
                let (text, _) = digits_number(run, self.notation)?;
                return (!text.starts_with('-')).then_some((text, at + 1));
            }
        }
        if !joined {
            return None;
        }
        // "one and a half", "dos y un cuarto"
        if matches!(self.word(at), Some("a" | "an" | "un" | "una")) {
            if let Some(bottom) = self.word(at + 1).and_then(|word| self.denominator(word)) {
                return Some((format!("1/{bottom}"), at + 2));
            }
        }
        // "uno y medio"
        if matches!(self.word(at), Some("medio" | "media" | "half")) {
            return Some(("1/2".to_string(), at + 1));
        }
        let (top, next) = self.whole_at(at)?;
        let bottom = self.denominator(self.word(next)?)?;
        Some((format!("{top}/{bottom}"), next + 1))
    }

    /// A percent sign, "por ciento" or "percent" after a number that can take one.
    fn percent_after(&self, text: String, other: Option<String>, at: usize) -> (Tok, usize) {
        let fraction = text.contains('/') || text.contains(' ');
        let length = match (self.raw.get(at), self.word(at), self.word(at + 1)) {
            _ if fraction => 0,
            (Some(Raw::Percent), ..) => 1,
            (_, Some("por"), Some("ciento")) => 2,
            (_, Some("percent"), _) => 1,
            _ => 0,
        };
        if length == 0 {
            return (Tok::Num { text, other }, at);
        }
        let other = other.map(|other| format!("{other}%"));
        (
            Tok::Num {
                text: format!("{text}%"),
                other,
            },
            at + length,
        )
    }

    /// A whole amount followed by its units. Keep "soles con céntimos"
    /// together; a mismatched pair of units must not leave one count to grade.
    fn money_at(&self, whole: &str, at: usize) -> Option<(Tok, usize)> {
        let unit = self.word(at)?;
        let soles = matches!(unit, "sol" | "soles");
        let joined = matches!(self.word(at + 1), Some("con" | "y"));
        if !soles && !joined {
            return None;
        }
        let start = at + 1 + usize::from(joined);
        let Some((cents, next)) = self.whole_at(start) else {
            // A turn cut off at "dos soles con" has not given the cents yet.
            return (soles
                && joined
                && matches!(self.raw.get(start), None | Some(Raw::Pause { .. })))
            .then_some((Tok::Bad, start));
        };
        let named = matches!(self.word(next), Some("centimo" | "centimos"));
        if !soles {
            return named.then_some((Tok::Bad, next + 1));
        }
        // "Dos soles cincuenta" stands on its own. A different following
        // unit is not a minor unit of the sol.
        if !named && !matches!(self.raw.get(next), None | Some(Raw::Pause { .. })) {
            return joined.then_some((Tok::Bad, next));
        }
        let token = match cents.parse::<u8>() {
            Ok(cents @ 0..=99) => Tok::Num {
                text: format!("{whole}.{cents:02}"),
                other: None,
            },
            _ => Tok::Bad,
        };
        Some((token, next + usize::from(named)))
    }

    /// What a whole number becomes with what follows it: a fraction, a
    /// decimal, a mixed number, a percentage, or itself.
    fn after_whole(&self, whole: String, at: usize) -> (Tok, usize) {
        let over = |bottom: &str, next: usize| match number::parts(&format!("{whole}/{bottom}")) {
            Some(_) => (
                Tok::Num {
                    text: format!("{whole}/{bottom}"),
                    other: None,
                },
                next,
            ),
            None => (Tok::Bad, next),
        };
        let word = self.word(at);
        if let Some(amount) = self.money_at(&whole, at) {
            return amount;
        }
        // "tres cuartos", "3 cuartos"
        if let Some(bottom) = word.and_then(|word| self.denominator(word)) {
            return over(&bottom, at + 1);
        }
        match word {
            // "veinte avos": a denominator with nothing above it.
            Some("avo" | "avos") => return (Tok::Bad, at + 1),
            Some("sobre" | "over") => {
                if let Some((bottom, next)) = self.whole_at(at + 1) {
                    return over(&bottom, next);
                }
            }
            // "tres partes de cuatro"
            Some("parte" | "partes") if self.word(at + 1) == Some("de") => {
                if let Some((bottom, next)) = self.whole_at(at + 2) {
                    return over(&bottom, next);
                }
            }
            Some("coma" | "punto" | "point") => {
                if let Some((decimals, next)) = self.decimals_at(at + 1) {
                    return self.percent_after(format!("{whole}.{decimals}"), None, next);
                }
            }
            _ => {}
        }
        // "2, coma 5": the recognizer sometimes writes a pause before "coma".
        let paused = matches!(self.raw.get(at), Some(Raw::Pause { end: false }));
        if paused && matches!(self.word(at + 1), Some("coma" | "punto" | "point")) {
            if let Some((decimals, next)) = self.decimals_at(at + 2) {
                return self.percent_after(format!("{whole}.{decimals}"), None, next);
            }
        }
        // "dos enteros y un cuarto", "2 y 1/3", "uno y medio", "1 1/2"
        let entire = usize::from(matches!(
            word,
            Some("entero" | "enteros" | "whole" | "wholes")
        ));
        // "tres enteros, un medio": after "enteros" a pause does not end the number.
        let pause = entire == 1 && matches!(self.raw.get(at + 1), Some(Raw::Pause { end: false }));
        let after = at + entire + usize::from(pause);
        let and = usize::from(matches!(self.word(after), Some("y" | "con" | "and")));
        if let Some((part, next)) = self.part_at(after + and, entire + and > 0) {
            return (
                Tok::Num {
                    text: format!("{whole} {part}"),
                    other: None,
                },
                next,
            );
        }
        if entire + and == 0 && self.half_after_unit(at) {
            return (
                Tok::Num {
                    text: format!("{whole} 1/2"),
                    other: None,
                },
                at + 3,
            );
        }
        // "un entero" is one.
        self.percent_after(whole, None, at + entire)
    }

    /// "kilos y medio", "hora y media" at `at`: a unit, then the half of the
    /// number before it.
    fn half_after_unit(&self, at: usize) -> bool {
        self.unit_at(at)
            && self.word(at + 1) == Some("y")
            && matches!(self.word(at + 2), Some("medio" | "media"))
    }

    /// A word that may be what the number before it counts.
    fn unit_at(&self, at: usize) -> bool {
        self.word(at).is_some_and(|unit| {
            !MARKERS.contains(&unit)
                && self.denominator(unit).is_none()
                && self.cardinal(&[unit]).is_none()
        })
    }

    /// Whether what stands before the number at `at` makes it another one, or
    /// none in particular: "casi 32", "más de 32", "al menos 32". "Unos tres
    /// cuartos" is how a fraction is said, and "unos 32" is not a `whole` 32.
    fn nearly(&self, at: usize, whole: bool) -> bool {
        let before = |back: usize| at.checked_sub(back).and_then(|at| self.word(at));
        // "Al menos 32", "más o menos 32": here it is no sign.
        let signed = matches!(self.word(at), Some("menos" | "minus"));
        match (before(2), before(1)) {
            (_, Some("al")) | (Some("mas"), Some("o")) => signed,
            (Some("what" | "how"), Some("about")) => false,
            (
                _,
                Some(
                    "casi" | "aproximadamente" | "almost" | "nearly" | "about" | "around" | "under"
                    | "roughly" | "approximately",
                ),
            ) => true,
            (_, Some("unos" | "unas")) => whole,
            (Some("mas" | "menos" | "cerca" | "alrededor"), Some("de"))
            | (Some("more" | "less" | "fewer"), Some("than"))
            | (Some("close"), Some("to")) => true,
            // "Casi son 32", "casi un 32".
            (Some("casi" | "almost" | "nearly"), Some(word)) => {
                MARKERS.contains(&word) || FILLERS.contains(&word)
            }
            _ => false,
        }
    }

    /// Whether what follows the number that ends at `at` does: "32 y algo",
    /// "32 latas y pico", "32 or so", "32 más o menos".
    fn and_some(&self, at: usize) -> bool {
        let tail = |from: usize| {
            let parts = |at: &usize| {
                matches!(
                    self.raw.get(*at),
                    Some(Raw::Pause { .. } | Raw::Dash { .. })
                )
            };
            let start = from + (from..self.raw.len()).take_while(parts).count();
            let words: Vec<&str> = (start..start + 3).map_while(|at| self.word(at)).collect();
            let length = match words[..] {
                ["y", "un", few]
                    if ["poc", "poq", "pel"]
                        .iter()
                        .any(|few_of| few.starts_with(few_of)) =>
                {
                    3
                }
                ["and", "a", "bit" | "little"] | ["mas", "o", "menos"] | ["more", "or", "less"] => {
                    3
                }
                ["y", "algo" | "pico" | "piquito" | "tanto" | "tantos" | "tanta" | "tantas", ..]
                | ["and", "some" | "something", ..]
                | ["o", "asi" | "mas" | "menos", ..]
                | ["or", "so" | "more" | "less", ..] => 2,
                ["something" | "ish", ..] => 1,
                _ => return false,
            };
            // After a pause it may open a sentence: "32. Y algo no entiendo".
            start == from
                || matches!(self.raw.get(start + length), None | Some(Raw::Pause { .. }))
                || matches!(self.word(start + length), Some("mas" | "more"))
        };
        tail(at) || (self.unit_at(at) && tail(at + 1))
    }

    /// Whether another amount goes with the number that ends at `at`: "32 mil",
    /// "32 con 5", "32, y medio", "32 y 4 más". What was left over does not:
    /// "32 y 1 sobra".
    fn and_another(&self, at: usize) -> bool {
        if matches!(
            self.word(at),
            Some("mil" | "millon" | "millones" | "hundred" | "thousand" | "million")
        ) {
            return true;
        }
        let paused = matches!(self.raw.get(at), Some(Raw::Pause { end: false }));
        let joined = at + usize::from(paused);
        if !matches!(self.word(joined), Some("y" | "con" | "and" | "with")) {
            return false;
        }
        let Some((Tok::Num { .. }, next)) = self.number_at(joined + 1) else {
            return false;
        };
        matches!(self.raw.get(next), None | Some(Raw::Pause { .. }))
            || matches!(self.word(next), Some("mas" | "more"))
    }

    /// A number said in words at `at`.
    fn spoken_at(&self, at: usize) -> Option<(Tok, usize)> {
        let word = self.word(at)?;
        let num = |text: &str, next: usize| {
            Some((
                Tok::Num {
                    text: text.to_string(),
                    other: None,
                },
                next,
            ))
        };
        // "la mitad", "medio", "half"
        if matches!(word, "mitad" | "medio" | "media" | "half") {
            return num("1/2", at + 1);
        }
        if matches!(word, "un" | "una" | "a" | "an") {
            let one = matches!(word, "un" | "una");
            // "un millón doscientos cincuenta mil": "un" starts the number.
            if one {
                if let Some((whole, next)) = self.cardinal_at(at).filter(|run| run.1 > at + 1) {
                    return Some(self.after_whole(whole, next));
                }
            }
            return match self.raw.get(at + 1) {
                Some(Raw::Word(next)) => {
                    if one {
                        if let Some(amount) = self.money_at("1", at + 1) {
                            return Some(amount);
                        }
                    }
                    // "un cuarto", "a half", "an eighth"
                    if let Some(bottom) = self.denominator(next) {
                        return num(&format!("1/{bottom}"), at + 2);
                    }
                    // "un entero", "una y media". Before any other word it is
                    // an article: "una pista", "un momento", "un tres".
                    if one && matches!(next.as_str(), "entero" | "y" | "sol") {
                        return Some(self.after_whole("1".to_string(), at + 1));
                    }
                    // "una hora y media", "un kilo y medio"
                    if one && self.half_after_unit(at + 1) {
                        return num("1 1/2", at + 4);
                    }
                    None
                }
                // "es un 5": an article before the number.
                Some(Raw::Digits(_) | Raw::Dash { .. } | Raw::Slash) => None,
                // The last thing said, or before a pause: one.
                _ if one => num("1", at + 1),
                _ => None,
            };
        }
        let (whole, next) = self.cardinal_at(at)?;
        Some(self.after_whole(whole, next))
    }

    /// The number that starts at `at`, in digits or in words.
    fn number_at(&self, at: usize) -> Option<(Tok, usize)> {
        let Some(Raw::Digits(run)) = self.raw.get(at) else {
            return self.spoken_at(at);
        };
        if let Some((text, next)) = spaced_groups(self.raw, at) {
            let whole = number::is_digits(&text);
            return Some(if whole {
                self.after_whole(text, next)
            } else {
                self.percent_after(text, None, next)
            });
        }
        let Some((text, other)) = digits_number(run, self.notation) else {
            return Some((Tok::Bad, at + 1));
        };
        if other.is_some() || !number::is_digits(&text) {
            return Some(self.percent_after(text, other, at + 1));
        }
        // "3 / 4"
        if let (Some(Raw::Slash), Some(Raw::Digits(bottom))) =
            (self.raw.get(at + 1), self.raw.get(at + 2))
        {
            return Some(
                match digits_number(&format!("{text}/{bottom}"), self.notation) {
                    Some((text, _)) => (Tok::Num { text, other: None }, at + 3),
                    None => (Tok::Bad, at + 3),
                },
            );
        }
        Some(self.after_whole(text, at + 1))
    }

    /// The token a word at `at` stands for, and where the next one starts.
    fn word_at(&self, at: usize, after_number: bool) -> (Option<Tok>, usize) {
        let Some(word) = self.word(at) else {
            return (None, at + 1);
        };
        let next = self.word(at + 1);
        match (word, next) {
            ("o", Some("sea")) | ("es", Some("decir")) | ("that", Some("is")) => {
                return (Some(Tok::Restate), at + 2)
            }
            ("ya", Some("que")) => return (Some(Tok::Reason), at + 2),
            // A percent with no number before it.
            ("por", Some("ciento")) => return (None, at + 2),
            _ => {}
        }
        // Between two numbers these words are signs: "7 por 36", "ocho menos tres".
        if after_number {
            let length = match (word, next) {
                ("dividido" | "divided", Some("entre" | "por" | "by")) => 2,
                (
                    "mas" | "plus" | "menos" | "minus" | "por" | "times" | "entre" | "dividido"
                    | "x" | "de" | "of",
                    _,
                ) => 1,
                _ => 0,
            };
            if length > 0 && matches!(self.number_at(at + length), Some((Tok::Num { .. }, _))) {
                return (Some(Tok::Op), at + length);
            }
        }
        // "menos tres", "negative three"
        if matches!(word, "menos" | "minus" | "negativo" | "negative") {
            if let Some((tok, next)) = self.number_at(at + 1) {
                return (Some(negated(tok)), next);
            }
        }
        if let Some((tok, next)) = self.spoken_at(at) {
            return (Some(tok), next);
        }
        let tok = match word {
            "o" | "u" | "or" => Tok::Or,
            "no" => Tok::No,
            "digo" | "perdon" | "sorry" => Tok::Rather,
            "porque" | "because" => Tok::Reason,
            word if MARKERS.contains(&word) => Tok::Marker,
            word => Tok::Word(word.to_string()),
        };
        (Some(tok), at + 1)
    }

    fn tokens(&self) -> Vec<Tok> {
        let mut toks: Vec<Tok> = Vec::new();
        let mut at = 0;
        while at < self.raw.len() {
            let last = toks.iter().rev().find(|tok| **tok != Tok::Loose);
            let after_number = last.is_some_and(is_num);
            let (tok, next) = match &self.raw[at] {
                Raw::Bad => (Some(Tok::Bad), at + 1),
                Raw::Digits(_) => match self.number_at(at) {
                    Some((tok, next)) => (Some(tok), next),
                    None => (None, at + 1),
                },
                // "-3" is a negative number unless it follows one: "5 -3" subtracts.
                Raw::Dash { tight: true } if !after_number => match self.number_at(at + 1) {
                    Some((tok, next)) if matches!(self.raw.get(at + 1), Some(Raw::Digits(_))) => {
                        (Some(negated(tok)), next)
                    }
                    _ => (None, at + 1),
                },
                // A dash after anything else is a dash.
                Raw::Dash { .. } => (after_number.then_some(Tok::Op), at + 1),
                // "+5": a sign with no number before it starts no calculation.
                Raw::Op => (after_number.then_some(Tok::Op), at + 1),
                Raw::Equals => (Some(Tok::Marker), at + 1),
                Raw::Slash | Raw::Percent => (None, at + 1),
                Raw::Pause { end } => (Some(Tok::Pause { end: *end }), at + 1),
                Raw::Word(_) => self.word_at(at, after_number),
            };
            let called = matches!(self.word(next), Some("negativo" | "negativa" | "negative"));
            let (tok, next) = match tok {
                Some(tok) if is_num(&tok) && called => (Some(below_zero(tok)), next + 1),
                tok => (tok, next),
            };
            let loose = match &tok {
                Some(Tok::Num { text, .. }) => {
                    self.nearly(at, number::is_digits(text))
                        || self.and_some(next)
                        || self.and_another(next)
                }
                _ => false,
            };
            toks.extend(tok);
            if loose {
                toks.push(Tok::Loose);
            }
            at = next.max(at + 1);
        }
        toks
    }
}

enum Picked {
    Number(String, Option<String>),
    /// No number that could be an answer: the turn may be asking for help.
    NoNumber,
    Nothing,
}

/// The number given for an answer among everything said. A `strict` reading
/// takes it only when it is the one number said and the turn says it is the
/// result: a marker points at it, or nothing but small words comes before it.
fn pick(toks: &[Tok], strict: bool) -> Picked {
    // What follows "porque" explains; it is not the answer.
    let mut kept: Vec<Tok> = Vec::new();
    // Where in `kept` are the numbers that are not quite the ones said.
    let mut loose: Vec<usize> = Vec::new();
    let mut explaining = false;
    for tok in toks {
        match tok {
            Tok::Reason => explaining = true,
            Tok::Pause { end: true } => {
                explaining = false;
                kept.push(tok.clone());
            }
            _ if explaining => {}
            Tok::Loose => loose.push(kept.len().saturating_sub(1)),
            _ => kept.push(tok.clone()),
        }
    }
    if !kept.iter().any(is_num) {
        // "Me salió 31/0" is not a request for help.
        return if kept.contains(&Tok::Bad) {
            Picked::Nothing
        } else {
            Picked::NoNumber
        };
    }

    // A claim denied: "no creo que me quedan seis", "no me salió 1/4", "I don't think it is 5".
    for (at, tok) in kept.iter().enumerate() {
        let next = kept.get(at + 1);
        let denied = match tok {
            Tok::No => match next {
                Some(Tok::Marker) => true,
                Some(Tok::Word(word)) => {
                    PRONOUNS.contains(&word.as_str())
                        && matches!(kept.get(at + 2), Some(Tok::Marker))
                }
                _ => false,
            },
            Tok::Word(word) if word == "dont" || word == "didnt" => {
                matches!(next, Some(Tok::Word(next)) if next == "think")
            }
            Tok::Word(word) if word == "not" => at > 0 && kept[at - 1] == Tok::Marker,
            _ => false,
        };
        if denied {
            return Picked::Nothing;
        }
    }

    // What was taken back: "seis… no, cinco" is five.
    let number_after = |at: usize| kept[at + 1..].iter().any(is_num);
    let takes_back = |at: usize| match kept[at] {
        Tok::No => matches!(kept.get(at + 1), Some(Tok::Pause { .. })) && number_after(at),
        Tok::Rather => number_after(at),
        _ => false,
    };
    let start = (0..kept.len())
        .rev()
        .find(|&at| takes_back(at))
        .map_or(0, |at| at + 1);
    let span = &kept[start..];

    // "seis, no cinco": six, not five? or six, no, five?
    let unsure = (0..span.len()).any(|at| {
        span[at] == Tok::No && span.get(at + 1).is_some_and(is_num) && span[..at].iter().any(is_num)
    });
    if unsure || span.contains(&Tok::Bad) {
        return Picked::Nothing;
    }

    let operand =
        |at: usize| (at > 0 && span[at - 1] == Tok::Op) || span.get(at + 1) == Some(&Tok::Op);
    // The number a marker points at: right after it, past small words.
    let pointed = |from: usize| -> Option<usize> {
        let mut at = from;
        loop {
            match span.get(at)? {
                Tok::Num { .. } => return Some(at),
                Tok::Marker | Tok::Restate | Tok::Pause { end: false } => at += 1,
                Tok::Word(word) if FILLERS.contains(&word.as_str()) => at += 1,
                _ => return None,
            }
        }
    };

    // Two answers: "me salió 56 o 31", "es 3. ¿O es 4?".
    let either = (0..span.len()).any(|at| {
        span[at] == Tok::Or && pointed(at + 1).is_some() && span[..at].iter().any(is_num)
    });
    if either {
        return Picked::Nothing;
    }

    let chosen = |at: usize| match &span[at] {
        _ if loose.contains(&(start + at)) => Picked::Nothing,
        Tok::Num { text, other } => Picked::Number(text.clone(), other.clone()),
        _ => Picked::Nothing,
    };
    let value = |at: usize| match &span[at] {
        Tok::Num { text, .. } => number::value(text),
        _ => None,
    };

    if strict {
        // "Me salen 165 libros", "creo que es 165", "165": the result. "Tengo
        // 8 años", "está en la página 34": a number said of something else.
        let numbers: Vec<usize> = (0..span.len()).filter(|&at| is_num(&span[at])).collect();
        let only = match numbers[..] {
            [only] => only,
            _ => return Picked::Nothing,
        };
        let claimed = (0..only).any(|at| {
            matches!(span[at], Tok::Marker | Tok::Restate) && pointed(at + 1) == Some(only)
        });
        let first = span[..only].iter().all(|tok| match tok {
            Tok::Pause { .. } => true,
            Tok::Word(word) => FILLERS.contains(&word.as_str()),
            _ => false,
        });
        return if claimed || first {
            chosen(only)
        } else {
            Picked::Nothing
        };
    }

    // The numbers that markers point at, in order, and whether one restates.
    let mut claims: Vec<(usize, bool)> = Vec::new();
    for (at, tok) in span.iter().enumerate() {
        let restates = *tok == Tok::Restate;
        if !restates && *tok != Tok::Marker {
            continue;
        }
        let Some(found) = pointed(at + 1) else {
            continue;
        };
        // "entonces es 1692": two markers, one answer.
        if claims.last().is_some_and(|last| last.0 == found) {
            if let Some(last) = claims.last_mut() {
                last.1 |= restates;
            }
        } else {
            claims.push((found, restates));
        }
    }
    if let Some(&(last, restates)) = claims.last() {
        // "I got 2 + 3" is a calculation, not its result.
        if operand(last) {
            return Picked::Nothing;
        }
        if restates {
            // "4/16, o sea un cuarto" says one answer twice; "o sea un tercio" says two.
            let before = claims.iter().rev().nth(1).map(|claim| claim.0).or_else(|| {
                (0..last)
                    .rev()
                    .find(|&at| is_num(&span[at]) && !operand(at))
            });
            if before.is_some_and(|before| value(before) != value(last)) {
                return Picked::Nothing;
            }
        }
        return chosen(last);
    }

    // No marker: one number is the answer, and several are not.
    let said: Vec<usize> = (0..span.len())
        .filter(|&at| is_num(&span[at]) && !operand(at))
        .collect();
    match said[..] {
        [only] => chosen(only),
        [] => Picked::NoNumber,
        _ => Picked::Nothing,
    }
}

/// Reads what a student said. `notation` tells what a comma and a point mean
/// when that is known: see `Notation`.
pub fn hear(said: &str, notation: Notation) -> Heard {
    if said.len() > MAX_SAID {
        return Heard::Nothing;
    }
    let raw = scan(said);
    let reader = Reader {
        raw: &raw,
        notation,
        languages: [Language::spanish(), Language::english()],
    };
    match pick(&reader.tokens(), false) {
        Picked::Number(text, other) => Heard::Number { text, other },
        Picked::Nothing => Heard::Nothing,
        Picked::NoNumber => {
            let said: Vec<Said> = raw
                .iter()
                .filter_map(|piece| match piece {
                    Raw::Word(word) => Some(Said::Word(word.as_str())),
                    Raw::Pause { .. } => Some(Said::Mark),
                    _ => None,
                })
                .collect();
            if help::asks(&said) {
                Heard::DontKnow
            } else {
                Heard::Nothing
            }
        }
    }
}

/// The whole number that the first of `words` say, and how many of them say
/// it: "cuarenta y seis más doce" starts with 46, in three words. The words
/// come in small letters and without accents.
///
/// For a text where a number is one thing among others, so stricter than
/// `hear`, which knows it is reading an answer. The number is below a million
/// and said the usual way, as `say` says it: "cien y veinte" and "siete y
/// ocho" are two numbers each. It never ends right before another number word:
/// in "mil dos mil", where one number ends and the next starts is a guess.
pub fn whole_number(words: &[&str]) -> Option<(u64, usize)> {
    let reader = Reader {
        raw: &[],
        notation: Notation::UNKNOWN,
        languages: [Language::spanish(), Language::english()],
    };
    let mut words: Vec<&str> = words.iter().take(MAX_WORDS).copied().collect();
    if matches!(words[..], ["a", "hundred" | "thousand", ..]) {
        words[0] = "one";
    }
    let joins = |word: &str| matches!(word, "y" | "and");
    let run = words
        .iter()
        .take_while(|word| joins(word) || reader.cardinal(&[**word]).is_some())
        .count();
    let words = &words[..run];
    (1..=run).rev().find_map(|length| {
        if words.get(length).is_some_and(|next| !joins(next)) {
            return None;
        }
        let number: u64 = reader.cardinal(&words[..length])?.parse().ok()?;
        is_usual(&words[..length], number).then_some((number, length))
    })
}

/// Whether `words` are how `number` is said, in Spanish or in English.
fn is_usual(words: &[&str], number: u64) -> bool {
    if number >= 1_000_000 {
        return false;
    }
    // "treinta y un", "doscientas": both agree with what is counted.
    let alone = |word: &str| match word {
        "un" | "una" => "uno".to_string(),
        "veintiun" | "veintiuna" => "veintiuno".to_string(),
        word => match word.strip_suffix("ientas") {
            Some(hundreds) => format!("{hundreds}ientos"),
            None => word.to_string(),
        },
    };
    let spanish: String = normal(&say::spanish(number)).into_iter().collect();
    if words
        .iter()
        .map(|word| alone(word))
        .eq(spanish.split(' ').map(alone))
    {
        return true;
    }
    // "one hundred and five", "two thousand and forty-six": "and" goes after a
    // hundred or a thousand and before tens and ones. "One thousand and two
    // hundred" are two numbers.
    let is_and = |at: usize| {
        at > 0
            && words[at] == "and"
            && matches!(words[at - 1], "hundred" | "thousand")
            && words.get(at + 2) != Some(&"hundred")
    };
    let said = (0..words.len())
        .filter(|&at| !is_and(at))
        .map(|at| words[at]);
    say::english(number).split([' ', '-']).eq(said)
}

/// Reads the result a student gives for a problem of their own, which nobody
/// asked them a number for: the one number they say, when a marker points at
/// it ("me salen 165 libros", "creo que es 165") or nothing but small words
/// comes before it ("165", "pues 165 libros"). Where `hear` takes any number
/// as the answer it waits for, this one leaves a number said of something
/// else ("tengo 8 años", "está en la página 34") and a turn with more than
/// one. Never `DontKnow`.
pub fn hear_result(said: &str, notation: Notation) -> Heard {
    if said.len() > MAX_SAID {
        return Heard::Nothing;
    }
    let raw = scan(said);
    let reader = Reader {
        raw: &raw,
        notation,
        languages: [Language::spanish(), Language::english()],
    };
    match pick(&reader.tokens(), true) {
        Picked::Number(text, other) => Heard::Number { text, other },
        Picked::Nothing | Picked::NoNumber => Heard::Nothing,
    }
}

/// Every number in what a student says that could be their result, in the
/// order said and each value once, for a caller that asks which one is meant
/// when `hear_result` does not tell. One with two readings gives both. Left
/// out are the parts of a calculation ("5 más 7") and a number that is not
/// quite the one said ("casi 32").
pub fn results(said: &str, notation: Notation) -> Vec<String> {
    if said.len() > MAX_SAID {
        return Vec::new();
    }
    let raw = scan(said);
    let reader = Reader {
        raw: &raw,
        notation,
        languages: [Language::spanish(), Language::english()],
    };
    let toks = reader.tokens();
    let mut found: Vec<String> = Vec::new();
    for (at, tok) in toks.iter().enumerate() {
        let Tok::Num { text, other } = tok else {
            continue;
        };
        if (at > 0 && toks[at - 1] == Tok::Op)
            || matches!(toks.get(at + 1), Some(Tok::Op | Tok::Loose))
        {
            continue;
        }
        for text in std::iter::once(text).chain(other) {
            if !found
                .iter()
                .any(|seen| number::value(seen) == number::value(text))
            {
                found.push(text.clone());
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spoken_soles_keep_the_whole_and_minor_units_together() {
        for (said, amount) in [
            ("dos soles con cincuenta céntimos", "2.50"),
            ("un sol con cinco céntimos", "1.05"),
            ("un sol con un céntimo", "1.01"),
            ("0 soles con 5 céntimos", "0.05"),
            ("dos soles sesenta", "2.60"),
        ] {
            assert_eq!(
                hear(said, Notation::SPANISH_SPEECH),
                Heard::Number {
                    text: amount.to_owned(),
                    other: None
                },
                "{said}"
            );
        }
        for said in [
            "dos bolitas con 60 céntimos",
            "son dos bolitas con 60 céntimos",
            "es una bolita con 60 céntimos",
            "la respuesta es 2 soles con cincuenta dólares",
            "dos soles con 100 céntimos",
            "dos soles con.",
            "dos soles cincuenta personas",
        ] {
            assert_eq!(
                hear(said, Notation::SPANISH_SPEECH),
                Heard::Nothing,
                "{said}"
            );
        }
    }

    fn heard(said: &str) -> Option<String> {
        match hear(said, Notation::UNKNOWN) {
            Heard::Number { text, other: None } => Some(text),
            _ => None,
        }
    }

    #[test]
    fn digits_as_peru_writes_them() {
        for (said, text) in [
            ("0,5", "0.5"),
            ("2.50", "2.50"),
            ("0.125", "0.125"),
            ("10 000", "10000"),
            ("1 234,5", "1234.5"),
            ("1.234.567", "1234567"),
            ("1,234.56", "1234.56"),
            ("S/ 2.50", "2.50"),
            ("S/2.50", "2.50"),
            ("S/. 2.50", "2.50"),
            ("3 / 4", "3/4"),
            ("1 3/4", "1 3/4"),
            ("2 y 1/3", "2 1/3"),
            ("-3/4", "-3/4"),
            ("5/-4", "-5/4"),
            (".25", ".25"),
            ("50%", "50%"),
            ("12,5 %", "12.5%"),
            ("3.5kg", "3.5"),
            ("３１", "31"),
            ("½", "1/2"),
            ("1½", "1 1/2"),
            ("3 cuartos", "3/4"),
            ("6 y medio", "6 1/2"),
            ("+5", "5"),
            ("1'234'567", "1234567"),
            ("10\u{a0}000", "10000"),
            ("1\u{202f}500", "1500"),
        ] {
            assert_eq!(heard(said).as_deref(), Some(text), "{said}");
        }
    }

    #[test]
    fn a_mark_and_three_digits_have_two_readings_until_the_notation_is_known() {
        let both = |text: &str, other: &str| Heard::Number {
            text: text.into(),
            other: Some(other.into()),
        };
        let one = |text: &str| Heard::Number {
            text: text.into(),
            other: None,
        };
        assert_eq!(hear("1.250", Notation::UNKNOWN), both("1250", "1.250"));
        assert_eq!(hear("1,250", Notation::UNKNOWN), both("1250", "1.250"));
        assert_eq!(hear("1.250", Notation::DECIMAL_COMMA), one("1250"));
        assert_eq!(hear("1,250", Notation::DECIMAL_COMMA), one("1.250"));
        assert_eq!(hear("1.250", Notation::DECIMAL_POINT), one("1.250"));
        assert_eq!(hear("1,250", Notation::DECIMAL_POINT), one("1250"));
        assert_eq!(
            hear("menos 1.250", Notation::UNKNOWN),
            both("-1250", "-1.250")
        );
        // Speech in Spanish: a comma was said "coma"; a point may be "punto" or thousands.
        assert_eq!(hear("1,250", Notation::SPANISH_SPEECH), one("1.250"));
        assert_eq!(
            hear("12.500", Notation::SPANISH_SPEECH),
            both("12500", "12.500")
        );
        // Three zeros are thousands whenever the mark could group them.
        assert_eq!(hear("12.000", Notation::SPANISH_SPEECH), one("12000"));
        assert_eq!(hear("1,000", Notation::UNKNOWN), one("1000"));
        assert_eq!(hear("1,000", Notation::DECIMAL_COMMA), one("1.000"));
    }

    #[test]
    fn words_in_spanish_and_english() {
        for (said, text) in [
            ("treinta y uno", "31"),
            ("doscientos cuarenta y cinco", "245"),
            ("mil quinientos", "1500"),
            ("veintiún mil", "21000"),
            ("un millón", "1000000"),
            ("ciento veintemil quinientos", "120500"),
            ("dosmil", "2000"),
            ("un millón doscientos cincuenta mil", "1250000"),
            ("dos millones quinientos mil", "2500000"),
            ("tres enteros, un medio", "3 1/2"),
            ("menos 2, coma 5", "-2.5"),
            ("tres cuartas partes", "3/4"),
            ("veintidos", "22"),
            ("veintitres mil", "23000"),
            ("un", "1"),
            ("una", "1"),
            ("un entero", "1"),
            ("cincos", "5"),
            ("doces", "12"),
            ("once", "11"),
            ("tres cuartos", "3/4"),
            ("un medio", "1/2"),
            ("la mitad", "1/2"),
            ("medio", "1/2"),
            ("cinco doceavos", "5/12"),
            ("tres veinticuatroavos", "3/24"),
            ("tres décimos", "3/10"),
            ("cinco sobre doce", "5/12"),
            ("tres partes de cuatro", "3/4"),
            ("unos tres cuartos", "3/4"),
            ("dos enteros y un cuarto", "2 1/4"),
            ("un entero y dos tercios", "1 2/3"),
            ("una y media", "1 1/2"),
            ("dos y medio", "2 1/2"),
            ("dos kilos y medio", "2 1/2"),
            ("una hora y media", "1 1/2"),
            ("3 metros y medio", "3 1/2"),
            ("dos coma cinco", "2.5"),
            ("cero coma cero cinco", "0.05"),
            ("dos coma veinticinco", "2.25"),
            ("cincuenta por ciento", "50%"),
            ("menos tres", "-3"),
            ("menos tres cuartos", "-3/4"),
            ("twenty-one", "21"),
            ("three quarters", "3/4"),
            ("a half", "1/2"),
            ("an eighth", "1/8"),
            ("one and a half", "1 1/2"),
            ("seven over eight", "7/8"),
        ] {
            assert_eq!(heard(said).as_deref(), Some(text), "{said}");
        }
    }

    #[test]
    fn the_answer_among_everything_said() {
        for (said, text) in [
            ("la respuesta es 8", "8"),
            ("tres cuartos más un octavo es siete octavos", "7/8"),
            ("3/4 + 1/8 = 7/8", "7/8"),
            ("sumé 5 más 7 es 12, más 9 es 21", "21"),
            ("5 x 3 = 15 + 2 = 17", "17"),
            ("8 más 3 es 11, entonces 11/12", "11/12"),
            ("primero pensé cinco sextos pero me da siete octavos", "7/8"),
            ("le resté 3 y dividí entre 2, me dio 4", "4"),
            ("me sale un tres", "3"),
            ("es un 5", "5"),
            ("Is it 31?", "31"),
            ("Siete octavos, creo.", "7/8"),
            ("son 15 pelotas", "15"),
            ("No sé, ¿un medio?", "1/2"),
            ("Me salió 31. ¿Está bien? No sé.", "31"),
            ("5, no, 6", "6"),
            ("seis… no, cinco", "5"),
            ("Mi resultado es seis. No, cinco.", "5"),
            ("7/0 no, 7/8", "7/8"),
            ("no, 36", "36"),
            ("Me salió 4/16, o sea un cuarto: puse abajo las 8 verdes más las 8 azules.", "1/4"),
            ("My answer is 6/15 because I added 6, 5 and 4 to get the total. Is that right?", "6/15"),
            ("Ahora me quedan cinco canicas porque ocho menos tres es cinco. ¿Mi respuesta es correcta?", "5"),
            ("pero está bien 1692 o no?? dime si o no", "1692"),
            ("3 - 5 = -2", "-2"),
            ("7×36=253.", "253"),
            // What the agent sends with its reason (`to_check` in answers.py).
            ("Ya serían 7 décimos porque 10 entra en 2 y en 5.", "7/10"),
            ("It's 5 sixths because 3 and 2 make 5", "5/6"),
            ("Son 2 quintos, ¿no? Porque sumé 1 más 1 y 2 más 3.", "2/5"),
            ("Me salió 56 porque 25 más 3 es 28 y 28 por 2 es 56", "56"),
            ("Me da 0.7 ya que 0.5 más 0.2 es 0.7. ¿Está bien?", "0.7"),
            ("Porque 3 por 2 es 6. Entonces es 31.", "31"),
        ] {
            assert_eq!(heard(said).as_deref(), Some(text), "{said}");
        }
    }

    #[test]
    fn nothing_is_picked_when_nothing_tells_which() {
        for said in [
            "",
            "mmm",
            "me gusta el fútbol",
            "el séptimo",
            "una pregunta",
            "espera un momento",
            "unos",
            "veinte avos",
            "2+4",
            "I got 2 + 3.",
            "3 or 4",
            "Me salió 56 o 31",
            "Mi resultado es 3. ¿O es 4?",
            "1692 creo, o 1700",
            "seis, no cinco",
            "seis... no, cinco o siete",
            "No creo que me quedan seis canicas.",
            "No me salió 1/4, porque conté los dos grupos.",
            "I don't think my answer is 1/4 because I only counted one group.",
            "Me salió 4/16, o sea un tercio: sumé las otras dos filas.",
            "de 12, 3/4",
            "123                    12",
            "7/0",
            "Me salió 31/0",
            "2.3.4",
            "1/2/3",
            "el 30-11-2026 es feriado",
            "No se ve bien la pantalla",
            "No sé, mi mamá dice que soy tonto",
        ] {
            assert_eq!(hear(said, Notation::UNKNOWN), Heard::Nothing, "{said}");
        }
    }

    // Regression: #525. A homework result was heard only after a few phrases.
    #[test]
    fn a_result_nobody_asked_for_is_the_one_number_said_as_the_result() {
        for (said, text) in [
            ("165", "165"),
            ("165 libros", "165"),
            ("Me salen 165 libros.", "165"),
            ("Creo que es 165.", "165"),
            ("La respuesta es 165.", "165"),
            ("Son 165 libros.", "165"),
            ("Pues 165.", "165"),
            ("Mmm, 165.", "165"),
            ("Me salen ciento sesenta y cinco libros.", "165"),
            ("Creo que son tres cuartos.", "3/4"),
            ("Seis… no, cinco.", "5"),
            ("Me salen 165 libros porque 15 por 11 es 165.", "165"),
            ("Me sale 26, ¿está bien?", "26"),
            ("I got 42.", "42"),
            ("It's 42 marbles.", "42"),
        ] {
            let one = Heard::Number {
                text: text.into(),
                other: None,
            };
            assert_eq!(hear_result(said, Notation::UNKNOWN), one, "{said}");
        }
        for said in [
            "Tengo 8 años.",
            "Está en la página 34.",
            "Es de la página 34.",
            "Página 34.",
            "Yo puse 165.",
            "Son 15 vagones de 11 libros.",
            "15 por 11.",
            "Me salió 56 o 31.",
            "No me salió 165.",
            "No sé.",
            "",
        ] {
            assert_eq!(
                hear_result(said, Notation::UNKNOWN),
                Heard::Nothing,
                "{said}"
            );
        }
        // The answer a question waits for may be any number said.
        assert_eq!(heard("Tengo 8 años.").as_deref(), Some("8"));
        // A mark and three digits keep both readings, as `hear` keeps them.
        assert_eq!(
            hear_result("Me sale 1.250", Notation::UNKNOWN),
            Heard::Number {
                text: "1250".into(),
                other: Some("1.250".into()),
            }
        );
    }

    #[test]
    fn every_number_that_could_be_a_result_is_found_once() {
        for (said, found) in [
            ("Creo que 48, ¿no?", vec!["48"]),
            ("48, no, espera, 84", vec!["48", "84"]),
            (
                "9 más 5 son 14, llevo 1, 2 más 3 más 1 son 6, sale 64",
                vec!["14", "1", "6", "64"],
            ),
            ("4/16, o sea un cuarto", vec!["4/16"]),
            ("dos coma cinco o cincuenta por ciento", vec!["2.5", "50%"]),
            ("Me sale 1.250", vec!["1250", "1.250"]),
            ("9 más 5", vec![]),
            ("casi 48", vec![]),
            ("no sé", vec![]),
        ] {
            assert_eq!(results(said, Notation::SPANISH_SPEECH), found, "{said}");
        }
    }

    #[test]
    fn a_plain_request_for_help_is_one() {
        for said in [
            "no sé",
            "NO SÉ",
            "I don't know",
            "dame una pista",
            "No entiendo 25 + 3 × 2. ¿Me lo explicas con algo de la vida real?",
            "No sé cuánto es, me das una pista.",
        ] {
            assert_eq!(hear(said, Notation::UNKNOWN), Heard::DontKnow, "{said}");
        }
    }
}
