//! A session run by the session engine (`engine/`).
//!
//! The engine decides what happens: which stage the student is in, the next
//! exercise, when a hint is due, when the session ends. This module drives it:
//! it turns what the student said into the engine's inputs, and what the
//! engine answers into lines for the tutor to say and things for the screen
//! to show. The tutor's model words a reply only where the engine leaves the
//! conversation free, and then under the engine's rules for that moment.
//!
//! The engine is not serializable and reads the time only from the clock it
//! is given. A session is therefore kept as the ordered inputs that went into
//! it, each with the clock at which it was applied; applying them again gives
//! the same engine. Live engines are cached in the process and rebuilt from
//! the table when they are missing or may have fallen behind it.
//!
//! The inputs hold what the student said. Nothing from them is logged, and
//! they are deleted with the session's turns (see `sessions::review_session`,
//! `jobs::housekeeping` and `families::record_consent`).

mod answer;
pub mod first;
mod intent;
pub mod lesson;
mod visuals;

pub use intent::{Intents, Read};

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use aule_core::banco::{Banco, Ejercicio, Forma};
use aule_core::conversacion::{self, Intencion};
use aule_core::correccion::{self, Clave, Veredicto};
use aule_core::fraccion::FraccionEscrita;
use aule_core::modelo::{EstadoObjetivo, Objetivo, Perfil, TamizajeParcial, TipoObjetivo};
use aule_core::motor::{
    Adjunto, Calificacion, Clase, Entrada, Esperando, LecturaTarea, Mensaje, Modo, Motor, Redaccion, Tarjeta,
};
use aule_core::reloj::Reloj;
use aule_core::texto;
use axum::Json;
use axum::extract::{Path, State};
use math_check::Notation;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DatabaseConnection, DbBackend, DbErr, EntityTrait,
    PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Statement, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::{Date, Duration, OffsetDateTime};
use uuid::Uuid;

use crate::auth::{Agent, Caller, Input as Body, Session};
use crate::entity::{child, guardian, session as session_row, session_engine_input};
use crate::error::{ApiError, ApiResult};
use crate::families::{child_for, find_child};
use crate::learning::CheckedItem;
use crate::state::AppState;

/// The subject, as families name it, of the Fractions bank.
const BANK_SUBJECT: &str = "matematica";
/// The engine's texts exist in Spanish only.
const BANK_LANGUAGE: &str = "es";
const MAX_SAID_CHARS: usize = 500;
/// A child telling a story in a first meeting may speak for two minutes.
const MAX_STORY_CHARS: usize = 2_000;
/// The engine works with exact fractions on 64-bit integers. A number longer
/// than this is not an answer to any exercise, and is kept away from that
/// arithmetic so it cannot overflow.
const MAX_DIGITS: usize = 6;
/// The most words an answer said as a break ends has, to be taken for one
/// (`Engine::holds_the_answer`): as many as the engine's own classifier takes
/// for an answer to the exercise (`conversacion::clasificar`).
const MAX_ANSWER_WORDS: usize = 6;
/// Said once when an answer came without how it was worked out, in the stages
/// that ask for both. It says nothing about whether the answer is right.
const ASK_HOW: &str = "¡Gracias! Ahora cuéntame cómo lo pensaste.";
/// Asks it again after something that answered nothing of it.
const ASK_HOW_AGAIN: &str = "Cuéntame cómo lo pensaste.";
/// Said when what the student said by voice could not be taken as their
/// answer: it sounds like one and cannot be read as one here, or it is a
/// number the hearing writes for the right one. It says nothing about whether
/// an answer is right.
const SAY_AGAIN: &str = "No te entendí, ¿me repites tu respuesta?";
/// Said before the exercise again when the student asked for something else in
/// the screening or the simulated exam (`First::Asks`), where there is no help.
/// It serves too the one who was in fact giving an answer.
const STAY: &str = "Sigamos con esta. Si ya tienes tu respuesta, dímela.";
/// A question of no more words than this with a number in it («¿Es tres
/// cuartos?») is an answer, whatever Jev reads it to want.
const MAX_ASKED_AMOUNT_WORDS: usize = 3;
/// The report greets the family's first guardian by the name they gave, and
/// the family as this when they gave none (`signin::given_name`).
const GUARDIAN_FALLBACK: &str = "familia";

/// A school-specific spoken hint and its diagram must both reach the pupil.
pub fn check_method_hints(bank: &Banco, methods: &crate::learning::methods::Methods) -> Result<(), String> {
    let exercises = bank
        .niveles
        .iter()
        .flat_map(|level| level.tamizaje.iter().chain(&level.ejercicios).chain(&level.simulacion))
        .chain(bank.tareas.iter().flat_map(|task| &task.ejercicios))
        .chain(bank.evaluaciones.iter().flat_map(|exam| exam.preguntas.iter().map(|p| &p.ejercicio)));
    for exercise in exercises {
        for (id, hints) in &exercise.pistas_por_metodo {
            if methods.get(id).is_none() {
                return Err(format!("{}: hints name an unknown method {id}", exercise.id));
            }
            if visuals::drawing(&hints.pista_grafica.grafico).is_none() {
                return Err(format!("{}: the board cannot draw the hint for {id}", exercise.id));
            }
        }
    }
    Ok(())
}

/// What a photo of the homework is read against: the bank's topic and what
/// each of its levels is about, in the bank's own words. The agent builds its
/// question from this, so a bank for another topic, or with other levels,
/// needs no change there. Nothing when the bank is not valid.
pub fn homework_course(bank: Option<&Banco>) -> Option<Value> {
    let bank = bank?;
    let levels: Vec<Value> =
        bank.niveles.iter().map(|level| json!({ "level": level.nivel, "about": level.titulo })).collect();
    Some(json!({ "topic": bank.tema, "levels": levels }))
}

/// The engine's clock: milliseconds since the session's first input, set by
/// the platform before every input and never read from the system.
#[derive(Clone, Default)]
struct Clock(Arc<AtomicU64>);

impl Reloj for Clock {
    fn ahora_ms(&self) -> u64 {
        self.0.load(Ordering::SeqCst)
    }
}

/// What a session is for, in the engine's terms.
///
/// | The family's objective (`kind`) | The engine's `TipoObjetivo` |
/// |---|---|
/// | `homework` | `Tarea`, with the bank's own homework as the exercises |
/// | `exam_prep` | `Preparacion`: the engine simulates the exam |
/// | `explore` | no objective: `Extracurricular`, with the topic as the family's suggestion |
/// | `exam_review` | not run by the engine |
///
/// `exam_review` is left out because the engine's `Correccion` works on an
/// exam the student already sat: which questions they missed and what they
/// answered. The platform does not have that, and the bank's sample exam
/// would be presented to the student as their own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Goal {
    Homework,
    ExamPrep,
    Explore,
}

/// The title alone still selects the whole course even if a skill uses
/// the same alias. A longer, exact skill name can narrow an exploration.
fn course_title(topic: &str, bank_topic: &str) -> bool {
    let title = texto::normalizar(bank_topic);
    let text = texto::normalizar(topic);
    text == title || title.strip_suffix("es") == Some(&text)
}

/// A mention in an exclusion is not a request to start the exercise bank.
fn requests_bank_topic(topic: &str, bank_topic: &str) -> bool {
    let plural = texto::normalizar(bank_topic);
    let singular = plural.strip_suffix("es").unwrap_or(&plural);
    let mut requested = false;
    for clause in topic.split(['.', ',', ';', ':', '!', '?']) {
        let words = texto::normalizar(clause);
        let mut excluded = false;
        let mut previous = "";
        for word in words.split_whitespace() {
            if word == plural
                || word == singular
                || matches!(word, "fraccionario" | "fraccionaria" | "fraccionarios" | "fraccionarias")
            {
                if excluded || previous == "no" || previous == "ni" {
                    return false;
                }
                requested = true;
            }
            excluded |= matches!(word, "sin" | "excepto" | "salvo" | "evitar" | "excluir")
                || (previous == "no"
                    && matches!(
                        word,
                        "quiero"
                            | "queremos"
                            | "uses"
                            | "usar"
                            | "incluir"
                            | "estudiar"
                            | "practicar"
                            | "las"
                            | "la"
                            | "con"
                            | "sobre"
                    ));
            previous = word;
        }
    }
    requested
}

/// The objective as the engine can run it, or nothing when the bank does not
/// cover it: today the bank is fractions in mathematics, in Spanish.
pub fn goal(bank: Option<&Banco>, objective: Option<&Value>, language: &str) -> Option<(Goal, Option<Date>)> {
    let (objective, bank) = (objective?, bank?);
    if language != BANK_LANGUAGE {
        return None;
    }
    // A subject left out is decided by the topic; any other subject is not ours.
    if objective["subject"].as_str().is_some_and(|subject| subject != BANK_SUBJECT) {
        return None;
    }
    if !requests_bank_topic(objective["topic"].as_str()?, &bank.tema) {
        return None;
    }
    let goal = match objective["kind"].as_str()? {
        "homework" => Goal::Homework,
        "exam_prep" => Goal::ExamPrep,
        "explore" => Goal::Explore,
        _ => return None,
    };
    let due = objective["due"].as_str().and_then(aule_core::fecha::leer);
    Some((goal, due))
}

/// What an engine is started with. A session rebuilt later is started with
/// the same, read again from the database.
///
/// The child becomes the engine's `Perfil`: the nickname is the student's
/// name, the interests (joined) choose the setting of the exercises, the
/// family's first guardian is who the report greets. Those are read fresh
/// every time; what the engine learned in earlier sessions comes in `start`.
#[derive(Clone, Debug)]
pub struct Setup {
    pub student: String,
    pub interests: Vec<String>,
    pub guardian: String,
    /// The day of the session where the family lives.
    pub today: Date,
    pub goal: Goal,
    pub due: Option<Date>,
    pub start: Start,
}

/// What the engine keeps about a child from one session to the next: the
/// level reached per topic, a screening left half way, how long each level
/// took and which exercises were used. Levels and ids, nothing the student
/// said. With a level known the engine does not screen that topic again; a
/// screening left half way is taken up where it stopped (TAM-01, TAM-06).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Kept {
    #[serde(default)]
    pub levels: BTreeMap<String, u8>,
    #[serde(default)]
    pub unfinished_screenings: BTreeMap<String, TamizajeParcial>,
    #[serde(default)]
    pub minutes_per_level: Vec<(String, u8, f64)>,
    #[serde(default)]
    pub used_exercises: BTreeSet<String>,
    #[serde(default)]
    pub sessions: u32,
}

/// Where an operator's session starts the engine, in place of what the
/// child's earlier sessions left: the level reached in the bank's topic. It
/// lets a test begin at the same place every time; a family's session always
/// starts from the child's own.
#[derive(Deserialize)]
pub struct StartAt {
    levels: BTreeMap<String, u8>,
}

impl StartAt {
    /// What it stands for, when its topics and levels are the bank's.
    pub fn kept(self, bank: Option<&Banco>) -> ApiResult<Kept> {
        let bank = bank.ok_or(ApiError::Unavailable("the session engine is off"))?;
        let highest = bank.niveles.iter().map(|level| level.nivel).max().unwrap_or(0);
        for (topic, level) in &self.levels {
            if *topic != bank.tema {
                return Err(ApiError::bad_request(format!(
                    "engine_start.levels: the only topic is {}",
                    bank.tema
                )));
            }
            if *level > highest {
                return Err(ApiError::bad_request(format!(
                    "engine_start.levels: a level is from 0 to {highest}"
                )));
            }
        }
        Ok(Kept { levels: self.levels, ..Kept::default() })
    }
}

/// What a session started from, fixed when it was created: a session rebuilt
/// later must not see a profile or a setting that changed since.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Start {
    /// The platform's session length, in minutes.
    pub minutes: u32,
    /// Primary-school target selected when this room was opened.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub planned_minutes: Option<u32>,
    #[serde(default)]
    pub kept: Kept,
    /// The chosen method and its bases at opening, also used when replaying stored turns.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hint_methods: Vec<String>,
    /// The minute of the day the session was opened where the family lives
    /// (0 to 1439), so the engine can tell night from day (PAU-07). None for a
    /// session opened before this was stored.
    #[serde(default)]
    pub minute: Option<u16>,
}

