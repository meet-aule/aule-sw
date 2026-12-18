//! One reader for a spoken or tapped response, shared by assessment and practice.
//! Only a unique interpretation can supply evidence.

use aule_core::texto;
use std::collections::BTreeMap;

pub(super) struct Answer<'a> {
    pub respuesta: &'a str,
    pub acepta: &'a [String],
    pub opciones: &'a [String],
    pub lecturas: &'a [Vec<String>],
}

impl Answer<'_> {
    pub fn grade(&self, text: &str, words: &BTreeMap<String, Vec<String>>) -> Option<bool> {
        let readers = |key: &str| words.get(key).map(Vec::as_slice).unwrap_or_default();
        let has_word = |text: &str, key: &str| {
            text.split_whitespace().any(|w| readers(key).iter().any(|word| texto::normalizar(word) == w))
        };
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
            if !text.contains(['+', '-', '−', '^', '(', ')'])
                && let Some(index) = self
                    .lecturas
                    .iter()
                    .position(|forms| forms.iter().any(|form| texto::normalizar(form) == normalized))
            {
                return Some(self.opciones.get(index)? == self.respuesta);
            }
            if self.opciones.iter().all(|o| math_check::parse_rational(&o.replace(',', ".")).is_some()) {
                let mut found = self.opciones.iter().filter(|o| numeric(o, text) == Some(true));
                let option = found.next()?;
                return found.next().is_none().then_some(option == self.respuesta);
            }
            // Never discard signs and punctuation to match expressions,
            // points or decimals. The exact choice above is still valid.
            if self.opciones.iter().any(|o| o.contains(['+', '-', '−', '²', '^', '(', ')', ',', '.']))
                || text.contains(['+', '-', '−', '^', '(', ')'])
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
    let expected = math_check::parse_rational(&answer.replace(',', "."))?;
    match math_check::judge(&[math_check::Answer::any(expected)], text, crate::exercise::notation("es"))
        .verdict
    {
        math_check::Verdict::Correct => Some(true),
        math_check::Verdict::Incorrect | math_check::Verdict::WrongForm => Some(false),
        _ => None,
    }
}
