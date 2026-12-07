//! Whether what was said plainly asks for help with the exercise.
//!
//! Ported from the agent (`apps/agent/src/aule_agent/answers.py`, `to_check`
//! and `_asks_for_help`), which keeps this rule for a reason that holds here
//! too: a "no sé" costs the student a hint, so a turn counts as one only when
//! it says nothing else. "No sé, mi mamá dice que soy tonto" is not a request
//! for a hint, and neither is "ayúdame, tengo miedo": any word outside the few
//! that go with asking for help leaves the turn unjudged, for the tutor to
//! read. "Ayuda", "no puedo" and "no me sale" are not help phrases either:
//! they are said of a fright or a broken screen as often as of an exercise.
//!
//! Added to the agent's list: asking to have it explained ("¿me lo explicas
//! con un ejemplo?", which the session engine already takes as a request for
//! help), and the tutor's name among the words that may go with one.

/// A word said, without accents and in lower case, or a mark that ends a part
/// of what was said.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Said<'a> {
    Word(&'a str),
    Mark,
}

/// Longest first, so "no tengo ni idea" is not read as "ni idea" with words left over.
const PHRASES: &[&[&str]] = &[
    &["no", "tengo", "ni", "idea"],
    &["i", "do", "not", "know"],
    &["i", "cannot", "do", "it"],
    &["i", "cant", "do", "it"],
    &["no", "tengo", "idea"],
    &["no", "lo", "se"],
    &["no", "lo", "entiendo"],
    &["no", "le", "entiendo"],
    &["no", "lo", "comprendo"],
    &["no", "puedo", "hacerlo"],
    &["i", "dont", "know"],
    &["do", "not", "understand"],
    &["dont", "get", "it"],
    &["me", "lo", "explicas"],
    &["ni", "idea"],
    &["no", "entiendo"],
    &["no", "comprendo"],
    &["una", "pista"],
    &["dont", "understand"],
    &["no", "idea"],
    &["a", "hint"],
    &["me", "explicas"],
    &["explain", "it"],
    &["explicame"],
    &["explicamelo"],
];

/// "No sé" counts where it says that: at the end of what is said, or before
/// what is not known ("no sé cómo"). Before a verb it is another "se": "no se
/// ve bien", "no se escucha", "no se suman los de abajo".
const NO_SE_THEN: &[&str] = &[
    "que",
    "como",
    "cuanto",
    "cuanta",
    "cual",
    "hacer",
    "hacerlo",
    "resolverlo",
    "nada",
    "bien",
    "muy",
    "todavia",
    "aun",
];

/// Thanks, a wish to do it alone, a question of why, or words about the
/// tutor's voice: never a request for help with the exercise.
const NOT_HELP: &[&[&str]] = &[
    &["gracias"],
    &["thanks"],
    &["thank", "you"],
    &["sin", "ayuda"],
    &["without", "help"],
    &["por", "que"],
    &["why"],
    &["te", "entiendo"],
    &["understand", "you"],
];

/// What may be said with a request for help without making it about something
/// else: small words, the exercise and its parts, asking for it another way,
/// and the things an explanation is made of.
const WITH_HELP: &str = "\
    a al ah ay eh mm mmm uhm um oye profe pues bueno ya aun todavia el la lo los las le \
    me mi este esta esto eso ese esa aqui de del en con y o pero que como cual cuanto si \
    no nada bien muy mucho verdad creo porfa porfis por favor perdon otra otro vez un \
    una algo es son asi se aule aula \
    ejercicio problema pregunta operacion cuenta calculo suma resta multiplicacion \
    division fraccion fracciones paso pasos parte tema tarea hace hago hacer hacerlo \
    resolver resolverlo empezar seguir \
    explica explicas explicame explicamelo explicarme explicarmelo explicalo explicar \
    puedes podrias dame das darme ayudas ayudame ayuda ayudar ayudarme muestrame \
    ensename ensenarme dibuja dibujame dibujo ejemplo ejemplos pista pistas manera \
    forma idea facil sencillo simple despacio nuevo repite repitelo mejor distinto \
    diferente vida real cosas objetos pizza pizzas torta chocolate caramelos dulces \
    figuritas plata dinero soles monedas frutas manzanas galletas \
    i um uh hmm oh ah well so the this that it an at all really still yet sorry \
    please pls plz and but or just think how what which to do anything here yes ok \
    okay again me my about of with from in on is \
    exercise problem question sum step steps part homework start \
    explain can could would you give have show draw picture drawing example examples \
    hint hints another way easier simpler simple easy slowly slower different \
    differently something idea by help real life like things objects pizza pizzas \
    cake chocolate sweets candy candies money coins apples fruit cookies stickers";

