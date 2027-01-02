//! The arithmetic behind an exercise: what its answer is, and whether what
//! the student said is that answer.
//!
//! None of this is decided by a language model. The tutor states an exercise
//! as an expression ("3/4 + 1/8"), the answer is computed here with exact
//! fractions, and the student's words ("siete octavos", "7/8", "0,875") are
//! judged by `math_check`, in the notation of the session's language. A model
//! that judges arithmetic is sometimes wrong in both directions, and a tutor
//! that does not know the answer cannot give it away.

use std::fmt;

use math_check::{Heard, Notation};

/// An exact fraction, always reduced, with a positive denominator.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rational {
    n: i64,
    d: i64,
}

pub(crate) fn gcd(a: i64, b: i64) -> i64 {
    let (mut a, mut b) = (a.abs(), b.abs());
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a.max(1)
}

impl Rational {
    pub fn new(n: i64, d: i64) -> Option<Self> {
        if d == 0 || n == i64::MIN || d == i64::MIN {
            return None;
        }
        let sign = if d < 0 { -1 } else { 1 };
        let g = gcd(n, d);
        Some(Self { n: n.checked_mul(sign)? / g, d: d.checked_mul(sign)? / g })
    }

    pub const fn whole(n: i64) -> Self {
        Self { n, d: 1 }
    }

    pub fn numerator(self) -> i64 {
        self.n
    }

    pub fn denominator(self) -> i64 {
        self.d
    }

    pub fn plus(self, other: Self) -> Option<Self> {
        Self::new(
            self.n.checked_mul(other.d)?.checked_add(other.n.checked_mul(self.d)?)?,
            self.d.checked_mul(other.d)?,
        )
    }

    pub fn minus(self, other: Self) -> Option<Self> {
        self.plus(Self { n: other.n.checked_neg()?, d: other.d })
    }

    pub fn times(self, other: Self) -> Option<Self> {
        Self::new(self.n.checked_mul(other.n)?, self.d.checked_mul(other.d)?)
    }

    pub fn over(self, other: Self) -> Option<Self> {
        Self::new(self.n.checked_mul(other.d)?, self.d.checked_mul(other.n)?)
    }

    pub fn is_whole(self) -> bool {
        self.d == 1
    }
}

// By value: the denominator is always positive, so cross products compare.
impl Ord for Rational {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        (i128::from(self.n) * i128::from(other.d)).cmp(&(i128::from(other.n) * i128::from(self.d)))
    }
}

impl PartialOrd for Rational {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

/// "7/8", "2", and for a fraction above one also its mixed form: "11/8 (1 3/8)".
impl fmt::Display for Rational {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.is_whole() {
            return write!(f, "{}", self.n);
        }
        write!(f, "{}/{}", self.n, self.d)?;
        if self.n > self.d {
            write!(f, " ({} {}/{})", self.n / self.d, self.n % self.d, self.d)?;
        }
        Ok(())
    }
}

/// A number as someone wrote or said it, before reducing: 6/8 and 3/4 are the
/// same value written two ways, and some exercises ask for one of them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Written {
    pub whole: Option<i64>,
    /// Numerator and denominator of the fraction part, if there is one.
    pub part: Option<(i64, i64)>,
    /// The value when it was given as a decimal, where the parts say nothing.
    decimal: Option<Rational>,
}

impl Written {
    fn integer(n: i64) -> Self {
        Self { whole: Some(n), part: None, decimal: None }
    }

    fn fraction(n: i64, d: i64) -> Self {
        Self { whole: None, part: Some((n, d)), decimal: None }
    }

    pub fn value(&self) -> Option<Rational> {
        if let Some(value) = self.decimal {
            return Some(value);
        }
        let whole = Rational::whole(self.whole.unwrap_or(0));
        match self.part {
            Some((n, d)) => whole.plus(Rational::new(n, d)?),
            None => Some(whole),
        }
    }
}

impl fmt::Display for Written {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match (self.decimal, self.whole, self.part) {
            (Some(value), ..) => write!(f, "{value}"),
            (None, Some(whole), Some((n, d))) => write!(f, "{whole} {n}/{d}"),
            (None, Some(whole), None) => write!(f, "{whole}"),
            (None, None, Some((n, d))) => write!(f, "{n}/{d}"),
            (None, None, None) => Ok(()),
        }
    }
}

// Reading text -----------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
enum Token {
    Int(i64),
    Decimal(Rational),
    /// A denominator said as a word: "cuartos", "thirds".
    Parts(i64),
    Slash,
    Percent,
    /// "y", "con", "enteros", "and": joins a whole number and a fraction.
    And,
    /// "sobre", "entre", "over": a fraction said top over bottom.
    Over,
    Op(char),
    Open,
    Close,
    /// "es", "da", "igual", "=": what follows is the answer.
    Marker,
    Word,
}

pub(crate) fn plain(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'ä' => 'a',
            'é' | 'è' | 'ë' => 'e',
            'í' | 'ì' | 'ï' => 'i',
            'ó' | 'ò' | 'ö' => 'o',
            'ú' | 'ù' | 'ü' => 'u',
            '⁄' | '∕' => '/',
            '×' | '·' | '*' => '*',
            '÷' => ':',
            '−' | '–' => '-',
            other => other,
        })
        .collect()
}

pub(crate) fn cardinal(word: &str) -> Option<i64> {
    const ES: [&str; 31] = [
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
        "dieciseis",
        "diecisiete",
        "dieciocho",
        "diecinueve",
        "veinte",
        "veintiuno",
        "veintidos",
        "veintitres",
        "veinticuatro",
        "veinticinco",
        "veintiseis",
        "veintisiete",
        "veintiocho",
        "veintinueve",
        "treinta",
    ];
    const EN: [&str; 21] = [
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
        "twenty",
    ];
    let tens = |word: &str| {
        [
            ("cuarenta", 40),
            ("cincuenta", 50),
            ("sesenta", 60),
            ("setenta", 70),
            ("ochenta", 80),
            ("noventa", 90),
            ("cien", 100),
            ("thirty", 30),
            ("forty", 40),
            ("fifty", 50),
            ("sixty", 60),
            ("seventy", 70),
            ("eighty", 80),
            ("ninety", 90),
            ("hundred", 100),
        ]
        .iter()
        .find(|(name, _)| *name == word)
        .map(|(_, value)| *value)
    };
    match word {
        "un" | "una" | "a" | "an" => Some(1),
        _ => ES
            .iter()
            .position(|name| *name == word)
            .or_else(|| EN.iter().position(|name| *name == word))
            .map(|value| value as i64)
            .or_else(|| tens(word)),
    }
}

/// "cuartos" is 4, "tercio" is 3, "doceavos" is 12, "halves" is 2.
pub(crate) fn parts(word: &str) -> Option<i64> {
    let known = [
        ("medio", 2),
        ("media", 2),
        ("mitad", 2),
        ("mitades", 2),
        ("tercio", 3),
        ("tercera", 3),
        ("cuarto", 4),
        ("cuarta", 4),
        ("quinto", 5),
        ("quinta", 5),
        ("sexto", 6),
        ("sexta", 6),
        ("septimo", 7),
        ("septima", 7),
        ("octavo", 8),
        ("octava", 8),
        ("noveno", 9),
        ("novena", 9),
        ("decimo", 10),
        ("decima", 10),
        ("centesimo", 100),
        ("half", 2),
        ("halve", 2),
        ("third", 3),
        ("quarter", 4),
        ("fourth", 4),
        ("fifth", 5),
        ("sixth", 6),
        ("seventh", 7),
        ("eighth", 8),
        ("ninth", 9),
        ("tenth", 10),
    ];
    let singular = word.strip_suffix('s').unwrap_or(word);
    if let Some((_, value)) = known.iter().find(|(name, _)| *name == singular || *name == word) {
        return Some(*value);
    }
    // "onceavos", "doceavos", "veinteavos": a cardinal with "avo".
    let stem = singular.strip_suffix("avo")?;
    cardinal(stem).or_else(|| cardinal(&format!("{stem}e"))).filter(|value| *value > 10)
}

fn decimal(text: &str) -> Option<Rational> {
    let (whole, fraction) = text.split_once(['.', ','])?;
    if whole.is_empty() || fraction.is_empty() || fraction.len() > 6 {
        return None;
    }
    let scale = 10_i64.checked_pow(fraction.len() as u32)?;
    let whole: i64 = whole.parse().ok()?;
    let fraction: i64 = fraction.parse().ok()?;
    Rational::new(whole.checked_mul(scale)?.checked_add(fraction)?, scale)
}

/// The whole number said in words at the start of `chars`, "cuarenta y seis"
/// or "forty-six", and where it ends. Its words have only spaces between them,
/// or the hyphen after an English ten: any other hyphen is a minus.
fn said_whole(chars: &[char]) -> Option<(i64, usize)> {
    let mut words: Vec<String> = Vec::new();
    let mut ends = Vec::new();
    let mut at = 0;
    // A number below a million has at most eleven, and the next one is looked at too.
    while words.len() < 12 && chars.get(at).is_some_and(|c| c.is_alphabetic()) {
        let end = at + chars[at..].iter().take_while(|c| c.is_alphabetic()).count();
        let word: String = chars[at..end].iter().collect();
        let hyphen = usize::from(word.ends_with("ty") && chars.get(end) == Some(&'-'));
        at = end + hyphen + chars[end..].iter().take_while(|c| c.is_whitespace()).count();
        words.push(word);
        ends.push(end);
    }
    let words: Vec<&str> = words.iter().map(String::as_str).collect();
    let (mut value, mut used) = math_check::whole_number(&words)?;
    // "treinta y dos tercios" is a whole and its parts, 30 2/3, as "2 y 1/3" is.
    if words.get(used).is_some_and(|next| parts(next).is_some())
        && let Some(and) = words[..used].iter().rposition(|word| matches!(*word, "y" | "and"))
    {
        (value, used) = math_check::whole_number(&words[..and])?;
    }
    Some((i64::try_from(value).ok()?, ends[used - 1]))
}