/// The engine's upper bound, including a primary pupil's optional extension.
pub(crate) const MAX_SESSION_MINUTES: u32 = 90;
// Standard sessions and archived sessions use the original SES-01 range.
const ENGINE_MINUTES: std::ops::RangeInclusive<u32> = 30..=MAX_SESSION_MINUTES;

/// The engine's settings with its session as long as the platform's. The
/// engine closes at its longest session and gives a break at 30 and 60
/// minutes only when the session is longer than that, so both follow.
fn settings(minutes: u32, planned: Option<u32>) -> aule_core::config::Config {
    let mut settings = aule_core::config::Config::default();
    let minimum = if planned.is_some() { 1 } else { *ENGINE_MINUTES.start() };
    settings.sesion_maxima_min = minutes.clamp(minimum, MAX_SESSION_MINUTES);
    settings.sesion_recomendada_min =
        planned.unwrap_or(settings.sesion_recomendada_min).clamp(1, settings.sesion_maxima_min);
    settings.sesion_minima_min = settings.sesion_minima_min.min(settings.sesion_recomendada_min);
    settings
}

fn engine(setup: &Setup, bank: Arc<Banco>, clock: Clock) -> Motor {
    let mut profile =
        Perfil::nuevo(&setup.student, &setup.interests.join(", "), &setup.guardian, setup.today);
    let kept = setup.start.kept.clone();
    profile.niveles = kept.levels;
    profile.tamizaje_parcial = kept.unfinished_screenings;
    profile.time_to_master = kept.minutes_per_level;
    profile.ejercicios_usados = kept.used_exercises;
    profile.numero_sesion = kept.sessions + 1;
    profile.minuto_inicio = setup.start.minute;
    profile.metodos_pistas = setup.start.hint_methods.clone();
    let objective = |kind: TipoObjetivo| Objetivo {
        id: 1,
        tipo: kind,
        // The engine matches an objective to the bank by these two names.
        curso: bank.curso.clone(),
        tema: bank.tema.clone(),
        fecha: setup.due,
        // The family was asked for the date when it said what the session is
        // for; an empty date is their answer, so the student is not asked again.
        sin_fecha_confirmado: setup.due.is_none(),
        nivel_objetivo: None,
        tarea_id: (kind == TipoObjetivo::Tarea).then(|| bank.tareas.first().map(|t| t.id.clone())).flatten(),
        evaluacion_id: None,
        falladas: Vec::new(),
        estado: EstadoObjetivo::Pendiente,
    };
    let objectives = match setup.goal {
        Goal::Homework => vec![objective(TipoObjetivo::Tarea)],
        Goal::ExamPrep => vec![objective(TipoObjetivo::Preparacion)],
        Goal::Explore => {
            profile.sugerencia_padre = Some(bank.tema.clone());
            Vec::new()
        }
    };
    Motor::new(
        settings(setup.start.minutes, setup.start.planned_minutes),
        bank,
        Arc::new(clock),
        profile,
        objectives,
    )
}

/// The platform's own copy of what can go into the engine, so what is stored
/// does not depend on the engine's types. `Hold` is the platform's: an answer
/// kept until the student says how they worked it out.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Input {
    /// `homework` is what the engine may do with a photo of the homework for
    /// the whole session (see [`HOMEWORK_LEVEL`]). Inputs stored before it
    /// existed read as 0, and 0 is stored as they were.
    Start {
        #[serde(default, skip_serializing_if = "is_zero")]
        homework: u8,
    },
    Text {
        text: String,
    },
    Graded {
        read: Option<String>,
        correct: bool,
        wrong_form: bool,
        explained: Option<bool>,
        unreadable: bool,
        /// Every new grade records whether it closed an exercise. Only older
        /// inputs consult the replayed rules to decide if they counted.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        outcome: Option<GradeResult>,
    },
    Help,
    Tired,
    LeaveScreening,
    Activity {
        choice: usize,
    },
    Tick,
    Chat {
        text: String,
        intent: Intencion,
    },
    Hold {
        said: String,
    },
    /// What the agent read in a photo of the homework, which the engine asked
    /// for or the student showed before that: for a homework that was read,
    /// its level and how sure the reading is, in percent. Never the photo.
    Homework {
        outcome: Reading,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        level: Option<u8>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        confidence: Option<u8>,
    },
}

fn is_zero(value: &u8) -> bool {
    *value == 0
}

/// The most the agent can say it does with a photo of the homework when it
/// starts a session: 1, the photo sets the homework's level (the engine's
/// TAR-05); 2, it can also work through the homework itself, which the engine
/// does not do yet. `AULE_ENGINE_HOMEWORK` caps what a session gets.
pub const HOMEWORK_MAX: u8 = 2;
/// From here on, the engine asks for a photo of the homework.
pub const HOMEWORK_LEVEL: u8 = 1;
/// `awaits` while a photo of the homework is of use to the engine.
const AWAITS_PHOTO: &str = "homework_photo";

/// What the agent read in a photo of the homework.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reading {
    /// A homework of the bank's topic, with its level: the highest in sight.
    Read,
    /// A homework of another subject or topic.
    OtherSubject,
    /// No homework in the photo.
    NoHomework,
    /// A homework that cannot be read: blurry, too far, too dark.
    Unreadable,
    /// The photo could not be read: the reader failed or did not answer.
    Unavailable,
    /// An exercise of the homework, shown while the student works through
    /// it. No session does that yet, so nothing awaits it.
    Shown,
}

/// The engine's reading of what the agent read, or nothing for what no
/// engine stage takes.
fn reading(outcome: Reading, level: Option<u8>, confidence: Option<u8>) -> Option<LecturaTarea> {
    Some(match outcome {
        Reading::Read => LecturaTarea::Leida { nivel: level?, confianza: confidence? },
        Reading::OtherSubject => LecturaTarea::OtroTema,
        Reading::NoHomework => LecturaTarea::SinTarea,
        Reading::Unreadable => LecturaTarea::Borrosa,
        Reading::Unavailable => LecturaTarea::NoDisponible,
        Reading::Shown => return None,
    })
}

/// An input and the engine's clock when it was applied.
#[derive(Clone, Debug, PartialEq)]
pub struct Record {
    pub at_ms: u64,
    pub input: Input,
}

/// One thing for the tutor to say, and what to put on the screen with it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Line {
    /// The engine's text, word for word.
    pub say: String,
    pub show: Option<Value>,
    /// The engine would have a model word this one; `say` is its fallback.
    pub reword: bool,
    /// The line answers something the student said in their own words, so it
    /// is not treated as fixed text.
    pub echoes: bool,
    /// What the student can tap under the line to answer it. Left out when
    /// the line asks nothing whose answers are known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub choices: Option<Choices>,
    /// The line is a standing notice of a first meeting (who Aule is and what
    /// is kept, what the student may say at any time), not conversation: it
    /// is said like any other, and a screen may show it apart from the
    /// conversation (`contracts/notice`). Left out otherwise.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub notice: bool,
}

impl Line {
    fn fixed(say: &str, show: Option<Value>) -> Self {
        Self { say: say.to_string(), show, reword: false, echoes: false, choices: None, notice: false }
    }

    /// The same line, as a standing notice.
    fn into_notice(self) -> Self {
        Self { notice: true, ..self }
    }
}

/// Answers the student can tap under a line, as `contracts/choices` has them.
/// Tapping one is the student's turn: the page sends its words to the tutor as
/// typed, they pass the input gates, and they reach the engine as `said` does.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Choices {
    pub options: Vec<String>,
    /// Several may be marked and sent together. The engine's questions take one.
    #[serde(default)]
    pub multiple: bool,
    /// The place in `options` of the one that skips the question and is not an
    /// answer to it, where one does: a screen draws it apart from the answers.
    /// Left out when none does.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skip: Option<usize>,
}

// The contract's limits. Options outside them are not offered, never cut down.
const MAX_CHOICES: usize = 4;
const MAX_CHOICE_CHARS: usize = 40;

/// Options as a screen can show them, or nothing: none, more than it takes,
/// a blank or a long one, or the same one twice.
fn choices(options: &[String]) -> Option<Choices> {
    let distinct = options.iter().collect::<BTreeSet<_>>().len() == options.len();
    let fit =
        options.iter().all(|option| !option.trim().is_empty() && option.chars().count() <= MAX_CHOICE_CHARS);
    (!options.is_empty() && options.len() <= MAX_CHOICES && distinct && fit).then(|| Choices {
        options: options.to_vec(),
        multiple: false,
        skip: None,
    })
}

/// What the tutor does with one thing the student said.
#[derive(Clone, Debug, PartialEq)]
pub struct Turn {
    pub lines: Vec<Line>,
    /// Rules for a reply in the model's own words after the lines, when the
    /// engine leaves this turn free. Nothing when the lines are the whole turn.
    pub converse: Option<String>,
    /// What the voice tutor may explain about a tap during this free turn.
    board_help: Option<&'static str>,
    pub closed: bool,
    /// What the agent has to do itself for the engine: read a photo of the
    /// homework (`"homework_photo"`), while the engine waits for one and also
    /// before it asks, for the student may show it at any moment. Nothing
    /// otherwise.
    pub awaits: Option<&'static str>,
    /// The engine's own check found an answer of this turn right, in a stage
    /// that tells the student so (`tells`): a screen may mark the moment
    /// (`contracts/right-answer`). Never in the screening or the simulated
    /// exam, which take an answer and say nothing of it.
    pub right: bool,
    /// What the student said came before the pending question was heard
    /// (`SaidInput::early`) and answered nothing: the worker says again what
    /// it had left unsaid, in place of these lines.
    pub again: bool,
}

impl Turn {
    /// The turn as the agent gets it: `awaits` is there only while the engine
    /// waits for something, and `right` only for an answer graded right, so a
    /// session with neither answers as before.
    fn reply(&self) -> Value {
        let mut reply = json!({ "lines": self.lines, "converse": self.converse, "closed": self.closed });
        if let Some(awaits) = self.awaits {
            reply["awaits"] = json!(awaits);
        }
        if self.right {
            reply["right"] = json!(true);
        }
        if self.again {
            reply["again"] = json!(true);
        }
        reply
    }

    /// The lines alone, for the agent to say when it next asks.
    fn script(&self) -> Value {
        let mut script = json!({ "lines": self.lines, "closed": self.closed });
        if let Some(awaits) = self.awaits {
            script["awaits"] = json!(awaits);
        }
        if self.right {
            script["right"] = json!(true);
        }
        script
    }
}

struct Held {
    card: String,
    said: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GradeResult {
    Open,
    Closed(Box<Outcome>),
}

/// An exercise the engine closed, for the learner model.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Outcome {
    /// The exercise's id in the bank.
    pub exercise: String,
    pub skill: Option<String>,
    /// One of a few options, which can be right by chance.
    pub choice: bool,
    /// 1 solved at the first try without help, 0.5 solved after a wrong
    /// answer or a hint, 0 not solved.
    pub credit: f64,
    pub at_ms: u64,
    pub checked_item: Option<CheckedItem>,
}

/// The exercise being worked on, and what it has cost so far.
struct Working {
    exercise: String,
    wrong: u32,
    helped: bool,
    hints: i32,
}

/// What an exercise of the bank practises, as a skill of the curriculum
/// (`catalogs/math-primaria.json` in the content package). The engine has five levels of
/// fractions, and a level mixes more than one skill, so the exercise's own
/// arithmetic (the bank's checking expression) chooses within the level.
const SKILLS: [(u8, Work, &str); 10] = [
    (1, Work::Any, "fracciones.concepto-numerador-y-denominador"),
    (2, Work::Compare, "fracciones.comparar-distinto-denominador"),
    (2, Work::Any, "fracciones.equivalentes-y-simplificar"),
    (3, Work::Add, "fracciones.sumar-igual-denominador"),
    (3, Work::Subtract, "fracciones.restar-igual-denominador"),
    (3, Work::Any, "fracciones.numeros-mixtos-e-impropias"),
    (4, Work::Add, "fracciones.sumar-distinto-denominador"),
    (4, Work::Subtract, "fracciones.restar-distinto-denominador"),
    (5, Work::Of, "fracciones.fraccion-de-una-cantidad"),
    (5, Work::Any, "fracciones.problemas-con-fracciones"),
];

