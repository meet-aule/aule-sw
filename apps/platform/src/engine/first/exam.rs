//! The diagnosis as an exam on the screen, in the manner of a national school
//! test: the same questions for every student of a grade and form, marked or
//! typed one after another, with no conversation, no hint and no clock.
//!
//! The package brings the questions with the conversation's own bank: a key
//! `examen` in an item says how the sheet puts it, and `t2/examen.json` names
//! the areas and the levels for a family. A package without that file has no
//! exam. The levels are the package's estimate over the whole sheet, never an
//! official result, and their cut-offs are its own to change.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;

use super::super::{answer, visuals};
use super::assessment::{Form, Item};
use super::content::{Common, Map, Program};
use super::written::{self, Alike, Teach};
use crate::learning::{CheckedItem, NewAttempt};

/// How many questions of each area a sheet has.
pub(super) const PER_AREA: usize = 5;
/// The levels of a sheet, from the lowest.
const LEVELS: [&str; 4] = ["previo", "inicio", "proceso", "satisfactorio"];
/// The drawings a question may carry: those only looked at.
const FIGURES: [&str; 12] = [
    "bar_chart",
    "clock",
    "counters",
    "dot_array",
    "exercise",
    "expression",
    "fraction_bars",
    "fraction_circle",
    "number_line",
    "polygon",
    "rectangle",
    "table",
];
const MAX_OPTIONS: usize = 4;
const MAX_OPTION_CHARS: usize = 60;
const MAX_TEXT_CHARS: usize = 300;
const MAX_UNIT_CHARS: usize = 12;
const MAX_TYPED_CHARS: usize = 20;
/// How many skills a result tells a family to reinforce.
const TO_REINFORCE: usize = 3;
/// The revision of how answers are marked (`CheckedItem`).
const EVALUATOR: &str = "exam-v1";
/// The most that is kept of the time a question was in front of a student, in
/// milliseconds: five minutes. A question is a few lines to read
/// (`MAX_TEXT_CHARS`), so past five minutes the screen was more likely left
/// open than worked at, and a longer time would say no more than "too long",
/// which this one says already.
const SHOWN_MS_MAX: u64 = 5 * 60 * 1000;

/// Words for a family, in the two languages of its screens.
#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Words {
    pub es: String,
    pub en: String,
}

impl Words {
    fn written(&self) -> bool {
        [&self.es, &self.en].iter().all(|text| !text.trim().is_empty() && text.chars().count() <= 160)
    }
}

#[derive(Deserialize)]
pub(super) struct Level {
    pub id: String,
    /// The right answers, of the whole sheet, the level starts at.
    pub desde: usize,
    pub nombre: Words,
    pub dice: Words,
}

#[derive(Deserialize)]
pub(super) struct Exam {
    formato: String,
    pub areas: Map<Words>,
    pub niveles: Vec<Level>,
}

/// How a sheet puts an item of the bank: options to mark, or an answer to type.
#[derive(Deserialize)]
pub(super) struct OnSheet {
    #[serde(default)]
    alternativas: Vec<Alternative>,
    #[serde(default)]
    escribe: bool,
    unidad: Option<String>,
    /// The question to read, where the one written to be heard reads badly.
    pregunta: Option<String>,
    figura: Option<Value>,
    /// The hint for a student who does not know, or whose wrong answer is none
    /// of the options, when the question is gone over with the tutor.
    pista: Option<String>,
    pub parecida: Option<Alike>,
    pub ensena: Option<Teach>,
}

#[derive(Deserialize)]
struct Alternative {
    texto: String,
    #[serde(default)]
    correcta: bool,
    /// What a student does wrong to arrive at it.
    error: Option<String>,
    /// The hint for a student who gives it when the question is gone over.
    pista: Option<String>,
}

/// Whether a drawing is one only looked at.
fn is_figure(figure: &Value) -> bool {
    figure["kind"].as_str().is_some_and(|kind| FIGURES.contains(&kind)) && figure.get("respond").is_none()
}