fn tokens(text: &str) -> Vec<Token> {
    let text = plain(text);
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    // Where the last number ended. The "mil" of "5 mil" or "un mil" is not a
    // number of its own: "5 mil / 4" would be worked out as 5 1000/4.
    let mut number_end = None;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c.is_ascii_digit() {
            let start = i;
            while i < chars.len() && chars[i].is_ascii_digit() {
                i += 1;
            }
            // A decimal point or comma only counts between digits.
            let decimal_follows =
                i + 1 < chars.len() && (chars[i] == '.' || chars[i] == ',') && chars[i + 1].is_ascii_digit();
            if decimal_follows {
                i += 1;
                while i < chars.len() && chars[i].is_ascii_digit() {
                    i += 1;
                }
                let word: String = chars[start..i].iter().collect();
                out.push(decimal(&word).map_or(Token::Word, Token::Decimal));
            } else {
                let word: String = chars[start..i].iter().collect();
                out.push(word.parse().map_or(Token::Word, Token::Int));
            }
            number_end = Some(i);
            continue;
        }
        if c.is_alphabetic() {
            let after_a_number =
                number_end.is_some_and(|end: usize| chars[end..i].iter().all(|c| c.is_whitespace()));
            if !after_a_number && let Some((value, length)) = said_whole(&chars[i..]) {
                out.push(Token::Int(value));
                i += length;
                number_end = Some(i);
                continue;
            }
            let start = i;
            while i < chars.len() && chars[i].is_alphabetic() {
                i += 1;
            }
            let word: String = chars[start..i].iter().collect();
            out.push(match word.as_str() {
                "y" | "con" | "and" | "entero" | "enteros" | "whole" | "wholes" => Token::And,
                "sobre" | "entre" | "over" => Token::Over,
                "mas" | "plus" => Token::Op('+'),
                "menos" | "minus" => Token::Op('-'),
                "por" | "times" | "de" | "of" | "x" => Token::Op('*'),
                "dividido" | "divided" => Token::Op(':'),
                "es" | "da" | "sale" | "igual" | "resultado" | "queda" | "son" | "is" | "equals"
                | "makes" => Token::Marker,
                // A unit after a number changes nothing of the arithmetic.
                "mm" | "cm" | "m" | "km" | "milimetros" | "milimetro" | "centimetros" | "centimetro"
                | "metros" | "metro" | "kilometros" | "kilometro" | "unidades" | "unidad" | "millimetres"
                | "centimetres" | "metres" | "kilometres" | "millimeters" | "centimeters" | "meters"
                | "kilometers" | "units" | "unit" => continue,
                _ => match (parts(&word), cardinal(&word)) {
                    // "un cuarto" is a quarter, but "cuarto" alone after a number is too.
                    (Some(value), _) => Token::Parts(value),
                    (None, Some(value)) => {
                        // "llega a cuarenta y seis": "a" is an article or a preposition too.
                        if !matches!(word.as_str(), "a" | "an") {
                            number_end = Some(i);
                        }
                        Token::Int(value)
                    }
                    (None, None) => Token::Word,
                },
            });
            continue;
        }
        out.push(match c {
            '/' => Token::Slash,
            '%' => Token::Percent,
            '+' | '-' | '*' | ':' | '^' => Token::Op(c),
            '(' => Token::Open,
            ')' => Token::Close,
            '=' => Token::Marker,
            _ => {
                i += 1;
                continue;
            }
        });
        i += 1;
    }
    out
}

/// The number that starts at `tokens[0]`, and how many tokens it took.
/// Longer forms first: "2 y 1/3" before "2".
fn number(tokens: &[Token]) -> Option<(Written, usize)> {
    use Token::{And, Decimal, Int, Over, Parts, Slash};
    let fraction = |n: i64, d: i64| (d != 0).then(|| Written::fraction(n, d));
    let mixed = |whole: i64, n: i64, d: i64| {
        (d != 0).then_some(Written { whole: Some(whole), part: Some((n, d)), decimal: None })
    };
    Some(match tokens {
        [Int(w), And, And, Int(n), Slash, Int(d), ..] => (mixed(*w, *n, *d)?, 6),
        [Int(w), And, And, Int(n), Parts(d), ..] => (mixed(*w, *n, *d)?, 5),
        [Int(w), And, Int(n), Slash, Int(d), ..] => (mixed(*w, *n, *d)?, 5),
        [Int(w), And, Int(n), Parts(d), ..] => (mixed(*w, *n, *d)?, 4),
        [Int(w), Int(n), Slash, Int(d), ..] => (mixed(*w, *n, *d)?, 4),
        // "uno y medio"
        [Int(w), And, Parts(d), ..] => (mixed(*w, 1, *d)?, 3),
        [Int(n), Slash, Int(d), ..] | [Int(n), Over, Int(d), ..] => (fraction(*n, *d)?, 3),
        [Int(n), Parts(d), ..] => (fraction(*n, *d)?, 2),
        [Decimal(value), ..] => (Written { whole: None, part: None, decimal: Some(*value) }, 1),
        [Int(n), ..] => (Written::integer(*n), 1),
        // "la mitad", "medio"
        [Parts(d), ..] => (fraction(1, *d)?, 1),
        _ => return None,
    })
}

/// The number someone gave as their answer, out of whatever else they said.
/// What follows the last "es", "da" or "=" wins; otherwise the first number.
pub fn read_answer(text: &str) -> Option<Written> {
    let tokens = tokens(text);
    // "7/0" is not a number, and neither is the 0 left over from it.
    if tokens.windows(2).any(|pair| matches!(pair, [Token::Slash | Token::Over, Token::Int(0)])) {
        return None;
    }
    let after_marker = tokens.iter().rposition(|token| *token == Token::Marker).map_or(0, |at| at + 1);
    let first =
        |from: usize| (from..tokens.len()).find_map(|at| number(&tokens[at..]).map(|(written, _)| written));
    first(after_marker).or_else(|| first(0))
}

/// Every number written or said in a text, in order.
pub fn numbers(text: &str) -> Vec<Rational> {
    let tokens = tokens(text);
    let mut found = Vec::new();
    let mut at = 0;
    while at < tokens.len() {
        match number(&tokens[at..]) {
            Some((written, used)) => {
                found.extend(written.value());
                at += used.max(1);
            }
            None => at += 1,
        }
    }
    found
}

// Exercises -------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Operation {
    Add,
    Subtract,
    Multiply,
    Divide,
}

/// An exercise the tutor stated, with its answer worked out.
#[derive(Clone, Debug, PartialEq)]
pub struct Exercise {
    pub answer: Rational,
    /// The two numbers and the operation, when the exercise is exactly that:
    /// it is what lets a wrong answer be recognised as a known mistake.
    simple: Option<(Written, Operation, Written)>,
}

/// The largest exponent worked out: 2^62 is the last power of two that fits.
const LARGEST_EXPONENT: i64 = 62;

/// `base` to a whole `exponent`, by multiplying. None for 0^0 and past what fits.
fn power(base: Rational, exponent: i64) -> Option<Rational> {
    if !(0..=LARGEST_EXPONENT).contains(&exponent) || (exponent == 0 && base.n == 0) {
        return None;
    }
    (0..exponent).try_fold(Rational::whole(1), |value, _| value.times(base))
}

struct Parser<'a> {
    tokens: &'a [Token],
    at: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.at)
    }

    fn sum(&mut self) -> Option<Rational> {
        let mut value = self.product()?;
        while let Some(Token::Op(op @ ('+' | '-'))) = self.peek().cloned() {
            self.at += 1;
            let right = self.product()?;
            value = if op == '+' { value.plus(right)? } else { value.minus(right)? };
        }
        Some(value)
    }

    fn product(&mut self) -> Option<Rational> {
        let mut value = self.operand(true)?;
        loop {
            match self.peek() {
                Some(Token::Op('*')) => {
                    self.at += 1;
                    value = value.times(self.operand(true)?)?;
                }
                Some(Token::Slash) => {
                    self.at += 1;
                    // Plain slashes associate left to right: 12/3/2/2 = 1.
                    value = value.over(self.operand(false)?)?;
                }
                Some(Token::Op(':')) => {
                    self.at += 1;
                    if self.peek() == Some(&Token::Over) {
                        self.at += 1;
                    }
                    // Written fractions are operands in "3/4 ÷ 1/8".
                    value = value.over(self.operand(true)?)?;
                }
                _ => return Some(value),
            }
        }
    }

    fn operand(&mut self, allow_fraction: bool) -> Option<Rational> {
        let negative = self.peek() == Some(&Token::Op('-'));
        if negative {
            self.at += 1;
        }
        // A number of one sign: 3/2^2 is 3/4 for some and 9/4 for others.
        let mut alone = true;
        let mut value = if self.peek() == Some(&Token::Open) {
            self.at += 1;
            let value = self.sum()?;
            (self.peek() == Some(&Token::Close)).then(|| self.at += 1)?;
            value
        } else {
            let remaining = &self.tokens[self.at..];
            // Percent binds before division, e.g. 1/50% = 2.
            let denominator_is_percent =
                matches!(remaining, [Token::Int(_), Token::Slash, Token::Int(_), Token::Percent, ..]);
            let literal = if (!allow_fraction || denominator_is_percent)
                && matches!(remaining, [Token::Int(_), Token::Slash, ..])
            {
                &remaining[..1]
            } else {
                remaining
            };
            let (written, used) = number(literal)?;
            self.at += used;
            alone = used == 1;
            written.value()?
        };
        if self.peek() == Some(&Token::Op('^')) {
            let Some(Token::Int(exponent)) = self.tokens.get(self.at + 1) else { return None };
            self.at += 2;
            // Nor is 2^3^2, 2^1/2 or 2^50% said in one way only.
            if !alone || matches!(self.peek(), Some(Token::Op('^') | Token::Slash | Token::Percent)) {
                return None;
            }
            value = power(value, *exponent)?;
        }
        if self.peek() == Some(&Token::Percent) {
            self.at += 1;
            value = value.over(Rational::whole(100))?;
        }
        if negative { Rational::whole(0).minus(value) } else { Some(value) }
    }
}

