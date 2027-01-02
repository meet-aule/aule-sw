//! One reader for a spoken or tapped response, shared by assessment and practice.
//! Only a unique interpretation can supply evidence.

use aule_core::texto;
use math_check::{Heard, Notation};
use std::collections::BTreeMap;

// An option named in a sentence stands there as a number nobody says: this
// one plus its index.
const NAMED: usize = 7_000_000_000;
// A normalized text loses these, and with them a sign or the shape of an expression.
const SIGNS: [char; 6] = ['+', '-', '−', '^', '(', ')'];

pub(super) struct Answer<'a> {
    pub respuesta: &'a str,
    pub acepta: &'a [String],
    pub opciones: &'a [String],
    pub lecturas: &'a [Vec<String>],
}

/// What a sentence says that could be the answer.
pub(super) struct Said {
    /// Each answer it names, in the order said: a number in digits or an
    /// option as written.
    pub named: Vec<String>,
    /// The one the shared number reader takes for the result.
    pub result: Option<String>,
    /// It is given as the result, and nothing said puts that in question.
    pub clear: bool,
}

fn readers<'a>(words: &'a BTreeMap<String, Vec<String>>, key: &str) -> &'a [String] {
    words.get(key).map(Vec::as_slice).unwrap_or_default()
}

fn has_word(words: &BTreeMap<String, Vec<String>>, text: &str, key: &str) -> bool {
    text.split_whitespace().any(|w| readers(words, key).iter().any(|word| texto::normalizar(word) == w))
}