impl OnSheet {
    fn valid(&self) -> bool {
        let fits = |text: &str, most: usize| !text.trim().is_empty() && text.chars().count() <= most;
        let distinct: BTreeSet<_> = self.alternativas.iter().map(|a| a.texto.trim()).collect();
        let marked = (2..=MAX_OPTIONS).contains(&self.alternativas.len())
            && distinct.len() == self.alternativas.len()
            && self.alternativas.iter().filter(|a| a.correcta).count() == 1
            && self.alternativas.iter().all(|a| {
                fits(&a.texto, MAX_OPTION_CHARS)
                    && a.error.as_deref().map_or(a.correcta, |why| !a.correcta && !why.trim().is_empty())
            });
        (marked != self.escribe)
            && (marked || self.alternativas.is_empty())
            && self.unidad.as_deref().is_none_or(|unit| self.escribe && fits(unit, MAX_UNIT_CHARS))
            && self
                .pregunta
                .as_deref()
                .is_none_or(|text| fits(text, MAX_TEXT_CHARS) && !text.contains(['{', '}']))
            && self.figura.as_ref().is_none_or(is_figure)
            && self.alternativas.iter().all(|a| !a.correcta || a.pista.is_none())
            && self.hints().all(written::is_hint)
            && self.parecida.as_ref().is_none_or(|a| a.valid() && a.figure().is_none_or(is_figure))
            // It is said once the one more like it is solved.
            && self.ensena.as_ref().is_none_or(|teach| self.parecida.is_some() && teach.valid())
    }

    fn hints(&self) -> impl Iterator<Item = &str> {
        self.alternativas.iter().map(|a| &a.pista).chain([&self.pista]).flatten().map(String::as_str)
    }

    /// What is written for going over it, for the agent; None when nothing is.
    pub fn written(&self) -> Option<Value> {
        let hints: Vec<Value> = self
            .alternativas
            .iter()
            .filter_map(|a| Some(json!({ "option": a.texto, "says": a.pista.as_ref()? })))
            .collect();
        (self.hints().next().is_some() || self.parecida.is_some()).then(|| {
            json!({
                "hints": hints,
                "hint": self.pista,
                "alike": self.parecida.as_ref().map(Alike::told),
                "teach": self.ensena.as_ref().map(Teach::told),
            })
        })
    }
}

/// A question as it was put to a student, kept with their sheet: a later
/// package never changes one already handed out.
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Question {
    pub item: String,
    pub area: String,
    skill: String,
    /// Whether the skill is one of the catalog's.
    taught: bool,
    /// The bank's band of the question for the student's grade.
    band: u8,
    pub text: String,
    pub figure: Option<Value>,
    pub options: Vec<Choice>,
    answer: String,
    pub unit: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Choice {
    pub text: String,
    right: bool,
    mistake: Option<String>,
}

/// What a student answers to a question. Neither one is «No lo sé».
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reply {
    /// The option marked, from 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub choice: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub typed: Option<String>,
}

/// A reply as its page sends it. With it comes how long the question was in
/// front of the student since the page last said so, in milliseconds. It is
/// the page's own measure, and only a whole number that is not negative is
/// one: anything else in its place is no time, and the reply is kept the same.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Sent {
    #[serde(default)]
    choice: Option<usize>,
    #[serde(default)]
    typed: Option<String>,
    #[serde(default)]
    shown_ms: Value,
}

impl Sent {
    /// The reply, and the time that came with it.
    pub fn parts(self) -> (Reply, Option<u64>) {
        (Reply { choice: self.choice, typed: self.typed }, self.shown_ms.as_u64())
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Answered {
    pub reply: Reply,
    /// None when the student said they do not know it.
    pub right: Option<bool>,
    #[serde(with = "crate::when::rfc3339")]
    at: OffsetDateTime,
    /// How long the question was in front of the student, over all its visits,
    /// in milliseconds and up to `SHOWN_MS_MAX`. None when no page said. It is
    /// for the team to calibrate the sheets: no mark, level, plan or word to
    /// the family or the tutor comes from it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    shown_ms: Option<u64>,
}

/// A sheet's answers, by the question's number from 1.
pub(super) type Answers = BTreeMap<usize, Answered>;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct AreaScore {
    pub id: String,
    pub right: usize,
    pub total: usize,
}

/// What a finished sheet says. The level and the counts are over every
/// question; one left unknown counts as not right, as on paper.
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Score {
    pub right: usize,
    pub total: usize,
    pub level: String,
    pub areas: Vec<AreaScore>,
    /// The bank's provisional band of each area (`Model::place`), for the
    /// tutor's plans: never shown as a level.
    pub bands: Map<u8>,
    /// The skills missed, the weakest area's first.
    pub reinforce: Vec<String>,
    /// The question to go over with the tutor; none when all went right.
    pub review: Option<usize>,
}

/// What was not right, to work on: the weakest area first, its core before the rest.
fn missed<'a>(
    areas: &[AreaScore],
    questions: &'a [Question],
    answers: &Answers,
) -> Vec<(usize, &'a Question)> {
    let mut missed: Vec<_> = (1..)
        .zip(questions)
        .filter(|(n, _)| answers.get(n).and_then(|answer| answer.right) != Some(true))
        .collect();
    missed.sort_by_key(|(n, question)| {
        let area = areas.iter().find(|area| area.id == question.area).map_or(0, |area| area.right);
        (area, question.band, *n)
    });
    missed
}

/// The catalog's skills to learn after a sheet, each once: those of the
/// questions not right, the ones not known among them, in the order of `missed`.
pub(super) fn to_learn<'a>(
    areas: &[AreaScore],
    questions: &'a [Question],
    answers: &Answers,
) -> Vec<&'a str> {
    let mut skills = Vec::new();
    for skill in missed(areas, questions, answers).iter().filter_map(|(_, question)| question.taught_skill())
    {
        if !skills.contains(&skill) {
            skills.push(skill);
        }
    }
    skills
}

