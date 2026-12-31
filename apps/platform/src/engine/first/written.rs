//! What is written for going over a question of the exam, beside how the sheet
//! puts it (`exam::OnSheet`): hints, one more like it, and a mistake said for
//! the student to correct. The agent says these word for word and follows them
//! in code (`aule_agent.review`), so they are checked when the package loads.

use std::collections::BTreeSet;

use serde::Deserialize;
use serde::de::IgnoredAny;
use serde_json::{Value, json};

use super::super::visuals;

/// The most words of a hint and of the question that shows the mistake.
const MAX_WORDS: usize = 25;
/// The most words of the mistake, with what it says before it.
const MAX_TRY_WORDS: usize = 32;
/// The most words of the question like it, which is also read on the board.
const MAX_ALIKE_WORDS: usize = 35;
/// The most words of what is right, which closes the question.
const MAX_TRUTH_WORDS: usize = 40;
/// The most characters for each of those words, on average.
const MAX_WORD_CHARS: usize = 8;
/// The most characters of its short writing for the board: one line of it.
const MAX_SHOWN_CHARS: usize = 60;
const MAX_KEY_CHARS: usize = 60;
const MAX_ACCEPTED: usize = 6;
/// Over the mistake on the board: it is a try of the tutor's, not a fact.
const TRY: &str = "Aule lo intenta: ¿está bien?";

/// One more question like it, with its own drawing and hint.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Alike {
    texto: String,
    respuesta: String,
    /// Other ways to say the same answer.
    #[serde(default)]
    acepta: Vec<String>,
    figura: Option<Value>,
    /// Its short writing for the board, where the spoken one reads badly.
    en_pantalla: Option<String>,
    pista: String,
    /// For the content's own checks.
    #[serde(rename = "verificar")]
    _verificar: Option<IgnoredAny>,
}

/// A mistake said for the student to correct.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Teach {
    pub dice: String,
    /// The question that shows it is wrong.
    comprueba: String,
    /// What is right, said in the end whatever the student answers.
    verdad: String,
    /// The right value a student may correct it with. The mistake may give it
    /// too, as one of the values it compares.
    respuesta: String,
    /// Other ways to say it.
    #[serde(default)]
    acepta: Vec<String>,
    /// For the content's own checks.
    #[serde(rename = "verificar")]
    _verificar: Option<IgnoredAny>,
}

pub(super) fn is_hint(text: &str) -> bool {
    is_said(text, MAX_WORDS)
}

fn is_said(text: &str, most: usize) -> bool {
    (1..=most).contains(&text.split_whitespace().count())
        && text.chars().count() <= most * MAX_WORD_CHARS
        && !text.contains(['{', '}'])
}

fn is_shown(text: &str) -> bool {
    !text.trim().is_empty() && text.chars().count() <= MAX_SHOWN_CHARS && !text.contains(['{', '}'])
}

/// Whether the agent can read an answer against this key: it holds a number or
/// a name, and neither a sign, which is heard in many ways, nor a yes or a no.
fn is_key(text: &str) -> bool {
    let text = text.trim();
    text.chars().any(char::is_alphanumeric)
        && text.chars().count() <= MAX_KEY_CHARS
        && !text.contains(['-', '−', '{', '}'])
        && !["sí", "si", "no"].contains(&text.to_lowercase().as_str())
}

/// Whether an answer and the other ways to say it can all be read.
fn are_keys(key: &str, others: &[String]) -> bool {
    others.len() <= MAX_ACCEPTED && is_key(key) && others.iter().all(|other| is_key(other))
}

/// Whether a hint says the right number, when the question itself does not.
pub(super) fn gives_away(hint: &str, key: &str, text: &str) -> bool {
    let key = numbers(key);
    !key.is_empty() && key.is_subset(&numbers(hint)) && !key.is_subset(&numbers(text))
}

/// The numbers of a text as written: "3/4" and "2,5" are one each.
fn numbers(text: &str) -> BTreeSet<&str> {
    text.split(|c: char| !c.is_ascii_digit() && !matches!(c, '/' | '.' | ','))
        .map(|number| number.trim_matches(['/', '.', ',']))
        .filter(|number| !number.is_empty())
        .collect()
}

impl Alike {
    pub fn valid(&self) -> bool {
        is_said(&self.texto, MAX_ALIKE_WORDS)
            && self.show().is_some()
            && self.en_pantalla.as_ref().is_none_or(|shown| is_shown(shown))
            && are_keys(&self.respuesta, &self.acepta)
            && is_hint(&self.pista)
            && !gives_away(&self.pista, &self.respuesta, &self.texto)
    }

    pub fn figure(&self) -> Option<&Value> {
        self.figura.as_ref()
    }

    /// Its drawing, as a sheet's question has it, else its words as written for
    /// the board.
    fn show(&self) -> Option<Value> {
        let words = self.en_pantalla.as_ref().unwrap_or(&self.texto);
        self.figura.clone().or_else(|| visuals::statement(None, words))
    }

    pub fn told(&self) -> Value {
        json!({
            "text": self.texto,
            "right": self.respuesta,
            "accepts": self.acepta,
            "show": self.show(),
            "hint": self.pista,
        })
    }
}

impl Teach {
    pub fn valid(&self) -> bool {
        is_said(&self.dice, MAX_TRY_WORDS)
            && is_said(&self.comprueba, MAX_WORDS)
            && is_said(&self.verdad, MAX_TRUTH_WORDS)
            && are_keys(&self.respuesta, &self.acepta)
            && self.shows_try().is_some()
            && self.shows_truth().is_some()
    }

    fn shows_try(&self) -> Option<Value> {
        visuals::statement(Some(TRY), &self.dice)
    }