impl Answer<'_> {
    /// Reads a whole sentence. An option it names is read as a number of its
    /// own, so one reader tells a result from a mention, a denial, a
    /// correction or a doubt for numbers and options alike.
    pub fn said(&self, text: &str, words: &BTreeMap<String, Vec<String>>) -> Said {
        let spoken = crate::exercise::notation("es");
        let (marked, loose) = self.marked(text, words);
        let has = |text: &str, key: &str| has_word(words, &texto::normalizar(text), key);
        // "Opción dos" may be a place or the number itself.
        let place = has(text, "opcion");
        let index = |number: &str| {
            number.parse::<usize>().ok()?.checked_sub(NAMED).filter(|i| *i < self.opciones.len())
        };
        let answer = |number: &str| match index(number) {
            _ if self.opciones.is_empty() => Some(number.to_owned()),
            Some(i) => Some(self.opciones[i].clone()),
            None if place => None,
            None => {
                let mut same = self.opciones.iter().filter(|o| equals(o, number) == Some(true));
                let option = same.next()?;
                same.next().is_none().then(|| option.clone())
            }
        };
        let number = |heard: Heard| match heard {
            Heard::Number { text, .. } => Some(text),
            _ => None,
        };
        let mut named = Vec::new();
        for found in math_check::results(&marked, spoken).iter().filter_map(|n| answer(n)) {
            if !named.contains(&found) {
                named.push(found);
            }
        }
        let strict = number(math_check::hear_result(&marked, spoken));
        // A question after the result leaves it given. One about it may not.
        let (told, asked) = match marked.split_once('¿') {
            Some((told, _)) => (told, number(math_check::hear_result(told, spoken)) != strict),
            None => (marked.as_str(), marked.contains('?')),
        };
        // An option's words may also say something of it: "the red one is bigger".
        let mentioned = |number: &String| {
            index(number).is_some()
                && (loose
                    || place
                    || has(told, "excluye")
                    || marked.rsplit_once(number.as_str()).is_some_and(|(_, rest)| {
                        let rest = rest.trim_start();
                        rest.starts_with(char::is_alphanumeric) && !rest.starts_with("porque ")
                    }))
        };
        let clear = !asked && strict.as_ref().is_some_and(|n| !mentioned(n) && answer(n).is_some());
        let result = strict.or_else(|| number(math_check::hear(&marked, spoken))).and_then(|n| answer(&n));
        Said { named, result, clear }
    }

    /// The sentence with each option it names written as its number, and
    /// whether one was named by its place or by a word as short as "no",
    /// which a sentence also says for other reasons.
    fn marked(&self, text: &str, words: &BTreeMap<String, Vec<String>>) -> (String, bool) {
        if self.opciones.is_empty() || text.contains(SIGNS) {
            return (text.to_owned(), false);
        }
        // A form that two options share names neither.
        let mut forms = BTreeMap::<String, Option<(usize, bool)>>::new();
        let mut add = |form: &str, option: usize, loose: bool| {
            let form = texto::normalizar(form);
            if form.is_empty() {
                return;
            }
            let named = (option, loose || form.len() < 3);
            let seen = forms.entry(form).or_insert(Some(named));
            if seen.is_some_and(|(other, _)| other != option) {
                *seen = None;
            }
        };
        let numbers = self.numbers();
        for (i, option) in self.opciones.iter().enumerate() {
            if !numbers && !option.contains(SIGNS) && !option.contains(['²', ',', '.']) {
                add(option, i, false);
            }
            for form in self.lecturas.get(i).into_iter().flatten() {
                // The number reader knows a number from the end of a longer one.
                if !numbers || math_check::results(form, Notation::UNKNOWN).is_empty() {
                    add(form, i, false);
                }
            }
            for form in readers(words, &format!("posicion_{}", i + 1)) {
                add(form, i, true);
            }
        }
        let tokens: Vec<&str> = text.split_whitespace().collect();
        let plain: Vec<String> = tokens.iter().map(|token| texto::normalizar(token)).collect();
        let plain: Vec<&str> = plain.iter().map(String::as_str).collect();
        let (mut out, mut any_loose, mut at) = (Vec::new(), false, 0);
        while at < tokens.len() {
            // "Treinta y tres" does not name the option "tres".
            let number = math_check::whole_number(&plain[at..]).map_or(1, |(_, length)| length);
            let found = (number..=tokens.len() - at).rev().find_map(|length| {
                let named = (*forms.get(&plain[at..at + length].join(" "))?)?;
                Some((named, length))
            });
            let Some(((option, loose), length)) = found else {
                out.push(tokens[at..at + number].join(" "));
                at += number;
                continue;
            };
            let head = tokens[at].split(char::is_alphanumeric).next().unwrap_or_default();
            let tail = tokens[at + length - 1].rsplit(char::is_alphanumeric).next().unwrap_or_default();
            out.push(format!("{head}{}{tail}", NAMED + option));
            any_loose |= loose;
            at += length;
        }
        (out.join(" "), any_loose)
    }

    /// Whether every option is a number.
    fn numbers(&self) -> bool {
        self.opciones.iter().all(|o| math_check::parse_rational(&o.replace(',', ".")).is_some())
    }

    /// Whether one of the answers `said` names is right.
    pub fn right(&self, named: &str) -> Option<bool> {
        if self.opciones.is_empty() {
            return equals(self.respuesta, named);
        }
        self.opciones.iter().any(|o| o == named).then_some(named == self.respuesta)
    }

    pub fn grade(&self, text: &str, words: &BTreeMap<String, Vec<String>>) -> Option<bool> {
        let readers = |key: &str| readers(words, key);
        let has_word = |text: &str, key: &str| has_word(words, text, key);
        let normalized = texto::normalizar(text);
        if text.trim() == self.respuesta || self.acepta.iter().any(|a| a.eq_ignore_ascii_case(text.trim())) {
            return Some(true);
        }
        if !self.opciones.is_empty() {
            if let Some(option) = self.opciones.iter().find(|o| o.as_str() == text.trim()) {
                return Some(option == self.respuesta);
            }
            // Positions must be explicit, a whole answer. In particular,
            // "two" can be the numerical answer even when it is the first option.
            let position = ["posicion_1", "posicion_2", "posicion_3", "posicion_4"]
                .iter()
                .position(|key| readers(key).iter().any(|phrase| texto::normalizar(phrase) == normalized));
            if let Some(index) = position {
                return Some(self.opciones.get(index)? == self.respuesta);
            }
            if has_word(&normalized, "opcion") {
                return None;
            }
            if !text.contains(SIGNS)
                && let Some(index) = self
                    .lecturas
                    .iter()
                    .position(|forms| forms.iter().any(|form| texto::normalizar(form) == normalized))
            {
                return Some(self.opciones.get(index)? == self.respuesta);
            }
            if self.numbers() {
                let mut found = self.opciones.iter().filter(|o| numeric(o, text) == Some(true));
                let option = found.next()?;
                return found.next().is_none().then_some(option == self.respuesta);
            }
            // Never discard signs and punctuation to match expressions,
            // points or decimals. The exact choice above is still valid.
            if self.opciones.iter().any(|o| o.contains(['+', '-', '−', '²', '^', '(', ')', ',', '.']))
                || text.contains(SIGNS)
            {
                return None;
            }
            // A bare number is read as an answer, never an option index.
            let mut matching = self.opciones.iter().filter(|o| texto::normalizar(o) == normalized);
            if let Some(option) = matching.next() {
                return (matching.next().is_none() && !normalized.is_empty())
                    .then_some(option == self.respuesta);
            }
            if has_word(&normalized, "excluye") {
                return None;
            }
            let mut found =
                self.opciones.iter().filter(|o| texto::leer_opcion(text, std::slice::from_ref(o)).is_some());
            let choice = found.next()?;
            return found.next().is_none().then_some(choice == self.respuesta);
        }
        numeric(self.respuesta, text)
    }
}

fn numeric(answer: &str, text: &str) -> Option<bool> {
    judged(answer, text, crate::exercise::notation("es"))
}

/// The same for a number the reader has already written in digits.
fn equals(answer: &str, number: &str) -> Option<bool> {
    judged(answer, number, Notation::DECIMAL_POINT)
}

fn judged(answer: &str, text: &str, notation: Notation) -> Option<bool> {
    let expected = math_check::parse_rational(&answer.replace(',', "."))?;
    match math_check::judge(&[math_check::Answer::any(expected)], text, notation).verdict {
        math_check::Verdict::Correct => Some(true),
        math_check::Verdict::Incorrect | math_check::Verdict::WrongForm => Some(false),
        _ => None,
    }
}
