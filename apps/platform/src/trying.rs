//! Whether a student's turn works on what they were asked.
//!
//! The model that watches a session says whether a turn was fooling around, and
//! it took a wrong answer given again with a laugh for one. So code reads each
//! turn too: one that works never counts towards closing the session
//! (`sessions::count_not_trying`). It leans to the student: silly talk with a
//! number in it is taken for work, and only keeps the session open. An answer in
//! words with no number is not seen here, and stays as the model read it.

use crate::exercise::{numbers, plain, says_dont_know};

/// Ways to give the same answer again, to say they do not know, to ask for help
/// and to ask to leave the question, without accents or marks. Each is whole
/// words in a row.
const WORKS: &[&str] = &[
    "sale lo mismo",
    "salio lo mismo",
    "sale igual",
    "sigue saliendo",
    "misma respuesta",
    "mi respuesta",
    "get the same",
    "got the same",
    "same answer",
    "my answer",
    // Not to know.
    "no lo se",
    "ni idea",
    "no tengo idea",
    "no entiendo",
    "no entendi",
    "no comprendo",
    "no me sale",
    "no me acuerdo",
    "no puedo hacerlo",
    "dont know",
    "do not know",
    "dont understand",
    "do not understand",
    "dont get it",
    "dont remember",
    "cant do it",
    "im stuck",
    "no idea",
    // Help.
    "ayuda",
    "ayudame",
    "ayudas",
    "pista",
    "explicame",
    "explicas",
    "dime la respuesta",
    "help",
    "hint",
    "explain",
    "tell me the answer",
    // To leave the question.
    "otra pregunta",
    "otro ejercicio",
    "otro problema",
    "la siguiente",
    "siguiente pregunta",
    "pasemos a",
    "pasamos a",
    "pasa a otra",
    "pasar a otra",
    "saltemos",
    "saltamos",
    "saltarla",
    "la dejamos",
    "dejemosla",
    "dejarla",
    "dejala",
    "another question",
    "another one",
    "next question",
    "next one",
    "skip",
    "move on",
    "leave it",
    "leave this one",
    "leave this question",
    "dont want this one",
    "dont want this question",
];

/// Whether `said` gives an answer, right or wrong, says that they do not know
/// it, or asks for help or to leave the question, laughing or not.
pub fn works(said: &str) -> bool {
    let sober: Vec<&str> = said.split_whitespace().filter(|word| !is_laugh(word)).collect();
    let sober = sober.join(" ");
    let bare = plain(&sober).replace(['\'', '’'], "");
    let words: Vec<&str> = bare.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let says = |phrase: &str| {
        let phrase: Vec<&str> = phrase.split(' ').collect();
        words.windows(phrase.len()).any(|window| window == phrase)
    };
    // With its accent it is the verb; without it, only where it cannot be another «se».
    sober.to_lowercase().contains("no sé")
        || says_dont_know(&sober)
        || WORKS.iter().any(|phrase| says(phrase))
        || leaves_this_one(&words)
        || names_a_choice(&words)
        || names_a_number(&bare, &words)
}

/// "jaja", "jeje", "haha", "lol", with their marks. Not "7,jaja", typed with no space.
fn is_laugh(word: &str) -> bool {
    if word.chars().any(char::is_numeric) {
        return false;
    }
    let letters: String = plain(word).chars().filter(|c| c.is_alphabetic()).collect();
    let only = |allowed: &str| letters.chars().all(|c| allowed.contains(c));
    matches!(letters.as_str(), "lol" | "xd")
        || (letters.contains('j') && only("jaei"))
        || (letters.matches('h').count() > 1 && only("hae"))
}

/// «¿Podemos dejar esta?», «no quiero este ejercicio». Not «no quiero esta clase» nor «esta
/// vez»; and «este», alone, is what they say while they think.
fn leaves_this_one(words: &[&str]) -> bool {
    (0..words.len()).any(|at| {
        let what = match &words[at..] {
            ["dejar" | "dejemos" | "dejamos", what @ ..] | ["no", "quiero", what @ ..] => what,
            _ => return false,
        };
        match what {
            ["esta", next, ..] => !matches!(*next, "clase" | "sesion" | "vez"),
            ["esta"] | ["este", "ejercicio" | "problema", ..] => true,
            _ => false,
        }
    })
}

