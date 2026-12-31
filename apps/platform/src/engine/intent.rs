//! What a student wants from the session engine, read by TypeSafe's Jev.
//!
//! While the engine waits for an answer, what a student says is read for what
//! they want: a hint, the exercise again, a word explained, a break, or to
//! answer or talk (`Intencion`). The engine's own reader is a list of words
//! (`conversacion::clasificar`). On the 135 invented turns of
//! `apps/agent/evals/closed-decisions` (2026-12-08) the list read 59 right
//! and this reader 260 of 270 readings. So Jev reads such a turn first, and
//! the list reads it whenever Jev does not settle it: no answer in
//! `TIMEOUT`, an error, an answer that is not this question's, or one whose
//! most likely intent is under `SETTLED_MIN`. That last one still says that
//! the turn is likelier not an answer than one (`Read::Unsettled`), which is
//! what a question with a number in it is read for. Without the key, or with
//! `AULE_JEV_INTENT=0`, the list reads every turn, as before.
//!
//! Jev is sent the student's words and the exercise or question they answer,
//! as the engine has it on their screen, and nothing else: no name, no age, no
//! session or other identifier. The engine asks only about a turn whose reading
//! can change what it does (`Engine::line_for_jev`), never about one its own
//! rules read: an answer it can read, «no sé», a problem with the sound or the
//! picture, leaving the screening. Who read a turn, the intent and the time are
//! logged; never the words.

use std::time::{Duration, Instant};

use aule_core::conversacion::Intencion;
use serde::{Serialize, Serializer};
use serde_json::Value;

use crate::jev::{Jev, Unanswered};

/// The model the question was evaluated with: another needs the evaluation
/// again (`apps/agent/evals/closed-decisions`).
pub const MODEL: &str = "jev-1.14.0";
/// How long a turn waits for Jev before the list reads it. From the production
/// server on 2026-12-08, one turn after another on one client, this reader
/// took 62 ms at the median and 156 ms at the 95th percentile, and 3 of 270
/// readings took longer; the first turn of a new client took 111 to 186 ms in
/// 14 of 15, and a turn after a pause of up to 100 s took 64 to 147 ms.
pub const TIMEOUT: Duration = Duration::from_millis(200);
/// What the most likely intent needs to be taken: to be more likely than all
/// the others together. Under it the turn is not settled, and the list reads
/// it; 3 of the 270 readings of 2026-12-08 were. An answer is an intent like
/// the others: in a turn that is not settled it is under this too.
pub const SETTLED_MIN: f64 = 0.5;

const INSTRUCTIONS: &str = "A student is solving the exercise in `history` with a voice tutor. What does the student want with `utterance`?";
/// The question's options, in the engine's order, each with what it means and
/// the intent it is. Their names are sent to Jev, so they say what they are.
const OPTIONS: [(&str, &str, Intencion); 8] = [
    ("asks_what_a_word_means", "Asks what a word or a concept means.", Intencion::AclararPalabra),
    (
        "asks_to_hear_the_exercise_again",
        "Asks to have the exercise said again or explained.",
        Intencion::RepetirEnunciado,
    ),
    ("chats", "A greeting, a comment, something off the topic.", Intencion::Charla),
    ("says_they_are_tired", "Says they are tired, sleepy or bored.", Intencion::EstoyCansado),
    (
        "says_they_understand_nothing",
        "Says they understand nothing or that it is too hard.",
        Intencion::NoEntiendoNada,
    ),
    (
        "gives_an_answer",
        "Gives what looks like their answer to the exercise.",
        Intencion::RespuestaAlEjercicio,
    ),
    ("asks_for_help_solving", "Asks for help to solve it.", Intencion::PedirAyuda),
    ("asks_for_the_answer", "Asks to be told the answer.", Intencion::PedirRespuesta),
];

/// The request, written in the order it was evaluated in: a JSON object of
/// the platform's would sort the options, and Jev leans to the first one.
#[derive(Serialize)]
struct Asked<'a> {
    model: &'static str,
    state: State<'a>,
    questions: Questions,
}

#[derive(Serialize)]
struct State<'a> {
    history: [Said<'a>; 1],
    utterance: &'a str,
}