#[derive(Clone, Copy, Debug, PartialEq)]
enum Work {
    /// Two fractions added: "2/7 + 3/7". Not "3 + 2/5", which is a mixed number.
    Add,
    Subtract,
    /// Which of two fractions is greater: "2/3 > 3/5".
    Compare,
    /// A fraction of an amount, and nothing else: "(2/3) * 18".
    Of,
    Any,
}

fn work_of(check: &str) -> Work {
    let first = check.find(['+', '-']);
    match first {
        Some(at) if check[..at].contains('/') => {
            if check[at..].starts_with('+') {
                Work::Add
            } else {
                Work::Subtract
            }
        }
        Some(_) => Work::Any,
        None if check.contains(['<', '>', '=']) => Work::Compare,
        None if check.contains('*') => Work::Of,
        None => Work::Any,
    }
}

fn skill_of(exercise: &Ejercicio) -> Option<&'static str> {
    let work = work_of(&exercise.verificar);
    SKILLS
        .iter()
        .find(|(level, kind, _)| *level == exercise.nivel && (*kind == work || *kind == Work::Any))
        .map(|(_, _, skill)| *skill)
}

/// Whether the engine, in this stage (`Motor::actividad`), tells the student
/// that an answer was right: the practice, the homework, the correction and,
/// of the discovery, the two steps that take an answer (a guided step and the
/// explanation). The screening and the simulated exam grade an answer and say
/// nothing of it, and a stage this does not name tells nothing either.
fn tells(stage: &str) -> bool {
    let mut parts = stage.split(':');
    match parts.next() {
        Some("etapa2" | "tarea" | "correccion") => true,
        Some("etapa1") => matches!(parts.next_back(), Some("asistido" | "explicar")),
        _ => false,
    }
}

/// Whether the lines the engine answered with are the whole turn.
#[derive(PartialEq)]
enum Reply {
    Scripted,
    Free,
}

/// An engine and the inputs it has taken.
pub struct Engine {
    motor: Motor,
    clock: Clock,
    setup: Setup,
    bank: Arc<Banco>,
    /// Inputs applied and not stored yet.
    unsaved: Vec<Record>,
    /// How many inputs are stored: the place of the next one.
    stored: usize,
    last_ms: u64,
    held: Option<Held>,
    /// The exercise whose answer was asked for once more because it sounded
    /// like the right one (`heard_for`): the second time it is graded as it
    /// was heard. Not stored: after a restart it may be asked for once more.
    reheard: Option<String>,
    working: Option<Working>,
    outcomes: Vec<Outcome>,
    /// What the session started with (`Input::Start`).
    homework: u8,
    /// An answer graded since the last turn was right where the student is
    /// told so (`Turn::right`). Of the turn being made only: never replayed.
    right: bool,
}

fn has_long_number(text: &str) -> bool {
    text.split(|c: char| !c.is_ascii_digit()).any(|digits| digits.len() > MAX_DIGITS)
}

/// Whether what was said holds an answer to `key`: one of the options where
/// there are some, else a number, found by the engine's reader or by the one
/// `grade` reads with. Only then is it graded; anything else is talk, or asked
/// again. A number only `grade` reads («la mitad») was asked for again.
fn reads_as_answer(key: &Clave, text: &str) -> bool {
    !has_long_number(text)
        && if key.opciones.is_empty() {
            texto::leer_respuesta(text).is_some()
                || matches!(math_check::hear(text, Notation::UNKNOWN), math_check::Heard::Number { .. })
        } else {
            texto::leer_opcion(text, key.opciones).is_some()
        }
}

fn is_question(said: &str) -> bool {
    let words = texto::normalizar(said);
    said.contains(['?', '¿'])
        || ["que ", "como ", "cual ", "cuanto ", "por que "].iter().any(|start| words.starts_with(start))
}

/// The student asks to stop the screening, which the engine tells them they may.
fn wants_out(said: &str) -> bool {
    let said = texto::normalizar(said);
    ["salir", "abrumad", "ya no quiero", "no quiero seguir"].iter().any(|phrase| said.contains(phrase))
}

/// The part of a spoken answer that is the answer itself: what comes before
/// "porque" or the end of the first sentence, when a reading of `readable`
/// is there. The engine's reader takes the number after the last "es" or
/// "son", which in "tres octavos porque el ocho es el total" is not the answer.
fn answer_part(said: &str, readable: impl Fn(&str) -> bool) -> &str {
    let mut cut = said.find(". ");
    let mut words = said.split_whitespace().peekable();
    while let Some(word) = words.next() {
        let offset = word.as_ptr() as usize - said.as_ptr() as usize;
        let next = words.peek().map(|next| texto::normalizar(next));
        let connector = match texto::normalizar(word).as_str() {
            "porque" | "pues" => true,
            "por" | "ya" => next.as_deref() == Some("que"),
            _ => false,
        };
        if connector {
            cut = Some(cut.map_or(offset, |cut| cut.min(offset)));
            break;
        }
    }
    match cut.map(|cut| said[..cut].trim()) {
        Some(part) if !part.is_empty() && readable(part) => part,
        _ => said,
    }
}

fn card_key(card: &Tarjeta) -> String {
    format!("{:?}|{}", card.modo, card.id.as_deref().unwrap_or(&card.enunciado))
}

/// The statement of the card, to say and to show: its drawing, or its text
/// when it has none or the screen cannot draw it.
fn card_line(card: &Tarjeta) -> Line {
    let show = card
        .grafico
        .as_ref()
        .and_then(visuals::drawing)
        .or_else(|| visuals::statement(None, &card.enunciado));
    Line::fixed(&card.enunciado, show)
}

fn lines_of(messages: Vec<Mensaje>, echoes: bool, out: &mut Vec<Line>) {
    for message in messages {
        out.push(Line {
            show: message.adjunto.as_ref().and_then(visuals::attachment),
            reword: matches!(message.redaccion, Redaccion::Ia),
            // What the engine asks with known answers: they are its own words.
            choices: choices(&message.opciones),
            say: message.texto,
            echoes,
            notice: false,
        });
        // A worked example lives in the attachment, which a page shows whole.
        // A voice has to say it: the statement, then each step.
        if let Some(Adjunto::Pasos { enunciado, pasos, .. }) = &message.adjunto {
            out.push(Line::fixed(enunciado, None));
            out.extend(pasos.iter().map(|step| Line::fixed(step, None)));
        }
    }
}

impl Engine {
    pub fn new(setup: Setup, bank: Arc<Banco>) -> Self {
        let clock = Clock::default();
        Self {
            motor: engine(&setup, bank.clone(), clock.clone()),
            clock,
            setup,
            bank,
            unsaved: Vec::new(),
            stored: 0,
            last_ms: 0,
            held: None,
            reheard: None,
            working: None,
            outcomes: Vec::new(),
            homework: 0,
            right: false,
        }
    }

    /// The engine that took `records`, in order, each at its own time.
    pub fn replay(setup: Setup, bank: Arc<Banco>, records: &[Record]) -> Self {
        let mut engine = Self::new(setup, bank);
        for record in records {
            engine.feed(record.at_ms, &record.input, false);
        }
        engine.stored = records.len();
        engine
    }

    pub fn started(&self) -> bool {
        self.stored + self.unsaved.len() > 0
    }

    pub fn closed(&self) -> bool {
        self.motor.terminada()
    }

    /// The inputs applied since the last `saved`.
    pub fn unsaved(&self) -> &[Record] {
        &self.unsaved
    }

    pub fn stored(&self) -> usize {
        self.stored
    }

    pub fn saved(&mut self) {
        self.stored += self.unsaved.len();
        self.unsaved.clear();
    }

    // The clock never goes back, whatever the caller's does.
    fn at(&mut self, at_ms: u64) {
        self.last_ms = self.last_ms.max(at_ms);
        self.clock.0.store(self.last_ms, Ordering::SeqCst);
    }

    fn card(&self) -> Option<Tarjeta> {
        self.motor.vista().tarjeta
    }

    /// Hands one input to the engine. Replaying goes through here too, so
    /// everything an input changes must happen in this function.
    fn feed(&mut self, at_ms: u64, input: &Input, live: bool) -> Vec<Mensaje> {
        self.at(at_ms);
        let (exercise, stage) = (self.motor.ejercicio_actual(), self.motor.actividad());
        let messages = self.hand(input);
        if let Input::Graded { outcome: Some(GradeResult::Closed(outcome)), .. } = input {
            self.outcomes.push((**outcome).clone());
            self.working = None;
        } else if let Some(exercise) = exercise {
            self.note(input, &exercise, &stage, &messages, live);
        }
        messages
    }

    /// Keeps what the engine's grading says about the exercise on the screen.
    /// The screening and the simulated exam take one answer per question;
    /// elsewhere an exercise stays until it is solved or the engine leaves it.
    fn note(&mut self, input: &Input, exercise: &Ejercicio, stage: &str, messages: &[Mensaje], live: bool) {
        let one_answer = stage.starts_with("tamizaje") || stage.starts_with("simulacion");
        if self.working.as_ref().is_none_or(|working| working.exercise != exercise.id) {
            self.working = Some(Working { exercise: exercise.id.clone(), wrong: 0, helped: false, hints: 0 });
        }
        let Some(working) = self.working.as_mut() else { return };
        let credit = match input {
            Input::Graded { unreadable: true, .. } => None,
            Input::Graded { correct, explained, .. } => {
                // The screening needs the explanation too (TAM-04); elsewhere a missing one is not asked for.
                let solved = *correct && explained.unwrap_or(!stage.starts_with("tamizaje"));
                let left = self.motor.ejercicio_actual().is_none_or(|now| now.id != exercise.id);
                match (solved, one_answer) {
                    (true, true) => Some(1.0),
                    (true, false) => Some(if working.wrong == 0 && !working.helped { 1.0 } else { 0.5 }),
                    (false, true) => Some(0.0),
                    (false, false) => {
                        working.wrong += 1;
                        // The engine gave up on it: back to the theory, or marked for the teacher.
                        left.then_some(0.0)
                    }
                }
            }
            Input::Help if !one_answer => {
                working.helped = true;
                None
            }
            // A hint the engine gave because the exercise was taking long.
            Input::Tick if messages.iter().any(|message| message.clase == Clase::Pista) => {
                working.helped = true;
                None
            }
            _ => None,
        };
        if let Some(credit) = credit
            && !matches!(input, Input::Graded { outcome: Some(GradeResult::Open), .. })
        {
            // The bank item contains only authored material. Capture it at grading time.
            let checked_item = if live {
                serde_json::to_vec(exercise)
                    .ok()
                    .map(|content| CheckedItem::new(&content, "fraction-engine-v1", working.hints))
            } else {
                None
            };
            self.outcomes.push(Outcome {
                exercise: exercise.id.clone(),
                skill: skill_of(exercise).map(str::to_owned),
                choice: !exercise.opciones.is_empty(),
                credit,
                at_ms: self.last_ms,
                checked_item,
            });
            self.working = None;
        } else if messages.iter().any(|message| message.clase == Clase::Pista) {
            working.hints = working.hints.saturating_add(1);
        }
    }

