//! One reader for a spoken or tapped response, shared by assessment and practice.
//! Only a unique interpretation can supply evidence.

use aule_core::texto;
use math_check::{Heard, Notation};
use std::collections::{BTreeMap, BTreeSet};

// An option named in a sentence stands there as a number nobody says: this
// one plus its index.
const NAMED: usize = 7_000_000_000;
// A normalized text loses these, and with them a sign or the shape of an expression.
const SIGNS: [char; 6] = ['+', '-', '−', '^', '(', ')'];
/// What ends a clause after its last word.
const ENDS: [char; 6] = ['.', ',', ';', ':', '!', '?'];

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
    /// One was named by a part of its words. Another option may fit better.
    pub part: bool,
    /// The one the shared number reader takes for the result or, when none is
    /// named, the only option with words of its own in the sentence.
    pub result: Option<String>,
    /// It is given as the result, and nothing said puts that in question.
    pub clear: bool,
}

/// An option as a sentence may name it.
#[derive(Clone, Copy)]
struct Form {
    option: usize,
    /// By its place or a word as short as "no", also said for other reasons.
    loose: bool,
    /// By one of its clauses and not the whole.
    part: bool,
}

fn readers<'a>(words: &'a BTreeMap<String, Vec<String>>, key: &str) -> &'a [String] {
    words.get(key).map(Vec::as_slice).unwrap_or_default()
}

fn has_word(words: &BTreeMap<String, Vec<String>>, text: &str, key: &str) -> bool {
    text.split_whitespace().any(|w| readers(words, key).iter().any(|word| texto::normalizar(word) == w))
}

/// The words of a text as two texts are compared, with a number in digits
/// however it was said, and how many words of the text each one takes.
fn plain(text: &str) -> Vec<(String, usize)> {
    let words: Vec<String> = text.split_whitespace().map(texto::normalizar).collect();
    let words: Vec<&str> = words.iter().map(String::as_str).collect();
    let (mut out, mut at) = (Vec::new(), 0);
    while at < words.len() {
        let (word, length) = math_check::whole_number(&words[at..])
            .map_or_else(|| (words[at].to_owned(), 1), |(number, length)| (number.to_string(), length));
        out.push((word, length));
        at += length;
    }
    out
}

fn joined(words: &[(String, usize)]) -> String {
    words.iter().map(|(word, _)| word.as_str()).filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ")
}

/// A form of an option under its words. One that two options share names neither.
fn add(forms: &mut BTreeMap<String, Option<Form>>, text: &str, form: Form) {
    let words = joined(&plain(text));
    if words.is_empty() {
        return;
    }
    let loose = form.loose || texto::normalizar(text).len() < 3;
    let seen = forms.entry(words).or_insert(Some(Form { loose, ..form }));
    if seen.is_some_and(|other| other.option != form.option) {
        *seen = None;
    }
}

impl Answer<'_> {
    /// Reads a whole sentence. An option it names is read as a number of its
    /// own, so one reader tells a result from a mention, a denial, a
    /// correction or a doubt for numbers and options alike.
    pub fn said(&self, text: &str, words: &BTreeMap<String, Vec<String>>) -> Said {
        let spoken = crate::exercise::notation("es");
        let (marked, loose, part) = self.marked(text, words);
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
        // Typed, it may only have the mark that closes it: "creo que 12, no?".
        let question = marked.find('¿').or_else(|| {
            let before = &marked[..marked.find('?')?];
            Some(before.rfind(", ").max(before.rfind(". ")).unwrap_or(0))
        });
        let told = &marked[..question.unwrap_or(marked.len())];
        let asked = question.is_some() && number(math_check::hear_result(told, spoken)) != strict;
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
        let result = result.or_else(|| self.close(text).filter(|_| named.is_empty()));
        Said { named, part, result, clear }
    }

    /// The only option with words of its own in the sentence. Numbers and
    /// short words are left out, as said for other reasons.
    fn close(&self, text: &str) -> Option<String> {
        let words = |text: &str| -> BTreeSet<String> {
            let own = |word: &String| word.len() > 2 && !word.starts_with(|c: char| c.is_ascii_digit());
            plain(text).into_iter().map(|(word, _)| word).filter(own).collect()
        };
        let options: Vec<_> = self.opciones.iter().map(|option| words(option)).collect();
        let mut found = BTreeSet::new();
        for word in words(text) {
            let mut having = (0..options.len()).filter(|i| options[*i].contains(&word));
            if let (Some(option), None) = (having.next(), having.next()) {
                found.insert(option);
            }
        }
        let option = found.pop_first()?;
        found.is_empty().then(|| self.opciones[option].clone())
    }

    /// The sentence with each option it names written as its number, and
    /// whether one was named loosely or by a part.
    fn marked(&self, text: &str, words: &BTreeMap<String, Vec<String>>) -> (String, bool, bool) {
        if self.opciones.is_empty() || text.contains(SIGNS) {
            return (text.to_owned(), false, false);
        }
        let (mut forms, mut clauses) = (BTreeMap::new(), BTreeMap::new());
        let numbers = self.numbers();
        for (option, text) in self.opciones.iter().enumerate() {
            let whole = Form { option, loose: false, part: false };
            if !numbers && !text.contains(SIGNS) && !text.contains('²') {
                // Without the mark inside it, "2,5 m" has the words of another number.
                let marks =
                    |part: &[&str]| part.iter().any(|word| word.trim_end_matches(ENDS).contains([',', '.']));
                let words: Vec<&str> = text.split_whitespace().collect();
                if !marks(&words) {
                    add(&mut forms, text, whole);
                }
                for clause in words.split_inclusive(|word| word.ends_with(ENDS)) {
                    // A number alone is one of the sentence, not a part of "2, 4, 6".
                    if !marks(clause) && clause.iter().any(|word| word.contains(char::is_alphabetic)) {
                        add(&mut clauses, &clause.join(" "), Form { part: true, ..whole });
                    }
                }
            }
            for form in self.lecturas.get(option).into_iter().flatten() {
                // The number reader knows a number from the end of a longer one.
                if !numbers || math_check::results(form, Notation::UNKNOWN).is_empty() {
                    add(&mut forms, form, whole);
                }
            }
            for form in readers(words, &format!("posicion_{}", option + 1)) {
                add(&mut forms, form, Form { loose: true, ..whole });
            }
        }
        for (words, clause) in clauses {
            forms.entry(words).or_insert(clause);
        }
        let tokens: Vec<&str> = text.split_whitespace().collect();
        // "Treinta y tres" is one word here, and does not name the option "tres".
        let plain = plain(text);
        let (mut out, mut loose, mut part) = (Vec::new(), false, false);
        let (mut at, mut word) = (0, 0);
        while word < plain.len() {
            let found = (word + 1..=plain.len()).rev().find_map(|end| {
                let form = (*forms.get(&joined(&plain[word..end]))?)?;
                Some((form, end))
            });
            let end = found.map_or(word + 1, |(_, end)| end);
            let said = &tokens[at..at + plain[word..end].iter().map(|(_, length)| length).sum::<usize>()];
            out.push(match found {
                Some((form, _)) => {
                    loose |= form.loose;
                    part |= form.part;
                    let head = said[0].split(char::is_alphanumeric).next().unwrap_or_default();
                    let tail = said[said.len() - 1].rsplit(char::is_alphanumeric).next().unwrap_or_default();
                    format!("{head}{}{tail}", NAMED + form.option)
                }
                None => said.join(" "),
            });
            at += said.len();
            word = end;
        }
        (out.join(" "), loose, part)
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
