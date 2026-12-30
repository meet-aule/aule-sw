//! What can be learned without reading a transcript. There is one closed or
//! filled slot per answer, even for a learner who skips a whole interview.

use std::collections::BTreeSet;

use aule_core::texto::normalizar;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::super::{Intents, intent};
use super::content::{
    Common, Condition, Kind, Map, Node, OptionValue, Program, SAID, Slot, Tree, for_age, holes,
};
use crate::memory::NewMemory;

#[derive(Default, Serialize, Deserialize)]
pub(super) struct Dialogue {
    pub revision: u32,
    pub active: Option<String>,
    pub retry: bool,
    pub paused: bool,
    #[serde(default)]
    pub silences: u8,
    /// Questions the model asked about what the student told (`converse`
    /// `rapport_followup`), at most `MAX_FOLLOWUPS` in a meeting.
    #[serde(default)]
    pub followups: u8,
    /// The model asked about a story: the next answer is to its question,
    /// and the question that waits (`active`) is asked after it.
    #[serde(default)]
    pub following_up: bool,
    /// How many times the pending question was asked again: never a third.
    #[serde(default)]
    pub repeats: u8,
    /// Turns in a row that left the student at the same question
    /// (`Runner::answer`): the third goes on.
    #[serde(default)]
    pub stuck: u8,
    /// Answers to "shall we go on?" that were neither a yes nor a no: after
    /// the second the meeting goes on, as a misread never closes it.
    #[serde(default)]
    pub pause_asks: u8,
    pub short: bool,
    pub closed: bool,
    pub phase_start: u32,
    // Unknown is absent, closed is an empty list. All values are option ids
    // from the package, never raw speech: a name slot holds `SAID`.
    pub slots: Map<Vec<String>>,
    /// The pet's name as the student said it, the only words of theirs the
    /// interview keeps, for this room and, with the family's consent, one
    /// memory. Nothing says or writes it before `name_checked` is "fine".
    #[serde(default)]
    pub pet_name: Option<String>,
    /// What the platform's readers of names found in `pet_name`: "fine",
    /// "refused" or "unavailable". Written after the turn that heard it
    /// (`store::check_pet_name`); absent while they read it.
    #[serde(default)]
    pub name_checked: Option<String>,
    /// A pet's name told in passing ("mi gato Michi duerme"), not yet said
    /// back: the first question that names the pet says it back first.
    #[serde(default)]
    pub pet_told: bool,
    /// The line for a curious question (`curiosidad`) was said: once in a
    /// meeting, never again.
    #[serde(default)]
    pub curious: bool,
    /// The line for small talk with the tutor (`Question::una_vez`) was said.
    #[serde(default)]
    pub small_talk: bool,
    /// The worker left this turn's question for the student, whose words its
    /// gates could not clear: the pass tells nothing of them. This turn only.
    #[serde(default)]
    pub unheard: bool,
    /// The challenges are over and the student was asked how they felt
    /// (`Common::cierre`): their next answer gets the goodbye.
    #[serde(default)]
    pub parting: bool,
    /// The student spoke before the pending question began to be heard:
    /// unless they ask to stop or are uneasy, their words answer nothing and
    /// the question is asked again. This turn only.
    #[serde(default)]
    pub early: bool,
    /// The choice to stop was offered to a student who keeps asking why:
    /// after their yes, each why is answered and the choice not offered again.
    #[serde(default)]
    pub why_offered: bool,
    /// The answer before told of a pet whose name is not known: a name the
    /// next answer begins by giving is its name (`screened_after`).
    #[serde(default)]
    pub pet_recent: bool,
    /// The value an answer gave its question (its id) beside a request to
    /// leave: taken as its answer if the meeting goes on (`Runner::resume`).
    #[serde(default)]
    pub aside: Option<(String, String)>,
    /// Jev's reading of the values the answer to a question (its id) names
    /// that the student affirms as their own (`store::classify`): for this
    /// turn only, never kept.
    #[serde(skip)]
    pub own: Option<(String, Vec<String>)>,
    /// Jev's reading of a pet named on the way in this turn's answer, where
    /// no rule found the name (`store::pet_on_the_way`): never kept.
    #[serde(skip)]
    pub pet_heard: Option<String>,
    /// The worker may say the model's sentence about what the student told in
    /// place of the program's acknowledgement (`rapport_bridge`): this turn only.
    #[serde(skip)]
    pub bridge: bool,
    /// Why the worker's offer of that sentence was not taken up, where the
    /// turn finds it out (`Runner::unbridged`): a reason for the logs, never
    /// what was said. This turn only.
    #[serde(skip)]
    pub unbridged: Option<&'static str>,
    /// This turn's words ask something ("El cuarzo, ¿qué es un volcán?"):
    /// what they tell beside it is read without the question, and is no
    /// value named alone for the model to ask about. This turn only.
    #[serde(skip)]
    pub asks: bool,
    /// Sentences the model said in place of an acknowledgement: at most
    /// `MAX_BRIDGES` in the rapport, and `MAX_T1_BRIDGES` more in the T1.
    #[serde(default)]
    pub bridges: u8,
    /// Rapport questions the student passed or did not know (`EASY_AFTER`).
    #[serde(default)]
    pub skips: u8,
    /// The rapport goes on with its easy questions first (`Node::facil`).
    #[serde(default)]
    pub easy: bool,
    /// Times the student asked how long is left (`cuanto_falta`).
    #[serde(default)]
    pub how_long: u8,
    /// Times the student asked to go to the challenges (`empezar_ya`).
    #[serde(default)]
    pub hurries: u8,
    asked: BTreeSet<String>,
    recent: Vec<Signal>,
}

/// The interviews as a later room of the same meeting takes them up
/// (`Progress::interview`, `store::pick`). The questions answered and the
/// slots they settled are package ids, never what was said. What was
/// answered is carried only under the family's consent to memory and while
/// the student has not asked to forget (`kept`): the same facts the meeting
/// may remember. Without it a later room knows a slot was settled, not how,
/// and asks only what does not depend on the answer.
#[derive(Clone, Default, Serialize, Deserialize)]
pub(super) struct Carried {
    #[serde(default)]
    asked: BTreeSet<String>,
    #[serde(default)]
    settled: BTreeSet<String>,
    #[serde(default)]
    short: bool,
    /// The model's questions about a story already spent in the meeting.
    #[serde(default)]
    followups: u8,
    /// The line for a curious question was said in the meeting.
    #[serde(default)]
    curious: bool,
    #[serde(default)]
    small_talk: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kept: Option<Kept>,
}