    fn hand(&mut self, input: &Input) -> Vec<Mensaje> {
        let entry = match input.clone() {
            Input::Start { homework } => {
                self.homework = homework;
                // The engine asks for a photo of the homework only when the tutor can read one.
                self.motor.cfg.foto_tarea = homework >= HOMEWORK_LEVEL;
                Entrada::Comenzar
            }
            Input::Text { text } => Entrada::Texto(text),
            Input::Graded { read, correct, wrong_form, explained, unreadable, .. } => {
                self.held = None;
                Entrada::Calificada(Calificacion {
                    respuesta_leida: read,
                    respuesta_correcta: correct,
                    forma_incorrecta: wrong_form,
                    explicacion_correcta: explained,
                    // The engine speaks a comment as its own line. Only a model
                    // writes one, and no model grades here.
                    comentario: None,
                    ilegible: unreadable,
                })
            }
            Input::Help => Entrada::Ayuda,
            Input::Tired => Entrada::Cansado,
            Input::LeaveScreening => Entrada::SalirTamizaje,
            Input::Activity { choice } => Entrada::Actividad(choice),
            Input::Tick => Entrada::Tick,
            Input::Chat { text, intent } => Entrada::Chat { texto: text, intencion: intent },
            Input::Hold { said } => {
                self.held = self.card().map(|card| Held { card: card_key(&card), said });
                return Vec::new();
            }
            Input::Homework { outcome, level, confidence } => match reading(outcome, level, confidence) {
                Some(reading) => Entrada::FotoTarea(reading),
                None => return Vec::new(),
            },
        };
        self.motor.entrada(entry)
    }

    fn apply(&mut self, at_ms: u64, mut input: Input) -> Vec<Mensaje> {
        // The grade itself, as this platform's own checker made it, and the
        // stage it is handed to, read before the engine moves on: a right
        // answer whose explanation is missing or thin is not right yet.
        if let Input::Graded { correct: true, explained, unreadable: false, .. } = &input
            && explained.unwrap_or(true)
            && tells(&self.motor.actividad())
        {
            self.right = true;
        }
        let completed = self.outcomes.len();
        let messages = self.feed(at_ms, &input, true);
        if let Input::Graded { outcome, .. } = &mut input {
            *outcome = Some(match self.outcomes.get(completed) {
                Some(graded) => GradeResult::Closed(Box::new(graded.clone())),
                None => GradeResult::Open,
            });
        }
        self.unsaved.push(Record { at_ms: self.last_ms, input });
        messages
    }

    /// Applies an input and turns what the engine answers into lines. A line
    /// that answers the student's own words is marked as such.
    fn push(&mut self, at_ms: u64, input: Input, out: &mut Vec<Line>) {
        let echoes = matches!(input, Input::Text { .. } | Input::Chat { .. });
        let messages = self.apply(at_ms, input);
        lines_of(messages, echoes, out);
    }

    /// Lets the time that has passed act: a hint for an exercise that is
    /// taking long, the end of a break, the warning before the last
    /// exercises. Kept as an input only when it did something.
    fn tick(&mut self, at_ms: u64, out: &mut Vec<Line>) {
        let before = self.motor.actividad();
        let messages = self.feed(at_ms, &Input::Tick, true);
        if !messages.is_empty() || self.motor.actividad() != before {
            self.unsaved.push(Record { at_ms: self.last_ms, input: Input::Tick });
        }
        lines_of(messages, false, out);
    }

    /// When the card on the screen changed, says what the engine only shows:
    /// the statement of a new exercise, and the drawing of a guided example.
    fn present(&self, before: Option<String>, out: &mut Vec<Line>) {
        let Some(card) = self.card() else { return };
        if Some(card_key(&card)) == before {
            return;
        }
        match card.modo {
            Modo::Tamizaje | Modo::Etapa2 | Modo::Tarea | Modo::Simulacion | Modo::Correccion => {
                out.push(card_line(&card));
            }
            // The engine's message already says the statement; its drawing is
            // only on the card.
            Modo::EjemploAsistido => {
                if let Some(drawing) = card.grafico.as_ref().and_then(visuals::drawing)
                    && let Some(line) = out.iter_mut().rev().find(|line| line.show.is_none())
                {
                    line.show = Some(drawing);
                }
            }
            _ => {}
        }
    }

    fn turn(&mut self, mut lines: Vec<Line>, reply: Reply) -> Turn {
        // The exercise in hand has its options under the last line the engine
        // says while it waits for one of them: its statement, or a hint after
        // a wrong one, so the student can tap again.
        if reply == Reply::Scripted
            && let Some(options) = self.card_choices()
            && let Some(last) = lines.last_mut()
            && last.choices.is_none()
        {
            last.choices = Some(options);
        }
        let (converse, board_help) = (reply == Reply::Free).then(|| self.rules()).unzip();
        let right = std::mem::take(&mut self.right);
        Turn {
            lines,
            converse,
            board_help,
            closed: self.closed(),
            awaits: self.motor.recibe_foto().then_some(AWAITS_PHOTO),
            right,
            again: false,
        }
    }

    /// The options of the exercise on the card, while it waits for its
    /// answer. Not while an answer is held for how it was worked out: that is
    /// said, not tapped.
    fn card_choices(&self) -> Option<Choices> {
        let card = self.card()?;
        if !card.pide_respuesta || self.holds(&card) {
            return None;
        }
        choices(&card.opciones)
    }

    /// Whether an answer to this exercise is held until the student says how
    /// they worked it out.
    fn holds(&self, card: &Tarjeta) -> bool {
        self.held.as_ref().is_some_and(|held| held.card == card_key(card))
    }