#[derive(Serialize)]
struct Said<'a> {
    role: &'static str,
    content: &'a str,
}

#[derive(Serialize)]
struct Questions {
    intent: Choice,
}

#[derive(Serialize)]
struct Choice {
    r#type: &'static str,
    instructions: &'static str,
    criteria: Criteria,
}

struct Criteria;

impl Serialize for Criteria {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_map(OPTIONS.iter().map(|(name, means, _)| (name, means)))
    }
}

/// What Jev is sent about a turn: the student's words, `said`, and the
/// engine's `line` they answer.
pub fn request<'a>(said: &'a str, line: &'a str) -> impl Serialize + 'a {
    Asked {
        model: MODEL,
        state: State { history: [Said { role: "assistant", content: line }], utterance: said },
        questions: Questions {
            intent: Choice { r#type: "choice", instructions: INSTRUCTIONS, criteria: Criteria },
        },
    }
}

/// What Jev made of a turn it read in time.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Read {
    /// The student wants this.
    Settled(Intencion),
    /// No intent reached `SETTLED_MIN`, an answer no more than the others.
    Unsettled,
}

impl Read {
    /// Whether Jev takes the turn for an answer to the exercise.
    pub fn is_answer(self) -> bool {
        self == Read::Settled(Intencion::RespuestaAlEjercicio)
    }
}

/// Why the list read a turn and not Jev.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fallback {
    /// No key, or `AULE_JEV_INTENT=0`.
    Off,
    /// No answer within `TIMEOUT`.
    Late,
    /// Jev answered with this status.
    Refused(u16),
    /// The request failed, or the answer could not be read.
    Failed,
    /// An answer, but not one Jev gives to this question.
    Unread,
    /// The most likely intent was under `SETTLED_MIN`.
    Unsettled,
}

impl Fallback {
    pub fn name(self) -> &'static str {
        match self {
            Fallback::Off => "off",
            Fallback::Late => "late",
            Fallback::Refused(_) => "refused",
            Fallback::Failed => "failed",
            Fallback::Unread => "unread",
            Fallback::Unsettled => "unsettled",
        }
    }
}

/// The intent in Jev's answer, when it is this question's answer from `MODEL`
/// and settles it.
pub fn reading(body: &Value) -> Result<Intencion, Fallback> {
    if body["model"].as_str() != Some(MODEL) {
        return Err(Fallback::Unread);
    }
    let answer = &body["answers"]["intent"];
    let found = answer["probabilities"].as_object().ok_or(Fallback::Unread)?;
    if answer["type"].as_str() != Some("choice") || found.len() != OPTIONS.len() {
        return Err(Fallback::Unread);
    }
    let chosen = answer["choice"].as_str().ok_or(Fallback::Unread)?;
    let mut intent = None;
    for (name, _, meant) in OPTIONS {
        let p = found.get(name).and_then(Value::as_f64).ok_or(Fallback::Unread)?;
        if !(0.0..=1.0).contains(&p) {
            return Err(Fallback::Unread);
        }
        if name == chosen {
            intent = Some((meant, p));
        }
    }
    match intent {
        Some((meant, p)) if p >= SETTLED_MIN => Ok(meant),
        Some(_) => Err(Fallback::Unsettled),
        None => Err(Fallback::Unread),
    }
}

/// The reader of what a student wants: Jev, when it has its key and is on.
#[derive(Clone, Default)]
pub struct Intents {
    pub(super) jev: Option<Jev>,
}

impl Intents {
    /// Jev reads with `key` when `on` (`AULE_JEV_INTENT`); else no turn is
    /// sent anywhere and the list reads every one.
    pub fn new(key: Option<String>, on: bool) -> Self {
        Self { jev: key.filter(|_| on).map(|key| Jev::new(key, TIMEOUT)) }
    }

    /// Jev as it is given: at a server of a test.
    pub fn with(jev: Jev) -> Self {
        Self { jev: Some(jev) }
    }

    /// Whether Jev reads turns at all.
    pub fn on(&self) -> bool {
        self.jev.is_some()
    }