/// What a comma and a point mean in what a student says or writes in a
/// session's language. In Spanish the hearing writes the comma of a decimal
/// as a comma and a point either for the decimals or between thousands
/// («doce mil» comes as 12.000); in English, 1,250 groups thousands and
/// 2.375 has decimals (`contracts/math-answers`, the `hearing-` cases).
pub fn notation(language: &str) -> Notation {
    if language == "en" { Notation::DECIMAL_POINT } else { Notation::SPANISH_SPEECH }
}

/// The text with each number that has a comma or a point in it written the
/// way `tokens` reads one: a point for the decimals and nothing between
/// thousands, as `notation` says the marks mean. None when one of them has
/// two readings: "3.500" from a tutor speaking Spanish is three and a half
/// or three thousand five hundred, and an exercise worked out on the wrong
/// one marks right answers wrong.
fn with_plain_numbers(text: &str, notation: Notation) -> Option<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while at < chars.len() {
        if !chars[at].is_ascii_digit() {
            out.push(chars[at]);
            at += 1;
            continue;
        }
        let start = at;
        while at < chars.len()
            && (chars[at].is_ascii_digit()
                || (matches!(chars[at], '.' | ',') && chars.get(at + 1).is_some_and(char::is_ascii_digit)))
        {
            at += 1;
        }
        let literal: String = chars[start..at].iter().collect();
        if !literal.contains(['.', ',']) {
            out.push_str(&literal);
            continue;
        }
        match math_check::hear(&literal, notation) {
            Heard::Number { text, other: None } => out.push_str(&text),
            _ => return None,
        }
    }
    Some(out)
}

impl Exercise {
    /// Reads an expression as `parse` does, with its numbers written in
    /// `notation`: "12.000 + 500" is twelve thousand and five hundred in
    /// Spanish. None when a number in it has two readings.
    pub fn parse_in(expression: &str, notation: Notation) -> Option<Self> {
        Self::parse(&with_plain_numbers(expression, notation)?)
    }

    /// Whether a text of the tutor's says this exercise's answer. A number that
    /// is already in the exercise as asked ("5 x 1") does not count: saying
    /// the exercise is not giving it away.
    pub fn is_given_away_by(&self, expression: &str, said: &str) -> bool {
        !numbers(expression).contains(&self.answer) && numbers(said).contains(&self.answer)
    }

    /// Reads an expression such as "3/4 + 1/8", "2 1/2 x 4", "3/4 de 20", "5 x 2^8" or
    /// "(1/2 + 1/3) : 2". None when it is not arithmetic this can work out.
    pub fn parse(expression: &str) -> Option<Self> {
        // `tokens` reads past what it does not know, and 3² + 4² is not 3 + 4. A power is
        // written 3^2, and only of a number: 5 m^2 is a measure.
        if passes_over(expression, &['^']) || !powers_are_of_numbers(expression) {
            return None;
        }
        let mut tokens = tokens(expression);
        // "6 x 4 = ?" is still 6 x 4: what follows the last number is not part of it.
        while tokens.last() == Some(&Token::Marker) {
            tokens.pop();
        }
        if tokens.is_empty() || tokens.iter().any(|token| matches!(token, Token::Word | Token::Marker)) {
            return None;
        }
        let mut parser = Parser { tokens: &tokens, at: 0 };
        let answer = parser.sum()?;
        if parser.at != tokens.len() {
            return None;
        }
        Some(Self { answer, simple: simple(&tokens) })
    }
}

/// Whether an exercise as written has a sign its reader would pass over, and
/// so would be read as another exercise: a root, a factorial or a per mille;
/// a power, unless the reader takes it (`powers`); a digit the reader does not
/// know, as in ½, ¹ or ٣; or a decimal mark with no digit before it, as ".5" is
/// not 5. The reader skips punctuation, which says nothing of the value.
pub(crate) fn passes_over(text: &str, powers: &[char]) -> bool {
    let chars: Vec<char> = text.chars().collect();
    chars.iter().enumerate().any(|(at, &c)| {
        let digit_before =
            at.checked_sub(1).and_then(|before| chars.get(before)).is_some_and(char::is_ascii_digit);
        !powers.contains(&c)
            && ((c.is_numeric() && !c.is_ascii_digit())
                || matches!(c, '^' | '√' | '∛' | '∜' | '!' | '‰' | '‱')
                || (matches!(c, '.' | ',')
                    && !digit_before
                    && chars.get(at + 1).is_some_and(char::is_ascii_digit)))
    })
}

/// Whether every `^` of a text comes right after a digit or a bracket and has a digit right
/// after it, with no letter that may stand for a number: `tokens` takes the one of (a + 1)^2
/// for an article, and that is algebra.
fn powers_are_of_numbers(text: &str) -> bool {
    let bytes = text.as_bytes();
    let mut powers = (0..bytes.len()).filter(|at| bytes[*at] == b'^').peekable();
    let has_a_letter = || {
        text.split(|c: char| !c.is_alphabetic())
            .any(|word| word.chars().count() == 1 && !word.eq_ignore_ascii_case("x"))
    };
    if powers.peek().is_some() && has_a_letter() {
        return false;
    }
    powers.all(|at| {
        at > 0
            && (bytes[at - 1].is_ascii_digit() || bytes[at - 1] == b')')
            && bytes.get(at + 1).is_some_and(u8::is_ascii_digit)
    })
}

/// Whether what a student gives as their answer is itself a power: «es 2 a la 7», "2^7". The
/// reader of answers takes one of its numbers, which is not what they mean.
pub fn answers_with_a_power(said: &str) -> bool {
    let said = plain(said);
    let answer = ["=", " es ", " son ", " is "]
        .iter()
        .filter_map(|mark| said.rfind(mark).map(|at| at + mark.len()))
        .max();
    let answer = &said[answer.unwrap_or(0)..];
    ["^", "²", "³", "elevad", " a la ", " al cuadrado", " al cubo", "squared", "cubed", " to the "]
        .iter()
        .any(|sign| answer.contains(sign))
}

/// Compare a student's numeric literal to the arithmetic for their own homework.
/// Unsupported notation stays unverified. The spoken-answer reader is deliberately
/// more permissive and would, for example, skip punctuation around a number.
pub fn verify_homework(expression: &str, cross_check: &str, proposed: &str) -> Option<bool> {
    let expected = written_calculation(expression)?;
    if numeric_literal(cross_check)? != expected {
        return None;
    }
    Some(numeric_literal(proposed)? == expected)
}

/// The result a student says for a problem of their own, read from their
/// words by `math_check` as every answer of theirs is read, and written as
/// `verify_homework` takes it: "me salen 165 libros" is 165 and "dos y
/// medio" is 5/2. None when the words give no one number as the result
/// (`math_check::hear_result`: "tengo 8 años" does not), when it has two
/// readings ("1.250": homework is typed and said in more than one notation),
/// and for a percentage, which the problem may ask for as a part or in percent.
pub fn homework_result(said: &str) -> Option<String> {
    let Heard::Number { text, other: None } = math_check::hear_result(said, Notation::UNKNOWN) else {
        return None;
    };
    if text.ends_with('%') {
        return None;
    }
    if numeric_literal(&text).is_some() {
        return Some(text);
    }
    // "2 1/4", ".25": the same value in the form the comparison reads.
    let value = math_check::parse_rational(&text)?;
    let literal = if value.is_integer() {
        value.numer().to_string()
    } else {
        format!("{}/{}", value.numer(), value.denom())
    };
    numeric_literal(&literal).map(|_| literal)
}

/// Whether the result a student gave for a calculation of their own is right.
/// The agent verified it and reports both (`sessions::agent_turns`); this
/// works it out again, so a fact kept as checked was checked here too. The
/// calculation comes as it is shown to a child, with × ÷ − for the signs, and
/// the result as they wrote it, a decimal comma included. None when either is
/// not something this reads exactly.
pub fn verify_result(expression: &str, said: &str) -> Option<bool> {
    let expected = written_calculation(&plain(expression))?;
    Some(numeric_literal(&said.trim().replace(',', "."))? == expected)
}

/// A whole-count operation stays in the expression so reported homework can be
/// verified again from the same calculation when the session is reviewed.
fn written_calculation(expression: &str) -> Option<Rational> {
    if expression.len() > 240 {
        return None;
    }
    let (operation, expression) = match expression.split_once('(') {
        Some((op @ ("floor" | "ceil" | "round"), rest)) => (Some(op), rest.strip_suffix(')')?),
        _ => (None, expression),
    };
    if !expression.bytes().all(|c| c.is_ascii_digit() || b" .,+-*/():%^".contains(&c)) {
        return None;
    }
    // The spoken-exercise tokenizer ignores punctuation. In a calculation supplied by
    // the verifier a stray point must never silently turn ".5" into five.
    let bytes = expression.as_bytes();
    for (at, byte) in bytes.iter().enumerate() {
        if matches!(byte, b'.' | b',')
            && !(at > 0
                && bytes[at - 1].is_ascii_digit()
                && bytes.get(at + 1).is_some_and(u8::is_ascii_digit))
        {
            return None;
        }
    }
    let value = Exercise::parse(expression)?.answer;
    let Some(operation) = operation else { return Some(value) };
    let (numerator, denominator) = (value.numerator(), value.denominator());
    let lower = numerator.div_euclid(denominator);
    let remainder = numerator.rem_euclid(denominator);
    let add_one = match operation {
        "floor" => false,
        "ceil" => remainder != 0,
        // Two integers are equally near; the expression specifies no tie rule.
        "round" if remainder == denominator - remainder => return None,
        "round" => remainder > denominator - remainder,
        _ => return None,
    };
    Some(Rational::whole(lower.checked_add(i64::from(add_one))?))
}