    fn shows_truth(&self) -> Option<Value> {
        visuals::statement(None, &self.verdad)
    }

    pub fn told(&self) -> Value {
        json!({
            "says": self.dice,
            "asks": self.comprueba,
            "truth": self.verdad,
            "right": self.respuesta,
            "accepts": self.acepta,
            "show": self.shows_try(),
            "show_truth": self.shows_truth(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn alike(change: impl FnOnce(&mut Value)) -> bool {
        let mut alike = json!({
            "texto": "Hay 6 cajas con 4 lápices cada una. ¿Cuántos lápices hay?",
            "respuesta": "24", "acepta": ["dos docenas"], "pista": "¿Cuántos lápices hay en 2 cajas?",
        });
        change(&mut alike);
        serde_json::from_value::<Alike>(alike).is_ok_and(|alike| alike.valid())
    }

    fn teach(change: impl FnOnce(&mut Value)) -> bool {
        let mut teach = json!({
            "dice": "Yo digo que 6 por 4 es 10.", "comprueba": "¿Cuánto es 4 más 4?",
            "verdad": "6 por 4 es 24: son 6 grupos de 4.", "respuesta": "24",
        });
        change(&mut teach);
        serde_json::from_value::<Teach>(teach).is_ok_and(|teach| teach.valid())
    }

    #[test]
    fn what_is_said_has_a_length_and_a_key_that_can_be_read() {
        assert!(alike(|_| ()) && teach(|_| ()));
        let words = |many: usize| vec!["dos"; many].join(" ");
        assert!(alike(|a| a["texto"] = json!(words(35))) && !alike(|a| a["texto"] = json!(words(36))));
        assert!(alike(|a| a["pista"] = json!(words(25))) && !alike(|a| a["pista"] = json!(words(26))));
        assert!(teach(|t| t["verdad"] = json!(words(40))) && !teach(|t| t["verdad"] = json!(words(41))));
        for (key, most) in [("dice", 32), ("comprueba", 25)] {
            assert!(teach(|t| t[key] = json!(words(most))), "{key}");
            assert!(!teach(|t| t[key] = json!(words(most + 1))), "{key}");
        }
        for bad in ["", " ", "?", "-24", "Sí", "no", "{n}"] {
            assert!(!alike(|a| a["respuesta"] = json!(bad)), "{bad}");
            assert!(!alike(|a| a["acepta"] = json!([bad])), "{bad}");
            assert!(!teach(|t| t["respuesta"] = json!(bad)), "{bad}");
            assert!(!teach(|t| t["acepta"] = json!([bad])), "{bad}");
        }
        for good in ["5/7", "agudo", "2,5", "235 cm"] {
            assert!(alike(|a| a["respuesta"] = json!(good)) && teach(|t| t["respuesta"] = json!(good)));
        }
        assert!(!alike(|a| a["acepta"] = json!(vec!["24"; 7])));
        assert!(
            teach(|t| t["acepta"] = json!(vec!["24"; 6])) && !teach(|t| t["acepta"] = json!(vec!["24"; 7]))
        );
        // A misspelt key is no text left out in silence.
        assert!(!alike(|a| a["acepto"] = json!(["24"])) && !teach(|t| t["dise"] = json!("x")));
    }

    #[test]
    fn the_board_has_its_drawing_or_its_short_writing_and_the_checks_stay_here() {
        let told = |change: fn(&mut Value)| {
            let mut alike = json!({
                "texto": "2 por 9 es lo mismo que 6 por un número. ¿Cuál?", "respuesta": "3",
                "pista": "¿Cuánto es 2 por 9?", "verificar": "2*9/6",
            });
            change(&mut alike);
            let alike: Alike = serde_json::from_value(alike).unwrap();
            assert!(alike.valid());
            alike.told()
        };
        assert_eq!(told(|_| ())["show"]["lines"], json!(["2 por 9 es lo mismo que 6 por un número. ¿Cuál?"]));
        let short = told(|a| a["en_pantalla"] = json!("2 × 9 = 6 × □"));
        assert_eq!(short["show"], json!({ "kind": "exercise", "lines": ["2 × 9 = 6 × □"] }));
        assert_eq!(short["text"], "2 por 9 es lo mismo que 6 por un número. ¿Cuál?");
        let drawn = told(|a| {
            a["en_pantalla"] = json!("2 × 9 = 6 × □");
            a["figura"] = json!({ "kind": "circles", "rows": [[3, 9]] });
        });
        assert_eq!(drawn["show"]["kind"], "circles");
        assert!(alike(|a| a["en_pantalla"] = json!("9 ".repeat(30))));
        for bad in [" ".into(), "9 ".repeat(31), "{n} + 2".into()] {
            assert!(!alike(|a| a["en_pantalla"] = json!(bad)), "{bad}");
        }
        assert!(teach(|t| t["verificar"] = json!("6*4")));
        for told in [short, drawn] {
            assert!(!told.to_string().contains("verificar") && !told.to_string().contains("2*9"));
        }
    }

    #[test]
    fn a_hint_does_not_say_the_answer() {
        assert!(!alike(|a| a["pista"] = json!("Son 24, ¿no?")));
        assert!(gives_away("Mira: 3/4.", "3/4", "¿Qué parte está pintada?"));
        assert!(!gives_away("Hay 4 partes y 3 pintadas.", "3/4", "¿Qué parte está pintada?"));
        // A number the question gives is no secret, nor has a name any.
        assert!(!gives_away("Empieza por el 12.", "12", "¿Cuál es mayor, 12 o 9?"));
        assert!(!gives_away("Cuenta los lados.", "rombo", "¿Qué figura es?"));
    }
}