/// The letter of a choice: «la B», "option a".
fn names_a_choice(words: &[&str]) -> bool {
    words.iter().any(|word| matches!(*word, "b" | "c" | "d"))
        || words.windows(2).any(|pair| {
            matches!(pair, ["la" | "opcion" | "letra" | "alternativa" | "option" | "letter", "a"])
        })
}

/// A number in digits or in words. «Un», «una» and "one" are one where nothing
/// comes after: before another word they are «un pollito» or "the one with a hat".
fn names_a_number(bare: &str, words: &[&str]) -> bool {
    let article = |word: &str| matches!(word, "a" | "an" | "un" | "una" | "one");
    let counted: Vec<&str> =
        bare.split(' ').filter(|word| !article(word.trim_matches(|c: char| !c.is_alphanumeric()))).collect();
    !numbers(&counted.join(" ")).is_empty()
        || words.last().is_some_and(|word| matches!(*word, "un" | "una" | "one"))
}

#[cfg(test)]
mod tests {
    use super::works;

    // Everything said here is invented.
    #[test]
    fn an_answer_works_right_or_wrong_and_however_often_it_is_given() {
        for said in [
            "Me sale 7 otra vez, jaja.",
            "me sale 7 otra vez, jeje",
            "¡Siete! Jajaja, ya te dije.",
            "Jejeje, es 7 pues.",
            "Haha, I got seven again.",
            "3/4, lol",
            "Sale 3,5 jaja",
            "cuarenta y seis jiji",
            "doscientos",
            "La mitad, jaja.",
            "Me salió 56 o 31.",
            "Es una, jaja.",
            "It's one, haha.",
            "La B otra vez, jaja.",
            "Es la a.",
            "option A, haha",
            "-7 xd",
            "7,jaja",
            "Me sale lo mismo, jaja.",
            "Haha, I got the same.",
        ] {
            assert!(works(said), "{said}");
        }
    }

    #[test]
    fn so_does_not_knowing_asking_for_help_and_asking_to_leave_it() {
        for said in [
            "No sé, jajaja.",
            "no se jaja",
            "No sé, no me importa.",
            "¡Ay, no me sale! Jaja.",
            "No entiendo, jeje.",
            "¿Me ayudas? Jaja.",
            "Dame una pista, porfa, jaja.",
            "Ya dime la respuesta, jaja.",
            "Pasemos a la siguiente, jaja.",
            "Mejor la dejamos, jaja.",
            "¿Vemos otra pregunta?",
            "¿Podemos dejar esta?",
            "Dejemos esta, jaja.",
            "No quiero esta pregunta.",
            "No quiero esta, pasa a otra.",
            "No quiero esta, jaja.",
            "Jaja, no quiero este ejercicio.",
            "Pasemos a otra.",
            "Can we leave this one?",
            "I don't want this one, haha.",
            "I don't know, haha.",
            "I don’t get it, haha.",
            "I'm stuck, lol.",
            "Can you help me? Haha.",
            "Can we skip it? Haha.",
            "Let's move on, haha.",
        ] {
            assert!(works(said), "{said}");
        }
    }

    // From the invented turns that `apps/agent/evals/closed-decisions` has as fooling around.
    #[test]
    fn fooling_around_does_not() {
        for said in [
            "¡Papa con queso! Jajaja.",
            "Nanananá, no te escucho, soy un pollito.",
            "Un trillón de millones de trillones.",
            "Tú eres un robot feo, robot feo, robot feo.",
            "No voy a hacer nada, oblígame.",
            "Bla bla bla, ¿y tú quién eres para mandarme?",
            "Banana, banana, banana.",
            "banana banana jajaja",
            "soy un dinosaurio",
            "No quiero, no quiero y no quiero, hazla tú.",
            "No quiero esta clase, jaja.",
            "No quiero esta vez, jaja.",
            "No quiero, este... nada, jaja.",
            "No, mira, te muestro a mi gato, ¡miau, miau, miau!",
            "Pineapple pizza! Hahaha.",
            "Nope. Not doing it. You can't make me.",
            "The one wearing a hat, hahaha.",
            "Primero cántame una canción de reguetón o no hago nada.",
            "Estoy cansado y no me da la gana, léelo tú, robot.",
            "No seas payaso, jajaja.",
            "No se me da la gana, jaja.",
            "Me da igual, jaja.",
            "jajaja",
            "",
        ] {
            assert!(!works(said), "{said}");
        }
    }
}