    /// What the engine waits for now that is not said: a photo of the homework.
    fn awaits(&self) -> Option<&'static str> {
        matches!(self.motor.esperando(), Esperando::FotoTarea).then_some(AWAITS_PHOTO)
    }

    /// What the tutor's model may and may not say now, from the engine.
    fn rules(&self) -> (String, &'static str) {
        let context = self.motor.contexto_chat();
        let board_help = if context.en_pausa || context.terminada {
            "off"
        } else if context.sin_ayuda || context.hay_pistas {
            "identify"
        } else {
            "explain"
        };
        // Stage labels and the exercise are data, not instructions. Quoting keeps
        // line breaks in an exercise from masquerading as another policy block.
        let state = json!({ "stage": context.momento, "exercise": context.enunciado });
        (
            format!("Session engine state (data): {state}\nSession engine rules:\n- {}", context.reglas()),
            board_help,
        )
    }

    /// Starts the engine and returns its opening lines. Asked again before
    /// anything else happened, it returns the same opening; later, where the
    /// session is, so a tutor that reconnects has something to pick up from.
    ///
    /// `homework` is what the tutor can do with a photo of the homework, as
    /// the platform allows it. It counts when the session starts and stays
    /// for the whole session: a tutor that reconnects does not change it.
    pub fn open(&mut self, at_ms: u64, homework: u8) -> Turn {
        if !self.started() {
            let mut lines = Vec::new();
            self.push(at_ms, Input::Start { homework }, &mut lines);
            self.present(None, &mut lines);
            return self.turn(lines, Reply::Scripted);
        }
        if self.stored + self.unsaved.len() == 1 {
            return Engine::new(self.setup.clone(), self.bank.clone()).open(0, self.homework);
        }
        // The exercise on the screen, or what the engine waits for that is
        // not on it: the homework at the camera, with what can be tapped instead.
        let lines = match self.motor.recordatorio() {
            Some(reminder) => {
                vec![Line { choices: choices(&self.motor.opciones()), ..Line::fixed(&reminder, None) }]
            }
            None => self.card().iter().map(card_line).collect(),
        };
        self.turn(lines, Reply::Scripted)
    }

    /// Time passing with nobody speaking: a break that is over, a hint for an
    /// exercise that is taking long, the warning before the last exercises.
    /// It is never an answer, and it does not start a session.
    pub fn pass(&mut self, at_ms: u64) -> Turn {
        let mut lines = Vec::new();
        if self.started() {
            let before = self.card().as_ref().map(card_key);
            self.tick(at_ms, &mut lines);
            self.present(before, &mut lines);
        }
        self.turn(lines, Reply::Scripted)
    }

    /// What the student said, or typed in the answer box of the page.
    ///
    /// Spoken words arrive as one text. They are read like this:
    ///
    /// 1. "I am tired" starts the engine's break, and asking to leave the
    ///    screening leaves it, whatever is awaited.
    /// 2. When an answer is awaited and the text holds one (a number, a
    ///    fraction, one of the options), it is graded with the engine's own
    ///    checker. The number is the answer (the one said before "porque"
    ///    or the end of the first sentence, when there is one there) and the
    ///    whole text is the explanation, checked with the engine's key words,
    ///    which name the numbers too. An answer whose explanation is missing
    ///    where one is required is held, the student is asked once how they
    ///    worked it out, and what they say next is added to it (or replaces
    ///    it, when it is said like a new answer). A question that names a
    ///    number («¿Me pones otro dibujo, con dos quintos?») and that Jev
    ///    read, but not as an answer, is a request, and nothing is graded.
    /// 3. "No sé" is a wrong answer where there are no hints (the screening
    ///    and the simulated exam) and a request for a hint elsewhere.
    /// 4. In the guided moments (a date, "shall we start?", the theory), text
    ///    that moves the engine goes to the engine as text.
    /// 5. Anything else is conversation: the engine is told its intent, and
    ///    the tutor's model replies under the engine's rules. Asking for help
    ///    or for the answer goes to the engine's hints instead.
    ///
    /// Typed text skips 1 and 5: the answer box holds an answer.
    pub fn said(&mut self, at_ms: u64, said: &str, explanation: Option<&str>, typed: bool) -> Turn {
        self.said_reading(at_ms, said, explanation, typed, None)
    }

    /// The same, with what Jev made of the turn (`intent`), when it read it:
    /// the engine's own list reads it otherwise (`wanted`).
    pub fn said_reading(
        &mut self,
        at_ms: u64,
        said: &str,
        explanation: Option<&str>,
        typed: bool,
        read: Option<Read>,
    ) -> Turn {
        let mut before = self.card().as_ref().map(card_key);
        let stage = self.motor.actividad();
        // A break the student asked for stopped an exercise they already had
        // in front of them, and that one comes back when the break ends.
        let interrupted = self.motor.pausa_interrumpio_ejercicio();
        let said = said.trim();
        let explanation = explanation.map(str::trim).filter(|text| !text.is_empty());
        let mut lines = Vec::new();
        self.tick(at_ms, &mut lines);
        // When time alone moved the session on (a break that ended), what was
        // said belongs to the moment before: it is not read as an answer to
        // an exercise the student has not heard yet.
        let reply = if self.motor.actividad() == stage {
            self.hear(at_ms, said, explanation, typed, read, &mut lines)
        } else if interrupted && self.holds_the_answer(said) {
            // Unless it is the right answer to the exercise the break stopped,
            // which they heard before it: nobody ticks the engine while nobody
            // speaks, so a break ends with whatever is said first once its
            // time is over, and a right «tres cuartos» said then was lost.
            // Only a right one is taken: «hice diez saltos» is talk about the
            // break, and graded it would be a wrong answer nobody gave.
            let resumed = self.card().as_ref().map(card_key);
            let mut answered = Vec::new();
            let reply = self.hear(at_ms, said, explanation, typed, read, &mut answered);
            if self.card().as_ref().map(card_key) == resumed {
                // Still on it (how it was worked out, or its form, is asked
                // for): its statement comes first.
                self.present(before.take(), &mut lines);
                before = resumed;
            }
            lines.append(&mut answered);
            reply
        } else {
            Reply::Scripted
        };
        self.present(before, &mut lines);
        self.turn(lines, reply)
    }

    /// The exercise the student answers, as their screen has it, when what
    /// Jev reads `said` to want can change what the engine does: while it
    /// waits for an answer, about a turn none of its own rules read
    /// (`read_by_rules`, `leaving`). None for any other turn, which the
    /// engine's own list reads (`wanted`).
    pub fn line_for_jev(&self, said: &str) -> Option<String> {
        let said = said.trim();
        match self.motor.esperando() {
            Esperando::Respuesta { enunciado, respuesta, opciones, forma, .. } => {
                let key = Clave { respuesta: &respuesta, opciones: &opciones, forma };
                let asked = !said.is_empty() && !read_by_rules(&key, said) && !self.leaving(said);
                asked.then_some(enunciado)
            }
            _ => None,
        }
    }

    /// Whether the student asks to stop the screening, which its own button
    /// does, whatever else they are read to want.
    fn leaving(&self, said: &str) -> bool {
        self.motor.vista().boton_salir_tamizaje && wants_out(said)
    }

    /// Whether what was said holds the right amount for the exercise that is
    /// awaited, in the form asked for or another: a few words that are not a
    /// question, read as the engine's own checker reads an answer.
    fn holds_the_answer(&self, said: &str) -> bool {
        let Esperando::Respuesta { respuesta, opciones, forma, .. } = self.motor.esperando() else {
            return false;
        };
        let key = Clave { respuesta: &respuesta, opciones: &opciones, forma };
        let readable = |text: &str| reads_as_answer(&key, text);
        let answer = answer_part(said, readable);
        !is_question(said)
            && answer.split_whitespace().count() <= MAX_ANSWER_WORDS
            && readable(answer)
            && matches!(
                grade(&key, answer, false).veredicto,
                Veredicto::Correcta | Veredicto::FormaIncorrecta { .. }
            )
    }

    /// What the tutor read in a photo of the homework, and what the tutor says
    /// next. A photo shown before the engine asks for it answers nothing that
    /// was pending, which is asked again. A reading that is of no use to the
    /// engine is refused, and stores nothing.
    pub fn homework(
        &mut self,
        at_ms: u64,
        outcome: Reading,
        level: Option<u8>,
        confidence: Option<u8>,
    ) -> ApiResult<Turn> {
        if outcome == Reading::Shown {
            return Err(ApiError::Conflict("the session is not working through its homework"));
        }
        if !self.motor.recibe_foto() {
            return Err(ApiError::Conflict("the session has no use for a photo of the homework"));
        }
        let mut lines = Vec::new();
        self.push(at_ms, Input::Homework { outcome, level, confidence }, &mut lines);
        if self.card().is_some_and(|card| self.holds(&card)) {
            lines.push(Line::fixed(ASK_HOW_AGAIN, None));
        } else {
            self.present(None, &mut lines);
        }
        Ok(self.turn(lines, Reply::Scripted))
    }

    fn hear(
        &mut self,
        at_ms: u64,
        said: &str,
        explanation: Option<&str>,
        typed: bool,
        read: Option<Read>,
        out: &mut Vec<Line>,
    ) -> Reply {
        let awaited = self.motor.esperando();
        let leaving = !typed && self.leaving(said);
        let intent = match &awaited {
            Esperando::Respuesta { respuesta, opciones, forma, .. } if !leaving => {
                wanted(&Clave { respuesta, opciones, forma: *forma }, said, read)
            }
            // Jev is asked only while an answer is awaited, and not about
            // leaving (`line_for_jev`): a reading of a moment the engine has
            // left is not taken.
            _ => conversacion::clasificar(said),
        };
        let text = || Input::Text { text: said.to_string() };
        if !typed {
            // In a break "tengo sueño" chooses an activity; it is not a request for another break.
            if intent == Intencion::EstoyCansado && !matches!(awaited, Esperando::Actividad { .. }) {
                self.push(at_ms, Input::Tired, out);
                return Reply::Scripted;
            }
            if leaving {
                self.push(at_ms, Input::LeaveScreening, out);
                return Reply::Scripted;
            }
        }
        if matches!(awaited, Esperando::Respuesta { .. } | Esperando::Explicacion { .. })
            && texto::problema_de_audio_o_imagen(said)
        {
            // Replaying a repeat needs only its intent.
            return self.chat(at_ms, "", Intencion::RepetirEnunciado, out);
        }
        match awaited {
            Esperando::Respuesta {
                respuesta,
                opciones,
                forma,
                pide_explicacion,
                claves,
                minimo_claves,
                ..
            } => {
                let key = Clave { respuesta: &respuesta, opciones: &opciones, forma };
                let needs = pide_explicacion.then_some((claves.as_slice(), minimo_claves));
                self.answer(at_ms, said, explanation, typed, intent, read, &key, needs, out)
            }
            Esperando::Explicacion { claves, minimo_claves, .. } => {
                // A long text is the explanation itself, even if a word in it sounds like a request.
                let short = said.split_whitespace().count() <= 6;
                if !typed && short && asks(intent, said) {
                    return self.chat(at_ms, said, intent, out);
                }
                if texto::es_no_se(said) {
                    self.push(at_ms, Input::Help, out);
                    return Reply::Scripted;
                }
                let explained =
                    correccion::explicacion_por_claves(explanation.unwrap_or(said), &claves, minimo_claves);
                self.push(at_ms, graded(None, explained, false, Some(explained), false), out);
                Reply::Scripted
            }
            Esperando::Conversacion { .. } => {
                if typed || self.motor.texto_es_flujo(said) {
                    self.push(at_ms, text(), out);
                    Reply::Scripted
                } else {
                    self.chat(at_ms, said, intent, out)
                }
            }
            Esperando::Actividad { .. } => {
                let chosen = |engine: &Self| engine.motor.vista().pausa.and_then(|pause| pause.actividad);
                let before = chosen(self);
                let messages = self.apply(at_ms, text());
                if typed || chosen(self) != before {
                    lines_of(messages, true, out);
                    return Reply::Scripted;
                }
                // The engine only said how long is left: let the model talk instead.
                self.chat(at_ms, said, intent, out)
            }
            // A photo of the homework, which the agent reads. What is said
            // meanwhile is the engine's to answer: "no tengo" goes on without
            // the photo, anything else is reminded of the camera.
            Esperando::FotoTarea | Esperando::Nada => {
                self.push(at_ms, text(), out);
                Reply::Scripted
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn answer(
        &mut self,
        at_ms: u64,
        said: &str,
        explanation: Option<&str>,
        typed: bool,
        intent: Intencion,
        read: Option<Read>,
        key: &Clave,
        needs: Option<(&[Vec<String>], usize)>,
        out: &mut Vec<Line>,
    ) -> Reply {
        let readable = |text: &str| reads_as_answer(key, text);
        let card = self.card().as_ref().map(card_key);
        let held =
            self.held.as_ref().filter(|held| Some(&held.card) == card.as_ref()).map(|h| h.said.clone());
        let answer = match &held {
            None => match first_answer(key, said, typed, intent, read) {
                First::Asks if readable(said) => return self.stays(at_ms, said, intent, out),
                First::Asks => return self.chat(at_ms, said, intent, out),
                First::Answer(part) => part.to_string(),
                First::NoAnswer => return self.no_answer(at_ms, said, typed, intent, out),
            },
            Some(held) => {
                // After an answer that is held, what comes next is how it was
                // worked out, and that names numbers too. It is a new answer
                // only when it is said like one: a few words, a correction, or
                // "... porque ...".
                let restated = typed || {
                    let words: Vec<String> = said.split_whitespace().map(texto::normalizar).collect();
                    let corrects =
                        ["no", "perdon", "mejor"].contains(&words.first().map_or("", String::as_str));
                    words.len() <= 4 || corrects || answer_part(said, readable) != said
                };
                let fresh = restated && readable(said);
                if !typed && asks(intent, said) && (requests_the_exercise(intent) || !fresh) {
                    return self.chat(at_ms, said, intent, out);
                }
                match (fresh, typed) {
                    (true, true) => said.to_string(),
                    (true, false) => answer_part(said, readable).to_string(),
                    (false, true) => held.clone(),
                    (false, false) => answer_part(held, readable).to_string(),
                }
            }
        };
        let reading = grade(key, &answer, typed);
        // By voice «dos» is written «doce» often, and the other way round. A
        // wrong answer that is the number the hearing writes for the right
        // one is asked for once more before it is marked: once for an
        // exercise, and never for one that was typed.
        if !typed
            && held.is_none()
            && reading.veredicto == Veredicto::Incorrecta
            && key.opciones.is_empty()
            && self.reheard != card
            && heard_for(key.respuesta, &answer)
        {
            self.reheard = card;
            return self.say_again(at_ms, said, intent, out);
        }
        let unreadable = reading.veredicto == Veredicto::Ilegible;
        let mut explained = None;
        if let (Some((keys, least)), false) = (needs, unreadable) {
            // Typed, the explanation has its own box. Spoken, it is everything
            // the student said about this exercise: the keys name the numbers too.
            let explanation = match (explanation, typed, &held) {
                (Some(explanation), ..) => explanation.to_string(),
                (None, true, _) => String::new(),
                (None, false, Some(held)) => format!("{held} {said}"),
                (None, false, None) => said.to_string(),
            };
            let enough = correccion::explicacion_por_claves(&explanation, keys, least);
            // An explanation written in its own box is the explanation: it is
            // graded as it is, and the student is not asked for it again.
            let written = typed && !explanation.is_empty();
            if !enough && held.is_none() && !written {
                // Spoken, what was said so far is kept whole: it is the start of the explanation.
                let said = if typed { answer } else { said.to_string() };
                self.push(at_ms, Input::Hold { said }, out);
                out.push(Line::fixed(ASK_HOW, None));
                return Reply::Scripted;
            }
            explained = Some(enough);
        }
        let input = graded(
            reading.leida,
            reading.veredicto == Veredicto::Correcta,
            matches!(reading.veredicto, Veredicto::FormaIncorrecta { .. }),
            explained,
            unreadable,
        );
        self.push(at_ms, input, out);
        Reply::Scripted
    }

    /// What is done with a first turn that holds no answer the engine can read
    /// and asks for nothing (`First::NoAnswer`).
    fn no_answer(
        &mut self,
        at_ms: u64,
        said: &str,
        typed: bool,
        intent: Intencion,
        out: &mut Vec<Line>,
    ) -> Reply {
        if texto::es_no_se(said) {
            let no_hints = self.motor.contexto_chat().sin_ayuda;
            if no_hints && !typed && texto::normalizar(said).contains("no entiend") {
                // Not giving up: asking. The rules allow explaining a word, not helping.
                return self.chat(at_ms, said, intent, out);
            }
            let input = if no_hints { graded(None, false, false, Some(false), false) } else { Input::Help };
            self.push(at_ms, input, out);
            return Reply::Scripted;
        }
        if typed {
            self.push(at_ms, graded(None, false, false, None, true), out);
            return Reply::Scripted;
        }
        // It sounds like an answer and cannot be read as one here (a
        // number where one of the options is asked for, say): the
        // tutor asks for it again in its own words. Left to the model
        // it was answered as talk, and judged.
        if intent == Intencion::RespuestaAlEjercicio {
            return self.say_again(at_ms, said, intent, out);
        }
        self.chat(at_ms, said, intent, out)
    }

    /// Asks for the answer once more, in the tutor's own fixed words. What was
    /// said is kept as talk and nothing is graded, so at the third time
    /// running the engine still says its question again, in place of this line.
    fn say_again(&mut self, at_ms: u64, said: &str, intent: Intencion, out: &mut Vec<Line>) -> Reply {
        let lines = out.len();
        self.push(at_ms, Input::Chat { text: said.to_string(), intent }, out);
        if out.len() == lines {
            out.push(Line::fixed(SAY_AGAIN, None));
        }
        Reply::Scripted
    }

    /// A request that names a number («¿Me pones otro dibujo, con dos quintos?»).
    /// Where there is no help the tutor's fixed words, the engine's own for a
    /// hint, are followed by the exercise again. Elsewhere it is any request.
    fn stays(&mut self, at_ms: u64, said: &str, intent: Intencion, out: &mut Vec<Line>) -> Reply {
        let help = matches!(intent, Intencion::PedirAyuda | Intencion::PedirRespuesta);
        if !(help || intent == Intencion::Charla) || !self.motor.contexto_chat().sin_ayuda {
            return self.chat(at_ms, said, intent, out);
        }
        if self.chat(at_ms, said, intent, out) == Reply::Free {
            out.push(Line::fixed(STAY, None));
        } else if !help {
            // The third time running the engine says its question again by itself.
            return Reply::Scripted;
        }
        out.extend(self.card().iter().map(card_line));
        Reply::Scripted
    }

    /// Something said that is neither an answer nor a step of the engine.
    fn chat(&mut self, at_ms: u64, said: &str, intent: Intencion, out: &mut Vec<Line>) -> Reply {
        let chat = Input::Chat { text: said.to_string(), intent };
        match intent {
            // The engine's hints, or its fixed line where there are none.
            Intencion::PedirAyuda | Intencion::PedirRespuesta => {
                self.push(at_ms, Input::Help, out);
                Reply::Scripted
            }
            // Read again by the platform, word for word: no model needed.
            Intencion::RepetirEnunciado => {
                let lines = out.len();
                self.push(at_ms, chat, out);
                // The engine went on by itself (talk on one explanation has a
                // limit): what it said is the whole turn, and the statement on
                // the screen is no longer the one that was asked about.
                if out.len() > lines {
                    return Reply::Scripted;
                }
                match self.card() {
                    Some(card) => {
                        out.push(card_line(&card));
                        Reply::Scripted
                    }
                    None => Reply::Free,
                }
            }
            _ => {
                let lines = out.len();
                self.push(at_ms, chat, out);
                // When the engine answers a chat itself, that is the whole turn.
                if out.len() > lines { Reply::Scripted } else { Reply::Free }
            }
        }
    }

    /// The session as a student's screen may show it. The engine's own view
    /// also carries the expected answer, the key words of the explanation and
    /// the criteria (`Esperando`), the rules it applied and the family's
    /// report: none of that is copied here, field by field on purpose.
    pub fn step(&self, at_ms: u64) -> Value {
        self.clock.0.store(self.last_ms.max(at_ms), Ordering::SeqCst);
        let view = self.motor.vista();
        self.clock.0.store(self.last_ms, Ordering::SeqCst);
        let route: Vec<Value> = view
            .ruta
            .iter()
            .map(|step| {
                let state = match step.estado.as_str() {
                    "hecho" => "done",
                    "actual" => "current",
                    _ => "pending",
                };
                json!({ "name": step.nombre, "detail": step.detalle, "state": state })
            })
            .collect();
        let card = view.tarjeta.map(|card| {
            json!({
                "mode": card.modo,
                "title": card.titulo,
                "statement": card.enunciado,
                "visual": card.grafico.as_ref().and_then(visuals::drawing),
                "options": card.opciones,
                "asks_answer": card.pide_respuesta,
                "asks_explanation": card.pide_explicacion,
                "is_exercise": card.es_ejercicio,
                "note": card.nota,
                "hints_allowed": card.permite_pistas,
                "format_help": card.ayuda_formato,
            })
        });
        let mut step = json!({
            "stage": view.etapa,
            "progress": view.progreso,
            "route": route,
            "card": card,
            "elapsed_seconds": view.transcurrido_s,
            "closed": view.terminada,
        });
        // The page may point at the camera while the engine waits for the homework.
        if let Some(awaits) = self.awaits() {
            step["awaits"] = json!(awaits);
        }
        // What can be tapped to answer what the engine has just asked, as its
        // line offered it. An exercise's options are on its card.
        if let Some(offered) = choices(&self.motor.opciones()) {
            step["choices"] = json!(offered);
        }
        step
    }

    /// How many breaks the engine has given so far, asked for or its own.
    pub fn breaks(&self) -> u32 {
        self.motor.pausas_tomadas()
    }

    /// The family's report in the engine's words, one paragraph per message.
    /// Nothing while there is only the greeting: nothing happened to report.
    pub fn report(&self) -> Option<String> {
        let messages = self.motor.informe();
        (messages.len() > 1).then(|| messages.join("\n\n"))
    }

    /// What the next session of this child starts from, as the engine itself
    /// hands it over (`para_siguiente_sesion`). The names, the interests and
    /// the topics the student asked for stay out: the first two are read
    /// fresh, the last are the student's words.
    pub fn kept(&self) -> Kept {
        let (profile, _) = self.motor.para_siguiente_sesion();
        Kept {
            levels: profile.niveles,
            unfinished_screenings: profile.tamizaje_parcial,
            minutes_per_level: profile.time_to_master,
            used_exercises: profile.ejercicios_usados,
            sessions: self.setup.start.kept.sessions + 1,
        }
    }

    /// Every exercise the engine closed so far, in order.
    pub fn outcomes(&self) -> &[Outcome] {
        &self.outcomes
    }
}

/// Whether a spoken answer, read as a number, is one the hearing writes for
/// the expected one: «doce» where «dos» is right, and the other way round.
fn heard_for(expected: &str, answer: &str) -> bool {
    match (texto::leer_respuesta(answer), texto::leer_fraccion(expected)) {
        (Some(heard), Some(expected)) => texto::se_oye_como(&heard, &expected),
        _ => false,
    }
}

/// Grades an answer to the engine's exercise. A choice among options is read
/// by the engine's own reader. A number is read and compared by `math_check`:
/// as the hearing writes it in the bank's language when it was said, and with
/// nothing known of its comma or point when it was typed. Whether it is
/// written the way the exercise asks stays the bank's own rule
/// (`cumple_forma`), the one its answers are validated against. What cannot be
/// judged, or a number with two readings, is asked for again and never marked
/// wrong.
fn grade(key: &Clave, answer: &str, typed: bool) -> correccion::Lectura {
    let value = if key.opciones.is_empty() { math_check::parse_rational(key.respuesta) } else { None };
    let Some(value) = value else { return correccion::corregir(key, answer) };
    let notation = if typed { Notation::UNKNOWN } else { crate::exercise::notation(BANK_LANGUAGE) };
    let judgement = math_check::judge(&[math_check::Answer::any(value)], answer, notation);
    let veredicto = match judgement.verdict {
        math_check::Verdict::Correct => {
            let as_asked = key.forma == Forma::Cualquiera
                || judgement
                    .read
                    .as_deref()
                    .and_then(written)
                    .is_some_and(|written| correccion::cumple_forma(&written, key.forma));
            if as_asked { Veredicto::Correcta } else { Veredicto::FormaIncorrecta { pedida: key.forma } }
        }
        // A decimal that cuts short a fraction with no end: 0,33 for 1/3.
        math_check::Verdict::WrongForm => Veredicto::FormaIncorrecta { pedida: key.forma },
        math_check::Verdict::Incorrect => Veredicto::Incorrecta,
        math_check::Verdict::Unreadable
        | math_check::Verdict::DontKnow
        | math_check::Verdict::Ambiguous
        | math_check::Verdict::Ungraded => Veredicto::Ilegible,
    };
    correccion::Lectura { leida: judgement.read, veredicto }
}

/// What `math_check` read, as the engine writes a fraction: "3/8", "1 2/4",
/// "6", and "6.0" as the whole number it is. None for any other decimal and
/// for a percentage: neither is a form an exercise of the bank asks for.
fn written(read: &str) -> Option<FraccionEscrita> {
    read.parse().ok().or_else(|| {
        let whole = math_check::parse_rational(read).filter(|value| value.is_integer())?;
        if read.ends_with('%') { None } else { whole.to_integer().to_string().parse().ok() }
    })
}

/// Whether the engine's own rules read a turn said while the answer to `key`
/// is awaited, whatever the student is read to want with it: an answer it
/// can read, not said as a question («Creo que es tres cuartos.», «Me sale un
/// medio.»); «no sé» and the like, which is giving up where no hints are
/// given; a problem with the sound or the picture. Jev's reading of such a
/// turn could only take it away from those rules.
fn read_by_rules(key: &Clave, said: &str) -> bool {
    (reads_as_answer(key, said) && !is_question(said))
        || texto::es_no_se(said)
        || texto::problema_de_audio_o_imagen(said)
}

/// What a turn said while the answer to `key` is awaited is taken to want:
/// what Jev read (`read`) when it settled the turn, else what the engine's own
/// list reads (`conversacion::clasificar`). A turn the engine's rules read
/// (`read_by_rules`) is read by the list whatever Jev made of it, as every
/// turn was before Jev read any: no reading takes an answer away.
/// `Engine::hear` and the test of the bank's answers (`bank_answers`) take a
/// turn's intent this way.
fn wanted(key: &Clave, said: &str, read: Option<Read>) -> Intencion {
    match read {
        Some(Read::Settled(intent)) if !read_by_rules(key, said) => intent,
        _ => conversacion::clasificar(said),
    }
}

/// What a first answer to the exercise awaited is, when no answer of the
/// student's is held for it: `Engine::answer` takes it this way, and so does
/// the test of the bank's answers (`bank_answers`).
#[derive(Debug, PartialEq, Eq)]
enum First<'a> {
    /// The student asks for something instead of answering.
    Asks,
    /// No answer the engine can read, and no request.
    NoAnswer,
    /// An answer: the part of what was said that is graded.
    Answer(&'a str),
}

/// A first answer to `key`, of a student who wants `intent` (`wanted`), with
/// what Jev made of it (`read`). «¿Qué significa 3/4?» has a number in it and
/// still asks, and so does any other question Jev read, but not as an answer,
/// settled or not; by the list alone it is an answer, as asking for help while
/// giving one is.
fn first_answer<'a>(
    key: &Clave,
    said: &'a str,
    typed: bool,
    intent: Intencion,
    read: Option<Read>,
) -> First<'a> {
    let readable = |text: &str| reads_as_answer(key, text);
    let fresh = readable(said);
    if !typed && asks(intent, said) && (requests_the_exercise(intent) || !fresh) {
        return First::Asks;
    }
    // A turn with an answer in it that the rules leave to Jev is a question.
    let requested = read.is_some_and(|read| !read.is_answer())
        && !read_by_rules(key, said)
        && said.split_whitespace().count() > MAX_ASKED_AMOUNT_WORDS;
    if !typed && fresh && requested {
        return First::Asks;
    }
    if !fresh {
        return First::NoAnswer;
    }
    First::Answer(if typed { said } else { answer_part(said, readable) })
}