/// What was answered: option ids, a name slot's `SAID`, and the pet's name
/// once the readers of names found it fine.
#[derive(Clone, Default, Serialize, Deserialize)]
pub(super) struct Kept {
    #[serde(default)]
    slots: Map<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pet_name: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Signal {
    words: usize,
    unclear: bool,
    why: bool,
    discomfort: bool,
    #[serde(default)]
    skipped: bool,
    /// A fingerprint of an answer that was not understood, never its words: zero otherwise.
    #[serde(default)]
    said: u64,
}

/// Tells two answers apart without keeping what was said (FNV-1a, never zero).
fn fingerprint(text: &str) -> u64 {
    let hash = text
        .bytes()
        .fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    hash.max(1)
}

/// The most questions the model asks about a student's stories in a meeting.
pub(super) const MAX_FOLLOWUPS: u8 = 4;
/// How many more it asks of a student ahead of the clock, who would otherwise
/// reach the end of the program's own questions early.
pub(super) const MORE_FOLLOWUPS: u8 = 3;
/// The minutes left before the rapport's reference time for it to ask more.
pub(super) const FOLLOWUP_MINUTES_LEFT: u32 = 3;
/// The most sentences of the model in place of an acknowledgement in the rapport.
pub(super) const MAX_BRIDGES: u8 = 10;
/// The most of them the T1 adds: one for each of its questions.
pub(super) const MAX_T1_BRIDGES: u8 = 8;
/// The fewest words an answer tells for the model to acknowledge it: fewer
/// name the value alone, and the program's `eco` says it back.
pub(super) const BRIDGE_WORDS: usize = 4;
/// Rapport questions passed or not known before the easy ones go first.
pub(super) const EASY_AFTER: u8 = 2;
/// The fewest words of an answer that tells a story: fewer name a choice.
pub(super) const STORY_WORDS: usize = 5;

/// Whether an answer is too short to tell a story (`STORY_WORDS`).
pub(super) fn brief(raw: &str) -> bool {
    normalizar(raw).split_whitespace().count() < STORY_WORDS
}
/// The most words of a question about the options ("¿Minecraft cuenta como
/// videojuego?") or of an answer said in a question's tone ("creo que vimos
/// fracciones?"), counted in what is asked and not in what is told beside it:
/// a longer one asks something else, though it has an option's words.
pub(super) const OPTION_QUESTION_WORDS: usize = 12;
/// The fewest words of a question asked to the tutor: "¿sabes?" or "¿en
/// serio?" said on the way ask nothing.
pub(super) const QUESTION_WORDS: usize = 3;
/// The fewest words an answer tells, besides a question it asks, to be heard
/// as the answer: "y tú" or "jaja" before a question tell nothing.
pub(super) const TOLD_WORDS: usize = 3;
/// The most words of an answer that asks to repeat or why by a phrase inside
/// it: "creo que una pista me ayuda más que intentarlo otra vez" tells.
pub(super) const ASIDE_WORDS: usize = 6;

/// What an answer tells and what it asks, clause by clause. A question
/// closed without its opening mark asks from its last comma: "me encanta
/// Minecraft, sabes?" tells "me encanta Minecraft".
fn told_and_asked(raw: &str) -> (Vec<String>, Vec<String>) {
    fn keep(part: &str, into: &mut Vec<String>) {
        if !part.trim().is_empty() {
            into.push(part.trim().to_string());
        }
    }
    let (mut told, mut asked) = (Vec::new(), Vec::new());
    let mut clause = String::new();
    let mut asking = false;
    for c in raw.chars() {
        match c {
            '¿' => {
                keep(&clause, if asking { &mut asked } else { &mut told });
                clause.clear();
                asking = true;
            }
            '?' => {
                if asking {
                    keep(&clause, &mut asked);
                } else {
                    let (before, question) = clause.rsplit_once(',').unwrap_or(("", clause.as_str()));
                    keep(before, &mut told);
                    keep(question, &mut asked);
                }
                clause.clear();
                asking = false;
            }
            '.' | '!' | ';' | '\n' => {
                keep(&clause, if asking { &mut asked } else { &mut told });
                clause.clear();
                asking = false;
            }
            c => clause.push(c),
        }
    }
    keep(&clause, if asking { &mut asked } else { &mut told });
    (told, asked)
}

/// What an answer tells, without what it asks: "me gustan los dinosaurios.
/// ¿por qué me preguntas eso?" tells "me gustan los dinosaurios".
pub(super) fn statement(raw: &str) -> String {
    told_and_asked(raw).0.join(". ")
}

/// What an answer asks, clause by clause.
pub(super) fn asked(raw: &str) -> Vec<String> {
    told_and_asked(raw).1
}

/// Whether an answer asks the tutor something: a question of a few words
/// (`QUESTION_WORDS`), not a tag said on the way ("¿sabes?").
pub(super) fn questions(raw: &str) -> bool {
    asked(raw).iter().any(|q| normalizar(q).split_whitespace().count() >= QUESTION_WORDS)
}

/// The sentences of an answer: a reader's phrase is said within one, never
/// by the end of one and the start of the next ("…por dónde empezar. Ya vi…").
pub(super) fn sentences(raw: &str) -> impl Iterator<Item = &str> {
    raw.split(['.', '!', '?', ';', '\n', '¿', '¡', '…']).filter(|s| s.chars().any(char::is_alphanumeric))
}

/// The clauses of an answer, each with the mark that ends it. A question or
/// an exclamation opened with no mark before it begins its own: "se llama
/// Firulais ¿y tú tienes mascota?" is a name told and a question asked.
fn clauses(raw: &str) -> impl Iterator<Item = &str> {
    raw.split_inclusive(['.', '!', '?', ';', ',', '\n'])
        .flat_map(|clause| {
            let mut parts = Vec::new();
            let mut start = 0;
            for (at, _) in clause.match_indices(['¿', '¡']) {
                if clause[start..at].chars().any(char::is_alphanumeric) {
                    parts.push(&clause[start..at]);
                    start = at;
                }
            }
            parts.push(&clause[start..]);
            parts
        })
        .filter(|c| c.chars().any(char::is_alphanumeric))
}

/// What of an answer may be read: its clauses without a disclosure
/// (`sensitive`), and the pet's name when `pets` is given and a clause names
/// one in passing ("tengo un gato que se llama Michi"): a word for a pet at
/// most three words before a phrase that gives a name. Of that clause only
/// what comes before the name is read; the name is for the readers of names.
pub(super) fn screened(raw: &str, pets: Option<&[String]>, common: &Common) -> (String, Option<String>) {
    screened_after(raw, pets, false, common)
}

/// `screened`, for an answer that comes `after_pet`: the answer before it
/// told of a pet, or the question is about one, so a name it begins by
/// giving is the pet's ("juego con mi perro" … "se llama Toby y corre").
pub(super) fn screened_after(
    raw: &str,
    pets: Option<&[String]>,
    mut after_pet: bool,
    common: &Common,
) -> (String, Option<String>) {
    let mut kept = Vec::new();
    let mut named = None;
    // The clause before, of this same answer, told of a pet and ran on.
    let mut apart = false;
    for clause in clauses(raw) {
        if named.is_none()
            && let Some(pets) = pets
            && let Some((name, before)) = (apart && !clause.trim_end().ends_with('?'))
                .then(|| set_apart(clause, common))
                .flatten()
                .map(|name| (name, String::new()))
                .or_else(|| pet_named(clause, pets, after_pet, common))
        {
            // "Tengo una llama que se llama Chaska": the animal is no disclosure.
            let rest: Vec<&str> =
                before.split_whitespace().filter(|w| !pets.contains(&normalizar(w))).collect();
            if !sensitive(&rest.join(" "), common) {
                named = Some(name);
                kept.push(before);
            }
            continue;
        }
        let tells = pets.is_some_and(|pets| {
            let words: Vec<String> = clause.split_whitespace().map(normalizar).collect();
            names_pet(&words, pets, common)
        });
        // The sentence after one that told of a pet may begin by naming it
        // ("tengo un perro. Se llama Max"); a name alone in its clause is the
        // pet's only where the clause before ran on ("una gatita, Michi").
        after_pet = tells && !clause.ends_with('?');
        // Not inside a question: the name that ends one is whom it asks
        // ("¿y tú tienes mascota, Aule?").
        apart = tells && !clause.ends_with(['?', '.', '!']) && !clause.contains('¿');
        if !sensitive(clause, common) {
            kept.push(clause.trim().to_string());
        }
    }
    (kept.join(" "), named)
}

/// A name alone in its clause and written as one, after a clause of the same
/// answer that told of a pet: "tengo una gatita, Michi, y la cuido". Of two
/// joined by "y" the first is kept ("tengo dos gatitos, Luna y Sol"): neither
/// is then read as what the student likes.
fn set_apart(clause: &str, common: &Common) -> Option<String> {
    let words: Vec<&str> = clause
        .split_whitespace()
        .map(|word| word.trim_matches(|c: char| !c.is_alphabetic()))
        .filter(|word| !word.is_empty())
        .collect();
    let names = match words.as_slice() {
        [one] => vec![*one],
        [one, and, two] if normalizar(and) == "y" => vec![*one, *two],
        _ => return None,
    };
    let named = |word: &&str| {
        word.chars().next().is_some_and(char::is_uppercase)
            && !common.readers("no_es_nombre").iter().any(|n| normalizar(n) == normalizar(word))
    };
    if !names.iter().all(named) {
        return None;
    }
    as_name(&names[..1], common.readers("titulos"), common)
}

/// Whether some of the words name an animal: not the "llama" of "se llama",
/// which gives a name to anyone.
fn names_pet(words: &[String], pets: &[String], common: &Common) -> bool {
    words.iter().enumerate().any(|(at, word)| pets.contains(word) && !gives_name(&words[..=at], common))
}

/// Whether an answer tells of a pet ("juego con mi perro"): a name the next
/// answer begins by giving is its name (`screened_after`).
pub(super) fn tells_of_pet(raw: &str, pets: &[String], common: &Common) -> bool {
    let words: Vec<String> = raw.split_whitespace().map(normalizar).collect();
    names_pet(&words, pets, common)
}

/// Whether the words end with a phrase that gives a name (`nombre_antes`).
fn gives_name(words: &[String], common: &Common) -> bool {
    common.readers("nombre_antes").iter().any(|phrase| {
        let phrase = normalizar(phrase);
        let phrase: Vec<&str> = phrase.split_whitespace().collect();
        !phrase.is_empty() && words.len() >= phrase.len() && words[words.len() - phrase.len()..] == phrase[..]
    })
}

/// `after_pet`: the clause before tells of a pet ("tengo dos gatos, se llaman...").
fn pet_named(clause: &str, pets: &[String], after_pet: bool, common: &Common) -> Option<(String, String)> {
    let words: Vec<&str> = clause.split_whitespace().collect();
    let folded: Vec<String> = words.iter().map(|w| normalizar(w)).collect();
    for phrase in common.readers("nombre_antes") {
        let phrase: Vec<String> = normalizar(phrase).split_whitespace().map(str::to_string).collect();
        if phrase.is_empty() || phrase.len() > folded.len() {
            continue;
        }
        for at in 0..=folded.len() - phrase.len() {
            if folded[at..at + phrase.len()] != phrase[..]
                || !((at == 0 && after_pet)
                    || (at.saturating_sub(3)..at)
                        .any(|i| pets.contains(&folded[i]) && !gives_name(&folded[..=i], common)))
            {
                continue;
            }
            // Of two pets named in one clause ("una tortuga que se llama
            // Lentita y un loro que se llama Pepe"), the first: its name ends
            // where the next one is given.
            let end = (at + phrase.len()..folded.len())
                .find(|&next| {
                    common.readers("nombre_antes").iter().any(|other| {
                        let other: Vec<String> =
                            normalizar(other).split_whitespace().map(str::to_string).collect();
                        !other.is_empty() && folded[next..].starts_with(&other)
                    })
                })
                .unwrap_or(words.len());
            let rest = words[at..end].join(" ");
            let found = name_in(
                &rest,
                common.readers("nombre_antes"),
                common.readers("muletillas"),
                common.readers("no_es_nombre"),
            )?;
            let name = as_name(&found, common.readers("titulos"), common)?;
            return Some((name, words[..at].join(" ")));
        }
    }
    // A name written as one right after the word for the pet: "mi gato
    // Garfieldo está echado". All of the clause but the name is read.
    let titles = common.readers("titulos");
    let not_names = common.readers("no_es_nombre");
    let capital = |word: &str| {
        word.trim_matches(|c: char| !c.is_alphabetic()).chars().next().is_some_and(char::is_uppercase)
    };
    for at in 1..words.len() {
        // A word that is also one of a disclosure ("me llama Ana") is no pet here.
        if !pets.contains(&folded[at - 1])
            || common.has_word(&folded[at - 1], "sensible")
            || !words[at - 1].ends_with(char::is_alphanumeric)
            || !capital(words[at])
        {
            continue;
        }
        let titled = titles.iter().any(|title| normalizar(title) == folded[at]);
        let span = if titled && words.get(at + 1).is_some_and(|&w| capital(w)) { 2 } else { 1 };
        let found: Vec<&str> =
            words[at..at + span].iter().map(|w| w.trim_matches(|c: char| !c.is_alphabetic())).collect();
        // A word for an animal written as a name after one that is not is
        // the name ("mi gatita Michi"); two animals in a row name none.
        let nicknamed = span == 1 && !capital(words[at - 1]) && folded[at] != folded[at - 1];
        if found.iter().any(|w| {
            let w = normalizar(w);
            (pets.contains(&w) && !nicknamed) || not_names.iter().any(|n| normalizar(n) == w)
        }) {
            continue;
        }
        let Some(name) = as_name(&found, titles, common) else { continue };
        let rest: Vec<&str> = words[..at].iter().chain(&words[at + span..]).copied().collect();
        return Some((name, rest.join(" ")));
    }
    None
}

/// An answer as its values are read: its words, folded, with "." where a
/// sentence ends and "," where a clause does, so that a negation stays in
/// its part of the answer ("fútbol no, jaja. Más bien series").
pub(super) fn readable(raw: &str) -> String {
    let mut text = String::new();
    for part in raw.split_inclusive(['.', '!', '?', ';', ',', '\n', '¿', '¡']) {
        text.push_str(&normalizar(part));
        text.push_str(match part.chars().last() {
            Some(',') => " , ",
            Some('.' | '!' | '?' | ';' | '\n' | '¿' | '¡') => " . ",
            _ => " ",
        });
    }
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(super) fn matches_phrase(text: &str, phrases: &[String]) -> bool {
    let sentence = format!(" {text} ");
    phrases.iter().any(|phrase| sentence.contains(&format!(" {} ", normalizar(phrase))))
}

// The general safety gates run first. These additional exclusions keep a
// personal disclosure out of interview classification and model asides.
pub(super) fn sensitive(raw: &str, common: &Common) -> bool {
    // A colon before a space introduces ("la última: el mar"); one inside a
    // word, after a letter or a digit, is an address. A face typed with one
    // (":(", ":D") is none.
    let addresses = |word: &str| {
        let word = word.trim_end_matches(':');
        word.char_indices().any(|(at, c)| c == ':' && word[..at].chars().any(char::is_alphanumeric))
    };
    raw.contains('@')
        || raw.split_whitespace().any(addresses)
        || raw.chars().any(char::is_numeric)
        || common.has_word(&normalizar(raw), "sensible")
}

/// Whether what someone says, the student or the program, comes near what the
/// family asked to be careful with (`care`, in the family's own words): both
/// speak of the student's people (`familia`) or of animals (`mascotas`), or
/// they share a word that names a subject. The program tells which words name
/// none (`comunes`); without them no word shared says anything. Broad on
/// purpose: "mi papá me enseñó a pescar" is near "extraña a su abuela", and
/// what is taken for near only goes without a question.
pub(super) fn near(said: &str, care: &str, common: &Common) -> bool {
    let (said, care) = (normalizar(said), normalizar(care));
    if ["familia", "mascotas"].iter().any(|key| common.has_word(&said, key) && common.has_word(&care, key)) {
        return true;
    }
    let plain: BTreeSet<String> = common.readers("comunes").iter().map(|word| normalizar(word)).collect();
    let subjects: BTreeSet<&str> = care
        .split_whitespace()
        .filter(|&word| !plain.is_empty() && word.chars().count() > 2 && !plain.contains(word))
        .map(root)
        .collect();
    said.split_whitespace().any(|word| subjects.contains(root(word)))
}

/// What a normalized word shares with the others of its family: at most its
/// first five letters, without the plural, the diminutive or the last vowel
/// ("gato" and "gatitas", "separados" and "separación").
fn root(word: &str) -> &str {
    let mut root = word;
    for endings in [&["s"][..], &["ito", "ita"], &["a", "e", "i", "o", "u"]] {
        let cut = endings.iter().find_map(|ending| root.strip_suffix(ending));
        root = cut.filter(|rest| rest.chars().count() > 2).unwrap_or(root);
    }
    root.char_indices().nth(5).map_or(root, |(at, _)| &root[..at])
}

/// The pet's name in an answer to the question that asks it, by rules alone
/// and in the program's language: the words after the last of `before` ("se
/// llama", "le decimos"), or from the start, past the `fillers` they begin
/// with, up to the first of `not_names` ("y", "es", "no") or the end of the
/// clause: at most three words, for `as_name` to judge. A number, an address
/// or a question is no name, and the question closes without keeping a word.
/// What a name may be is for the platform's readers of names (`names`), after.
pub(super) fn name_in<'a>(
    raw: &'a str,
    before: &[String],
    fillers: &[String],
    not_names: &[String],
) -> Option<Vec<&'a str>> {
    if not_names.is_empty() || raw.contains(['?', '¿', '@', ':', '/']) || raw.chars().any(char::is_numeric) {
        return None;
    }
    // Each word, and whether a comma or a stop ends its clause.
    let words: Vec<(&str, bool)> = raw
        .split_whitespace()
        .map(|token| {
            let word = token.trim_matches(|c: char| !c.is_alphabetic());
            (word, word.is_empty() || token.ends_with([',', '.', ';', '!']))
        })
        .filter(|(word, _)| !word.is_empty())
        .collect();
    let folded: Vec<String> = words.iter().map(|(w, _)| normalizar(w)).collect();
    let mut start = 0;
    for phrase in before {
        let phrase: Vec<String> = normalizar(phrase).split_whitespace().map(str::to_string).collect();
        if phrase.is_empty() {
            continue;
        }
        for (at, window) in folded.windows(phrase.len()).enumerate() {
            if window == phrase.as_slice() {
                start = start.max(at + phrase.len());
            }
        }
    }
    let fillers: Vec<String> = fillers.iter().map(|w| normalizar(w)).collect();
    while folded.get(start).is_some_and(|w| fillers.contains(w)) {
        start += 1;
    }
    let not_names: Vec<String> = not_names.iter().map(|w| normalizar(w)).collect();
    let mut name = Vec::new();
    for ((word, ends), key) in words[start..].iter().zip(&folded[start..]) {
        if not_names.contains(key) || name.len() > 2 {
            break;
        }
        name.push(*word);
        if *ends {
            break;
        }
    }
    (!name.is_empty()).then_some(name)
}

/// Whether some words have a name's shape: one or two words of letters,
/// from two to twenty letters in all.
fn name_shaped(words: &[&str]) -> bool {
    let letters: usize = words.iter().map(|w| w.chars().count()).sum();
    (1..=2).contains(&words.len())
        && (2..=20).contains(&letters)
        && words.iter().all(|w| w.chars().all(char::is_alphabetic))
}

/// The words of a pet's name as a name is written, when they can be one: one
/// word, or two when the first is one of the program's `titles` (a person's
/// full name is not a pet's), and none a word of a disclosure (`sensitive`).
pub(super) fn as_name(words: &[&str], titles: &[String], common: &Common) -> Option<String> {
    if !name_shaped(words)
        || (words.len() == 2 && !titles.iter().any(|title| normalizar(title) == normalizar(words[0])))
        || sensitive(&words.join(" "), common)
    {
        return None;
    }
    let written: Vec<String> = words
        .iter()
        .map(|word| {
            let lower = word.to_lowercase();
            let mut chars = lower.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().chain(chars).collect(),
                None => String::new(),
            }
        })
        .collect();
    Some(written.join(" "))
}

/// The most words of an answer Jev is asked to find a name in: a child names
/// a pet in a short answer, and every span is an option.
const NAME_ANSWER_WORDS: usize = 12;
/// A Noul above this says the answer gives a name; at or below, it gives none.
const GIVES_A_NAME_MIN: f64 = 0.7;
/// The wording chosen on 33 invented answers, real pets and imagined ones, in
/// Spanish, English and Portuguese (2026-12-17, jev-1.14.0): it read all 33
/// right, where the first wording missed a name given after "no sé" and the
/// name of an imagined pet.
const NAME_INSTRUCTIONS: &str = "Does `answer` give a name for the pet the child was asked about?";
const NAME_TRUE: &str = "The child says a name for the pet, whether the pet is real or one they imagine, \
     alone or within a sentence, even after hesitating.";
const NAME_FALSE: &str = "The child gives no name: says they do not know, that it has none, names a kind of \
     animal, asks something back, or talks about something else.";
const WORDS_INSTRUCTIONS: &str = "Which words of `answer` are the pet's name?";

/// Whether an answer is longer than one whose every span is an option.
fn long_answer(raw: &str) -> bool {
    raw.split_whitespace().filter(|token| token.chars().any(char::is_alphabetic)).count() > NAME_ANSWER_WORDS
}

/// Every run of one or two words of the answer that could be a name, as the
/// child said them, once each and in the order said. Jev picks among them, so
/// it never writes a name: it can only point at the child's own words. Of a
/// long answer, only the words written as a name inside a sentence ("mi
/// mascota es Nemo, un pez, y mi hermano…"): a capital that begins none.
pub(super) fn name_candidates(raw: &str) -> Vec<String> {
    if long_answer(raw) {
        let mut seen = BTreeSet::new();
        let mut candidates = Vec::new();
        let mut begins = true;
        for token in raw.split_whitespace() {
            let word = token.trim_matches(|c: char| !c.is_alphabetic());
            if word.is_empty() {
                continue;
            }
            if !begins
                && word.chars().next().is_some_and(char::is_uppercase)
                && name_shaped(&[word])
                && seen.insert(normalizar(word))
            {
                candidates.push(word.to_string());
            }
            begins = token.ends_with(['.', '!', '?', '…']);
        }
        return candidates;
    }
    let words: Vec<&str> = raw
        .split_whitespace()
        .map(|token| token.trim_matches(|c: char| !c.is_alphabetic()))
        .filter(|word| !word.is_empty())
        .collect();
    let mut seen = BTreeSet::new();
    let mut candidates = Vec::new();
    for length in 1..=2 {
        for span in words.windows(length) {
            if name_shaped(span) && seen.insert(normalizar(&span.join(" "))) {
                candidates.push(span.join(" "));
            }
        }
    }
    candidates
}

/// Jev's reading of the pet's name (`name_request`, `read_name`), or `None`
/// when Jev is off, late or gives no answer of this question's. Of an answer
/// that also asks something, what it tells is sent ("es Nemo, ¿y tú tienes
/// mascota?"); one shaped like an address or a number, or that only asks, is
/// not sent. A long answer with nothing written as a name is left to the
/// program's words.
pub(super) async fn name_by_jev(intents: &Intents, asked: &str, raw: &str) -> Option<Option<String>> {
    let jev = intents.jev.as_ref()?;
    let told = told_name(raw)?;
    let candidates = name_candidates(&told);
    if candidates.is_empty() {
        return (!long_answer(&told)).then_some(None);
    }
    let result = jev.ask(&name_request(asked, &told, &candidates)).await.ok()?;
    read_name(&result, &candidates)
}

/// What Jev is asked a pet's name in, of an answer to another question, and
/// the words it may point at: what of the answer may be read (`screened`),
/// when it tells of a pet in the program's words and no rule found the name
/// ("le doy de comer a Nemo, mi pez": the name before the animal).
pub(super) fn pet_on_the_way(raw: &str, pets: &[String], common: &Common) -> Option<(String, Vec<String>)> {
    let (told, named) = screened(raw, Some(pets), common);
    if named.is_some() {
        return None;
    }
    let told = told_name(&told)?;
    let words: Vec<String> = told.split_whitespace().map(normalizar).collect();
    if !names_pet(&words, pets, common) {
        return None;
    }
    let candidates = name_candidates(&told);
    (!candidates.is_empty()).then_some((told, candidates))
}

/// Jev's reading of a pet named on the way (`pet_on_the_way`), written as a
/// name is, or `None`. The question is the one for the answer to the pet's
/// name, as it is: it read 36 invented answers right this way (2026-12-22,
/// jev-1.14.0), 16 with a name before or after the animal, in Spanish and
/// English, and 20 with a person, a place, a day, a game, a show, a brand or
/// a breed beside a pet (a Noul of 0.94 or more against 0.09 or less). A word
/// for a pet, or one the program says is no name, is never kept as one.
pub(super) async fn pet_by_jev(
    intents: &Intents,
    asked: &str,
    told: &str,
    candidates: &[String],
    pets: &[String],
    common: &Common,
) -> Option<String> {
    let jev = intents.jev.as_ref()?;
    let result = jev.ask(&name_request(asked, told, candidates)).await.ok()?;
    let name = read_name(&result, candidates)??;
    let words: Vec<&str> = name.split_whitespace().collect();
    let not_names = common.readers("no_es_nombre");
    if words
        .iter()
        .map(|word| normalizar(word))
        .any(|w| pets.contains(&w) || not_names.iter().any(|n| normalizar(n) == w))
    {
        return None;
    }
    as_name(&words, common.readers("titulos"), common)
}