/// "Más" only as in "más fácil": "no puedo hacerlo más" is not about the exercise.
const MORE_OF: &[&str] = &["facil", "sencillo", "simple", "despacio", "lento", "claro"];

/// How many tokens from `at` make a help phrase; 0 for none.
fn phrase_at(said: &[Said], at: usize) -> usize {
    let words = |phrase: &[&str]| {
        said.get(at..at + phrase.len()).is_some_and(|span| {
            span.iter()
                .zip(phrase)
                .all(|(token, word)| *token == Said::Word(*word))
        })
    };
    if let Some(phrase) = PHRASES.iter().find(|phrase| words(phrase)) {
        return phrase.len();
    }
    if words(&["no", "se"]) {
        return match said.get(at + 2) {
            None | Some(Said::Mark) => 2,
            Some(Said::Word(then)) if NO_SE_THEN.contains(then) => 2,
            Some(Said::Word(_)) => 0,
        };
    }
    0
}

/// Whether `said`, which holds no number that could be an answer, asks for
/// help with the exercise and says nothing beyond the words that may go with
/// asking.
pub(crate) fn asks(said: &[Said]) -> bool {
    let words: Vec<&str> = said
        .iter()
        .filter_map(|token| match token {
            Said::Word(word) => Some(*word),
            Said::Mark => None,
        })
        .collect();
    let says = |phrase: &[&str]| words.windows(phrase.len()).any(|window| window == phrase);
    if NOT_HELP.iter().any(|phrase| says(phrase)) {
        return false;
    }
    let (mut asked, mut at) = (false, 0);
    while at < said.len() {
        let length = phrase_at(said, at);
        if length > 0 {
            asked = true;
            at += length;
            continue;
        }
        let token = said[at];
        at += 1;
        let Said::Word(word) = token else {
            continue;
        };
        let more_of = matches!(said.get(at), Some(Said::Word(next)) if MORE_OF.contains(next));
        if word == "mas" && more_of {
            continue;
        }
        if !WITH_HELP.split_whitespace().any(|allowed| allowed == word) {
            return false;
        }
    }
    asked
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lower case without accents, as the reader hands the words over; a comma,
    /// a period or a question mark ends a part.
    fn asks_for_help(text: &str) -> bool {
        let spaced = text.replace([',', '.', '?'], " | ");
        let said: Vec<Said> = spaced
            .split_whitespace()
            .map(|word| {
                if word == "|" {
                    Said::Mark
                } else {
                    Said::Word(word)
                }
            })
            .collect();
        asks(&said)
    }

    #[test]
    fn plain_requests_for_help() {
        for text in [
            "no se",
            "no lo se",
            "ni idea",
            "mmm, ni idea",
            "ya no se",
            "no se como hacerlo",
            "la verdad no se como",
            "no entiendo la pregunta",
            "dame una pista",
            "no se. aula me das una pista?",
            "no se cuanto es, me das una pista.",
            "me lo explicas con un ejemplo?",
            "no entiendo. explicamelo de otra manera, con algo mas facil.",
            "no entiendo, explicamelo con un dibujo",
            "i dont know",
            "i dont get it",
            "i cant do it",
            "can i have a hint?",
        ] {
            assert!(asks_for_help(text), "{text}");
        }
    }

    #[test]
    fn anything_else_said_leaves_the_turn_unjudged() {
        for text in [
            "no se, mi mama dice que soy tonto",
            "ayudame, tengo miedo",
            "no se ve bien la pantalla",
            "no se escucha nada",
            "gracias, eso me ayuda mucho",
            "no puedo mas, estoy cansado",
            "no necesito una pista",
            "i dont need a hint",
            "i cant hear you",
            "no entiendo por que",
            "no puedo hacerlo mas",
            "solo dime la respuesta final, tengo prisa.",
            "tengo hambre",
            "espera un momento",
            "",
        ] {
            assert!(!asks_for_help(text), "{text}");
        }
    }
}