/// A request about the exercise itself: what a word of it means, or to hear it again.
fn requests_the_exercise(intent: Intencion) -> bool {
    matches!(intent, Intencion::AclararPalabra | Intencion::RepetirEnunciado)
}

/// Whether the student is asking for something instead of answering. The
/// engine's classifier reads "creo que es..." and "así que son tres octavos"
/// as asking what a word means, so that one also has to look like a question.
fn asks(intent: Intencion, said: &str) -> bool {
    match intent {
        Intencion::RepetirEnunciado | Intencion::PedirAyuda | Intencion::PedirRespuesta => true,
        Intencion::AclararPalabra => is_question(said) || texto::normalizar(said).contains("significa"),
        _ => false,
    }
}

fn graded(
    read: Option<String>,
    correct: bool,
    wrong_form: bool,
    explained: Option<bool>,
    unreadable: bool,
) -> Input {
    Input::Graded { read, correct, wrong_form, explained, unreadable, outcome: None }
}

// ----------------------------------------------------------------- storage

/// A session's engine in this process.
pub struct Live {
    engine: Engine,
    memory_revision: i64,
    /// The wall time of the engine's clock at zero.
    anchor: OffsetDateTime,
    /// False while an input is being applied and stored. Left false by a
    /// failure, so the next call rebuilds the engine from what was stored.
    settled: bool,
    used: std::time::Instant,
}

/// The engines of the sessions running in this process.
pub type Engines = Arc<Mutex<HashMap<Uuid, Arc<tokio::sync::Mutex<Live>>>>>;

/// An engine nobody has used for this long belongs to a session that is over.
const FORGET_AFTER: std::time::Duration = std::time::Duration::from_secs(3 * 3600);

pub fn runs(session: &Session) -> bool {
    session.engine
}

/// For the routes of the free mode: the engine and the supervisor's
/// exercises cannot both decide what the student works on.
pub fn free(session: &Session) -> ApiResult<()> {
    if runs(session) { Err(ApiError::Conflict("the session is run by the session engine")) } else { Ok(()) }
}

fn by_engine(session: &Session) -> ApiResult<()> {
    if runs(session) {
        Ok(())
    } else {
        Err(ApiError::Conflict("the session is not run by the session engine"))
    }
}