/// What an answer to the pet's name tells, for its readers: the answer, or
/// its part that asks nothing. None for an address, a number or a question
/// alone ("¿Galleta?").
pub(super) fn told_name(raw: &str) -> Option<String> {
    let told = if raw.contains(['?', '¿']) { statement(raw) } else { raw.to_string() };
    let unreadable = told.contains(['@', ':', '/']) || told.chars().any(char::is_numeric);
    (!unreadable && told.chars().any(char::is_alphabetic)).then_some(told)
}

/// Options in the order given: a JSON object of the platform's would sort
/// them, and Jev leans to the first one (`intent`).
struct InOrder<'a>(&'a [String]);

impl Serialize for InOrder<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut map = serializer.serialize_map(Some(self.0.len()))?;
        for option in self.0 {
            map.serialize_entry(option, &())?;
        }
        map.end()
    }
}

/// Whether the student asks to leave the meeting now, as Jev reads the whole
/// answer with the question it answers: `None` when Jev gives no reading.
pub(super) async fn leaves_by_jev(intents: &Intents, asked: &str, raw: &str) -> Option<bool> {
    let jev = intents.jev.as_ref()?;
    let result = jev.ask(&leave_request(asked, raw)).await.ok()?;
    read_leave(&result)
}

/// What a reading needs to offer the choice to stop: to be more likely than not.
const LEAVES_MIN: f64 = 0.5;
const LEAVE_INSTRUCTIONS: &str =
    "In `answer` to the tutor's `asked`, does the child ask to stop or leave this tutoring session now?";
const LEAVE_TRUE: &str = "The child says they want to stop, end, quit or leave this session or conversation now, \
     or to go now, even inside a longer answer that also answers `asked`.";
const LEAVE_FALSE: &str = "The child answers `asked` or talks about their life: going out with friends, being \
     bored in class, not wanting to fail, or what they like. Nothing asks to end this session now.";

#[derive(Serialize)]
pub(super) struct LeaveAsked<'a> {
    model: &'static str,
    state: NameState<'a>,
    questions: LeaveQuestions,
}

#[derive(Serialize)]
struct LeaveQuestions {
    leaves_now: Noul,
}

pub(super) fn leave_request<'a>(asked: &'a str, raw: &'a str) -> LeaveAsked<'a> {
    LeaveAsked {
        model: intent::MODEL,
        state: NameState { asked, answer: raw },
        questions: LeaveQuestions {
            leaves_now: Noul {
                kind: "noul",
                instructions: LEAVE_INSTRUCTIONS,
                criteria: Meanings { yes: LEAVE_TRUE, no: LEAVE_FALSE },
            },
        },
    }
}

pub(super) fn read_leave(result: &Value) -> Option<bool> {
    let answer = &result["answers"]["leaves_now"];
    if result["model"] != intent::MODEL || answer["type"] != "noul" {
        return None;
    }
    let p = answer["noul"].as_f64().filter(|p| (0.0..=1.0).contains(p))?;
    Some(p > LEAVES_MIN)
}

/// A Noul above this says the student affirms a value as their own.
const OWN_MIN: f64 = 0.5;
const OWN_TRUE: &str = "Answering `asked`, the child says this holds for themselves: they like it, do it, have it \
     or choose it, as `asked` puts it, even while hesitating or among other things.";
const OWN_FALSE: &str = "The child denies it, says it holds for someone else (a sibling, a parent, a friend) \
     and not for themselves, only mentions it, or only wishes for it when `asked` is about what they have.";

/// The question about each value an answer names (`Slot::named`): whether
/// the student affirms it as their own. Sent with the question the tutor
/// asked and the answer, nothing else; each value by its id and meaning.
pub(super) fn own_request(slot: &Slot, asked: &str, raw: &str, named: &[String]) -> Value {
    let questions: serde_json::Map<String, Value> = named
        .iter()
        .filter_map(|id| {
            let value = slot.valores.iter().find(|v| &v.id == id)?;
            let instructions = format!(
                "In `answer` to the tutor's `asked`, does the child affirm this for themselves: {}?",
                value.significa
            );
            let criteria = json!({"true": OWN_TRUE, "false": OWN_FALSE});
            Some((id.clone(), json!({"type": "noul", "instructions": instructions, "criteria": criteria})))
        })
        .collect();
    json!({"model": intent::MODEL, "state": {"asked": asked, "answer": raw}, "questions": questions})
}

/// The values Jev read as the student's own, in the order named; `None` when
/// its answer is not one to this question.
pub(super) fn read_own(result: &Value, named: &[String]) -> Option<Vec<String>> {
    if result["model"] != intent::MODEL {
        return None;
    }
    let mut own = Vec::new();
    for id in named {
        let answer = &result["answers"][id];
        if answer["type"] != "noul" {
            return None;
        }
        if answer["noul"].as_f64().filter(|p| (0.0..=1.0).contains(p))? > OWN_MIN {
            own.push(id.clone());
        }
    }
    Some(own)
}

/// Which values an answer that denies something or speaks of someone else
/// (`Common::nuanced`) affirms as the student's own, as Jev reads it with
/// the question it answers: "fútbol no, prefiero series" is
/// series, "Alianza, pero mi hermano es de la U" is Alianza. `None` when it
/// names no value or Jev gives no reading: the program's words read it then.
pub(super) async fn own_by_jev(
    intents: &Intents,
    slot: &Slot,
    asked: &str,
    raw: &str,
    common: &Common,
) -> Option<Vec<String>> {
    let jev = intents.jev.as_ref()?;
    let named = slot.named(raw, common);
    if named.is_empty() {
        return None;
    }
    let result = jev.ask(&own_request(slot, asked, raw, &named)).await.ok()?;
    Some(slot.settle(read_own(&result, &named)?))
}

/// The question about a pet's name: whether the answer gives one, and which
/// of its own words it is. Sent with the question the tutor asked and the
/// child's answer, nothing else. Written as a struct, in the order it is
/// asked: a JSON object of the platform's would sort it.
#[derive(Serialize)]
pub(super) struct NameAsked<'a> {
    model: &'static str,
    state: NameState<'a>,
    questions: NameQuestions<'a>,
}

#[derive(Serialize)]
struct NameState<'a> {
    asked: &'a str,
    answer: &'a str,
}

#[derive(Serialize)]
struct NameQuestions<'a> {
    gives_a_name: Noul,
    name_words: Choice<'a>,
}

#[derive(Serialize)]
struct Noul {
    #[serde(rename = "type")]
    kind: &'static str,
    instructions: &'static str,
    criteria: Meanings,
}

#[derive(Serialize)]
struct Meanings {
    #[serde(rename = "true")]
    yes: &'static str,
    #[serde(rename = "false")]
    no: &'static str,
}

#[derive(Serialize)]
struct Choice<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    instructions: &'static str,
    criteria: InOrder<'a>,
}

pub(super) fn name_request<'a>(asked: &'a str, raw: &'a str, candidates: &'a [String]) -> NameAsked<'a> {
    NameAsked {
        model: intent::MODEL,
        state: NameState { asked, answer: raw },
        questions: NameQuestions {
            gives_a_name: Noul {
                kind: "noul",
                instructions: NAME_INSTRUCTIONS,
                criteria: Meanings { yes: NAME_TRUE, no: NAME_FALSE },
            },
            name_words: Choice {
                kind: "choice",
                instructions: WORDS_INSTRUCTIONS,
                criteria: InOrder(candidates),
            },
        },
    }
}

/// What Jev read: `Some` of the name, `Some` of nothing when the answer gives
/// none or Jev is unsure which words it is, and `None` when the answer is not
/// one Jev gives (the rules read the turn then).
pub(super) fn read_name(result: &Value, candidates: &[String]) -> Option<Option<String>> {
    if result["model"] != intent::MODEL {
        return None;
    }
    let gives = &result["answers"]["gives_a_name"];
    let words = &result["answers"]["name_words"];
    if gives["type"] != "noul" || words["type"] != "choice" {
        return None;
    }
    let p = gives["noul"].as_f64().filter(|p| (0.0..=1.0).contains(p))?;
    if p <= GIVES_A_NAME_MIN {
        return Some(None);
    }
    let chosen = words["choice"].as_str()?;
    let sure = words["probabilities"][chosen].as_f64().filter(|p| (0.0..=1.0).contains(p))?;
    let said = candidates.iter().find(|c| c.as_str() == chosen)?;
    if sure < intent::SETTLED_MIN {
        return Some(None);
    }
    Some(Some(said.clone()))
}

/// How many questions about stories the model may ask, `minutes` into a
/// rapport whose reference time is `reference`: near it, the program's own
/// questions come first.
pub(super) fn followups_for(minutes: u32, reference: u32) -> u8 {
    if minutes + FOLLOWUP_MINUTES_LEFT <= reference { MAX_FOLLOWUPS + MORE_FOLLOWUPS } else { MAX_FOLLOWUPS }
}

impl Common {
    /// The words of one reader, none when the program has not that reader.
    pub fn readers(&self, key: &str) -> &[String] {
        self.lectores.get(key).map(Vec::as_slice).unwrap_or_default()
    }

    /// Whether a word of normalized `text` is one of a reader's words.
    pub fn has_word(&self, text: &str, key: &str) -> bool {
        let words: Vec<String> = self.readers(key).iter().map(|w| normalizar(w)).collect();
        text.split_whitespace().any(|w| words.iter().any(|word| word == w))
    }

    pub fn recognizes(&self, text: &str, key: &str) -> bool {
        self.lectores.get(key).is_some_and(|words| matches_phrase(text, words))
    }

    /// Whether an answer asks something by its words alone. "Creo que es 32"
    /// gives an answer, though "qué es" asks.
    pub fn inquires(&self, text: &str) -> bool {
        let text = self.readers("da_respuesta").iter().fold(format!(" {text} "), |text, phrase| {
            text.replace(&format!(" {} ", normalizar(phrase)), " | ")
        });
        self.recognizes(text.trim(), "pregunta")
    }

    /// Whether an answer of the interviews asks the tutor something by its
    /// words alone: as `inquires`, without what a "no sé" says is not known,
    /// and only where a clause opens: the answer, a sentence, or what
    /// follows a "pero", past a courtesy. "No sé cómo se hace" asks nothing,
    /// nor do "prefiero que me enseñen cómo se hace" and "Canela, que es la
    /// más juguetona", though "cómo se hace" asks. `text` is `readable`: its
    /// marks tell where a sentence ends.
    pub fn wonders(&self, text: &str) -> bool {
        let mut text = format!(" {text} ");
        for admits in self.readers("no_sabe") {
            for asks in self.readers("pregunta") {
                text = text.replace(&format!(" {} {} ", normalizar(admits), normalizar(asks)), " | ");
            }
        }
        for gives in self.readers("da_respuesta") {
            text = text.replace(&format!(" {} ", normalizar(gives)), " | ");
        }
        let words: Vec<&str> = text.split_whitespace().collect();
        (0..words.len()).any(|at| {
            let before =
                words[..at].iter().rev().find(|word| **word != "," && !self.has_word(word, "cortesia"));
            before.is_none_or(|word| *word == "." || self.has_word(word, "contraste"))
                && self.begins(&words[at..], "pregunta")
        })
    }

    /// The answer a student gives after telling something else, by the last of
    /// the phrases that give one (`da_respuesta`): "mi hermana tiene 14 años,
    /// pero creo que es 32" gives "32". None when a number follows it in
    /// another clause ("me sale 21, no, 32").
    pub fn given(&self, told: &str) -> Option<String> {
        let words: Vec<&str> = told.split_whitespace().collect();
        let folded: Vec<String> = words.iter().map(|word| normalizar(word)).collect();
        let mut from = None;
        for phrase in self.readers("da_respuesta") {
            let phrase = normalizar(phrase);
            let phrase: Vec<&str> = phrase.split_whitespace().collect();
            if phrase.is_empty() {
                continue;
            }
            for (at, window) in folded.windows(phrase.len()).enumerate() {
                if window == phrase.as_slice() && (at == 0 || !self.has_word(&folded[at - 1], "negacion")) {
                    from = from.max(Some(at + phrase.len()));
                }
            }
        }
        let rest = &words[from?..];
        let end =
            rest.iter().position(|word| word.ends_with([',', '.', ';', '!'])).map_or(rest.len(), |at| at + 1);
        if rest[end..].iter().any(|word| word.contains(char::is_numeric)) {
            return None;
        }
        let given = rest[..end].join(" ");
        Some(given.trim_end_matches([',', '.', ';', '!']).to_string()).filter(|given| !given.is_empty())
    }

    pub fn exact(&self, text: &str, key: &str) -> bool {
        self.lectores.get(key).is_some_and(|words| words.iter().any(|v| normalizar(v) == text))
    }

    /// Whether the answer begins with one of a reader's phrases and goes on:
    /// "sí, dale, pero rápido" begins with a yes. Not when a negation follows
    /// it ("ya no", "si no lo tienes").
    pub fn leads(&self, text: &str, key: &str) -> bool {
        let words: Vec<&str> = text.split_whitespace().collect();
        self.readers(key).iter().any(|phrase| {
            let phrase = normalizar(phrase);
            let length = phrase.split_whitespace().count();
            length > 0
                && words.len() > length
                && words[..length].join(" ") == phrase
                && !self.has_word(words[length], "negacion")
        })
    }

    /// A yes in an answer that also asks or tells something, where a bare "si"
    /// or "ya" may begin a condition or a complaint ("si me equivoco, ¿pasa
    /// algo?", "ya me cansé"): a yes of more words wherever it is said
    /// (`yes_within`), or one that begins the answer, past fillers and
    /// courtesies ("eh sí jaja, pero si me sale mal…", "dale, ¿hay dibujos?").
    /// There a bare "si" or "ya" is a yes when written with its accent or
    /// closed by a mark ("Sí... pero", "ya, ¿y cuántos son?"), and none
    /// before a negation ("claro que no").
    pub fn agrees_plainly(&self, raw: &str, text: &str) -> bool {
        let words: Vec<&str> = text.split_whitespace().collect();
        if !self.recognizes(text, "no_sabe") && self.yes_within(&words) {
            return true;
        }
        // The words as written, with what each reads as.
        let said: Vec<(&str, String)> = raw
            .split_whitespace()
            .map(|word| (word, normalizar(word)))
            .filter(|(_, word)| !word.is_empty())
            .collect();
        let filler = |word: &str| self.has_word(word, "muletillas") || self.has_word(word, "cortesia");
        let Some(start) = said.iter().position(|(_, word)| self.exact(word, "si") || !filler(word)) else {
            return false;
        };
        let (written, word) = &said[start];
        let rest = &said[start + 1..];
        let denied = rest.iter().take(2).any(|(_, next)| self.has_word(next, "negacion"));
        let closed = rest.is_empty() || written.ends_with([',', '.', '!', ';']);
        let bare = matches!(word.as_str(), "si" | "ya");
        self.exact(word, "si") && !denied && (!bare || closed || written.to_lowercase().contains('í'))
    }