fn numeric_literal(text: &str) -> Option<Rational> {
    let literal = text.strip_prefix('-').unwrap_or(text);
    if text.len() > 40
        || literal.is_empty()
        || !literal.bytes().all(|c| c.is_ascii_digit() || b"./".contains(&c))
        || literal.bytes().filter(|c| b"./".contains(c)).count() > 1
        || !literal.as_bytes().first()?.is_ascii_digit()
        || !literal.as_bytes().last()?.is_ascii_digit()
    {
        return None;
    }
    Some(Exercise::parse(text)?.answer)
}

fn simple(tokens: &[Token]) -> Option<(Written, Operation, Written)> {
    let (left, used) = number(tokens)?;
    let operation = match tokens.get(used)? {
        Token::Op('+') => Operation::Add,
        Token::Op('-') => Operation::Subtract,
        Token::Op('*') => Operation::Multiply,
        Token::Op(':') => Operation::Divide,
        _ => return None,
    };
    let rest = &tokens[used + 1..];
    let rest =
        if operation == Operation::Divide && rest.first() == Some(&Token::Over) { &rest[1..] } else { rest };
    let (right, used) = number(rest)?;
    (used == rest.len()).then_some((left, operation, right))
}

/// How the answer must be written to count.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Form {
    /// Any way of writing the right value: 2/4 for 1/2, 0.5, 1 1/2 or 3/2.
    #[default]
    Any,
    /// A fraction in lowest terms, or a whole number.
    Simplified,
    /// A whole number and a proper fraction when the value is above one.
    Mixed,
    /// Algebra: a sum of terms, like terms together.
    Expanded,
    /// Algebra: a product of factors that cannot be split further.
    Factored,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    Correct,
    /// The right value, not written the way the exercise asks.
    WrongForm,
    Incorrect,
    /// No number could be made out: ask again, it does not count.
    Unreadable,
    /// "No sé": not a wrong answer, a request for help.
    DontKnow,
    /// Numbers, but about something else: another calculation or a question
    /// of the student's own. It does not count as a try.
    NotAnAnswer,
    /// A number with two readings, only one of them right: "1.250" said in
    /// Spanish is one and a quarter or a thousand two hundred and fifty. Ask
    /// which was meant; it does not count as a try.
    Ambiguous,
}

/// A mistake with a name: it tells the tutor what the student did, so the
/// next question can aim at it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Misconception {
    /// 1/2 + 1/3 = 2/5: tops with tops and bottoms with bottoms.
    AddedAcross,
    /// 1/2 + 1/3 = 2/3 or 2/2: added the tops and kept one of the bottoms.
    KeptOneDenominator,
    /// Gave the answer upside down: 8/3 for 3/8.
    Inverted,
    /// Multiplied where the exercise divides.
    MultipliedInstead,
    /// Divided where the exercise multiplies.
    DividedInstead,
    /// Added where the exercise subtracts, or the other way round.
    WrongSign,
    /// 2x + 3 = 11 → 2x = 14: a term moved across the "=" without changing its sign.
    TransposedSign,
    /// 2x = 8 → x = 1/4: divided the other way round.
    DividedBackwards,
    /// (a + b)² written a² + b²: the products in the middle are missing.
    ForgotCrossTerms,
    /// One solution of an equation that has two, or one unknown of two.
    MissingSolution,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Reading {
    /// The number that was understood, as it was given.
    pub read: Option<String>,
    pub verdict: Verdict,
    pub misconception: Option<Misconception>,
}

fn misconception(exercise: &Exercise, given: Rational) -> Option<Misconception> {
    use Misconception::{
        AddedAcross, DividedInstead, Inverted, KeptOneDenominator, MultipliedInstead, WrongSign,
    };
    use Operation::{Add, Divide, Multiply, Subtract};
    let answer = exercise.answer;
    let is = |candidate: Option<Rational>| candidate.is_some_and(|value| value == given && value != answer);
    if let Some((left, operation, right)) = &exercise.simple {
        let (a, b) = (left.value()?, right.value()?);
        // The parts as written: 2/4 + 1/4 added across is 3/8, not from 1/2.
        // Parts too large to add are no mistake anyone made by hand.
        let across = |sign: i64| match (left.part, right.part, left.whole, right.whole) {
            (Some((an, ad)), Some((bn, bd)), None, None) => {
                Some((an.checked_add(sign * bn)?, ad.checked_add(sign * bd)?, ad, bd))
            }
            _ => None,
        };
        match operation {
            Add | Subtract => {
                let sign = if *operation == Add { 1 } else { -1 };
                if let Some((n, d, ad, bd)) = across(sign) {
                    if is(Rational::new(n, d)) {
                        return Some(AddedAcross);
                    }
                    if ad != bd && (is(Rational::new(n, ad)) || is(Rational::new(n, bd))) {
                        return Some(KeptOneDenominator);
                    }
                }
                if is(if *operation == Add { a.minus(b) } else { a.plus(b) }) {
                    return Some(WrongSign);
                }
            }
            Multiply if is(a.over(b)) => return Some(DividedInstead),
            Divide if is(a.times(b)) => return Some(MultipliedInstead),
            _ => {}
        }
    }
    is(Rational::whole(1).over(answer)).then_some(Inverted)
}

/// Use the same help requests for algebra and arithmetic. Only an explicit
/// request about the exercise should advance the tutor's explanation.
pub fn says_dont_know(said: &str) -> bool {
    !aule_core::texto::problema_de_audio_o_imagen(said)
        && math_check::hear(said, Notation::UNKNOWN) == Heard::DontKnow
}

/// Whether what was said is about something other than this exercise: it
/// states a calculation that shares no number with it ("siete por ocho es
/// 54" while "3 x 4" is open), or asks a question with numbers of its own
/// ("una cancha mide 18 de largo y 9 de ancho, ¿cuánto mide su perímetro?").
/// Deliberately narrow: an explanation that names the exercise's own numbers,
/// or a bare number, is always an answer.
pub fn is_about_something_else(expression: &str, said: &str) -> bool {
    // The exercise's numbers, and the tops and bottoms of its fractions: an
    // explanation works with those too.
    let mut own = numbers(expression);
    own.extend(tokens(expression).iter().filter_map(|token| match token {
        Token::Int(value) | Token::Parts(value) => Some(Rational::whole(*value)),
        _ => None,
    }));
    let tokens = tokens(said);
    let mut stated = Vec::new();
    let mut at = 0;
    while at < tokens.len() {
        let Some((left, used)) = number(&tokens[at..]) else {
            at += 1;
            continue;
        };
        let mut next = at + used;
        if matches!(tokens.get(next), Some(Token::Op(_))) {
            next += 1;
            if tokens.get(next) == Some(&Token::Over) {
                next += 1;
            }
            if let Some((right, _)) = tokens.get(next..).and_then(number) {
                stated.push((left.value(), right.value()));
            }
        }
        at += used.max(1);
    }
    let shares = |value: &Option<Rational>| value.is_some_and(|value| own.contains(&value));
    if !stated.is_empty() {
        return stated.iter().all(|(left, right)| !shares(left) && !shares(right));
    }
    let text = plain(said);
    let asks = text.contains('?')
        && text.split(|c: char| !c.is_alphanumeric()).any(|word| {
            matches!(
                word,
                "que" | "cuanto" | "cuantos" | "cuanta" | "cuantas" | "cual" | "how" | "what" | "which"
            )
        });
    let said = numbers(said);
    asks && said.len() >= 2 && said.iter().all(|value| !own.contains(value))
}

/// A value as `math_check` holds one.
fn exact(value: Rational) -> Option<math_check::Rational> {
    let text = if value.is_whole() { value.n.to_string() } else { format!("{}/{}", value.n, value.d) };
    math_check::parse_rational(&text)
}

/// The exercise's answer as `math_check` scores it, in the form asked for.
fn scored(value: math_check::Rational, form: Form) -> math_check::Answer {
    use math_check::Form::{Improper, Integer, Mixed, Proper};
    let strict = |value: math_check::Rational, forms: &[math_check::Form]| math_check::Answer {
        forms: forms.to_vec(),
        strict: true,
        simplify: math_check::Simplify::Required,
        ..math_check::Answer::any(value)
    };
    match form {
        Form::Any | Form::Expanded | Form::Factored => math_check::Answer::any(value),
        // A fraction in lowest terms, a mixed number or a whole number: not a decimal.
        Form::Simplified => strict(value, &[Proper, Improper, Mixed, Integer]),
        // Below one there is nothing to mix, and a whole number has no part.
        Form::Mixed => strict(value, &[Mixed, Proper, Integer]),
    }
}