/// The questions to go over with the tutor, in order: one missed, one the
/// student did not know, and so on in turns. An answer shows how they thought,
/// so it goes first, but one left unknown is not left out.
pub(super) fn to_go_over(areas: &[AreaScore], questions: &[Question], answers: &Answers) -> Vec<usize> {
    let (answered, unknown): (Vec<usize>, Vec<usize>) = missed(areas, questions, answers)
        .into_iter()
        .map(|(n, _)| n)
        .partition(|n| answers.get(n).is_some_and(|answer| answer.right.is_some()));
    (0..answered.len().max(unknown.len()))
        .flat_map(|turn| [answered.get(turn), unknown.get(turn)])
        .flatten()
        .copied()
        .collect()
}

impl Question {
    pub fn of(item: &Item, sheet: &OnSheet) -> Self {
        let choice =
            |a: &Alternative| Choice { text: a.texto.clone(), right: a.correcta, mistake: a.error.clone() };
        Self {
            item: item.id.clone(),
            area: item.competencia.clone(),
            skill: item.evidence_of(),
            taught: item.habilidad.is_some(),
            band: if item.tramo == "nucleo" { 3 } else { 4 },
            text: sheet.pregunta.clone().unwrap_or_else(|| item.statement(None)),
            // The bank's own short writing of a calculation is read with the question.
            figure: sheet.figura.clone().or_else(|| {
                let shown = item.en_pantalla.as_deref().filter(|_| sheet.pregunta.is_none())?;
                visuals::statement(None, shown)
            }),
            options: sheet.alternativas.iter().map(choice).collect(),
            answer: item.respuesta.clone(),
            unit: sheet.unidad.clone(),
        }
    }

    /// Whether a reply is right, None for «No lo sé», or why it answers nothing.
    pub fn mark(&self, reply: &Reply, common: &Common) -> Result<Option<bool>, &'static str> {
        match (reply.choice, reply.typed.as_deref()) {
            (None, None) => Ok(None),
            (Some(index), None) => {
                self.options.get(index).map(|option| Some(option.right)).ok_or("not one of the options")
            }
            (None, Some(text)) if self.options.is_empty() => {
                let text = text.trim();
                if text.is_empty() || text.chars().count() > MAX_TYPED_CHARS {
                    return Err("the typed answer is empty or too long");
                }
                let key =
                    answer::Answer { respuesta: &self.answer, acepta: &[], opciones: &[], lecturas: &[] };
                let read = |text: &str| key.grade(text, &common.lectores);
                let whole = grouped(text).and_then(|number| read(&number));
                let right = if whole == Some(true) { whole } else { read(text).or(whole) };
                right.map(Some).ok_or("the typed answer is not a number")
            }
            _ => Err("send one option, one typed answer or neither"),
        }
    }

    /// The keys a phone shows for a typed answer: a number's, or all of them
    /// for one with more in it, as a fraction. None for a question with options.
    pub fn keys(&self) -> Option<&'static str> {
        let number = self.answer.chars().all(|c| c.is_ascii_digit() || matches!(c, ',' | '.' | ' '));
        self.options.is_empty().then_some(if number { "decimal" } else { "text" })
    }

    /// What the student answered, in words; None when they did not know it.
    pub fn said(&self, reply: &Reply) -> Option<String> {
        match (reply.choice, reply.typed.as_ref()) {
            (Some(index), _) => self.options.get(index).map(|option| option.text.clone()),
            (_, typed) => typed.cloned(),
        }
    }

    pub fn right_answer(&self) -> String {
        match self.options.iter().find(|option| option.right) {
            Some(option) => option.text.clone(),
            None => match &self.unit {
                Some(unit) => format!("{} {unit}", self.answer),
                None => self.answer.clone(),
            },
        }
    }

    pub fn mistake(&self, reply: &Reply) -> Option<&str> {
        self.options.get(reply.choice?)?.mistake.as_deref()
    }
}