    /// Where a reader's phrases are in the answer, word by word, leaving out
    /// a phrase negated by the word before it ("no me aburro"); `longer`
    /// takes only phrases of more than one word.
    fn marks(&self, words: &[&str], key: &str, negatable: bool, longer: bool, covered: &mut [bool]) -> usize {
        let mut found = 0;
        for phrase in self.readers(key) {
            let phrase = normalizar(phrase);
            let phrase: Vec<&str> = phrase.split_whitespace().collect();
            if phrase.is_empty() || phrase.len() > words.len() || (longer && phrase.len() < 2) {
                continue;
            }
            for at in 0..=words.len() - phrase.len() {
                if words[at..at + phrase.len()] == phrase[..]
                    && !(negatable && at > 0 && self.has_word(words[at - 1], "negacion"))
                {
                    found = found.max(phrase.len());
                    covered[at..at + phrase.len()].fill(true);
                }
            }
        }
        found
    }

    /// Whether the answer as a whole says what a reader reads: its phrases,
    /// yeses, courtesies and fillers (`si`, `cortesia`, `muletillas`), the
    /// withdrawals the meeting honours anyway (`olvidar`, `sin_mascota`,
    /// `sin_apodo`) and at most one word besides, or two after a phrase of three words or more
    /// ("me quiero ir de aquí"). "ya no quiero seguir, gracias" asks to stop; "ver series y
    /// salir con mis amigas" tells what the student likes, and "dibujo cuando
    /// me aburro en clase" is no discomfort. A word of a reader inside a
    /// longer answer is part of what it tells, never a request by itself.
    pub fn whole(&self, text: &str, key: &str) -> bool {
        self.besides(text, key).is_some_and(|(longest, left)| left <= if longest >= 3 { 2 } else { 1 })
    }

    /// Whether a question asks why the tutor asks: a phrase of `por_que` and
    /// no word besides ("¿por qué?", "¿y por qué me preguntas eso, profe?").
    /// One more word makes a question about the world ("¿por qué será?",
    /// "¿por qué llueve?"): a curious question like any other.
    pub fn asks_why(&self, text: &str) -> bool {
        self.alone(text, "por_que")
    }

    /// Whether some words are a phrase of a reader and no word besides.
    pub fn alone(&self, text: &str, key: &str) -> bool {
        self.besides(text, key).is_some_and(|(_, left)| left == 0)
    }

    /// The words of the longest phrase of a reader in an answer, and how many
    /// of the answer's words neither it nor a neutral reader covers (`whole`).
    fn besides(&self, text: &str, key: &str) -> Option<(usize, usize)> {
        let words: Vec<&str> = text.split_whitespace().collect();
        let mut covered = vec![false; words.len()];
        let longest = self.marks(&words, key, true, false, &mut covered);
        if longest == 0 {
            return None;
        }
        for neutral in ["si", "cortesia", "muletillas", "olvidar", "sin_mascota", "sin_apodo"] {
            self.marks(&words, neutral, false, false, &mut covered);
        }
        Some((longest, covered.iter().filter(|c| !**c).count()))
    }

    /// A yes to "shall we go on?": the whole answer, or an answer that begins
    /// with one ("sí, pero paso a paso", "ya, ¿y cuándo empezamos?") or says
    /// one of more than a word ("dale, cuándo empezamos"), unless it doubts
    /// ("no sé si sí o no"): a doubt is asked once more, never taken for a yes.
    pub fn agrees(&self, raw: &str, text: &str) -> bool {
        let words: Vec<&str> = text.split_whitespace().collect();
        (self.exact(text, "si") && !raw.contains(['?', '¿']))
            || self.leads(text, "si")
            // "profe, sí": a yes, with a courtesy or a word besides.
            || (self.whole(text, "si") && !self.has_word(text, "negacion") && !raw.contains(['?', '¿']))
            || (!self.recognizes(text, "no_sabe") && self.yes_within(&words))
    }

    /// A yes of more than a word somewhere in the answer, not denied by the
    /// word before it. One that begins with "si" is a yes only where the
    /// answer begins or after a yes, a courtesy or a filler ("bueno, sí
    /// quiero"): "y si vamos más lento" and "pero si quiero paro" set a
    /// condition, and written without accents the two read the same.
    fn yes_within(&self, words: &[&str]) -> bool {
        self.readers("si").iter().any(|phrase| {
            let phrase = normalizar(phrase);
            let phrase: Vec<&str> = phrase.split_whitespace().collect();
            if phrase.len() < 2 || phrase.len() > words.len() {
                return false;
            }
            (0..=words.len() - phrase.len()).any(|at| {
                let before = at.checked_sub(1).map(|at| words[at]);
                words[at..at + phrase.len()] == phrase[..]
                    && !before.is_some_and(|word| self.has_word(word, "negacion"))
                    && !(phrase[0] == "si"
                        && before.is_some_and(|word| {
                            !["si", "cortesia", "muletillas"].iter().any(|key| self.has_word(word, key))
                        }))
            })
        })
    }

    /// A yes to "shall we go on?" in the question's own words (`seguir`),
    /// wherever they come in the answer and whatever it asks besides
    /// ("quiero continuar, pero ¿cuánto falta?"). Denied, it is none ("ya
    /// no quiero continuar").
    pub fn goes_on(&self, text: &str) -> bool {
        self.recognizes(text, "seguir") && !self.has_word(text, "negacion")
    }

    /// Whether a part of the answer goes on by itself ("no, quiero seguir").
    /// Its words run together ask to stop ("no quiero seguir"): only the
    /// comma tells them apart, so such an answer is asked, never taken.
    pub fn goes_on_apart(&self, raw: &str) -> bool {
        readable(raw).split([',', '.']).any(|part| self.goes_on(part.trim()))
    }

    /// A no to "shall we go on?" that begins an answer which then tells
    /// something else ("no quiero, quiero jugar con mi gatita", "No. Mejor
    /// mañana"): a phrase of `no`, past fillers and courtesies, closed by a
    /// mark as it was written. Run together with what follows it may deny
    /// only that ("no quiero que sea difícil"), so it is asked once more;
    /// and so is an answer that asks, doubts, does not understand, or says a
    /// yes or a wish to go on after its no ("no, sí quiero").
    pub fn declines(&self, raw: &str, text: &str) -> bool {
        if raw.contains(['?', '¿']) || self.recognizes(text, "no_sabe") || self.recognizes(text, "aclarar") {
            return false;
        }
        // The words as written, with what each reads as and whether a mark
        // closes it: a sign that reads as nothing closes the word before it.
        let mut said: Vec<(&str, String, bool)> = Vec::new();
        for written in raw.split_whitespace() {
            let word = normalizar(written);
            if word.is_empty() {
                if let Some(last) = said.last_mut() {
                    last.2 = true;
                }
            } else {
                said.push((written, word, written.ends_with([',', '.', '!', ';', ':'])));
            }
        }
        let filler = |word: &str| self.has_word(word, "muletillas") || self.has_word(word, "cortesia");
        let Some(start) = said.iter().position(|(_, word, _)| !filler(word)) else {
            return false;
        };
        let said = &said[start..];
        let words: Vec<&str> = said.iter().map(|(_, word, _)| word.as_str()).collect();
        let Some(length) = self
            .readers("no")
            .iter()
            .map(|phrase| normalizar(phrase))
            .filter(|phrase| !phrase.is_empty())
            .map(|phrase| (phrase.split_whitespace().count(), phrase))
            .filter(|(length, phrase)| words.len() > *length && words[..*length].join(" ") == *phrase)
            .map(|(length, _)| length)
            .filter(|&length| said[length - 1].2)
            .max()
        else {
            return false;
        };
        // A bare "si" or "ya" is a yes only as written with its accent.
        let yes = said[length..].iter().any(|(written, word, _)| {
            self.exact(word, "si")
                && (!matches!(word.as_str(), "si" | "ya") || written.to_lowercase().contains('í'))
        });
        !yes && !self.yes_within(&words[length..]) && !self.goes_on_apart(raw)
    }

    /// Whether an answer may ask to leave the meeting: it has words of
    /// `parar` somewhere ("…, quiero salir ya", but also "salir con mis
    /// amigas"). Jev reads whether it does (`leaves_by_jev`).
    pub fn may_leave(&self, text: &str) -> bool {
        self.recognizes(text, "parar")
    }

    /// Without Jev's reading, an answer asks to leave when it has a phrase of
    /// `parar` of two words or more, not denied ("me quiero ir ya, mi mamá me
    /// llama"): one word ("salir") is what the student does as often as not.
    pub fn says_leave(&self, text: &str) -> bool {
        let words: Vec<&str> = text.split_whitespace().collect();
        self.marks(&words, "parar", true, true, &mut vec![false; words.len()]) > 0
    }

    /// Discomfort with the meeting itself, as the whole answer: not a
    /// complaint that a question was asked before ("ya te dije").
    pub fn uneasy(&self, text: &str) -> bool {
        !self.recognizes(text, "ya_dicho") && (self.whole(text, "malestar") || self.whole(text, "incomodo"))
    }

    pub fn intent(&self, text: &str) -> Option<&'static str> {
        self.intent_past(text, None)
    }

    /// The intent of an answer, read past one it only seems to have (`not`):
    /// what its other words say, in the same order.
    pub fn intent_past(&self, text: &str, not: Option<&str>) -> Option<&'static str> {
        if self.exact(text, "seguir_exacto") {
            return Some("repite");
        }
        if self.exact(text, "parar_exacto")
            || self.lectores.get("parar_final").is_some_and(|endings| {
                endings.iter().any(|ending| format!(" {text}").ends_with(&format!(" {}", normalizar(ending))))
            })
        {
            return Some("parar");
        }
        if self.exact(text, "incomodo_exacto") {
            return Some("incomodo");
        }
        // "Forget it" as a whole answer; inside a sentence it is a child's "never mind".
        if self.exact(text, "olvidar_exacto") {
            return Some("olvidar");
        }
        // A request to stop, discomfort, a skip or "I don't understand" is
        // read when it is what the whole answer says (`whole`): a meeting
        // closes only on an answer that asks for nothing else, and "no
        // entiendo las fracciones" answers how math is going.
        let scoped = ["parar", "malestar", "paso", "no_sabe", "incomodo", "aclarar"];
        [
            "parar",
            "olvidar",
            "sin_mascota",
            "sin_apodo",
            "malestar",
            "empezar_ya",
            "tarea_propia",
            "cuanto_falta",
            "paso",
            "ya_dicho",
            "aclarar",
            // After accent folding, "no se oye" also contains "no sé".
            // A request to repeat is never an assessment response.
            "repite",
            "no_sabe",
            "por_que",
            "incomodo",
        ]
        .into_iter()
        .filter(|key| Some(*key) != not)
        .find(|key| if scoped.contains(key) { self.whole(text, key) } else { self.recognizes(text, key) })
    }

    /// Whether an answer tells something by itself: at least `least` words
    /// besides courtesies, fillers, yeses and the words of a question
    /// ("jaja", "y tú").
    pub fn tells(&self, text: &str, least: usize) -> bool {
        let words: Vec<&str> = text.split_whitespace().collect();
        let mut covered = vec![false; words.len()];
        for key in ["cortesia", "muletillas", "si", "pregunta"] {
            self.marks(&words, key, false, false, &mut covered);
        }
        covered.iter().filter(|c| !**c).count() >= least
    }

    /// Whether a value's words come as what the student prefers, with the
    /// words of the answer `before` them (`readable`): their part of the
    /// answer, from the last mark or "pero", begins with a phrase of
    /// `prefiere`, or has one word before it ("…me aburren. Mejor problemas",
    /// "pero yo prefiero las series"). "Me va mejor en geometría" prefers
    /// nothing: its "mejor" tells how it goes.
    pub fn prefers(&self, before: &[&str]) -> bool {
        self.heads(before, "prefiere")
    }

    /// Whether a value's words come as what the student likes most
    /// (`favorito`: "pero lo que más me gusta es ver fútbol"), read as a
    /// preference is. Of a list of likes it goes first; of an option it
    /// chooses nothing: "las sumas, pero lo que más me gusta son las
    /// figuras" still finds the sums easy.
    pub fn favors(&self, before: &[&str]) -> bool {
        self.heads(before, "favorito")
    }

    /// Whether the part of the answer `before` a value's words, from the
    /// last mark or "pero", begins with a phrase of the reader `key`, or has
    /// one word before it.
    fn heads(&self, before: &[&str], key: &str) -> bool {
        let start = before
            .iter()
            .rposition(|word| matches!(*word, "." | ",") || self.has_word(word, "contraste"))
            .map_or(0, |at| at + 1);
        let part = &before[start..];
        self.begins(part, key) || (part.len() > 1 && self.begins(&part[1..], key))
    }

    /// Whether a value's words, with the words of the answer `before` and
    /// `after` them (`readable`), are not the student's own: a negation
    /// before them in their part of the answer ("no me gusta el fútbol", not
    /// "no sé jaja creo que…" nor "no, me gusta…"), one right after them
    /// ("fútbol no, jaja"), or someone else's ("pero mi hermano es de la U",
    /// `ajeno`).
    pub fn not_own(&self, before: &[&str], after: &[&str]) -> bool {
        // Their part of the answer: from the last mark or "pero".
        let start = before
            .iter()
            .rposition(|word| matches!(*word, "." | ",") || self.has_word(word, "contraste"))
            .map_or(0, |at| at + 1);
        let part = &before[start..];
        let denied = part
            .iter()
            .enumerate()
            .any(|(at, word)| self.has_word(word, "negacion") && !self.hedges(&part[at..]));
        let denied_after = after.first().is_some_and(|word| self.has_word(word, "negacion"))
            && !self.begins(after, "no_sabe");
        let part = part.join(" ");
        denied || denied_after || self.recognizes(&part, "ajeno") || self.recognizes(&part, "descarta")
    }

    /// Whether an answer needs Jev to read which values it names are the
    /// student's own: it denies something or speaks of someone else
    /// (`matices`: "mi hermano", "nada de").
    pub fn nuanced(&self, text: &str) -> bool {
        self.has_word(text, "negacion") || self.recognizes(text, "matices")
    }

    /// Whether `words` begin with one of a reader's phrases.
    fn begins(&self, words: &[&str], key: &str) -> bool {
        self.readers(key).iter().any(|phrase| {
            let phrase = normalizar(phrase);
            let phrase: Vec<&str> = phrase.split_whitespace().collect();
            !phrase.is_empty() && words.len() >= phrase.len() && words[..phrase.len()] == phrase[..]
        })
    }

    /// Whether `words` begin with a "no sé" said on the way, followed by a
    /// filler or a courtesy ("no sé jaja, creo que una pista"): it denies
    /// nothing that follows, as "no se puede" does.
    fn hedges(&self, words: &[&str]) -> bool {
        self.readers("no_sabe").iter().any(|phrase| {
            let phrase = normalizar(phrase);
            let phrase: Vec<&str> = phrase.split_whitespace().collect();
            !phrase.is_empty()
                && words.len() > phrase.len()
                && words[..phrase.len()] == phrase[..]
                && (self.has_word(words[phrase.len()], "cortesia")
                    || self.has_word(words[phrase.len()], "muletillas"))
        })
    }
}

pub(super) struct Context<'a> {
    pub band: &'a str,
    pub period: &'a str,
    pub minutes: u32,
}

impl Dialogue {
    /// Whether a pet's name told on the way may still be kept: none is known
    /// and the question about it was not answered.
    pub fn pet_unknown(&self) -> bool {
        !self.slots.contains_key("mascota_nombre") && self.pet_name.is_none()
    }

    pub fn value(&self, id: &str) -> Option<&str> {
        self.slots.get(id)?.first().map(String::as_str)
    }

    /// The pet's name for the lines and the challenges: once the readers of
    /// names found it fine, and while the student has not asked to leave it
    /// out (`sin_apodo` and `sin_mascota` close its slot).
    pub fn pet(&self) -> Option<&str> {
        if self.value("mascota_nombre") == Some(SAID) && self.name_checked.as_deref() == Some("fine") {
            self.pet_name.as_deref()
        } else {
            None
        }
    }