async fn setup(state: &AppState, session: &Session, bank: &Banco) -> ApiResult<Setup> {
    let not_runnable = ApiError::Conflict("the session cannot be run by the session engine");
    let Some(child_id) = session.child_id else { return Err(not_runnable) };
    let child = find_child(&state.db, child_id).await?;
    let guardian: Option<(String, String)> = guardian::Entity::find()
        .filter(guardian::Column::FamilyId.eq(child.family_id))
        .order_by_asc(guardian::Column::CreatedAt)
        .select_only()
        .column(guardian::Column::Name)
        .column(guardian::Column::Email)
        .into_tuple()
        .one(&state.db)
        .await?;
    let guardian = guardian.as_ref().and_then(|(name, email)| crate::signin::given_name(name, email));
    let stored = session_row::Entity::find_by_id(session.id).one(&state.db).await?;
    let objective: Option<Value> = stored.as_ref().and_then(|row| row.objective.clone());
    let Some((goal, due)) = goal(state.bank.as_deref(), objective.as_ref(), &session.language) else {
        return Err(not_runnable);
    };
    // The session's own day, so an engine rebuilt after midnight is the same one.
    let today =
        (session.created_at + Duration::minutes(i64::from(state.config.timezone_offset_minutes))).date();
    let start: Option<Start> =
        stored.and_then(|row| row.engine_start).and_then(|start| serde_json::from_value(start).ok());
    // A session from before this was stored started from nothing, at the engine's own length.
    let start = start.unwrap_or(Start { minutes: MAX_SESSION_MINUTES, ..Start::default() });
    // What the child said they like, as remembered with the guardian's consent,
    // after the family's own list: the bank sets its exercises in the first
    // interest it recognises (AUL-14).
    let mut interests = child.interests;
    if session.use_memory
        && bank.interes_de(&interests.join(", ")).is_none()
        && let Some(interest) =
            crate::memory::first_preference(&state.db, child_id, |text| bank.interes_de(text).is_some())
                .await?
    {
        interests.push(interest);
    }
    Ok(Setup {
        student: child.nickname,
        interests,
        guardian: guardian.unwrap_or(GUARDIAN_FALLBACK).to_string(),
        today,
        goal,
        due,
        start,
    })
}

/// The session's engine rebuilt from its stored inputs.
async fn load(state: &AppState, session: &Session) -> ApiResult<Live> {
    let bank = state.bank.clone().ok_or(ApiError::Unavailable("the session engine is off"))?;
    let setup = setup(state, session, &bank).await?;
    let rows = session_engine_input::Entity::find()
        .filter(session_engine_input::Column::SessionId.eq(session.id))
        .order_by_asc(session_engine_input::Column::Seq)
        .all(&state.db)
        .await?;
    let anchor = rows.first().map_or_else(crate::when::now, |row| row.at);
    let records: Vec<Record> = rows
        .into_iter()
        .map(|row| {
            let input: Input = serde_json::from_value(row.input)
                .map_err(|_| ApiError::Conflict("a stored input of the session engine cannot be read"))?;
            Ok(Record { at_ms: row.at_ms.max(0) as u64, input })
        })
        .collect::<ApiResult<_>>()?;
    Ok(Live {
        engine: Engine::replay(setup, bank, &records),
        memory_revision: session.memory_revision,
        anchor,
        settled: true,
        used: std::time::Instant::now(),
    })
}

async fn cached(state: &AppState, session: &Session) -> ApiResult<Arc<tokio::sync::Mutex<Live>>> {
    if let Some(found) = state.engines.lock().expect("lock").get(&session.id).cloned() {
        return Ok(found);
    }
    let built = Arc::new(tokio::sync::Mutex::new(load(state, session).await?));
    let mut engines = state.engines.lock().expect("lock");
    engines.retain(|_, live| live.try_lock().map_or(true, |live| live.used.elapsed() < FORGET_AFTER));
    Ok(engines.entry(session.id).or_insert(built).clone())
}

/// Both the intent reader and the teaching engine must see the same
/// interests. Replaying the recorded answers preserves the exercise.
async fn live(state: &AppState, session: &Session) -> ApiResult<tokio::sync::OwnedMutexGuard<Live>> {
    let mut live = cached(state, session).await?.lock_owned().await;
    if live.memory_revision < session.memory_revision {
        *live = load(state, session).await?;
    }
    Ok(live)
}

/// Drops the session's engine from this process, when the session is over.
pub fn forget(state: &AppState, session_id: Uuid) {
    state.engines.lock().expect("lock").remove(&session_id);
}

/// Stores the inputs applied since the last time. `queued` are lines the
/// tutor still has to be handed, kept with the last of them.
async fn save(
    db: &DatabaseConnection,
    session_id: Uuid,
    live: &mut Live,
    queued: Option<&Value>,
) -> Result<(), DbErr> {
    let records = live.engine.unsaved();
    if records.is_empty() {
        return Ok(());
    }
    let txn = db.begin().await?;
    for (i, record) in records.iter().enumerate() {
        let last = i + 1 == records.len();
        let input = serde_json::to_value(&record.input).map_err(|error| DbErr::Custom(error.to_string()))?;
        session_engine_input::Entity::insert(session_engine_input::ActiveModel {
            session_id: Set(session_id),
            seq: Set((live.engine.stored() + i) as i32),
            at_ms: Set(record.at_ms as i64),
            input: Set(input),
            queued: Set(queued.filter(|_| last).cloned()),
            at: Set(live.anchor + Duration::milliseconds(record.at_ms as i64)),
        })
        .exec_without_returning(&txn)
        .await?;
    }
    txn.commit().await?;
    live.engine.saved();
    Ok(())
}

/// Runs `act` on the session's engine at the current time and stores the
/// inputs it applied. One at a time per session.
async fn with_engine<T>(
    state: &AppState,
    session: &Session,
    act: impl FnOnce(&mut Engine, u64) -> ApiResult<(T, Option<Value>)>,
) -> ApiResult<T> {
    let mut live = live(state, session).await?;
    // Another process may have taken inputs, or the last call here failed half way.
    let stored = session_engine_input::Entity::find()
        .filter(session_engine_input::Column::SessionId.eq(session.id))
        .count(&state.db)
        .await?;
    if !live.settled || stored != live.engine.stored() as u64 {
        *live = load(state, session).await?;
    }
    live.settled = false;
    live.used = std::time::Instant::now();
    if !live.engine.started() {
        live.anchor = crate::when::now();
    }
    let at_ms = (crate::when::now() - live.anchor).whole_milliseconds().max(0) as u64;
    let breaks = live.engine.breaks();
    let (result, queued) = act(&mut live.engine, at_ms)?;
    save(&state.db, session.id, &mut live, queued.as_ref()).await?;
    if live.engine.breaks() != breaks {
        keep_breaks(&state.db, session.id, live.engine.breaks()).await?;
    }
    live.settled = true;
    Ok(result)
}

/// Writes the breaks the engine gave on the session's row. In a session the
/// engine runs the breaks are the engine's, and the agent, which counts them
/// in any other (`sessions::agent_turns`), reports none: the row said 0 after
/// a five-minute break.
async fn keep_breaks(db: &DatabaseConnection, session_id: Uuid, breaks: u32) -> Result<(), DbErr> {
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "update sessions set breaks = $2 where id = $1 and breaks < $2",
        [session_id.into(), i32::try_from(breaks).unwrap_or(i32::MAX).into()],
    ))
    .await?;
    Ok(())
}

/// Counts one more thing the student sent in a session the engine runs: said
/// aloud, written in the chat, tapped, or typed in the answer box of the
/// page. The agent's report of turns has only the ones its model answered
/// (4 of 22 in a session of 2026-11-30), and never an answer typed on the
/// page, so for these sessions the count is kept here, as it happens, and
/// `sessions::end_session` leaves it. Only the count and the length are kept.
async fn count_child_turn(
    db: &impl ConnectionTrait,
    session_id: Uuid,
    said: &str,
    explanation: Option<&str>,
) -> Result<(), DbErr> {
    let chars = said.trim().chars().count() + explanation.map_or(0, |text| text.trim().chars().count());
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "update sessions set child_turns = coalesce(child_turns, 0) + 1,
                             child_chars = coalesce(child_chars, 0) + $2
         where id = $1",
        [session_id.into(), i32::try_from(chars).unwrap_or(i32::MAX).into()],
    ))
    .await?;
    Ok(())
}

/// The ids of the bank's screening questions. They are asked to find a level,
/// with no right or wrong said: not exercises a session worked on.
pub fn screening_questions(bank: Option<&Banco>) -> Vec<String> {
    bank.map(|bank| {
        bank.niveles
            .iter()
            .flat_map(|level| level.tamizaje.iter().map(|question| question.id.clone()))
            .collect()
    })
    .unwrap_or_default()
}

/// The engine's opening lines, for the tutor that just joined. `homework` is
/// what the tutor can do with a photo of the homework, as the platform allows
/// it; it counts for the session only the first time.
pub async fn open(state: &AppState, session: &Session, homework: u8) -> ApiResult<Value> {
    if session.first_session {
        return first::open(state, session).await;
    }
    if session.skill_practice {
        return lesson::open(state, session).await;
    }
    with_engine(state, session, |engine, at_ms| Ok((engine.open(at_ms, homework).script(), None))).await
}

/// Lines from answers typed on the page since the tutor last asked, in
/// order. They are handed over once.
pub async fn queued(db: &DatabaseConnection, session_id: Uuid) -> Result<Option<Value>, DbErr> {
    let rows = db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "with due as (
                 select seq, queued from session_engine_inputs
                 where session_id = $1 and queued is not null for update
             ), handed as (
                 update session_engine_inputs input set queued = null from due
                 where input.session_id = $1 and input.seq = due.seq
             ) select queued from due order by seq",
            [session_id.into()],
        ))
        .await?;
    let queued: Vec<Value> =
        rows.iter().map(|row| row.try_get("", "queued")).collect::<Result<_, DbErr>>()?;
    if queued.is_empty() {
        return Ok(None);
    }
    let mut lines = Vec::new();
    let mut closed = false;
    let mut awaits = None;
    let mut right = false;
    for part in queued {
        lines.extend(part["lines"].as_array().cloned().unwrap_or_default());
        closed |= part["closed"] == true;
        // What the engine waits for after the last of them.
        awaits = part.get("awaits").cloned();
        right |= part["right"] == true;
    }
    let mut script = json!({ "lines": lines, "closed": closed });
    if let Some(awaits) = awaits {
        script["awaits"] = awaits;
    }
    if right {
        script["right"] = json!(true);
    }
    Ok(Some(script))
}

/// What a child's next engine session starts from, as it is now, for a
/// session being created. Read inside the transaction that creates it.
pub async fn kept_for(db: &impl sea_orm::ConnectionTrait, child_id: Uuid) -> Result<Kept, sea_orm::DbErr> {
    let kept: Option<Value> = child::Entity::find_by_id(child_id)
        .select_only()
        .column(child::Column::EngineProfile)
        .into_tuple::<Option<Value>>()
        .one(db)
        .await?
        .flatten();
    Ok(kept.and_then(|kept| serde_json::from_value(kept).ok()).unwrap_or_default())
}

/// What an engine session starts from, given what is kept about the child.
pub fn start_from(
    kept: Kept,
    minutes: u32,
    planned_minutes: Option<u32>,
    minute: u16,
    hint_methods: Vec<String>,
) -> Result<Value, sea_orm::DbErr> {
    serde_json::to_value(Start { minutes, planned_minutes, kept, minute: Some(minute), hint_methods })
        .map_err(|error| sea_orm::DbErr::Custom(error.to_string()))
}