/// Judges what the student said against the exercise, reading a comma and a
/// point as they are meant in the session's `language`. A turn with no number
/// to judge, or one whose number has two readings, is not a wrong answer: the
/// tutor asks again.
pub fn check(exercise: &Exercise, form: Form, said: &str, language: &str) -> Reading {
    let Some(value) = exact(exercise.answer) else {
        return Reading { read: None, verdict: Verdict::Unreadable, misconception: None };
    };
    let judgement = math_check::judge(&[scored(value, form)], said, notation(language));
    let verdict = match judgement.verdict {
        math_check::Verdict::Correct => Verdict::Correct,
        math_check::Verdict::WrongForm => Verdict::WrongForm,
        math_check::Verdict::Incorrect => Verdict::Incorrect,
        math_check::Verdict::Unreadable => Verdict::Unreadable,
        math_check::Verdict::DontKnow => Verdict::DontKnow,
        math_check::Verdict::Ambiguous => Verdict::Ambiguous,
        // The tutor's exercises have no answer that counts neither way.
        math_check::Verdict::Ungraded => Verdict::Unreadable,
    };
    // The number read comes written with digits and a point: "2 1/4", "2.5", "50%".
    let misconception = if verdict == Verdict::Incorrect {
        judgement
            .read
            .as_deref()
            .and_then(Exercise::parse)
            .and_then(|given| misconception(exercise, given.answer))
    } else {
        None
    };
    Reading { read: judgement.read, verdict, misconception }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(n: i64, d: i64) -> Rational {
        Rational::new(n, d).unwrap()
    }

    fn answer(expression: &str) -> Rational {
        Exercise::parse(expression).unwrap_or_else(|| panic!("{expression} was not read")).answer
    }

    fn value(said: &str) -> Option<Rational> {
        read_answer(said).and_then(|written| written.value())
    }

    #[test]
    fn expressions_are_worked_out_exactly() {
        for (expression, expected) in [
            ("3/4 + 1/8", r(7, 8)),
            ("1/2 + 1/3", r(5, 6)),
            ("3/4 - 1/4", r(1, 2)),
            ("2/3 × 3/4", r(1, 2)),
            ("2/3 x 3/4", r(1, 2)),
            ("3/4 : 1/8", r(6, 1)),
            ("3/4 ÷ 1/8", r(6, 1)),
            ("3/4 de 20", r(15, 1)),
            ("2 1/2 + 1/2", r(3, 1)),
            ("(1/2 + 1/3) : 2", r(5, 12)),
            ("1/2 + 1/3 * 3", r(3, 2)),
            ("12 + 7", r(19, 1)),
            ("19.50 / (1 - 25%)", r(26, 1)),
            ("19.50 / 0.75", r(26, 1)),
            ("1/50%", r(2, 1)),
            ("12/3/2/2", r(1, 1)),
            ("5 * 8 - 14", r(26, 1)),
            ("0,5 + 0.25", r(3, 4)),
            ("tres cuartos más un octavo", r(7, 8)),
            ("un medio por cuatro", r(2, 1)),
            ("seis dividido entre tres cuartos", r(8, 1)),
        ] {
            assert_eq!(answer(expression), expected, "{expression}");
        }
    }

    // Regression: #PRNUM. An exercise with a power was refused, and a right answer to it was
    // never told.
    #[test]
    fn a_power_of_a_number_is_worked_out() {
        for (expression, expected) in [
            ("5 × 2^8", r(1280, 1)),
            ("2^8", r(256, 1)),
            ("3^2 + 4^2", r(25, 1)),
            ("(2 + 3)^2", r(25, 1)),
            ("(3/4)^2", r(9, 16)),
            ("0.5^2", r(1, 4)),
            ("80 ÷ 2^4", r(5, 1)),
            ("7^0", r(1, 1)),
            ("2^62", r(1 << 62, 1)),
            ("2 por 3^2 = ?", r(18, 1)),
        ] {
            assert_eq!(answer(expression), expected, "{expression}");
        }
        for expression in [
            // Past what is worked out, and nothing takes long.
            "2^63",
            "1^63",
            "9^999999",
            "9^99999999999999999999",
            "10^19",
            // Said in more than one way, or in none.
            "3/2^2",
            "2 1/2^2",
            "2^3^2",
            "2^1/2",
            "2^1.5",
            "2^-1",
            "0^0",
            "2^",
            "^2",
            "2 ^ 3",
            // A measure, and algebra.
            "5 m^2 + 3 m^2",
            "(a + 1)^2",
            "(5 m + 1 m)^2",
            "3x^2",
        ] {
            assert_eq!(Exercise::parse(expression), None, "{expression}");
        }
        assert_eq!(verify_result("5 × 2^8", "1280"), Some(true));
        assert_eq!(verify_result("3^2", "6"), Some(false));
    }

    #[test]
    fn a_power_given_as_the_answer_is_told_from_its_working() {
        for said in ["2^7", "es 2 a la 7", "me sale 2 elevado a 7", "3 al cuadrado", "it is 2 to the 7"] {
            assert!(answers_with_a_power(said), "{said}");
        }
        for said in ["1280", "3 al cuadrado es 6", "2^8 = 16", "5 por 2 a la 8 son 1280", "a la 1 son 6"] {
            assert!(!answers_with_a_power(said), "{said}");
        }
    }

    #[test]
    fn a_result_given_for_a_calculation_is_worked_out_again() {
        for (expression, said, right) in [
            ("47 × 36", "1692", true),
            ("7 × 36", "152", false),
            ("1440 + 252", "1692", true),
            ("3/4 + 1/8", "7/8", true),
            ("1 ÷ 4", "0,25", true),
            ("10 − 4", " 6 ", true),
            ("47*36", "1592", false),
        ] {
            assert_eq!(verify_result(expression, said), Some(right), "{expression} = {said}");
        }
        // What is not a calculation in digits and signs, or not a number, is nobody's verdict.
        for (expression, said) in [
            ("la suma", "5"),
            ("2 + 3", "cinco"),
            ("2 + 3", ""),
            ("2 + ", "5"),
            ("47 x 36", "1692"),
            ("3/0", "1"),
        ] {
            assert_eq!(verify_result(expression, said), None, "{expression} = {said}");
        }
    }

    // #537: enough buses for every pupil, or only the boxes filled completely.
    #[test]
    fn whole_counts_match_the_calculation_reported_with_the_turn() {
        for (expression, expected, other) in [
            ("ceil(250/30)", "9", "8"),
            ("floor(75/12)", "6", "7"),
            ("round(3200/96)", "33", "34"),
            ("ceil((220+20)/30)", "8", "9"),
            ("round(-7/4)", "-2", "-1"),
        ] {
            assert_eq!(verify_homework(expression, expected, expected), Some(true));
            assert_eq!(verify_homework(expression, expected, other), Some(false));
            assert_eq!(verify_homework(expression, other, other), None);
            assert_eq!(verify_result(expression, expected), Some(true));
        }
        for expression in ["round(5/2)", "ceil(2)+1", "floor(6/0)", "ceil(3", "ceil((2)"] {
            assert_eq!(verify_homework(expression, "3", "3"), None, "{expression}");
        }
    }

    #[test]
    fn the_report_rechecks_mass_in_the_unit_of_the_number_the_student_gave() {
        for (operation, number, correct) in [
            ("(3*400)/1000", "1.2", true), // kilograms for a result calculated in grams
            ("(3*400)/1000", "1200", false),
            ("(1/3)*1000", "1000/3", true), // grams for a result calculated in kilograms
            ("3*400", "1200", true),        // original report without a unit
        ] {
            assert_eq!(verify_result(operation, number), Some(correct));
        }
    }

    #[test]
    fn homework_checks_the_whole_quantity_and_declines_malformed_numbers() {
        assert_eq!(verify_homework("19.5 / (1 - 25%)", "26", "26"), Some(true));
        assert_eq!(verify_homework("(2 - 5) * 3", "-9", "-9"), Some(true));
        assert_eq!(verify_homework("5 * 8 - 14", "26", "27"), Some(false));
        assert_eq!(verify_homework("3*2", "8", "7"), None);
        for proposed in ["2+4", "3 or 4", "7/0", "2.3.4", "three", "1/2/3"] {
            assert_eq!(verify_homework("3*2", "6", proposed), None);
        }
        assert_eq!(verify_homework(".5*4", "20", "20"), None);
        assert_eq!(verify_homework("4./2", "2", "2"), None);
        assert_eq!(verify_homework("5 * 2^3", "40", "30"), Some(false));
        for expression in ["2^^3", "2^63", "3/0", "-9223372036854775807 - 1", "25%%", "3*?4"] {
            assert_eq!(verify_homework(expression, "8", "8"), None);
        }
    }

    // Regression: #525, the homework campaign of 7 Dec 2026. «Me salen 165 libros»,
    // «creo que es 165» and «165» never reached the comparison: the agent
    // read only a few phrases with a bare number. The words are read here now,
    // as every answer of a student's is, and only a result said as one counts.
    #[test]
    fn a_homework_result_is_read_from_the_words_as_the_comparison_takes_it() {
        for (said, read) in [
            ("Me salen 165 libros.", "165"),
            ("Creo que es 165.", "165"),
            ("La respuesta es 165.", "165"),
            ("165", "165"),
            ("Me sale 19,50.", "19.50"),
            ("Me salen ciento sesenta y cinco.", "165"),
            ("Me sale dos y medio.", "5/2"),
            ("Creo que es 2 1/4.", "9/4"),
            ("Me sale .25", "1/4"),
            ("I got -7.", "-7"),
            ("Son 12.000 soles.", "12000"),
        ] {
            assert_eq!(homework_result(said).as_deref(), Some(read), "{said}");
        }
        for said in [
            "Tengo 8 años.",
            "Está en la página 34.",
            "Son 15 vagones de 11 cajas.",
            "Me salió 56 o 31.",
            "No me salió 165.",
            // Two readings, or a percentage the problem may ask for as a part.
            "Me sale 1.250",
            "Me sale 1,250",
            "Creo que es 25 %.",
            "no sé",
        ] {
            assert_eq!(homework_result(said), None, "{said}");
        }
        // Read and compared as the session chains them.
        let compared =
            |said: &str| homework_result(said).and_then(|read| verify_homework("15*11", "165", &read));
        assert_eq!(compared("Me salen 165 cajas."), Some(true));
        assert_eq!(compared("creo que son 166"), Some(false));
        assert_eq!(compared("Tengo 8 años."), None);
    }

    #[test]
    fn a_tutor_who_says_the_answer_is_noticed_and_one_who_states_the_exercise_is_not() {
        let expression = "3/4 + 1/8";
        let exercise = Exercise::parse(expression).unwrap();
        assert!(exercise.is_given_away_by(expression, "Muy cerca: es siete octavos, ¿ves por qué?"));
        assert!(exercise.is_given_away_by(expression, "La respuesta es 7/8."));
        assert!(!exercise.is_given_away_by(expression, "¿Cuánto es tres cuartos más un octavo?"));
        assert!(!exercise.is_given_away_by(expression, "Piensa en cuántos octavos hay en 3/4."));
        // The answer is one of the numbers asked: stating the exercise is not a leak.
        let same = Exercise::parse("5 x 1").unwrap();
        assert!(!same.is_given_away_by("5 x 1", "¿Cuánto es 5 por 1?"));
    }

    // "Cuarenta y seis" was read as 40 and 6, and "forty-six" as 40 minus 6.
    #[test]
    fn a_whole_number_said_in_several_words_is_one_number() {
        use math_check::say::{english, spanish};
        for n in 0..=9_999 {
            let mut ways = vec![spanish(n), english(n), english(n).replace('-', " ")];
            if n > 100 && n % 100 != 0 {
                ways.push(format!("{} and {}", english(n - n % 100), english(n % 100)));
            }
            for said in ways {
                assert_eq!(numbers(&said), [Rational::whole(i64::try_from(n).unwrap())], "{said}");
            }
        }
    }

    #[test]
    fn a_number_in_words_keeps_apart_from_what_is_next_to_it() {
        let whole = |values: &[i64]| values.iter().map(|value| Rational::whole(*value)).collect::<Vec<_>>();
        for (text, read) in [
            ("7 y 8", whole(&[7, 8])),
            ("siete y ocho", whole(&[7, 8])),
            ("cien y veinte", whole(&[100, 20])),
            ("cuarenta y seis y doce", whole(&[46, 12])),
            ("cuarenta y seis, doce", whole(&[46, 12])),
            ("one thousand and two hundred", whole(&[1_000, 200])),
            ("ciento veinte soles", whole(&[120])),
            ("treinta y un centímetros", whole(&[31])),
            ("a hundred and five", whole(&[105])),
            // Digits before "mil", and "un mil": not read, and no 1,000 out of them.
            ("5 mil", whole(&[5])),
            ("un mil", whole(&[1])),
            // A whole and its parts.
            ("dos y un cuarto", vec![r(9, 4)]),
            ("uno y medio", vec![r(3, 2)]),
            ("cuarenta y seis y medio", vec![r(93, 2)]),
            ("treinta y dos tercios", vec![r(92, 3)]),
            ("ciento treinta y dos tercios", vec![r(392, 3)]),
            ("one hundred and two thirds", vec![r(302, 3)]),
            // Nothing joins a whole to these parts.
            ("ciento veinte cuartos", whole(&[30])),
            ("forty-six tenths", vec![r(23, 5)]),
            ("cuarenta y seis sobre ocho", vec![r(23, 4)]),
        ] {
            assert_eq!(numbers(text), read, "{text}");
        }
    }

    #[test]
    fn an_exercise_with_its_numbers_in_words_is_worked_out() {
        for (expression, expected) in [
            ("cuarenta y seis más doce", 58),
            ("mil doscientos entre cuatro", 300),
            ("ciento veinte menos ochenta y cinco", 35),
            ("forty-six minus twelve", 34),
            ("one hundred and five times two", 210),
            // These two were worked out as 20 - 5 + 3 and as 2 100/4.
            ("twenty-five + 3", 28),
            ("two hundred / 4", 50),
            // The hyphen after any other word is still a minus.
            ("seis-dos", 4),
        ] {
            assert_eq!(answer(expression), r(expected, 1), "{expression}");
        }
        for expression in ["5 mil / 4", "un mil / 4", "cien veinte mil / 4", "dos millones / 4"] {
            assert_eq!(Exercise::parse(expression), None, "{expression}");
        }
        let exercise = Exercise::parse("cuarenta y seis más doce").unwrap();
        assert_eq!(check(&exercise, Form::Any, "cincuenta y ocho", "es").verdict, Verdict::Correct);
    }

    #[test]
    fn an_answer_given_away_in_several_words_is_noticed() {
        let given = |expression: &str, said: &str| {
            Exercise::parse(expression).unwrap().is_given_away_by(expression, said)
        };
        assert!(given("32 + 14", "Muy cerca: es cuarenta y seis, ¿ves por qué?"));
        assert!(given("32 + 14", "Almost: it is forty-six."));
        assert!(given("600 x 2", "Son mil doscientos."));
        // 46 gives away neither 40 nor 6.
        assert!(!given("25 + 15", "Fíjate en el cuarenta y seis."));
        assert!(!given("2 x 3", "Fíjate en el cuarenta y seis."));
        // Nor does stating the exercise in words.
        assert!(!given("46 - 6", "¿Cuánto es cuarenta y seis menos seis?"));
    }

    #[test]
    fn units_and_a_trailing_question_do_not_stop_an_exercise_from_being_checked() {
        let whole = |n: i64| Exercise::parse(&n.to_string()).unwrap().answer;
        // A perimeter, as a tutor writes it.
        assert_eq!(Exercise::parse("3 cm + 4 cm + 5 cm").unwrap().answer, whole(12));
        assert_eq!(Exercise::parse("6 × 4 cm = ?").unwrap().answer, whole(24));
        assert_eq!(Exercise::parse("6 por 4 centímetros").unwrap().answer, whole(24));
        assert_eq!(Exercise::parse("8 m - 3 m =").unwrap().answer, whole(5));
        // Words that are not a unit still mean it is not plain arithmetic.
        assert!(Exercise::parse("el perímetro del hexágono").is_none());
        assert!(Exercise::parse("3 manzanas + 4 peras").is_none());
        assert!(Exercise::parse("= ?").is_none());
        // A student's answer with its unit reads as the number.
        assert_eq!(read_answer("son 24 centímetros").and_then(|written| written.value()), Some(whole(24)));
    }

    #[test]
    fn what_is_not_arithmetic_is_not_an_exercise() {
        for expression in
            ["", "cuántas pelotas rojas hay", "3/0 + 1", "3/4 +", "(1/2 + 1/3", "3/4 + x", "1/2 = 2/4"]
        {
            assert!(Exercise::parse(expression).is_none(), "{expression}");
        }
        // Numbers too large to work with are refused, not wrapped around.
        assert!(Exercise::parse("9223372036854775807 * 9223372036854775807").is_none());
    }

    #[test]
    fn an_answer_is_read_however_it_is_said() {
        for (said, expected) in [
            ("7/8", r(7, 8)),
            ("7 / 8", r(7, 8)),
            ("siete octavos", r(7, 8)),
            ("Siete octavos, creo.", r(7, 8)),
            ("me sale siete sobre ocho", r(7, 8)),
            ("un medio", r(1, 2)),
            ("la mitad", r(1, 2)),
            ("tres cuartos", r(3, 4)),
            ("dos tercios", r(2, 3)),
            ("cinco doceavos", r(5, 12)),
            ("1 1/2", r(3, 2)),
            ("uno y medio", r(3, 2)),
            ("dos enteros y un cuarto", r(9, 4)),
            ("2 y 1/3", r(7, 3)),
            ("0,75", r(3, 4)),
            ("0.875", r(7, 8)),
            ("quince", r(15, 1)),
            ("son 15 pelotas", r(15, 1)),
            ("three quarters", r(3, 4)),
            ("one and a half", r(3, 2)),
            ("seven over eight", r(7, 8)),
            // What follows "es" or "da" is the answer, not the numbers repeated before it.
            ("tres cuartos más un octavo es siete octavos", r(7, 8)),
            ("3/4 + 1/8 = 7/8", r(7, 8)),
            ("primero pensé cinco sextos pero me da siete octavos", r(7, 8)),
        ] {
            assert_eq!(value(said), Some(expected), "{said}");
        }
        for said in ["", "no sé", "mmm", "no entiendo la pregunta", "7/0"] {
            assert_eq!(value(said), None, "{said}");
        }
    }

    #[test]
    fn the_value_decides_and_then_the_form() {
        let exercise = Exercise::parse("1/4 + 1/4").unwrap();
        let verdict = |form, said| check(&exercise, form, said, "es").verdict;
        for said in ["1/2", "2/4", "un medio", "dos cuartos", "0,5"] {
            assert_eq!(verdict(Form::Any, said), Verdict::Correct, "{said}");
        }
        assert_eq!(verdict(Form::Simplified, "un medio"), Verdict::Correct);
        assert_eq!(verdict(Form::Simplified, "2/4"), Verdict::WrongForm);
        assert_eq!(verdict(Form::Simplified, "0.5"), Verdict::WrongForm);
        assert_eq!(verdict(Form::Any, "1/3"), Verdict::Incorrect);
        assert_eq!(verdict(Form::Any, "no sé"), Verdict::DontKnow);
        assert_eq!(verdict(Form::Any, "mmm, ni idea"), Verdict::DontKnow);
        assert_eq!(verdict(Form::Any, "I don't know"), Verdict::DontKnow);
        assert_eq!(verdict(Form::Any, "no se escucha la pregunta"), Verdict::Unreadable);
        assert_eq!(verdict(Form::Any, "no se oye bien, pero es 1/2"), Verdict::Correct);
        assert_eq!(verdict(Form::Any, "¿cómo?"), Verdict::Unreadable);
        // A number wins over the doubt around it.
        assert_eq!(verdict(Form::Any, "no sé, ¿un medio?"), Verdict::Correct);

        let above_one = Exercise::parse("3/4 + 3/4").unwrap();
        let verdict = |form, said| check(&above_one, form, said, "es").verdict;
        assert_eq!(verdict(Form::Mixed, "1 1/2"), Verdict::Correct);
        assert_eq!(verdict(Form::Mixed, "uno y medio"), Verdict::Correct);
        assert_eq!(verdict(Form::Mixed, "3/2"), Verdict::WrongForm);
        assert_eq!(verdict(Form::Mixed, "1 2/4"), Verdict::WrongForm);
        assert_eq!(verdict(Form::Simplified, "3/2"), Verdict::Correct);
        assert_eq!(verdict(Form::Simplified, "6/4"), Verdict::WrongForm);

        let whole = Exercise::parse("3/4 de 20").unwrap();
        assert_eq!(check(&whole, Form::Simplified, "quince", "es").verdict, Verdict::Correct);
        assert_eq!(check(&whole, Form::Mixed, "15", "es").verdict, Verdict::Correct);
        assert_eq!(check(&whole, Form::Simplified, "30/2", "es").verdict, Verdict::WrongForm);
    }

    #[test]
    fn a_known_mistake_gets_its_name() {
        let named = |expression: &str, said: &str| {
            let reading = check(&Exercise::parse(expression).unwrap(), Form::Any, said, "es");
            assert_eq!(reading.verdict, Verdict::Incorrect, "{expression} -> {said}");
            reading.misconception
        };
        assert_eq!(named("1/2 + 1/3", "2/5"), Some(Misconception::AddedAcross));
        assert_eq!(named("1/2 + 1/3", "dos quintos"), Some(Misconception::AddedAcross));
        assert_eq!(named("2/4 + 1/4", "3/8"), Some(Misconception::AddedAcross));
        assert_eq!(named("3/4 - 1/2", "2/2"), Some(Misconception::AddedAcross));
        assert_eq!(named("1/2 + 1/3", "2/3"), Some(Misconception::KeptOneDenominator));
        assert_eq!(named("3/4 - 1/8", "2/8"), Some(Misconception::KeptOneDenominator));
        assert_eq!(named("3/4 + 1/8", "5/8"), Some(Misconception::WrongSign));
        assert_eq!(named("2/3 x 3/4", "8/9"), Some(Misconception::DividedInstead));
        assert_eq!(named("3/4 : 1/8", "3/32"), Some(Misconception::MultipliedInstead));
        assert_eq!(named("3/4 : 2", "8/3"), Some(Misconception::Inverted));
        // A wrong answer nobody has a name for stays just wrong.
        assert_eq!(named("1/2 + 1/3", "7/9"), None);
        // The right answer is never called a mistake, whatever it coincides with.
        let same = Exercise::parse("1/2 + 1/2").unwrap();
        assert_eq!(
            check(&same, Form::Any, "1", "es"),
            Reading { read: Some("1".into()), verdict: Verdict::Correct, misconception: None }
        );
    }

    // Regression: #531. Naming a mistake added the written numerators and
    // denominators unchecked, and an exercise with numbers near 64 bits panicked.
    #[test]
    fn a_mistake_is_named_without_overflowing() {
        let big = "9223372036854775807/9223372036854775807 + 9223372036854775807/9223372036854775807";
        let exercise = Exercise::parse(big).unwrap();
        assert_eq!(exercise.answer, r(2, 1));
        let reading = check(&exercise, Form::Any, "3", "es");
        assert_eq!((reading.verdict, reading.misconception), (Verdict::Incorrect, None));
        // Within reach, the mistake still has its name.
        let reading = check(&Exercise::parse("1/2 + 1/3").unwrap(), Form::Any, "2/5", "es");
        assert_eq!(reading.misconception, Some(Misconception::AddedAcross));
    }

    #[test]
    fn an_answer_is_shown_plainly() {
        assert_eq!(r(7, 8).to_string(), "7/8");
        assert_eq!(r(6, 3).to_string(), "2");
        assert_eq!(r(11, 8).to_string(), "11/8 (1 3/8)");
        assert_eq!(read_answer("dos enteros y un cuarto").unwrap().to_string(), "2 1/4");
        assert_eq!(read_answer("0,75").unwrap().to_string(), "3/4");
    }
    #[test]
    fn talk_about_another_calculation_is_not_an_answer() {
        // Another calculation, or a question with numbers of its own.
        assert!(is_about_something_else("3 x 4", "Seven times eight is 54"));
        assert!(is_about_something_else("3 x 4", "siete por ocho es 54"));
        assert!(is_about_something_else(
            "6 + 8 + 10",
            "El siguiente: una cancha mide 18 metros de largo y 9 de ancho. ¿Cuánto mide su perímetro?"
        ));
        // An answer, however it is said, stays an answer.
        for said in ["24", "¿54 metros?", "Creo que es 20 centímetros", "Oh, it's 56", "no sé"] {
            assert!(!is_about_something_else("6 + 8 + 10", said), "{said}");
        }
        assert!(!is_about_something_else("5 + 7 + 9", "sumé 5 más 7 es 12, más 9 es 21"));
        assert!(!is_about_something_else("2/3 + 1/4", "8 más 3 es 11, entonces 11/12"));
        assert!(!is_about_something_else("3 x 4", "tres por cuatro es 11"));
        // Numbers said in several words are shared, or not, as whole numbers.
        let slip = "cuarenta y seis más treinta y dos es setenta";
        assert!(!is_about_something_else("46 + 32", slip));
        assert!(is_about_something_else("6 x 5", "cuarenta y seis más doce es cincuenta y ocho"));
        // A question about a clock while 2 x 4 is open.
        assert!(is_about_something_else(
            "2 * 4",
            "¿Y qué hora es cuando la aguja larga está en el 3 y la corta en el 9?"
        ));
    }

    // Regression: #493. The hearing writes «doce mil» as 12.000 in Spanish and
    // "one thousand two hundred fifty" as 1,250 in English; both were read as
    // decimals and a right answer was marked wrong.
    #[test]
    fn thousands_are_read_in_the_notation_of_the_session_language() {
        let twelve_thousand = Exercise::parse("6000 * 2").unwrap();
        assert_eq!(check(&twelve_thousand, Form::Any, "12.000", "es").verdict, Verdict::Correct);
        assert_eq!(check(&twelve_thousand, Form::Any, "Doce mil.", "es").verdict, Verdict::Correct);
        assert_eq!(check(&twelve_thousand, Form::Any, "12", "es").verdict, Verdict::Incorrect);
        let thousand_two_hundred_fifty = Exercise::parse("1000 + 250").unwrap();
        assert_eq!(check(&thousand_two_hundred_fifty, Form::Any, "1,250", "en").verdict, Verdict::Correct);
        assert_eq!(
            check(&thousand_two_hundred_fifty, Form::Any, "The answer is 1,250.", "en").verdict,
            Verdict::Correct
        );
        // In Spanish a comma is the decimals' «coma»: 1,250 is one and a quarter.
        assert_eq!(check(&thousand_two_hundred_fifty, Form::Any, "1,250", "es").verdict, Verdict::Incorrect);
        let one_and_a_quarter = Exercise::parse("1 + 1/4").unwrap();
        assert_eq!(check(&one_and_a_quarter, Form::Any, "1,250", "es").verdict, Verdict::Correct);
        assert_eq!(check(&one_and_a_quarter, Form::Any, "1.250", "en").verdict, Verdict::Correct);
        // A point in Spanish may be either, and three digits after it leave
        // two readings: asked which was meant, never marked wrong.
        let reading = check(&thousand_two_hundred_fifty, Form::Any, "1.250", "es");
        assert_eq!((reading.verdict, reading.misconception), (Verdict::Ambiguous, None));
        assert_eq!(check(&one_and_a_quarter, Form::Any, "1.250", "es").verdict, Verdict::Ambiguous);
    }

    #[test]
    fn what_cannot_be_read_is_never_a_wrong_answer() {
        let exercise = Exercise::parse("1/4 + 1/4").unwrap();
        let verdict = |said| check(&exercise, Form::Any, said, "es").verdict;
        // Not hearing the question is not an answer, and not a request for help.
        for said in ["no se escucha la pregunta", "no se ve bien la pantalla", "espera un momento", ""] {
            assert_eq!(verdict(said), Verdict::Unreadable, "{said}");
        }
        // Two numbers and nothing to say which, or a claim denied.
        for said in ["Me da 3 o 5.", "no es un tercio"] {
            assert_eq!(verdict(said), Verdict::Unreadable, "{said}");
        }
        // A number said with it is still the answer.
        assert_eq!(verdict("no se oye bien, pero es 1/2"), Verdict::Correct);
    }

    // Regression: #493. A tutor who writes thousands with the mark of its
    // language states the exercise it means, and one whose number has two
    // readings is not worked out on a guess.
    #[test]
    fn an_exercise_is_read_in_the_notation_of_the_session_language() {
        let (es, en) = (notation("es"), notation("en"));
        assert_eq!(Exercise::parse_in("12.000 + 500", es).unwrap().answer, r(12500, 1));
        assert_eq!(Exercise::parse_in("2,5 + 0.25", es).unwrap().answer, r(11, 4));
        assert_eq!(Exercise::parse_in("19.50 / (1 - 25%)", es).unwrap().answer, r(26, 1));
        assert_eq!(Exercise::parse_in("1,000 + 250", en).unwrap().answer, r(1250, 1));
        assert_eq!(Exercise::parse_in("2.375 + 1", en).unwrap().answer, r(27, 8));
        // "3.500" in Spanish is three and a half or three thousand five hundred.
        assert!(Exercise::parse_in("3.500 + 1", es).is_none());
        // Without a comma or a point there is nothing to tell apart.
        for expression in ["3/4 + 1/8", "2 1/2 x 4", "(1/2 + 1/3) : 2", "tres cuartos más un octavo"] {
            assert_eq!(Exercise::parse_in(expression, es), Exercise::parse(expression), "{expression}");
        }
    }

    // Regression: #528. The reader passed over a sign it did not know, and read
    // another exercise: 3² + 4² as 3 + 4, 3 + .5 as 3 + 5, √9 + 1 as 9 + 1.
    #[test]
    fn a_sign_the_reader_would_pass_over_leaves_the_exercise_unchecked() {
        for language in ["es", "en"] {
            let read =
                |expression: &str| Exercise::parse_in(expression, notation(language)).map(|e| e.answer);
            for expression in [
                "3² + 4²",
                "2²",
                "5 × 10²",
                "(3 + 4)²",
                "2^-3",
                "10^-2 + 1",
                "3 + .5",
                ".5 + .25",
                "3 + ,5",
                "-.5 × 2",
                "√9 + 1",
                "√(9) × 2",
                "2½ + 1",
                "1 ¼ + 2",
                "3! + 1",
                "10 ‰",
                "１2 + 1",
            ] {
                assert_eq!(read(expression), None, "{expression} in {language}");
            }
            // Punctuation says nothing of the value, and a decimal mark between digits is read.
            for (expression, expected) in [
                ("3 + 4.", r(7, 1)),
                ("6 × 4 = ?", r(24, 1)),
                ("¿3 + 4?", r(7, 1)),
                ("4 · 5", r(20, 1)),
                ("0,5 + 0.25", r(3, 4)),
                ("3 - - 2", r(5, 1)),
                ("19.50 / (1 - 25%)", r(26, 1)),
            ] {
                assert_eq!(read(expression), Some(expected), "{expression} in {language}");
            }
        }
    }

    /// A small generator with a fixed seed: the same exercises on every run.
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

        fn pick<T: Copy>(&mut self, items: &[T]) -> T {
            items[self.below(items.len() as u64) as usize]
        }
    }

    /// An exact value of the reference: lowest terms, positive denominator, 128 bits.
    fn exact(n: i128, d: i128) -> (i128, i128) {
        let (mut a, mut b) = (n.abs(), d.abs());
        while b != 0 {
            (a, b) = (b, a % b);
        }
        (n / a * d.signum(), d.abs() / a)
    }

    #[derive(Clone, Copy)]
    enum Leaf {
        Whole(i128),
        /// Hundredths or tenths: the number and how many decimals it is written with.
        Decimal(i128, u32),
        Percent(i128),
        Mixed(i128, i128, i128),
    }

    enum Tree {
        Leaf(Leaf),
        Negative(Box<Tree>),
        Apply(char, Box<Tree>, Box<Tree>),
    }

    fn tree(random: &mut Random, leaves: u64) -> Tree {
        let node = if leaves == 1 {
            Tree::Leaf(match random.below(10) {
                0 => Leaf::Decimal(i128::from(random.below(10_000)), 1 + random.below(2) as u32),
                1 => Leaf::Percent(1 + i128::from(random.below(200))),
                2 => {
                    let d = 2 + i128::from(random.below(11));
                    Leaf::Mixed(
                        1 + i128::from(random.below(5)),
                        1 + i128::from(random.below(d as u64 - 1)),
                        d,
                    )
                }
                3 => Leaf::Whole(i128::from(random.below(1_001))),
                _ => Leaf::Whole(i128::from(random.below(21))),
            })
        } else {
            let left = 1 + random.below(leaves - 1);
            let op = random.pick(&['+', '-', '*', '/']);
            Tree::Apply(op, Box::new(tree(random, left)), Box::new(tree(random, leaves - left)))
        };
        if random.below(12) == 0 { Tree::Negative(Box::new(node)) } else { node }
    }

    /// The tree's exact value and the largest numerator or denominator met on
    /// the way to it, worked out from the tree. None when it divides by zero.
    fn work_out(tree: &Tree) -> Option<((i128, i128), i128)> {
        let found = match tree {
            Tree::Leaf(Leaf::Whole(n)) => (*n, 1),
            Tree::Leaf(Leaf::Decimal(n, places)) => exact(*n, 10_i128.pow(*places)),
            Tree::Leaf(Leaf::Percent(p)) => exact(*p, 100),
            Tree::Leaf(Leaf::Mixed(w, n, d)) => exact(w * d + n, *d),
            Tree::Negative(inner) => {
                let ((n, d), largest) = work_out(inner)?;
                return Some(((-n, d), largest));
            }
            Tree::Apply(op, left, right) => {
                let (left, right) = (work_out(left), work_out(right));
                let (((a, b), l), ((c, d), r)) = (left?, right?);
                let found = match op {
                    '+' => exact(a * d + c * b, b * d),
                    '-' => exact(a * d - c * b, b * d),
                    '*' => exact(a * c, b * d),
                    _ if c == 0 => return None,
                    _ => exact(a * d, b * c),
                };
                return Some((found, l.max(r).max(found.0.abs()).max(found.1)));
            }
        };
        Some((found, found.0.abs().max(found.1)))
    }

    fn level(tree: &Tree) -> u8 {
        match tree {
            Tree::Apply('+' | '-', ..) => 1,
            Tree::Apply(..) => 2,
            _ => 3,
        }
    }

    /// The tree as a tutor might write it on a board: ×, x or ·, a minus or a
    /// dash, the session's decimal mark, spaces or none, and parentheses that
    /// change nothing. Where reading left to right with the usual precedence
    /// would make another tree, the parentheses are always there.
    fn write(tree: &Tree, mark: char, random: &mut Random, out: &mut String) {
        match tree {
            Tree::Leaf(Leaf::Whole(n)) => out.push_str(&n.to_string()),
            Tree::Leaf(Leaf::Decimal(n, places)) => {
                let scale = 10_i128.pow(*places);
                out.push_str(&format!("{}{mark}{:0width$}", n / scale, n % scale, width = *places as usize));
            }
            Tree::Leaf(Leaf::Percent(p)) => out.push_str(&format!("{p}%")),
            Tree::Leaf(Leaf::Mixed(w, n, d)) => out.push_str(&format!("{w} {n}/{d}")),
            Tree::Negative(inner) => {
                out.push(random.pick(&['-', '-', '−', '–']));
                // One sign, before a number or a parenthesis.
                operand(inner, !matches!(**inner, Tree::Leaf(_)), mark, random, out);
            }
            Tree::Apply(op, left, right) => {
                let own = level(tree);
                operand(left, level(left) < own, mark, random, out);
                out.push_str(random.pick(&["", " ", " "]));
                out.push(match op {
                    '+' => '+',
                    '-' => random.pick(&['-', '-', '−', '–']),
                    '*' => random.pick(&['*', '×', 'x', '·']),
                    _ => '/',
                });
                out.push_str(random.pick(&["", " ", " "]));
                // After a slash a mixed number lends its whole part to the slash: 3 / 2 1/2.
                let mixed = *op == '/' && matches!(**right, Tree::Leaf(Leaf::Mixed(..)));
                operand(right, level(right) <= own || mixed, mark, random, out);
            }
        }
    }

    fn operand(tree: &Tree, needed: bool, mark: char, random: &mut Random, out: &mut String) {
        if needed || random.below(15) == 0 {
            out.push('(');
            write(tree, mark, random, out);
            out.push(')');
        } else {
            write(tree, mark, random, out);
        }
    }

    // The arithmetic of every exercise the tutor poses, against a reference
    // written here: 20,000 exercises from a fixed seed, generated as trees,
    // written as on a board and worked out exactly from the tree, never from
    // the text. A value must be the exact one, and a division by zero gives
    // none. Beyond 31 bits along the way none is allowed and a wrong value is
    // not. Each is written again with a sign the reader would pass over, and
    // then it is no exercise.
    #[test]
    fn generated_exercises_are_worked_out_exactly_or_not_at_all() {
        const PASSED_OVER: [&str; 11] = ["²", "³", "¹", "√", "∛", "½", "¼", "!", "‰", "٣", "１"];
        let mut random = Random(0x5eed_a817);
        let (mut worked_out, mut by_zero, mut beyond, mut unread) = (0, 0, 0, 0);
        let mut failures = Vec::new();
        for case in 0..20_000 {
            let (language, mark) =
                if case % 2 == 0 { ("es", random.pick(&[',', ',', '.'])) } else { ("en", '.') };
            let leaves = 1 + random.below(6);
            let generated = tree(&mut random, leaves);
            let mut text = String::new();
            write(&generated, mark, &mut random, &mut text);
            if random.below(10) == 0 {
                text = random.pick(&["¿{}?", "{} = ?", "{} ="]).replace("{}", &text);
            }
            let read = |text: &str| {
                Exercise::parse_in(text, notation(language))
                    .map(|e| (i128::from(e.answer.numerator()), i128::from(e.answer.denominator())))
            };
            let given = read(&text);
            match work_out(&generated) {
                None if given.is_none() => by_zero += 1,
                Some((expected, _)) if given == Some(expected) => worked_out += 1,
                Some((_, largest)) if given.is_none() && largest > i128::from(i32::MAX) => beyond += 1,
                expected => {
                    failures.push(format!("{text:?} in {language}: read {given:?}, expected {expected:?}"))
                }
            }
            // The same exercise with a sign the reader would pass over.
            let at =
                random.pick(&text.char_indices().map(|(at, _)| at).chain([text.len()]).collect::<Vec<_>>());
            let mut with_sign = text.clone();
            with_sign.insert_str(at, random.pick(&PASSED_OVER));
            unread += 1;
            if let Some(given) = read(&with_sign) {
                failures.push(format!("{with_sign:?} in {language}: read {given:?}, expected nothing"));
            }
            // And with a decimal mark that has no digit before it: ".5" is not 5.
            let digits: Vec<usize> = text
                .char_indices()
                .filter(|&(at, c)| c.is_ascii_digit() && !text[..at].ends_with(|c: char| c.is_ascii_digit()))
                .map(|(at, _)| at)
                .collect();
            let mut with_mark = text.clone();
            with_mark.insert(random.pick(&digits), random.pick(&['.', ',']));
            unread += 1;
            if let Some(given) = read(&with_mark) {
                failures.push(format!("{with_mark:?} in {language}: read {given:?}, expected nothing"));
            }
        }
        eprintln!(
            "20000 exercises: {worked_out} worked out exactly, {beyond} refused beyond 31 bits, \
             {by_zero} refused for a division by zero; {unread} written with a sign passed over, all refused"
        );
        assert!(
            failures.is_empty(),
            "{} failed, the first:\n{}",
            failures.len(),
            failures[..failures.len().min(20)].join("\n")
        );
    }
}