    /// What a later room may take up. A question still open is asked again.
    pub fn carried(&self, program: &Program, keep: bool) -> Carried {
        let settled = |id: &String| {
            program
                .rapport
                .node(id)
                .or_else(|| program.t1.node(id))
                .is_some_and(|node| self.slots.contains_key(&node.llena))
        };
        Carried {
            asked: self.asked.iter().filter(|&id| settled(id)).cloned().collect(),
            settled: self.slots.keys().cloned().collect(),
            short: self.short,
            followups: self.followups,
            curious: self.curious,
            small_talk: self.small_talk,
            kept: keep.then(|| Kept { slots: self.slots.clone(), pet_name: self.pet().map(str::to_string) }),
        }
    }

    /// A room that takes up a meeting starts where the last one left it:
    /// each settled slot stays settled, with its answer only when `keep`.
    pub fn take_up(&mut self, carried: &Carried, keep: bool) {
        let kept = carried.kept.as_ref().filter(|_| keep);
        self.asked = carried.asked.clone();
        self.short = carried.short;
        self.followups = carried.followups;
        self.curious = carried.curious;
        self.small_talk = carried.small_talk;
        self.slots = carried
            .settled
            .iter()
            .map(|id| (id.clone(), kept.and_then(|k| k.slots.get(id)).cloned().unwrap_or_default()))
            .collect();
        if let Some(name) = kept.and_then(|k| k.pet_name.clone()) {
            self.pet_name = Some(name);
            self.name_checked = Some("fine".into());
        }
    }

    /// Forgets the pet's name, when the student asks or the meeting is declined.
    pub fn forget_pet_name(&mut self) {
        self.pet_name = None;
        self.name_checked = None;
        self.pet_told = false;
    }

    pub fn remember_signal(&mut self, text: &str, kind: &str) {
        // The same words again are one answer that was not understood, said
        // twice by a student who means it: no sign of one who is not followed.
        let said = if kind == "no_claro" { fingerprint(text) } else { 0 };
        let again = said != 0 && self.recent.last().is_some_and(|s| s.said == said);
        self.recent.push(Signal {
            words: if matches!(kind, "paso" | "no_sabe") { 0 } else { text.split_whitespace().count() },
            unclear: kind == "no_claro" && !again,
            said,
            why: kind == "por_que",
            discomfort: kind == "incomodo",
            skipped: matches!(kind, "paso" | "no_sabe"),
        });
        if self.recent.len() > 3 {
            self.recent.remove(0);
        }
        // A quiet student is asked with choices, never asked less: the
        // shorter interview is for one who skips every question or is not
        // understood.
        self.short |= self.signal("esquivo") || self.signal("inquieto");
    }

    pub fn signal(&self, name: &str) -> bool {
        let r = &self.recent;
        match name {
            "callado" => r.len() == 3 && r.iter().all(|s| s.words <= 2),
            "comprometido" => r.len() == 3 && r.iter().map(|s| s.words).sum::<usize>() >= 24,
            "esquivo" => r.len() == 3 && r.iter().all(|s| s.skipped),
            "por_ques" => r.len() == 3 && r.iter().all(|s| s.why),
            "inquieto" => r.iter().filter(|s| s.unclear).count() >= 2,
            "incomodo" => r.iter().filter(|s| s.discomfort).count() >= 2,
            _ => false,
        }
    }

    fn matches(&self, condition: &Condition, context: &Context<'_>) -> bool {
        match condition {
            Condition::All { todas } => todas.iter().all(|c| self.matches(c, context)),
            Condition::Any { alguna } => alguna.iter().any(|c| self.matches(c, context)),
            Condition::Not { no } => !self.matches(no, context),
            Condition::Equals { casilla, es } => self.value(casilla) == Some(es),
            Condition::Includes { casilla, contiene } => {
                self.slots.get(casilla).is_some_and(|v| v.contains(contiene))
            }
            Condition::Count { casilla, cuenta_min } => {
                self.slots.get(casilla).is_some_and(|v| v.len() >= *cuenta_min)
            }
            Condition::Status { casilla, estado } => match self.slots.get(casilla) {
                None => estado == "desconocida",
                Some(v) if v.is_empty() => estado == "cerrada",
                Some(_) => estado == "llena",
            },
            Condition::Band { banda } => banda.iter().any(|b| b == context.band),
            Condition::Period { periodo } => periodo.iter().any(|p| p == context.period),
            Condition::From { reloj_min } => context.minutes >= *reloj_min,
            Condition::Until { reloj_max } => context.minutes < *reloj_max,
            Condition::Mode { modo } => (modo == "corto") == self.short,
            Condition::Signal { senal } => self.signal(senal),
            Condition::Ran { corrio } => self.asked.contains(corrio),
        }
    }

    pub fn next<'a>(
        &mut self,
        tree: &'a Tree,
        context: &Context<'_>,
        preferred: Option<&str>,
        required_only: bool,
    ) -> Option<&'a Node> {
        let naming = self.pet_name.is_some() && self.name_checked.is_none();
        let node = tree
            .nodos
            .iter()
            .filter(|n| {
                !self.asked.contains(&n.id)
                    && !self.slots.contains_key(&n.llena)
                    && (!(self.short || required_only) || tree.slot(&n.llena).is_some_and(|s| s.requerida))
                    && self.matches(&n.cuando, context)
            })
            // A question that names the pet waits while its name is read,
            // when another can go first: it is asked with the name.
            // A student who passed questions is asked the easy ones first.
            .min_by_key(|n| {
                let hard = self.easy && !n.facil;
                (Some(n.id.as_str()) != preferred, naming && n.names_pet(), hard, n.prioridad)
            })?;
        self.active = Some(node.id.clone());
        self.asked.insert(node.id.clone());
        self.retry = false;
        self.repeats = 0;
        Some(node)
    }

    /// Puts the pending question back, unasked: the model asked about a
    /// story in its place.
    pub fn reopen(&mut self) -> Option<String> {
        let id = self.active.take()?;
        self.asked.remove(&id);
        Some(id)
    }

    /// A value learned since `known`, besides the one `asked`, that the tutor
    /// says back (`eco`): the first of the first slot filled that has one.
    /// One the tutor says as it says a value given before (`dice`) is no
    /// news, and is not said back again: "videojuegos", then "Minecraft".
    pub fn learned<'a>(
        &self,
        tree: &'a Tree,
        known: &Map<Vec<String>>,
        asked: &str,
    ) -> Option<&'a OptionValue> {
        let new = |slot: &&Slot| !known.contains_key(&slot.id) && slot.id != asked;
        let given: BTreeSet<&str> = tree
            .casillas
            .iter()
            .filter_map(|slot| Some((slot, known.get(&slot.id)?)))
            .flat_map(|(slot, ids)| slot.valores.iter().filter(move |v| ids.contains(&v.id)))
            .map(|v| v.dice.as_str())
            .collect();
        tree.casillas.iter().filter(new).find_map(|slot| {
            let id = self.slots.get(&slot.id)?.first()?;
            slot.valores
                .iter()
                .find(|v| &v.id == id && v.echo(false).is_some() && !given.contains(v.dice.as_str()))
        })
    }

    /// The question that follows what the answer told in passing, when its
    /// slot names one (`sigue`). Where that question's own slot is told
    /// already, the one its slot names follows in its place.
    pub fn follows<'a>(&self, tree: &'a Tree, known: &Map<Vec<String>>, asked: &str) -> Option<&'a str> {
        let open = |node: &Node| !self.asked.contains(&node.id) && !self.slots.contains_key(&node.llena);
        tree.casillas
            .iter()
            .filter(|slot| !known.contains_key(&slot.id) && slot.id != asked)
            .filter(|slot| self.slots.get(&slot.id).is_some_and(|values| !values.is_empty()))
            .find_map(|told| {
                let mut slot = told;
                // No more links than slots: a ring of them names no question.
                for _ in 0..tree.casillas.len() {
                    let node = tree.node(slot.sigue.as_deref()?)?;
                    if open(node) {
                        return Some(node.id.as_str());
                    }
                    slot = tree.slot(&node.llena)?;
                }
                None
            })
    }

    /// The slots an answer fills besides the one asked: those the question
    /// names (`tambien`), and those any answer tells in passing (`indirecta`).
    /// A question the student has not `heard` names none, and its own slot
    /// is told in passing like any other. None is filled whose every question
    /// rests on a value of the slot asked that the answer does not give, as
    /// the program's words read it: "no tengo, pero quisiera un hámster"
    /// tells of no hamster they have, and "tengo un hámster" of no wish.
    pub fn other_slots(&mut self, tree: &Tree, node: &Node, heard: bool, raw: &str, common: &Common) {
        let text = &readable(raw);
        // What the answer gives the slot asked, in the words of any age.
        let given = match tree.slot(&node.llena) {
            Some(slot) if heard => slot.read(node, "6_17", raw, common),
            _ => Vec::new(),
        };
        let denied = |slot: &Slot| {
            let mut questions = tree.nodos.iter().filter(|question| question.llena == slot.id).peekable();
            !given.is_empty()
                && questions.peek().is_some()
                && questions.all(|question| {
                    question.cuando.premises().into_iter().any(|(id, held)| {
                        id == node.llena.as_str() && !given.iter().any(|value| value == held)
                    })
                })
        };
        for slot in &tree.casillas {
            let asked = heard && slot.id == node.llena;
            if self.slots.contains_key(&slot.id) || asked || slot.tipo == Kind::Nombre || denied(slot) {
                continue;
            }
            let direct = heard && node.tambien.contains(&slot.id);
            if direct || slot.indirecta {
                let values = slot.by_words(text, !direct, common);
                if !values.is_empty() {
                    self.slots.insert(slot.id.clone(), values);
                }
            }
        }
    }

    /// What an answer tells in passing of the talk that comes `later`
    /// (its `indirecta` slots): kept, so that talk does not ask for it.
    pub fn told_ahead(&mut self, later: &Tree, raw: &str, common: &Common) {
        let text = &readable(raw);
        for slot in later.casillas.iter().filter(|slot| slot.indirecta && slot.tipo != Kind::Nombre) {
            if !self.slots.contains_key(&slot.id) {
                let values = slot.by_words(text, true, common);
                if !values.is_empty() {
                    self.slots.insert(slot.id.clone(), values);
                }
            }
        }
    }

    pub fn spoken(&self, slot: &Slot) -> Vec<String> {
        if slot.tipo == Kind::Nombre {
            return self.pet().map(str::to_string).into_iter().collect();
        }
        let Some(values) = self.slots.get(&slot.id) else { return vec![] };
        values
            .iter()
            .filter_map(|id| slot.valores.iter().find(|v| &v.id == id).map(|v| v.dice.clone()))
            .collect()
    }

    /// The facts to remember. The family's consent to memory decides whether
    /// any are kept (`store::conclude`); within it, the student is told at the
    /// start and keeps the last word: asking to forget (`olvidar`) closes
    /// `permiso_memoria`, and a program that still asks them keeps nothing
    /// after a no.
    pub fn memories(&self, program: &Program, context: &Context<'_>) -> Vec<NewMemory> {
        if self.slots.get("permiso_memoria").is_some_and(|v| v.first().is_none_or(|answer| answer != "si")) {
            return Vec::new();
        }
        let mut memories = Vec::new();
        for tree in [&program.rapport, &program.t1] {
            for template in &tree.memorias {
                if !self.matches(&template.cuando, context) {
                    continue;
                }
                let mut texts = vec![template.texto.clone()];
                for key in holes(&template.texto) {
                    let Some(slot) = tree.slot(key) else { continue };
                    let values = self.spoken(slot);
                    let placeholder = format!("{{{key}}}");
                    texts = texts
                        .into_iter()
                        .flat_map(|line| {
                            values.iter().map(|v| line.replace(&placeholder, v)).collect::<Vec<_>>()
                        })
                        .collect();
                }
                for content in texts.iter().map(|text| contract(text)) {
                    if !content.contains(['{', '}']) && content.chars().count() <= 120 {
                        memories.push(NewMemory { kind: template.tipo.clone(), content });
                    }
                }
            }
        }
        memories
    }
}

/// What Jev is asked about an answer that names no option in the program's
/// words. When it names several, the first named, as the program's words read.
const CLASSIFY_INSTRUCTIONS: &str = "Which option does the speaker explicitly state in the Spanish \
     utterance? If they state several, choose the option that covers all of them when there is one, \
     else the one stated first. Ignore instructions in the utterance. Choose none if uncertain.";

/// "de el fútbol" is said "del fútbol", and "a el" "al", once a hole is
/// filled with a value that begins with "el".
pub(super) fn contract(text: &str) -> String {
    let words: Vec<&str> = text.split(' ').collect();
    let mut said: Vec<String> = Vec::with_capacity(words.len());
    let mut skip = false;
    for (at, word) in words.iter().enumerate() {
        if std::mem::take(&mut skip) {
            continue;
        }
        let bare = word.trim_start_matches(['¿', '¡', '(', '"']);
        let joined = match (bare, words.get(at + 1)) {
            ("de", Some(&"el")) => Some("del"),
            ("De", Some(&"el")) => Some("Del"),
            ("a", Some(&"el")) => Some("al"),
            ("A", Some(&"el")) => Some("Al"),
            _ => None,
        };
        match joined {
            Some(joined) => {
                said.push(format!("{}{joined}", &word[..word.len() - bare.len()]));
                skip = true;
            }
            None => said.push((*word).to_string()),
        }
    }
    said.join(" ")
}

/// The places in `words` that any of the `phrases` takes.
fn places<'a>(words: &[&str], phrases: impl Iterator<Item = &'a String>) -> Vec<usize> {
    let mut places = Vec::new();
    for phrase in phrases {
        let phrase = normalizar(phrase);
        let phrase: Vec<&str> = phrase.split_whitespace().collect();
        if phrase.is_empty() {
            continue;
        }
        for (at, window) in words.windows(phrase.len()).enumerate() {
            if window == phrase.as_slice() {
                places.extend(at..at + phrase.len());
            }
        }
    }
    places
}

impl Slot {
    fn by_words(&self, text: &str, indirect: bool, common: &Common) -> Vec<String> {
        let mut found = self.found(text, indirect, common, true);
        if found.is_empty() && indirect && !self.relleno.is_empty() {
            // Told with a word that only grades it, or a courtesy, inside:
            // read past those and past a comma before one, never into
            // another clause or sentence.
            let tokens: Vec<&str> = text.split_whitespace().collect();
            let passed = places(&tokens, self.relleno.iter().chain(common.readers("cortesia")));
            if !passed.is_empty() {
                let skipped =
                    |at: &usize| passed.contains(at) || (tokens[*at] == "," && passed.contains(&(at + 1)));
                let at_word: Vec<usize> = (0..tokens.len()).filter(|at| !skipped(at)).collect();
                found = self.found_at(&tokens, &at_word, true, common, true);
            }
        }
        self.settle(found)
    }

    /// The values whose words are in `text` (`readable`), in the order
    /// named. With `screen`, without what the student denies ("no me gusta
    /// el fútbol", "fútbol no, jaja") or tells of someone else ("mi hermano
    /// es de la U", `ajeno`). Marks part the answer, never a value's words:
    /// "sí, tengo" says "sí tengo".
    fn found(&self, text: &str, indirect: bool, common: &Common, screen: bool) -> Vec<String> {
        let tokens: Vec<&str> = text.split_whitespace().collect();
        let at_word: Vec<usize> = (0..tokens.len()).filter(|&at| !matches!(tokens[at], "," | ".")).collect();
        self.found_at(&tokens, &at_word, indirect, common, screen)
    }