impl Answered {
    pub fn new(reply: Reply, right: Option<bool>, at: OffsetDateTime) -> Self {
        Self { reply, right, at, shown_ms: None }
    }

    /// The answer to keep in place of `before`, the one the question had. The
    /// same reply sent again is the answer it was, marked and given then. What
    /// the page says the question took now adds to what it took before.
    pub fn after(self, before: Option<&Self>, shown_ms: Option<u64>) -> Self {
        let kept = before.and_then(|before| before.shown_ms);
        let mut answer = before.filter(|before| before.reply == self.reply).cloned().unwrap_or(self);
        if kept.is_some() || shown_ms.is_some() {
            let sum = kept.unwrap_or(0).saturating_add(shown_ms.unwrap_or(0));
            answer.shown_ms = Some(sum.min(SHOWN_MS_MAX));
        }
        answer
    }
}

impl Program {
    pub fn has_exam(&self) -> bool {
        self.exam.is_some()
    }

    /// How many questions the sheets of every grade and form have, together.
    pub fn exam_questions(&self) -> Option<usize> {
        self.exam.as_ref()?;
        let grades = self.test.tabla_por_grado.keys();
        Some(grades.flat_map(|grade| [Form::A, Form::B].map(|form| self.sheet(grade, form).len())).sum())
    }

    /// The exam's levels, areas and whole sheets, checked when the package loads.
    pub(super) fn check_exam(&self) -> Result<(), String> {
        let Some(exam) = &self.exam else { return Ok(()) };
        let total = PER_AREA * self.test.competencias.len();
        let ids: Vec<&str> = exam.niveles.iter().map(|level| level.id.as_str()).collect();
        if exam.formato != "aule.examen/1"
            || ids != LEVELS
            || exam.niveles[0].desde != 0
            || !exam.niveles.windows(2).all(|pair| pair[0].desde < pair[1].desde)
            || exam.niveles.iter().any(|level| level.desde > total)
            || exam.niveles.iter().any(|level| !level.nombre.written() || !level.dice.written())
            || self.test.competencias.iter().any(|area| !exam.areas.get(&area.id).is_some_and(Words::written))
        {
            return Err("invalid exam levels or areas".into());
        }
        for item in self.bank.items() {
            if let Some(sheet) = &item.examen
                && (!sheet.valid() || (sheet.escribe && !item.opciones.is_empty()))
            {
                return Err(format!("invalid exam question {}", item.id));
            }
            if let Some(sheet) = &item.examen {
                let question = Question::of(item, sheet);
                let key = question.right_answer();
                if sheet.hints().any(|hint| written::gives_away(hint, &key, &question.text)) {
                    return Err(format!("a hint of the exam question {} says its answer", item.id));
                }
            }
        }
        for grade in self.test.tabla_por_grado.keys() {
            for form in [Form::A, Form::B] {
                let sheet = self.sheet(grade, form);
                if sheet.len() != total {
                    return Err(format!(
                        "the exam of {grade} {form:?} has {} of {total} questions",
                        sheet.len()
                    ));
                }
                // The key of a typed answer is one its own reader takes.
                for question in sheet.iter().filter(|question| question.options.is_empty()) {
                    let reply = Reply { choice: None, typed: Some(question.answer.clone()) };
                    if question.mark(&reply, &self.common) != Ok(Some(true)) {
                        return Err(format!("the typed answer of {} cannot be marked", question.item));
                    }
                }
            }
        }
        Ok(())
    }

    /// The sheet of a grade and form: a question of each area in turn, the
    /// grade's core first. Both forms put a pair's questions in the same place.
    pub(super) fn sheet(&self, grade: &str, form: Form) -> Vec<Question> {
        let mut areas: Vec<Vec<(&Item, &OnSheet)>> = self
            .test
            .competencias
            .iter()
            .map(|area| {
                let mut items: Vec<_> = self
                    .bank
                    .items()
                    .filter(|item| item.punto == grade && item.forma == form && item.competencia == area.id)
                    .filter_map(|item| Some((item, item.examen.as_ref()?)))
                    .collect();
                items.sort_by_key(|(item, _)| (item.tramo != "nucleo", item.pair_id()));
                items.truncate(PER_AREA);
                items.reverse();
                items
            })
            .collect();
        let mut sheet = Vec::new();
        for _ in 0..PER_AREA {
            for area in &mut areas {
                sheet.extend(area.pop().map(|(item, on)| Question::of(item, on)));
            }
        }
        sheet
    }