    /// What Jev makes of `said`, answering the engine's `line`, when it reads
    /// it in time; None for the engine's own list to read the turn alone.
    /// Never fails.
    pub async fn read(&self, said: &str, line: &str) -> Option<Read> {
        let started = Instant::now();
        let read = self.jev_reading(said, line).await;
        let ms = started.elapsed().as_millis() as u64;
        // Who read the turn, what it wants and how long it took: never the words.
        match read {
            Ok(intent) => tracing::info!(by = "jev", intent = intent.nombre(), ms, "student's intent read"),
            Err(Fallback::Off) => {}
            Err(why) => tracing::info!(by = "list", why = why.name(), ms, "student's intent read"),
        }
        match read {
            Ok(intent) => Some(Read::Settled(intent)),
            Err(Fallback::Unsettled) => Some(Read::Unsettled),
            Err(_) => None,
        }
    }

    /// Jev's reading of a turn, or why there is none.
    pub async fn jev_reading(&self, said: &str, line: &str) -> Result<Intencion, Fallback> {
        let Some(jev) = &self.jev else { return Err(Fallback::Off) };
        let body = jev.ask(&request(said, line)).await.map_err(|unanswered| match unanswered {
            Unanswered { late: true, .. } => Fallback::Late,
            Unanswered { status: Some(status), .. } => Fallback::Refused(status),
            Unanswered { .. } => Fallback::Failed,
        })?;
        reading(&body)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    fn answer(chosen: &str, p: f64) -> Value {
        let probabilities: serde_json::Map<String, Value> = OPTIONS
            .iter()
            .map(|(name, _, _)| (name.to_string(), json!(if *name == chosen { p } else { (1.0 - p) / 7.0 })))
            .collect();
        json!({
            "model": MODEL,
            "answers": { "intent": { "type": "choice", "choice": chosen, "confidence": p, "probabilities": probabilities } },
            "usage": { "input_tokens": 560, "output_tokens": 0 }
        })
    }

    /// A server that answers one request after `wait`, with `status` and `body`.
    async fn server(status: u16, body: Value, wait: Duration) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut seen = vec![0; 16_384];
            let _ = stream.read(&mut seen).await;
            tokio::time::sleep(wait).await;
            let text = body.to_string();
            let reply = format!(
                "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{text}",
                text.len()
            );
            let _ = stream.write_all(reply.as_bytes()).await;
        });
        format!("http://{address}/v1/systemone")
    }

    async fn read_by(status: u16, body: Value, wait: Duration) -> Result<Intencion, Fallback> {
        let jev = Jev::at(server(status, body, wait).await, "key".into(), TIMEOUT);
        Intents::with(jev).jev_reading("dame una pista", "Simplifica 6/8.").await
    }

    #[test]
    fn jev_is_sent_the_students_words_and_the_exercise_and_nothing_else() {
        let line = "Simplifica 6/8 hasta su forma más simple.";
        let sent = serde_json::to_value(request("¿Me das una pista?", line)).unwrap();
        assert_eq!(sent["model"], MODEL);
        assert_eq!(
            sent["state"],
            json!({ "history": [{ "role": "assistant", "content": line }], "utterance": "¿Me das una pista?" })
        );
        assert_eq!(sent.as_object().unwrap().len(), 3);
        let question = &sent["questions"]["intent"];
        assert_eq!(
            (question["type"].as_str(), question["instructions"].as_str()),
            (Some("choice"), Some(INSTRUCTIONS))
        );
        assert_eq!(question["criteria"].as_object().unwrap().len(), OPTIONS.len());
        // Sent in the engine's order, as evaluated: a sorted object would put another option first.
        let text = serde_json::to_string(&request("y", "x")).unwrap();
        let at = |name: &str| text.find(name).unwrap();
        assert!(at("asks_what_a_word_means") < at("asks_to_hear_the_exercise_again"));
        assert!(at("gives_an_answer") < at("asks_for_help_solving"));
        assert!(at("\"model\"") < at("\"state\"") && at("\"state\"") < at("\"questions\""));
    }

    #[test]
    fn a_settled_answer_is_the_intent_it_names() {
        for (name, _, meant) in OPTIONS {
            assert_eq!(reading(&answer(name, 0.9)), Ok(meant), "{name}");
        }
        assert_eq!(reading(&answer("asks_for_help_solving", SETTLED_MIN)), Ok(Intencion::PedirAyuda));
    }

    #[test]
    fn an_answer_that_does_not_settle_it_or_is_not_jevs_is_no_reading() {
        assert_eq!(reading(&answer("chats", 0.45)), Err(Fallback::Unsettled));
        let mut other = answer("chats", 0.9);
        other["model"] = json!("jev-0.1");
        assert_eq!(reading(&other), Err(Fallback::Unread));
        let mut unknown = answer("chats", 0.9);
        unknown["answers"]["intent"]["choice"] = json!("sings");
        assert_eq!(reading(&unknown), Err(Fallback::Unread));
        let mut missing = answer("chats", 0.9);
        missing["answers"]["intent"]["probabilities"].as_object_mut().unwrap().remove("asks_for_the_answer");
        assert_eq!(reading(&missing), Err(Fallback::Unread));
        let mut odd = answer("chats", 0.9);
        odd["answers"]["intent"]["probabilities"]["chats"] = json!(1.5);
        assert_eq!(reading(&odd), Err(Fallback::Unread));
        assert_eq!(reading(&json!({})), Err(Fallback::Unread));
    }

    #[test]
    fn without_the_key_or_with_the_setting_off_jev_reads_nothing() {
        assert!(!Intents::new(None, true).on());
        assert!(!Intents::new(Some("key".into()), false).on());
        assert!(Intents::new(Some("key".into()), true).on());
        assert!(!Intents::default().on());
    }

    #[tokio::test]
    async fn jev_reads_a_turn_it_answers_in_time() {
        let read = read_by(200, answer("asks_for_help_solving", 0.93), Duration::ZERO).await;
        assert_eq!(read, Ok(Intencion::PedirAyuda));
    }

    #[tokio::test]
    async fn an_unsettled_answer_is_told_from_no_answer_at_all() {
        let read = async |body: Value, wait| {
            let jev = Jev::at(server(200, body, wait).await, "key".into(), TIMEOUT);
            Intents::with(jev).read("¿me pones otro, con dos quintos?", "Simplifica 6/8.").await
        };
        assert_eq!(read(answer("chats", 0.9), Duration::ZERO).await, Some(Read::Settled(Intencion::Charla)));
        for likeliest in ["chats", "gives_an_answer"] {
            assert_eq!(read(answer(likeliest, 0.46), Duration::ZERO).await, Some(Read::Unsettled));
        }
        let late = TIMEOUT + Duration::from_millis(150);
        assert_eq!(read(answer("chats", 0.46), late).await, None);
        assert_eq!(read(json!({}), Duration::ZERO).await, None);
        assert!(Read::Settled(Intencion::RespuestaAlEjercicio).is_answer());
        assert!(!Read::Settled(Intencion::Charla).is_answer() && !Read::Unsettled.is_answer());
    }

    #[tokio::test]
    async fn the_list_reads_a_turn_jev_does_not_settle() {
        // Late, refused, unreadable or unsettled: the engine's own list reads the turn.
        let late = read_by(200, answer("chats", 0.9), TIMEOUT + Duration::from_millis(150)).await;
        assert_eq!(late, Err(Fallback::Late));
        assert_eq!(read_by(500, json!({ "detail": "x" }), Duration::ZERO).await, Err(Fallback::Refused(500)));
        assert_eq!(read_by(200, json!(["not", "an", "answer"]), Duration::ZERO).await, Err(Fallback::Unread));
        assert_eq!(read_by(200, answer("chats", 0.3), Duration::ZERO).await, Err(Fallback::Unsettled));
        let nowhere = Jev::at("http://127.0.0.1:9/v1/systemone".into(), "key".into(), TIMEOUT);
        assert!(Intents::with(nowhere.clone()).read("hola", "Simplifica 6/8.").await.is_none());
        assert_eq!(Intents::default().read("hola", "Simplifica 6/8.").await, None);
        assert_eq!(Intents::default().jev_reading("hola", "x").await, Err(Fallback::Off));
    }
}