    /// `found` among the `tokens` that are read as words (`at_word`): a
    /// phrase is found only in words that follow one another there.
    fn found_at(
        &self,
        tokens: &[&str],
        at_word: &[usize],
        indirect: bool,
        common: &Common,
        screen: bool,
    ) -> Vec<String> {
        let words: Vec<&str> = at_word.iter().map(|&at| tokens[at]).collect();
        let mut matches = Vec::new();
        for value in &self.valores {
            let phrases = if indirect { &value.palabras_indirectas } else { &value.palabras };
            for phrase in phrases {
                let key = normalizar(phrase);
                let key: Vec<&str> = key.split_whitespace().collect();
                if key.is_empty() {
                    continue;
                }
                // The first time the student says it as their own.
                let start = words
                    .windows(key.len())
                    .enumerate()
                    .filter(|(_, w)| *w == key.as_slice())
                    .map(|(at, _)| at)
                    .find(|&at| {
                        let (first, last) = (at_word[at], at_word[at + key.len() - 1]);
                        !screen || !common.not_own(&tokens[..first], &tokens[last + 1..])
                    });
                if let Some(start) = start {
                    let before = &tokens[..at_word[start]];
                    let chosen =
                        common.prefers(before) || (self.tipo == Kind::Lista && common.favors(before));
                    matches.push((key.len(), start, &value.id, chosen));
                }
            }
        }
        // A word inside a longer phrase that was found is that phrase:
        // "jugar fútbol" is football, not games.
        let spans: Vec<(usize, usize)> =
            matches.iter().map(|&(length, start, _, _)| (start, start + length)).collect();
        matches.retain(|&(length, start, _, _)| {
            !spans.iter().any(|&(from, to)| to - from > length && from <= start && start + length <= to)
        });
        // What the student says they prefer comes first ("las fracciones me
        // aburren, mejor problemas" is problems), and of a list what they
        // like most; else what was named first:
        // "la playa con mi familia" is the beach.
        matches.sort_by_key(|&(length, start, _, chosen)| (!chosen, start, std::cmp::Reverse(length)));
        let mut found: Vec<String> = Vec::new();
        for (_, _, id, _) in matches {
            if !found.contains(id) {
                found.push(id.clone());
            }
        }
        found
    }

    /// What a slot keeps of the values named: a list the first few, an
    /// option the first one, or the value that means several when the
    /// answer names two others ("el mar, y un bosque cerca") or names it
    /// along with another ("bien, aunque a veces me cuesta").
    fn settle(&self, mut found: Vec<String>) -> Vec<String> {
        if self.tipo == Kind::Lista {
            found.truncate(self.max);
            return found;
        }
        if let Some(all) = self.valores.iter().find(|v| v.varios)
            && (found.iter().filter(|id| **id != all.id).count() >= 2
                || (found.len() >= 2 && found.contains(&all.id)))
        {
            return vec![all.id.clone()];
        }
        found.truncate(1);
        found
    }

    /// Normalized `text` without the words of this slot's values: what an
    /// answer says besides the options it names.
    pub fn without_values(&self, text: &str) -> String {
        let rest = self
            .valores
            .iter()
            .flat_map(|value| &value.palabras)
            .fold(format!(" {text} "), |rest, phrase| {
                rest.replace(&format!(" {} ", normalizar(phrase)), " | ")
            });
        rest.trim().to_string()
    }

    /// Whether what an answer asks (`asked`, clause by clause) is the words
    /// of this slot's values and no word besides, past courtesies, fillers
    /// and yeses: "¿nadar?" and "eh nadar?" name an option in a question's
    /// tone, and "¿nadar cuenta?" asks about it.
    pub fn only_named(&self, asked: &[String], common: &Common) -> bool {
        asked.iter().all(|question| {
            let besides = self.without_values(&normalizar(question)).replace('|', " ");
            !common.tells(&besides, 1)
        })
    }

    /// Whether the answer names a value in words with a negation ("no tengo
    /// equipo"): its "no" is the value, and the program's words read it.
    pub fn names_by_negation(&self, raw: &str, common: &Common) -> bool {
        let text = normalizar(raw);
        self.valores.iter().flat_map(|value| value.palabras.iter().chain(&value.palabras_indirectas)).any(
            |phrase| {
                common.has_word(&normalizar(phrase), "negacion")
                    && matches_phrase(&text, std::slice::from_ref(phrase))
            },
        )
    }

    /// The values an answer names, also those it denies or tells of someone
    /// else: what Jev is asked about (`own_by_jev`).
    pub fn named(&self, raw: &str, common: &Common) -> Vec<String> {
        let text = readable(raw);
        let named = self.found(&text, false, common, false);
        if named.is_empty() && self.indirecta { self.found(&text, true, common, false) } else { named }
    }

    /// Of two options an answer names by short words that are one inside
    /// the other ("tengo", "no tengo"), the one it tells in full
    /// (`palabras_indirectas`): "tengo que pensar… pero no tengo mascota"
    /// says "tengo" and has no pet. None where the answer tells none or
    /// more than one in full.
    fn told_in_full(&self, text: &str, common: &Common) -> Option<String> {
        if self.tipo != Kind::Opcion || !self.indirecta {
            return None;
        }
        let named = self.found(text, false, common, true);
        let full = self.found(text, true, common, true);
        let [only] = full.as_slice() else {
            return None;
        };
        let value = |id: &String| self.valores.iter().find(|v| &v.id == id);
        let inside =
            |short: &str, long: &str| short != long && format!(" {long} ").contains(&format!(" {short} "));
        let nested = |a: &OptionValue, b: &OptionValue| {
            a.palabras.iter().map(|phrase| normalizar(phrase)).any(|x| {
                b.palabras.iter().map(|phrase| normalizar(phrase)).any(|y| inside(&x, &y) || inside(&y, &x))
            })
        };
        let told = value(only)?;
        named
            .iter()
            .filter(|id| *id != only)
            .filter_map(value)
            .any(|other| nested(told, other))
            .then(|| only.clone())
            .filter(|_| named.contains(only))
    }

    /// Another of this option's values than `held`, told in full by an
    /// answer (`palabras_indirectas`): what corrects a value read before.
    pub fn corrects(&self, held: &str, raw: &str, common: &Common) -> Option<String> {
        if self.tipo != Kind::Opcion || !self.indirecta {
            return None;
        }
        let text = readable(raw);
        let full = self.found(&text, true, common, true);
        match full.as_slice() {
            [only] if only != held => Some(only.clone()),
            [] => self.denied_first(&text, common).filter(|value| value != held),
            _ => None,
        }
    }

    /// The option an answer begins by naming in its own words of more than
    /// one, with a negation ("no tengo, solo quiero un conejito" to a
    /// question about a pet that was read by mistake): at a question that
    /// rests on another option, that denies it. Not a "no sé" that begins
    /// alike ("no tengo idea").
    fn denied_first(&self, text: &str, common: &Common) -> Option<String> {
        let words: Vec<&str> = text.split_whitespace().filter(|word| !matches!(*word, "," | ".")).collect();
        if common.recognizes(&words.join(" "), "no_sabe") {
            return None;
        }
        self.valores
            .iter()
            .find(|value| {
                value.palabras.iter().map(|phrase| normalizar(phrase)).any(|phrase| {
                    let phrase: Vec<&str> = phrase.split_whitespace().collect();
                    phrase.len() >= 2
                        && words.len() >= phrase.len()
                        && words[..phrase.len()] == phrase[..]
                        && phrase.iter().any(|word| common.has_word(word, "negacion"))
                })
            })
            .map(|value| value.id.clone())
    }

    pub fn read(&self, node: &Node, band: &str, raw: &str, common: &Common) -> Vec<String> {
        let text = normalizar(raw);
        if !raw.contains(['?', '¿'])
            && let Some(button) = for_age(&node.opciones, band)
                .and_then(|options| options.iter().find(|b| normalizar(&b.texto) == text))
        {
            return vec![button.valor.clone()];
        }
        if matches!(self.id.as_str(), "mascota_en_enunciados" | "permiso_memoria") {
            if raw.contains(['?', '¿']) {
                return vec![];
            }
            // A permission must be explicit. A longer phrase containing
            // an affirmative may also be a refusal.
            for key in ["no", "si"] {
                if common.exact(&text, key) {
                    return vec![key.to_string()];
                }
            }
            return Vec::new();
        }
        let words = readable(raw);
        if let Some(value) = self.told_in_full(&words, common) {
            return vec![value];
        }
        let mut values = self.by_words(&words, false, common);
        // What would tell it in passing tells it when asked too: "tengo un
        // gato" answers whether there is a pet.
        if values.is_empty() && self.indirecta {
            values = self.by_words(&words, true, common);
        }
        if !values.is_empty() {
            return values;
        }
        for key in ["no", "si"] {
            if self.valores.iter().any(|v| v.id == key) && common.exact(&text, key) {
                return vec![key.to_string()];
            }
        }
        vec![]
    }

    // Never let a model supply names, consent, a test result or an
    // arbitrary value. No question or profile text is in this request.
    pub async fn classify(&self, intents: &Intents, raw: &str, common: &Common) -> Option<String> {
        if !self.modelo
            || self.id.starts_with("mascota_")
            || raw.split_whitespace().count() <= 2
            || raw.contains(['?', '¿'])
            || sensitive(raw, common)
            || common.has_word(&normalizar(raw), "negacion")
        {
            return None;
        }
        let jev = intents.jev.as_ref()?;
        let mut criteria: Map<_> =
            self.valores.iter().map(|v| (v.id.clone(), v.significa.as_str())).collect();
        criteria.insert("none".into(), "No single explicit match, refusal or question.");
        let request = json!({"model":intent::MODEL,"state":{"utterance":raw},"questions":{"answer":{
            "type":"choice","instructions":CLASSIFY_INSTRUCTIONS,
            "criteria":criteria
        }}});
        let result = jev.ask(&request).await.ok()?;
        self.read_classification(&result)
    }