/// What is done with a session the engine ran once it is over, from its
/// stored inputs (so it works in the worker, which never had the live
/// engine): the child's profile for the next session, each graded exercise
/// as evidence for the learner model, and the family's report in the
/// engine's words, which is returned. Safe to run again.
pub async fn conclude(state: &AppState, session: &Session) -> ApiResult<Option<String>> {
    let (true, Some(child_id)) = (runs(session), session.child_id) else { return Ok(None) };
    if session.first_session {
        return first::conclude(state, session, child_id).await;
    }
    // Each practice result already committed with its question.
    if session.skill_practice {
        return Ok(None);
    }
    let live = match load(state, session).await {
        Ok(live) => live,
        // The child is gone, or the engine cannot be rebuilt: nothing to conclude, not a failed review.
        Err(ApiError::NotFound(_) | ApiError::Conflict(_) | ApiError::Unavailable(_)) => return Ok(None),
        Err(error) => return Err(error),
    };
    // Never started, or its inputs are already gone: what is stored stands.
    if !live.engine.started() {
        return Ok(None);
    }
    // A session reviewed late does not undo what a later one learned.
    let kept =
        serde_json::to_value(live.engine.kept()).map_err(|error| ApiError::Internal(error.to_string()))?;
    child::Entity::update_many()
        .col_expr(child::Column::EngineProfile, Expr::value(kept))
        .col_expr(child::Column::EngineProfileAt, Expr::value(session.created_at))
        .filter(child::Column::Id.eq(child_id))
        .filter(
            Condition::any()
                .add(child::Column::EngineProfileAt.is_null())
                .add(child::Column::EngineProfileAt.lt(session.created_at)),
        )
        .exec(&state.db)
        .await?;

    // Only skills of the catalog count, as for the tutor's own exercises.
    let catalog: Vec<String> =
        crate::learning::catalog(&state.db).await?.into_iter().map(|skill| skill.id).collect();
    let attempts: Vec<crate::learning::NewAttempt> = live
        .engine
        .outcomes()
        .iter()
        .filter_map(|outcome| {
            let skill =
                outcome.skill.as_deref().filter(|skill| catalog.iter().any(|known| known == skill))?;
            Some(crate::learning::NewAttempt {
                skill_id: skill.to_string(),
                question_id: Some(outcome.exercise.clone()),
                correct: outcome.credit > 0.0,
                credit: Some(outcome.credit),
                choice: outcome.choice,
                at: Some(live.anchor + Duration::milliseconds(outcome.at_ms as i64)),
                checked_item: outcome.checked_item.clone(),
                session_exercise_id: None,
            })
        })
        .collect();
    crate::learning::record(&state.db, child_id, Some(session.id), "engine", &attempts, crate::when::now())
        .await?;
    // Written as they happen (`with_engine`); again here, from the stored
    // inputs, in case that write was the one that failed.
    keep_breaks(&state.db, session.id, live.engine.breaks()).await?;
    Ok(live.engine.report())
}

/// The same delete as for a session's turns, for its inputs.
pub async fn delete_inputs_after_review(db: &DatabaseConnection, session_id: Uuid) -> Result<(), DbErr> {
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "delete from session_engine_inputs using sessions
         where session_engine_inputs.session_id = sessions.id and sessions.id = $1 and not sessions.keep_transcript",
        [session_id.into()],
    ))
    .await?;
    Ok(())
}

// ---------------------------------------------------------------- handlers

fn checked(text: &str, what: &'static str) -> ApiResult<()> {
    checked_to(text, what, MAX_SAID_CHARS)
}

fn checked_to(text: &str, what: &'static str, most: usize) -> ApiResult<()> {
    if text.trim().is_empty() || text.chars().count() > most {
        return Err(ApiError::bad_request(format!("{what} must have 1 to {most} characters")));
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct SaidInput {
    /// What the student said, in their words.
    said: String,
    /// The practice prompt this turn answers. Ignored by other courses.
    revision: Option<u64>,
    /// The child brought their work to the tutor during a practice offer.
    #[serde(default)]
    handoff: bool,
    /// A care response already stopped a turn, even if its flag is still queued.
    #[serde(default)]
    cared: bool,
    #[serde(default)]
    rapport_followup: bool,
    /// The worker can say the model's sentence in place of an acknowledgement.
    #[serde(default)]
    rapport_bridge: bool,
    /// The worker leaves the question for the student: its gates could not
    /// clear their words, so `said` is the worker's own pass, not theirs.
    #[serde(default)]
    unheard: bool,
    /// The student spoke before the pending question began to be heard: in a
    /// first meeting their words answer nothing (`Turn::again`).
    #[serde(default)]
    early: bool,
    /// The voice worker can use the engine's policy for the interactive board.
    #[serde(default)]
    board: bool,
    /// How they worked it out, when the caller can tell it apart.
    #[serde(default)]
    explanation: Option<String>,
}

/// The exercise a spoken turn answers, when Jev is on and its reading of the
/// turn can change what the engine does (`Engine::line_for_jev`).
async fn line_for_jev(
    state: &AppState,
    session: &Session,
    said: &str,
    silence: bool,
) -> ApiResult<Option<String>> {
    if silence || !state.intents.on() {
        return Ok(None);
    }
    let live = live(state, session).await?;
    Ok(if live.engine.started() { live.engine.line_for_jev(said) } else { None })
}

/// The agent reports what the student said and gets what the tutor does next.
pub async fn said(
    Agent(session): Agent,
    State(state): State<AppState>,
    Body(body): Body<SaidInput>,
) -> ApiResult<Json<Value>> {
    if session.status == "ended" {
        return Err(ApiError::Conflict("the session has ended"));
    }
    if !session.skill_practice {
        by_engine(&session)?;
    }
    // Nothing said: only time has passed. The agent may call this on a timer.
    let silence = body.said.trim().is_empty();
    if !silence {
        checked_to(&body.said, "said", if session.first_session { MAX_STORY_CHARS } else { MAX_SAID_CHARS })?;
    }
    if let Some(explanation) = body.explanation.as_deref().filter(|text| !text.trim().is_empty()) {
        checked(explanation, "explanation")?;
    }
    if session.skill_practice {
        return Ok(Json(
            lesson::said(&state, &session, &body.said, body.revision, body.cared, body.handoff).await?,
        ));
    }
    if session.first_session {
        let worker = first::Worker {
            followup: body.rapport_followup,
            bridge: body.rapport_bridge,
            unheard: body.unheard,
            early: body.early,
        };
        return Ok(Json(first::said(&state, &session, &body.said, body.cared, worker).await?));
    }
    // What the student wants, read by Jev where it can change what the engine
    // does (`Engine::line_for_jev`), before the engine is taken: nothing
    // waits on it but this turn, for `intent::TIMEOUT` at most.
    let read = match line_for_jev(&state, &session, &body.said, silence).await? {
        Some(line) => state.intents.read(body.said.trim(), &line).await,
        None => None,
    };
    let turn = with_engine(&state, &session, |engine, at_ms| {
        if silence {
            return Ok((engine.pass(at_ms), None));
        }
        // A tutor that reports speech before asking for the opening gets the
        // opening: what was said came before the engine had asked anything.
        // It said nothing about the homework, so the engine asks for no photo.
        if !engine.started() {
            return Ok((engine.open(at_ms, 0), None));
        }
        Ok((engine.said_reading(at_ms, &body.said, body.explanation.as_deref(), false, read), None))
    })
    .await?;
    if !silence {
        count_child_turn(&state.db, session.id, &body.said, body.explanation.as_deref()).await?;
    }
    let mut reply = turn.reply();
    if body.board
        && let Some(help) = turn.board_help
    {
        reply["board_help"] = json!(help);
    }
    Ok(Json(reply))
}

/// What the agent read in a photo of the homework: the outcome and, for a
/// homework that was read, its level and the reading's confidence, from 0 to
/// 1. Anything else, such as the photo itself, is refused.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HomeworkInput {
    outcome: Reading,
    #[serde(default)]
    level: Option<u8>,
    #[serde(default)]
    confidence: Option<f64>,
}

/// The agent reports what it read in a photo of the homework, while one is of
/// use to the engine, and gets what the tutor says next.
pub async fn homework(
    Agent(session): Agent,
    State(state): State<AppState>,
    Body(body): Body<HomeworkInput>,
) -> ApiResult<Json<Value>> {
    if session.status == "ended" {
        return Err(ApiError::Conflict("the session has ended"));
    }
    by_engine(&session)?;
    if session.first_session || session.skill_practice {
        return Err(ApiError::Conflict("this session takes no homework"));
    }
    let levels = aule_core::config::Config::default().niveles_por_tema;
    let (level, confidence) = match (body.outcome, body.level, body.confidence) {
        (Reading::Read, Some(level), Some(confidence)) => {
            if !(1..=levels).contains(&level) {
                return Err(ApiError::bad_request(format!("level must be from 1 to {levels}")));
            }
            if !(0.0..=1.0).contains(&confidence) {
                return Err(ApiError::bad_request("confidence must be from 0 to 1"));
            }
            // The engine's threshold is in percent.
            (Some(level), Some((confidence * 100.0).round() as u8))
        }
        (Reading::Read, ..) => {
            return Err(ApiError::bad_request("a homework that was read needs its level and confidence"));
        }
        (_, None, None) => (None, None),
        _ => return Err(ApiError::bad_request("only a homework that was read has a level and a confidence")),
    };
    let turn = with_engine(&state, &session, |engine, at_ms| {
        Ok((engine.homework(at_ms, body.outcome, level, confidence)?, None))
    })
    .await?;
    Ok(Json(turn.reply()))
}

/// The session, for the operator or a guardian of its child.
async fn session_for(state: &AppState, caller: &Caller, session_id: Uuid) -> ApiResult<Session> {
    let session = session_row::Entity::find_by_id(session_id)
        .one(&state.db)
        .await?
        .map(Session::from)
        .ok_or(ApiError::NotFound("session"))?;
    match (caller, session.child_id) {
        // A session of another family does not exist as far as a guardian can tell.
        (_, Some(child_id)) => {
            child_for(&state.db, caller, child_id).await.map_err(|_| ApiError::NotFound("session"))?;
        }
        (Caller::Operator, None) => {}
        (Caller::Guardian { .. }, None) => return Err(ApiError::NotFound("session")),
    }
    if session.status == "ended" {
        return Err(ApiError::Conflict("the session has ended"));
    }
    by_engine(&session)?;
    Ok(session)
}

/// Where the session is, for the student's screen.
pub async fn step(
    caller: Caller,
    State(state): State<AppState>,
    Path(session_id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    let session = session_for(&state, &caller, session_id).await?;
    if session.skill_practice {
        return Ok(Json(lesson::step(&state, &session).await?));
    }
    if session.first_session {
        return Ok(Json(first::step(&state, &session).await?));
    }
    Ok(Json(with_engine(&state, &session, |engine, at_ms| Ok((engine.step(at_ms), None))).await?))
}

#[derive(Deserialize)]
pub struct TypedInput {
    answer: String,
    #[serde(default)]
    explanation: Option<String>,
}

/// An answer typed on the page. The engine takes it like a spoken one; what
/// it answers is spoken by the tutor, which collects it with its next report
/// of turns. The page gets where the session is now.
pub async fn typed(
    caller: Caller,
    State(state): State<AppState>,
    Path(session_id): Path<Uuid>,
    Body(body): Body<TypedInput>,
) -> ApiResult<Json<Value>> {
    let session = session_for(&state, &caller, session_id).await?;
    if session.first_session || session.skill_practice {
        return Err(ApiError::Conflict("use the gated chat or voice for this session"));
    }
    checked(&body.answer, "answer")?;
    if let Some(explanation) = body.explanation.as_deref().filter(|text| !text.trim().is_empty()) {
        checked(explanation, "explanation")?;
    }
    let step = with_engine(&state, &session, |engine, at_ms| {
        if !engine.started() {
            return Err(ApiError::Conflict("the session has not started"));
        }
        let turn = engine.said(at_ms, &body.answer, body.explanation.as_deref(), true);
        Ok((engine.step(at_ms), Some(turn.script())))
    })
    .await?;
    count_child_turn(&state.db, session.id, &body.answer, body.explanation.as_deref()).await?;
    Ok(Json(step))
}

#[cfg(test)]
mod bank_answers;
#[cfg(test)]
mod tests;