    pub(super) fn score(&self, exam: &Exam, questions: &[Question], answers: &Answers) -> Score {
        let right_at = |n: usize| answers.get(&n).and_then(|answer| answer.right);
        let numbered = || questions.iter().enumerate().map(|(index, question)| (index + 1, question));
        let mut areas = Vec::new();
        let mut bands = Map::new();
        for area in &self.test.competencias {
            let own: Vec<_> = numbered().filter(|(_, question)| question.area == area.id).collect();
            areas.push(AreaScore {
                id: area.id.clone(),
                right: own.iter().filter(|(n, _)| right_at(*n) == Some(true)).count(),
                total: own.len(),
            });
            let answered: Vec<_> = own
                .iter()
                .filter_map(|(n, question)| Some((question.band, question.options.len(), right_at(*n)?)))
                .collect();
            if let Some(band) = self.test.modelo.place(&answered) {
                bands.insert(area.id.clone(), band);
            }
        }
        let right: usize = areas.iter().map(|area| area.right).sum();
        let level =
            exam.niveles.iter().rfind(|level| right >= level.desde).map_or(LEVELS[0], |l| l.id.as_str());
        let missed = missed(&areas, questions, answers);
        let mut reinforce: Vec<String> = Vec::new();
        for (_, question) in missed.iter().filter(|(_, question)| question.taught) {
            if reinforce.len() < TO_REINFORCE && !reinforce.contains(&question.skill) {
                reinforce.push(question.skill.clone());
            }
        }
        let review = to_go_over(&areas, questions, answers).first().copied();
        Score { right, total: questions.len(), level: level.to_string(), areas, bands, reinforce, review }
    }
}

/// The answers as evidence for the learner model. «No lo sé» is none.
pub(super) fn attempts(questions: &[Question], answers: &Answers) -> Vec<NewAttempt> {
    questions
        .iter()
        .enumerate()
        .filter_map(|(index, question)| {
            let answer = answers.get(&(index + 1))?;
            Some(NewAttempt {
                skill_id: question.skill.clone(),
                question_id: Some(question.item.clone()),
                correct: answer.right?,
                credit: None,
                choice: !question.options.is_empty(),
                at: Some(answer.at),
                checked_item: Some(CheckedItem::new(
                    &serde_json::to_vec(question).unwrap_or_default(),
                    EVALUATOR,
                    0,
                )),
                session_exercise_id: None,
            })
        })
        .collect()
}

impl Question {
    /// The catalog's skill the question is about, when it is one of its.
    pub fn taught_skill(&self) -> Option<&str> {
        self.taught.then_some(self.skill.as_str())
    }
}

/// A number typed with its thousands apart, put together: a space, a point or
/// a comma may part them, as families in Peru write them. None for any other text.
fn grouped(text: &str) -> Option<String> {
    let mut parts = text.split([' ', '\u{a0}', '\u{202f}', '.', ',']);
    let digits = |part: &str| part.bytes().all(|byte| byte.is_ascii_digit());
    let first = parts.next()?;
    let rest: Vec<&str> = parts.collect();
    let thousands = !rest.is_empty()
        && (1..=3).contains(&first.len())
        && digits(first)
        && !first.starts_with('0')
        && rest.iter().all(|part| part.len() == 3 && digits(part));
    thousands.then(|| format!("{first}{}", rest.concat()))
}

#[cfg(test)]
mod tests {
    use super::grouped;

    #[test]
    fn thousands_are_put_together_however_they_are_parted() {
        for text in ["1 200", "1\u{a0}200", "1.200", "1,200"] {
            assert_eq!(grouped(text).as_deref(), Some("1200"), "{text}");
        }
        assert_eq!(grouped("12 000 500").as_deref(), Some("12000500"));
        // A decimal, a mixed number and what is not a number stay as they are.
        for text in ["1200", "1,2", "0.125", "1 1/2", "1 20", "1,,200", "-1 200", "a 200", ""] {
            assert_eq!(grouped(text), None, "{text}");
        }
    }
}