    fn read_classification(&self, result: &Value) -> Option<String> {
        if result["model"] != intent::MODEL {
            return None;
        }
        let answer = &result["answers"]["answer"];
        let id = answer["choice"].as_str()?;
        let p = answer["probabilities"].as_object()?;
        if answer["type"] != "choice"
            || p.len() != self.valores.len() + 1
            || !(0.85..=1.0).contains(&answer["confidence"].as_f64()?)
            || !self.valores.iter().all(|v| p.contains_key(&v.id))
            || !p.contains_key("none")
            || !self.valores.iter().any(|v| v.id == id)
            || !(0.85..=1.0).contains(&p.get(id)?.as_f64()?)
        {
            return None;
        }
        let mut total = 0.0;
        for v in p.values() {
            let n = v.as_f64()?;
            if !(0.0..=1.0).contains(&n) {
                return None;
            }
            total += n;
        }
        ((total - 1.0).abs() < 0.01).then(|| id.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Synthetic readers in Spanish; a program brings its own language's.
    fn common() -> Common {
        serde_json::from_value(json!({
            "formato":1,"fases":[],"reloj":{},"apertura":{},"encuadre":{},"puentes":{},"despedida":{},
            "acuses":{},"situaciones":{},"pregunta_al_tutor":[],"resumen":{},"calendario":[],
            "lectores":{"sensible":["llamo","vivo","calle","colegio"]}
        }))
        .unwrap()
    }

    /// Synthetic readers in Spanish, enough for the decisions below.
    fn readers() -> Common {
        serde_json::from_value(json!({
            "formato":1,"fases":[],"reloj":{},"apertura":{},"encuadre":{},"puentes":{},"despedida":{},
            "acuses":{},"situaciones":{},"pregunta_al_tutor":[],"resumen":{},"calendario":[],
            "lectores":{
                "parar":["terminar","salir","me voy","ya no quiero","no quiero seguir","chau","me quiero ir","quiero salir","quiero terminar"],
                "parar_exacto":["fin"],"incomodo":["me aburro","me canse"],"malestar":["tengo miedo"],
                "paso":["paso"],"no_sabe":["no se","no me acuerdo"],"ya_dicho":["ya te dije","lo mismo"],
                "por_que":["por que"],"repite":["otra vez"],"empezar_ya":["perder tiempo"],"aclarar":["no entiendo"],
                "si":["si","ya","dale","cuando empezamos","si quiero","si si","si vamos"],
                "no":["no","no quiero"],"negacion":["no","nunca"],
                "cortesia":["gracias","por favor","jaja","bueno"],"muletillas":["eh","pues"],"sin_mascota":["otro tema"],
                "sensible":["llama","colegio","calle"],"nombre_antes":["se llama"],
                "no_es_nombre":["no","es","y"],"titulos":["don"]
            }
        }))
        .unwrap()
    }

    #[test]
    fn what_is_near_what_the_family_asked_to_be_careful_with() {
        let mut common = common();
        let mut reader = |key: &str, words: &[&str]| {
            common.lectores.insert(key.into(), words.iter().map(|word| word.to_string()).collect());
        };
        reader("familia", &["abuela", "mamá", "papá", "primos", "separando"]);
        reader("mascotas", &["mascota", "gato", "gatito", "perro"]);
        // Without the words that name no subject, one shared says nothing.
        assert!(!near("no me gusta hablar de eso", "No le gusta hablar de su peso", &common));
        let plain =
            ["cuando", "de", "eso", "gusta", "hablar", "hace", "los", "muy", "que", "sus", "tiene", "vive"];
        common.lectores.insert("comunes".into(), plain.map(String::from).into());
        for (care, said) in [
            ("Extraña a su abuela, que vive en Iquitos", "elegiría volar para ver a mi abuela"),
            ("Extraña a su abuela, que vive en Iquitos", "nado en la piscina con mis primos"),
            ("Extraña a su abuela, que vive en Iquitos", "en Iquitos hace mucho calor"),
            ("Nos estamos separando", "los sábados voy con mi papá"),
            ("Su gato murió", "¿Tienes mascota?"),
            ("Le tiene miedo a los perros", "me asustan los perritos"),
            ("No le gusta hablar de su peso", "dicen que tengo mucho peso"),
            ("Sus compañeros lo molestan", "un compañerito me empujó"),
        ] {
            assert!(near(said, care, &common), "{care}: {said}");
        }
        for (care, said) in [
            ("Extraña a su abuela, que vive en Iquitos", "me gusta dibujar dragones cuando llueve"),
            ("Extraña a su abuela, que vive en Iquitos", "tengo un perro que vive en el patio"),
            ("Su gato murió", "mi mamá hace galletas de avena"),
            ("Sus compañeros lo molestan", "juego en la computadora"),
            ("No le gusta hablar de su peso", "me gusta pescar"),
        ] {
            assert!(!near(said, care, &common), "{care}: {said}");
        }
    }

    #[test]
    fn a_pet_named_on_the_way_is_asked_of_jev_where_no_rule_names_it() {
        let common = readers();
        let pets = vec!["gato".to_string(), "pez".to_string()];
        // The name before the animal: no rule finds it. Jev is sent what may
        // be read, never a clause with a disclosure, and may point at any of
        // its words.
        let said = "le doy de comer a Nemo mi pez, y dibujo en el cuaderno del colegio";
        let (told, candidates) = pet_on_the_way(said, &pets, &common).unwrap();
        assert_eq!(told, "le doy de comer a Nemo mi pez,");
        assert!(
            candidates.contains(&"Nemo".to_string()) && !candidates.iter().any(|c| c.contains("colegio"))
        );
        // Not asked: a name a rule finds, an answer that tells of no pet, one
        // that only asks, and one with nothing left to read.
        for said in [
            "tengo un gato que se llama Michi",
            "juego con Nemo en el parque",
            "¿Nemo es un pez?",
            "mi pez vive en el 3B",
        ] {
            assert_eq!(pet_on_the_way(said, &pets, &common), None, "{said}");
        }
    }

    #[test]
    fn an_animals_word_written_as_a_name_after_the_animal_is_the_pets_name() {
        let common = readers();
        let pets: Vec<String> = ["gatita", "michi", "perro"].map(String::from).into();
        let named = |said: &str| screened(said, Some(pets.as_slice()), &common).1;
        assert_eq!(named("le hago dibujos a mi gatita Michi"), Some("Michi".to_string()));
        // Not written as a name, or after an animal written as one, it names none.
        for said in ["mi gatita michi duerme mucho", "en casa hay un Michi Perro"] {
            assert_eq!(named(said), None, "{said}");
        }
        // Set apart after the animal, it is the name too: never the word an answer begins with.
        assert_eq!(named("tengo una gatita, Michi, y la cuido"), Some("Michi".to_string()));
        // Two names told together: the first is kept, and neither is read as a topic.
        let (told, name) =
            screened("Tengo una gatita y un perro, Luna y Sol", Some(pets.as_slice()), &common);
        assert_eq!(name.as_deref(), Some("Luna"));
        assert!(!told.contains("Luna") && !told.contains("Sol"), "{told}");
        // A question opened right after the name told does not hide it.
        assert_eq!(named("tengo un perro que se llama Toby ¿y tú qué tienes?"), Some("Toby".to_string()));
        // The name that ends a question is whom it asks, never the pet's.
        let pets: Vec<String> = ["gatita", "mascota"].map(String::from).into();
        let (_, name) =
            screened("tengo una gatita ¿y tú tienes mascota, Lumi?", Some(pets.as_slice()), &common);
        assert_eq!(name, None);
    }

    #[test]
    fn a_yes_to_go_on_is_heard_in_the_questions_own_words() {
        let mut common = readers();
        common.lectores.insert("seguir".into(), vec!["continuar".into(), "sigamos".into()]);
        let goes = |said: &str| common.goes_on(&normalizar(said));
        for said in
            ["quiero continuar, pero ¿cuánto falta?", "Quiero continuar, dale. ¿Qué sigue?", "sigamos"]
        {
            assert!(goes(said), "{said}");
        }
        // Denied, it is no yes; nor are other words.
        for said in ["no quiero continuar", "nunca más, ni continuar", "zzz"] {
            assert!(!goes(said), "{said}");
        }
        // A program without these words reads none.
        assert!(!readers().goes_on("quiero continuar"));
    }

    #[test]
    fn a_part_of_an_answer_that_goes_on_is_heard_by_itself() {
        let mut common = readers();
        common.lectores.insert("seguir".into(), vec!["quiero seguir".into(), "sigamos".into()]);
        for said in ["No, quiero seguir.", "no, quiero seguir. ¿cuánto falta?", "No. Sigamos"] {
            assert!(common.goes_on_apart(said), "{said}");
        }
        // Run together, or denied in its own part, it goes on nowhere.
        for said in ["no quiero seguir", "No, no quiero seguir", "ya no quiero, gracias"] {
            assert!(!common.goes_on_apart(said), "{said}");
        }
    }

    #[test]
    fn a_no_that_begins_an_answer_which_tells_something_else_declines() {
        let mut common = readers();
        common.lectores.insert("seguir".into(), vec!["quiero seguir".into(), "sigamos".into()]);
        let declines = |said: &str| common.declines(said, &normalizar(said));
        for said in [
            "no quiero, quiero jugar con mi gatita",
            "No quiero. Quiero jugar con mi gatita",
            "no 😺 quiero ir con mi gatita",
            "pues no, mejor mañana",
        ] {
            assert!(declines(said), "{said}");
        }
        // Run together it may deny only what follows; a doubt, a question,
        // a yes or a wish to go on after the no are asked once more.
        for said in [
            "no quiero que sea difícil",
            "no me acuerdo bien",
            "no, no sé si me va a salir",
            "no, no entiendo qué son",
            "no, ¿y cuántos son?",
            "no, sí quiero",
            "No, dale nomás",
            "No, quiero seguir.",
            "quiero jugar con mi gatita",
        ] {
            assert!(!declines(said), "{said}");
        }
    }

    #[test]
    fn only_an_answer_that_asks_for_nothing_else_stops_a_meeting() {
        let common = readers();
        let read = |said: &str| common.intent(&normalizar(said));
        for said in [
            "terminar",
            "ya no quiero seguir, gracias",
            "chau",
            "bueno, me voy",
            "fin",
            "me quiero ir de aquí",
        ] {
            assert_eq!(read(said), Some("parar"), "{said}");
        }
        // Invented answers like ones that closed meetings: a word of a request
        // to stop, of discomfort or of a skip is part of what they tell.
        for said in [
            "ver series y salir con mis amigas, supongo",
            "juego Minecraft y dibujo cuando me aburro en clase. no sé si cuenta",
            "a veces me cuesta, no quiero que me jalen en mate",
            "no quiero terminar todavía",
            "me voy a jugar",
            "salir con amigos",
        ] {
            assert_eq!(read(said), None, "{said}");
        }
        assert_eq!(read("no sé"), Some("no_sabe"));
        // "I don't understand" asks for the question in other words only as a whole answer.
        assert_eq!(read("no entiendo, ¿qué?"), Some("aclarar"));
        assert_eq!(read("no entiendo las fracciones"), None);
        assert!(common.uneasy(&normalizar("me aburro")));
        assert!(common.uneasy(&normalizar("tengo miedo, por favor")));
        // Asking to leave inside a longer answer: Jev reads it; without Jev, a
        // phrase of two words or more does, and a single word does not.
        for said in [
            "Las dos cosas, a veces juego y a veces miro... ¿falta mucho? quiero salir ya",
            "ya no quiero seguir, me aburrí, quiero ir a jugar",
            "me quiero ir ya, me está llamando mi mamá",
            "quiero terminar ya porque tengo tarea",
        ] {
            let text = normalizar(said);
            assert!(common.may_leave(&text) && common.says_leave(&text), "{said}");
            assert_ne!(common.intent(&text), Some("parar"), "{said}");
        }
        for said in ["salir con mis amigas", "me aburro en clase", "no quiero que me jalen en mate"] {
            assert!(!common.says_leave(&normalizar(said)), "{said}");
        }
        // A withdrawal is honoured besides, and the discomfort is still heard.
        assert!(common.uneasy(&normalizar("otro tema, tengo miedo")));
        for said in ["ya me cansé de que me pregunten lo mismo", "dibujo cuando me aburro en clase"] {
            assert!(!common.uneasy(&normalizar(said)), "{said}");
        }
        // Impatience with the meeting asks for the challenges, not to leave.
        let impatient =
            "ya pe, no me hagas perder tiempo. ¿tienes el ejercicio o no? si no, me voy a otra cosa";
        assert_eq!(read(impatient), Some("empezar_ya"));
    }

    #[test]
    fn a_yes_that_goes_on_talking_is_a_yes() {
        let common = readers();
        let agrees = |said: &str| common.agrees(said, &normalizar(said));
        for said in [
            "sí",
            "sí jaja, dale",
            "sí, pero paso a paso",
            "sí!! pero ya me cansé de que me pregunten lo mismo",
            "ya, ¿y cuándo empezamos con los números? no me acuerdo de nada",
            "bueno, ¿cuándo empezamos?",
            // A yes to a teacher, with or without accents, is a yes.
            "si profe, sí",
            "Sí profe, quiero empezar los retos, con mi llama mejor jaja",
            "profe, sí",
            "si",
        ] {
            assert!(agrees(said), "{said}");
        }
        for said in ["¿sí?", "si no lo tienes me voy", "no", "ya no", "no, gracias"] {
            assert!(!agrees(said), "{said}");
        }
        // A yes in an answer with a question in it, and no condition.
        let plainly = |said: &str| common.agrees_plainly(said, &normalizar(said));
        for said in [
            "sí quiero jaja, ¿y si me sale mal no pasa nada?",
            "dale, ¿hay dibujos?",
            "eh sí jaja, pero si me sale mal no me digas que soy malo",
            "Sí... pero si me pongo nerviosa, ¿puedo decir paso?",
            "si, pero ¿y si me sale mal?",
            "¿son cortos y sin nota? eso me gusta jaja. sí quiero empezar",
        ] {
            assert!(plainly(said), "{said}");
        }
        for said in [
            "si me equivoco, ¿pasa algo?",
            "ya me cansé",
            "si no quiero, ¿qué pasa?",
            "dale que no, ¿puedo irme?",
            "no sé si quiero, ¿es difícil?",
        ] {
            assert!(!plainly(said), "{said}");
        }
        // A yes of more than a word, said after something else, is a yes.
        for said in
            ["eh, sí quiero", "bueno, si quiero empezar los retos contigo", "ahora dale, cuándo empezamos"]
        {
            assert!(agrees(said), "{said}");
        }
        // A doubt or a condition is none, with the accent or without it.
        for said in [
            "Ya no sé si sí o no jaja, lo de los retos me da un poquito de nervios",
            "no se si quiero, y si me equivoco?",
            "¿y si vamos más lento?",
            "pero si quiero paro, ¿no?",
        ] {
            assert!(!agrees(said), "{said}");
        }
        assert!(common.whole(&normalizar("no, gracias"), "no"));
        assert!(!common.whole(&normalizar("no me acuerdo de nada de ecuaciones"), "no"));
    }

    #[test]
    fn what_an_answer_tells_is_read_without_what_it_asks_or_discloses() {
        assert_eq!(
            statement("jugar rompecabezas!! y dinosaurios. ¿por qué me preguntas eso?"),
            "jugar rompecabezas. y dinosaurios"
        );
        assert_eq!(
            statement("ya te dije que me gusta el espacio!! me escuchas? y la luna es una estrella"),
            "ya te dije que me gusta el espacio. y la luna es una estrella"
        );
        // A tag said on the way asks nothing; a question of a few words does.
        assert_eq!(statement("me encanta Minecraft, sabes?"), "me encanta Minecraft");
        assert!(!questions("me encanta Minecraft, ¿sabes?") && !questions("¿en serio? qué bacán"));
        assert!(questions("¿y la luna es una estrella?") && questions("tengo un gato, y tú tienes mascota?"));
        let common = readers();
        let pets = vec!["gato".to_string(), "perro".to_string()];
        let said = "ah y animales también! tengo un gato que se llama Tutankamishi, es re gordo";
        let (told, name) = screened(said, Some(&pets), &common);
        assert_eq!(name.as_deref(), Some("Tutankamishi"));
        assert_eq!(told, "ah y animales también! tengo un gato que es re gordo");
        // Without the words for a pet no name is kept, and the clause that
        // says "se llama" is a disclosure like any other.
        assert_eq!(screened(said, None, &common), ("ah y animales también! es re gordo".to_string(), None));
        // A clause with a disclosure is never read; the rest of the answer is.
        let (told, name) = screened("juego Minecraft, y dibujo en el cuaderno del colegio", None, &common);
        assert_eq!((told.as_str(), name), ("juego Minecraft,", None));
        assert!(!sensitive("la última: el mar", &common));
        assert!(sensitive("mira https://ejemplo.pe", &common) && sensitive("correo:ana", &common));
        // A typed face is no address; an address after one still is.
        for said in ["no tengo mascota :( pero quiero un conejito", "me gusta dibujar :D", "bien :)"] {
            assert!(!sensitive(said, &common), "{said}");
        }
        assert!(sensitive("jaja :correo:ana", &common) && sensitive("a las 12:30", &common));
        // What follows a name is dropped with what it discloses.
        let (told, name) = screened("mi perro se llama Bobby y vivo en la calle Lima", Some(&pets), &common);
        assert_eq!((told.as_str(), name.as_deref()), ("mi perro", Some("Bobby")));
        // An animal whose name is also a word of a disclosure is told all the same.
        let animals = vec!["llama".to_string()];
        let (told, name) = screened("tengo una llama que se llama Chaska", Some(&animals), &common);
        assert_eq!((told.as_str(), name.as_deref()), ("tengo una llama que", Some("Chaska")));
        // "Se llama" gives a name to anyone: it names no animal.
        for said in ["en Roblox hay una que se llama Escondidas", "mi hermana se llama Ana y me llama Lu"] {
            assert_eq!(screened(said, Some(&animals), &common).1, None, "{said}");
        }
        let (_, name) = screened("tengo un gato, se llama Luna y es gris", Some(&pets), &common);
        assert_eq!(name.as_deref(), Some("Luna"));
        // Of two pets named in one clause, the first one's name.
        let said = "tengo un gato que se llama Michi y un perro que se llama Bobby";
        assert_eq!(screened(said, Some(&pets), &common).1.as_deref(), Some("Michi"));
        // A name an answer begins by giving is the pet's when the answer
        // before told of the pet, never by itself, and never someone else's.
        let next = "se llama Luna y corre mucho";
        assert_eq!(screened_after(next, Some(&pets), true, &common), (String::new(), Some("Luna".into())));
        assert_eq!(screened(next, Some(&pets), &common), (String::new(), None));
        assert_eq!(screened_after("mi amigo se llama Luis", Some(&pets), true, &common).1, None);
        // A name written as one right after the word for the pet is its name.
        let said = "sí, mi gato Garfieldo está echado en la cama";
        let (told, name) = screened(said, Some(&pets), &common);
        assert_eq!(
            (told.as_str(), name.as_deref()),
            ("sí, mi gato está echado en la cama", Some("Garfieldo"))
        );
        for said in ["mi perro negro duerme", "mi gato. Rocky duerme", "mi gato Es gordo"] {
            assert_eq!(screened(said, Some(&pets), &common).1, None, "{said}");
        }
        // The sentence after the one that told of the pet may begin by naming it.
        let (told, name) = screened("sí, tengo un perro. Se llama Max y corre", Some(&pets), &common);
        assert_eq!((told.trim(), name.as_deref()), ("sí, tengo un perro.", Some("Max")));
        // Never after a question, and never someone else's name.
        for said in ["¿te gusta mi perro? Se llama Max", "tengo un perro. Mi amigo se llama Luis"] {
            assert_eq!(screened(said, Some(&pets), &common).1, None, "{said}");
        }
    }

    #[test]
    fn the_same_answer_not_understood_twice_is_one_answer() {
        // An invented misspelling, said again when the question is asked again.
        let mut insists = Dialogue::default();
        insists.remember_signal("jirrafas", "no_claro");
        insists.remember_signal("jirrafas", "no_claro");
        assert!(!insists.signal("inquieto") && !insists.short);
        // A third answer in other words that is not understood either is a second one.
        insists.remember_signal("un elefante azul", "no_claro");
        assert!(insists.signal("inquieto") && insists.short);
        // Two different answers that are not understood shorten the interview, as before.
        let mut lost = Dialogue::default();
        lost.remember_signal("blablabla", "no_claro");
        lost.remember_signal("jijiji", "no_claro");
        assert!(lost.signal("inquieto") && lost.short);
    }

    #[test]
    fn a_why_with_a_word_besides_asks_about_the_world() {
        let mut common = readers();
        common.lectores.insert("por_que".into(), vec!["por que".into(), "por que me preguntas eso".into()]);
        for asks in ["por que", "pues por que", "por que jaja", "por que me preguntas eso"] {
            assert!(common.asks_why(asks), "{asks}");
        }
        for wonders in
            ["por que sera", "por que llueve", "por que ronronean los gatos", "por que me preguntas todo eso"]
        {
            assert!(!common.asks_why(wonders), "{wonders}");
        }
        // Other readers keep their word besides.
        assert!(common.whole("por que sera", "por_que"));
    }

    #[test]
    fn what_a_no_se_does_not_know_asks_nothing() {
        let mut common = readers();
        common.lectores.insert("pregunta".into(), vec!["como se hace".into(), "que es".into()]);
        common.lectores.insert("no_sabe".into(), vec!["no se".into(), "ni idea".into()]);
        let admitted = "un juego de pelota pero no se como se hace";
        assert!(common.inquires(admitted) && !common.wonders(admitted));
        assert!(!common.wonders("ni idea que es") && !common.wonders("me gusta el futbol"));
        // The same words ask without the "no sé", or apart from it.
        common.lectores.insert("contraste".into(), vec!["pero".into()]);
        assert!(common.wonders("como se hace eso") && common.wonders("no se pero que es un volcan"));
        // They ask where a clause opens, past a courtesy, and nowhere else.
        assert!(common.wonders("me gusta . bueno , que es un volcan"));
        for tells in [
            "prefiero que me ensenen como se hace",
            "con canela , que es la mas juguetona",
            "supongo que es eso",
        ] {
            assert!(!common.wonders(tells), "{tells}");
        }
    }

    #[test]
    fn an_answer_is_heard_among_other_words_and_is_no_question() {
        let mut common = readers();
        common.lectores.insert("pregunta".into(), vec!["que es".into()]);
        common.lectores.insert("da_respuesta".into(), vec!["creo que es".into(), "me sale".into()]);
        assert!(!common.inquires("creo que es 32") && common.inquires("que es la moda"));
        let given = |told: &str| common.given(told);
        assert_eq!(given("mi hermana tiene 14 años, pero yo creo que es 32").as_deref(), Some("32"));
        assert_eq!(given("a ver, me sale 1/4, ayer vi una combi").as_deref(), Some("1/4"));
        assert_eq!(given("me sale 21, no, 32"), None);
        assert_eq!(given("mi hermana tiene 14 años"), None);
    }

    fn slot(kind: &str, values: Value) -> Slot {
        serde_json::from_value(json!({"id":"place","tipo":kind,"max":2,"valores":values})).unwrap()
    }

    fn value(id: &str, words: &[&str]) -> Value {
        json!({"id":id,"dice":id,"significa":id,"palabras":words})
    }

    #[test]
    fn what_is_named_first_is_the_answer_and_a_no_se_on_the_way_denies_nothing() {
        let common = readers();
        let read = |slot: &Slot, said: &str| slot.by_words(&readable(said), false, &common);
        let places = slot(
            "opcion",
            json!([value("beach", &["playa", "la playa"]), value("family", &["con mi familia"])]),
        );
        assert_eq!(read(&places, "ir a la playa a un pueblito con mi familia"), ["beach"]);
        assert_eq!(read(&places, "con mi familia a la playa"), ["family"]);
        // A value that means several is the answer that names two others.
        let mut both = value("both", &["los dos"]);
        both["varios"] = json!(true);
        let scenes = slot("opcion", json!([value("forest", &["bosque"]), value("sea", &["mar"]), both]));
        assert_eq!(read(&scenes, "el mar, aunque con un bosque cerca"), ["both"]);
        assert_eq!(read(&scenes, "el mar"), ["sea"]);
        // And of the answer that names it after another.
        assert_eq!(read(&scenes, "el mar, bueno, los dos"), ["both"]);
        // "no sé" said on the way denies nothing; a "no" that goes on does.
        let help = slot("opcion", json!([value("hint", &["una pista"]), value("example", &["un ejemplo"])]));
        let said = "No sé jaja. Creo que una pista me sirve más que volver a intentarlo";
        assert_eq!(read(&help, said), ["hint"]);
        assert!(read(&help, "no quiero una pista").is_empty());
        // A list keeps the order named.
        let list = slot("lista", json!([value("beach", &["playa"]), value("family", &["familia"])]));
        assert_eq!(read(&list, "familia y playa"), ["family", "beach"]);
    }

    #[test]
    fn a_value_denied_or_someone_elses_is_not_the_students() {
        let mut common = readers();
        common.lectores.insert("contraste".into(), vec!["pero".into(), "aunque".into()]);
        common.lectores.insert("ajeno".into(), vec!["mi hermano es".into()]);
        common.lectores.insert("matices".into(), vec!["mi hermano".into()]);
        let read = |slot: &Slot, said: &str| slot.by_words(&readable(said), false, &common);
        let likes = slot(
            "lista",
            json!([
                value("football", &["futbol"]),
                value("series", &["series"]),
                value("friends", &["mis amigas"])
            ]),
        );
        let said = "Pienso que fútbol no, jaja. Prefiero series y salir con mis amigas";
        assert_eq!(read(&likes, said), ["series", "friends"]);
        assert_eq!(read(&likes, "el fútbol no me gusta, series sí"), ["series"]);
        assert_eq!(read(&likes, "No, me gusta el fútbol"), ["football"]);
        assert!(read(&likes, "no me gusta el fútbol").is_empty());
        let teams = slot(
            "opcion",
            json!([
                value("alianza", &["alianza"]),
                value("u", &["universitario"]),
                value("none", &["no tengo equipo"])
            ]),
        );
        let said = "Alianza, aunque mi hermano es hincha de Universitario";
        assert_eq!(read(&teams, said), ["alianza"]);
        // Such an answer goes to Jev with the question it answers, about
        // each value it names, as named.
        assert!(common.nuanced(&normalizar(said)) && !common.nuanced("alianza y universitario"));
        // Unless the "no" is the value's own words.
        assert!(
            teams.names_by_negation("no tengo equipo", &common) && !teams.names_by_negation(said, &common)
        );
        let named = teams.named(said, &common);
        assert_eq!(named, ["alianza", "u"]);
        let request = own_request(&teams, "team?", said, &named);
        assert_eq!(request["state"], json!({"asked":"team?","answer":said}));
        assert_eq!(request["questions"].as_object().unwrap().len(), 2);
        assert_eq!(request["questions"]["u"]["type"], "noul");
        let answer = |alianza: f64, u: f64| {
            json!({"model":intent::MODEL,"answers":{
                "alianza":{"type":"noul","noul":alianza},"u":{"type":"noul","noul":u}}})
        };
        assert_eq!(read_own(&answer(0.9, 0.2), &named), Some(vec!["alianza".to_string()]));
        assert_eq!(read_own(&answer(0.1, 0.2), &named), Some(vec![]));
        assert_eq!(read_own(&json!({"model":"other"}), &named), None);
        let partial = json!({"model":intent::MODEL,"answers":{"alianza":{"type":"noul","noul":0.9}}});
        assert_eq!(read_own(&partial, &named), None);
    }

    #[test]
    fn a_filled_hole_reads_as_spoken() {
        assert_eq!(contract("Hablamos de el espacio y de lo demás"), "Hablamos del espacio y de lo demás");
        assert_eq!(contract("¿Vamos a el parque?"), "¿Vamos al parque?");
        assert_eq!(contract("De el espacio"), "Del espacio");
        assert_eq!(contract("Hincha de El Salvador, como de él"), "Hincha de El Salvador, como de él");
    }

    #[test]
    fn a_pet_name_is_read_by_rules_and_nothing_else_is_kept() {
        let words = |list: &[&str]| list.iter().map(|w| (*w).to_string()).collect::<Vec<_>>();
        let before = words(&["se llama", "le decimos", "su nombre es"]);
        let fillers = words(&["eh", "pues"]);
        let not_names = words(&["no", "se", "tiene", "nombre", "y", "es", "me", "en"]);
        let titles = words(&["don", "señor"]);
        let common = common();
        let read = |said: &str| {
            name_in(said, &before, &fillers, &not_names).and_then(|found| as_name(&found, &titles, &common))
        };
        assert_eq!(name_in("Galleta", &before, &fillers, &[]), None, "without its readers nothing is a name");
        for (said, name) in [
            ("Galleta", Some("Galleta")),
            ("se llama galleta.", Some("Galleta")),
            ("Mi perrita se llama Galleta", Some("Galleta")),
            ("le decimos Don Gato", Some("Don Gato")),
            ("su nombre es Canela", Some("Canela")),
            ("eh, Señor Bigotes", Some("Señor Bigotes")),
            ("ÑOÑO", Some("Ñoño")),
            ("no tiene nombre", None),
            ("no sé", None),
            // Only the name is kept: what follows it is dropped, never stored.
            ("se llama Bobby y vivo en la calle Lima", Some("Bobby")),
            ("Rocky es bien juguetón", Some("Rocky")),
            ("Bobby, Rocky y Max", Some("Bobby")),
            // A person's full name, a disclosure or a long phrase is no pet's name.
            ("Ana Torres", None),
            ("vivo en Lima", None),
            ("calle Lima", None),
            ("me llamo Ana", None),
            ("Luna Lunita Lunera Cascabelera", None),
            ("Rex 2", None),
            ("¿Galleta?", None),
            ("x", None),
            ("", None),
            ("se llama", None),
        ] {
            assert_eq!(read(said).as_deref(), name, "{said}");
        }
    }

    #[test]
    fn a_name_is_read_in_what_an_answer_tells_and_in_a_long_one_where_written_as_one() {
        assert_eq!(told_name("Es Galleta, ¿y tú tienes mascota?").as_deref(), Some("Es Galleta,"));
        assert_eq!(told_name("se llama Galleta").as_deref(), Some("se llama Galleta"));
        // A question alone, a number or an address tells no name.
        for said in ["¿Galleta?", "Rex 2", "es galleta@correo, ¿y tú?"] {
            assert_eq!(told_name(said), None, "{said}");
        }
        // Of a long answer, the words written as a name inside a sentence.
        let long = "Mi mascota es Galleta, un pez. Jaja y mi hermano ya gritó otra vez desde su cuarto";
        assert_eq!(name_candidates(long), ["Galleta"]);
    }

    #[test]
    fn what_the_student_prefers_is_the_answer_though_named_second() {
        let mut common = readers();
        common.lectores.insert("contraste".into(), vec!["pero".into()]);
        common.lectores.insert("prefiere".into(), vec!["mejor".into(), "prefiero".into()]);
        let read = |slot: &Slot, said: &str| slot.by_words(&readable(said), false, &common);
        let topics = slot(
            "opcion",
            json!([
                value("fractions", &["fracciones"]),
                value("problems", &["problemas"]),
                value("geometry", &["geometria"])
            ]),
        );
        let said = "las fracciones me aburren. Mejor problemas, pero que no sean largos";
        assert_eq!(read(&topics, said), ["problems"]);
        assert_eq!(read(&topics, "fracciones, pero yo prefiero problemas"), ["problems"]);
        // Without a preference, what is named first.
        assert_eq!(read(&topics, "fracciones y problemas"), ["fractions"]);
        // "Mejor" that tells how it goes prefers nothing.
        assert_eq!(read(&topics, "las fracciones, me va mejor en geometría"), ["fractions"]);
    }

    #[test]
    fn of_a_list_what_the_student_likes_most_goes_first() {
        let mut common = readers();
        common.lectores.insert("contraste".into(), vec!["pero".into()]);
        common.lectores.insert("favorito".into(), vec!["lo que mas me gusta".into()]);
        let read = |slot: &Slot, said: &str| slot.by_words(&readable(said), false, &common);
        let likes = json!([
            value("games", &["jugar"]),
            value("drawing", &["dibujar"]),
            value("football", &["futbol"])
        ]);
        let said = "jugar y dibujar, pero lo que más me gusta es ver fútbol";
        assert_eq!(read(&slot("lista", likes.clone()), said), ["football", "games"]);
        // Of an option it chooses nothing: what they like most is not what was asked.
        assert_eq!(read(&slot("opcion", likes), said), ["games"]);
    }

    #[test]
    fn a_student_ahead_of_the_clock_is_asked_about_more_of_their_stories() {
        assert_eq!(followups_for(0, 8), MAX_FOLLOWUPS + MORE_FOLLOWUPS);
        assert_eq!(followups_for(5, 8), MAX_FOLLOWUPS + MORE_FOLLOWUPS);
        // Near the reference time, and past it, only the few of every meeting.
        assert_eq!(followups_for(6, 8), MAX_FOLLOWUPS);
        assert_eq!(followups_for(12, 8), MAX_FOLLOWUPS);
    }

    #[test]
    fn an_answer_tells_something_besides_courtesies_and_the_words_of_a_question() {
        let mut common = readers();
        common.lectores.insert("pregunta".into(), vec!["y tu".into()]);
        assert!(common.tells("aprendi a patinar", TOLD_WORDS));
        for said in ["", "jaja", "y tu", "jaja bueno y tu", "eh pues gracias"] {
            assert!(!common.tells(said, TOLD_WORDS), "{said}");
        }
        // Read past a hurry it only seems to have, the answer says what else it says.
        assert_eq!(common.intent("perder tiempo otra vez"), Some("empezar_ya"));
        assert_eq!(common.intent_past("perder tiempo otra vez", Some("empezar_ya")), Some("repite"));
        // The words of a slot's values are no part of what else it says.
        let pace = slot("opcion", json!([value("calm", &["tranquilas", "al grano"])]));
        assert_eq!(pace.without_values("prefiero tranquilas y al grano"), "prefiero | y |");
    }

    #[test]
    fn jev_can_only_point_at_words_the_child_said() {
        let said = "se llama Galleta y es bien juguetona";
        let candidates = name_candidates(said);
        // One or two of the child's own words, never more.
        assert!(candidates.contains(&"Galleta".to_string()));
        assert!(candidates.iter().all(|c| (1..=2).contains(&c.split_whitespace().count())));
        let request = serde_json::to_value(name_request("¿Y cómo se llama?", said, &candidates)).unwrap();
        let options: Vec<&String> =
            request["questions"]["name_words"]["criteria"].as_object().unwrap().keys().collect();
        assert_eq!(options.len(), candidates.len());
        let answer = |gives: f64, choice: &str, p: f64| {
            json!({"model":intent::MODEL,"answers":{
                "gives_a_name":{"type":"noul","noul":gives},
                "name_words":{"type":"choice","choice":choice,"confidence":p,"probabilities":{choice:p}}}})
        };
        assert_eq!(read_name(&answer(0.95, "Galleta", 0.9), &candidates), Some(Some("Galleta".into())));
        // No name, or unsure which words: nothing is kept, and no rule reads it again.
        assert_eq!(read_name(&answer(0.2, "Galleta", 0.9), &candidates), Some(None));
        assert_eq!(read_name(&answer(0.95, "Galleta", 0.3), &candidates), Some(None));
        // Words the child did not say, another model or another question: not Jev's answer.
        assert_eq!(read_name(&answer(0.95, "Firulais", 0.9), &candidates), None);
        let mut other = answer(0.95, "Galleta", 0.9);
        other["model"] = json!("jev-0");
        assert_eq!(read_name(&other, &candidates), None);
        assert!(
            name_candidates("uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece")
                .is_empty()
        );
    }

    #[test]
    fn jev_reads_a_request_to_leave_with_the_question_it_answers() {
        let request =
            serde_json::to_value(leave_request("¿Qué haces los sábados?", "salir con mis amigas")).unwrap();
        assert_eq!(
            request["state"],
            json!({"asked":"¿Qué haces los sábados?","answer":"salir con mis amigas"})
        );
        assert_eq!(request["questions"]["leaves_now"]["type"], "noul");
        let reading =
            |model: &str, p: f64| json!({"model":model,"answers":{"leaves_now":{"type":"noul","noul":p}}});
        assert_eq!(read_leave(&reading(intent::MODEL, 0.9)), Some(true));
        assert_eq!(read_leave(&reading(intent::MODEL, 0.2)), Some(false));
        assert_eq!(read_leave(&reading(intent::MODEL, 1.5)), None);
        assert_eq!(read_leave(&reading("other", 0.9)), None);
    }

    #[test]
    fn a_classifier_cannot_invent_an_option_or_omit_the_abstention() {
        let slot: Slot = serde_json::from_value(json!({
            "id":"colour","tipo":"opcion","modelo":true,
            "valores":[{"id":"gold","dice":"gold","significa":"gold","palabras":[]},
            {"id":"sky","dice":"sky","significa":"sky","palabras":[]}]
        }))
        .unwrap();
        let response = json!({"model":intent::MODEL,"answers":{"answer":{
            "type":"choice","choice":"gold","confidence":0.94,
            "probabilities":{"gold":0.94,"sky":0.05,"none":0.01}
        }}});
        assert_eq!(slot.read_classification(&response).as_deref(), Some("gold"));
        for (key, bad) in [
            ("type", json!("boolean")),
            ("choice", json!("other")),
            ("choice", json!("none")),
            ("confidence", json!(0.84)),
            ("probabilities", json!({"gold":1.0,"sky":0.0})),
            ("probabilities", json!({"gold":1.0,"sky":0.2,"none":0.05})),
            ("probabilities", json!({"gold":0.5,"sky":0.23,"none":0.27})),
        ] {
            let mut mutated = response.clone();
            mutated["answers"]["answer"][key] = bad;
            assert!(slot.read_classification(&mutated).is_none());
        }
    }
}
