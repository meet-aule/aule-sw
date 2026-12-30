//! The session row keeps the same program for the room's lifetime and
//! only the progress that may outlive it. The latest interpreted interview
//! replaces a single temporary input, removed on review even if transcripts
//! are kept. No raw utterance is needed to replay a question. What a later
//! room of an unfinished meeting takes up of the interviews rides in the
//! progress (`Dialogue::carried`): the answers in it only under the family's
//! consent to memory, in the room that took them up last, until the meeting
//! ends.

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, IntoCondition, OnConflict};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DatabaseConnection, DbBackend, DbErr, EntityTrait, QueryFilter,
    QueryOrder, QuerySelect, Statement, TransactionTrait,
};
use serde_json::{Value, json};
use time::Duration;
use uuid::Uuid;

use super::content::{Kind, for_age};
use super::{Carried, Dialogue, Form, Phase, Program, Progress, Runner, Turn, dialogue, normalizar, sheets};
use crate::auth::Session;
use crate::entity::{child, session, session_engine_input as input, session_flag, session_turn};
use crate::error::{ApiError, ApiResult};
use crate::families::Child;
use crate::state::AppState;
use crate::{learning, memory, when};

fn program(state: &AppState) -> ApiResult<&Program> {
    state.first_session.as_deref().ok_or(ApiError::Unavailable("the first session package is missing"))
}

fn restore(start: Option<Value>) -> ApiResult<Progress> {
    let value = start
        .and_then(|mut v| v.get_mut("first_session").map(Value::take))
        .ok_or(ApiError::Conflict("not a first session"))?;
    let progress: Progress =
        serde_json::from_value(value).map_err(|_| ApiError::Conflict("unknown first session state"))?;
    if !matches!(progress.band.as_str(), "6_8" | "9_12" | "13_17") || !learning::is_grade(&progress.grade) {
        return Err(ApiError::Conflict("unknown first session band or grade"));
    }
    Ok(progress)
}

fn meetings(child_id: Uuid) -> sea_orm::Select<session::Entity> {
    session::Entity::find()
        .filter(session::Column::ChildId.eq(child_id))
        .filter(session::Column::Audience.eq("child"))
        .filter(session::Column::StartedAt.is_not_null())
        .filter(Expr::cust("engine_start -> 'first_session' is not null"))
        .order_by_desc(session::Column::StartedAt)
}

/// Every meeting but the conversation-only ones a guardian asks for.
fn full_meetings(child_id: Uuid) -> sea_orm::Select<session::Entity> {
    meetings(child_id).filter(Expr::cust("engine_start #>> '{first_session,rapport_request}' is null"))
}

/// Removes the answers a later room would take up (`Carried::kept`) from the
/// rows matched.
async fn drop_kept(db: &impl ConnectionTrait, rows: impl IntoCondition) -> Result<(), DbErr> {
    session::Entity::update_many()
        .col_expr(
            session::Column::EngineStart,
            Expr::cust("engine_start #- '{first_session,interview,kept}'"),
        )
        .filter(rows)
        .filter(Expr::cust("engine_start #> '{first_session,interview,kept}' is not null"))
        .exec(db)
        .await?;
    Ok(())
}

/// The family took back its consent to memory: no room takes up the
/// interviews' answers any more.
pub(crate) async fn forget_kept(db: &impl ConnectionTrait, child_id: Uuid) -> Result<(), DbErr> {
    drop_kept(db, session::Column::ChildId.eq(child_id)).await
}

/// How the child's first meeting stands, from its stored progress:
/// `not_started`, `in_progress` (started, then neither finished nor declined,
/// whether or not its room is still open), `finished` or `declined`. None
/// when guided first meetings are not offered to the child.
pub(crate) async fn status(state: &AppState, child: &Child) -> ApiResult<Option<&'static str>> {
    if !state.config.first_session
        || state.first_session.is_none()
        || child.language != "es"
        || !child.grade.as_deref().is_some_and(learning::is_grade)
    {
        return Ok(None);
    }
    let first = full_meetings(child.id)
        .filter(Expr::cust("engine_start #>> '{first_session,assessment,form}' = 'A'"))
        .one(&state.db)
        .await?;
    let Some(row) = first else { return Ok(Some("not_started")) };
    let phase = restore(row.engine_start)?.phase;
    // With only its challenges left, it is over: they are the exam's now.
    if matches!(phase, Phase::Ready | Phase::T2) && sheets::on(state, child).await? {
        return Ok(Some("finished"));
    }
    Ok(Some(match phase {
        Phase::Finished => "finished",
        Phase::Declined => "declined",
        _ => "in_progress",
    }))
}

/// Where the child's first meeting with challenges of its own stands, if they
/// had one: not a meeting whose challenges are the exam on the screen.
pub(super) async fn measured(state: &AppState, child_id: Uuid) -> ApiResult<Option<Phase>> {
    let row = full_meetings(child_id)
        .filter(Expr::cust("engine_start #>> '{first_session,assessment,form}' = 'A'"))
        .filter(Expr::cust("coalesce(engine_start #>> '{first_session,exam}', 'false') = 'false'"))
        .one(&state.db)
        .await?;
    Ok(row.map(|row| restore(row.engine_start)).transpose()?.map(|progress| progress.phase))
}

/// Whether the child's first meeting (`status`) finished in this session.
pub(crate) async fn finished_in(
    db: &impl ConnectionTrait,
    child_id: Uuid,
    session_id: Uuid,
) -> ApiResult<bool> {
    let row = full_meetings(child_id)
        .filter(session::Column::Id.eq(session_id))
        .filter(Expr::cust("engine_start #>> '{first_session,assessment,form}' = 'A'"))
        .one(db)
        .await?;
    let Some(row) = row else { return Ok(false) };
    let progress = restore(row.engine_start)?;
    Ok(progress.phase == Phase::Finished && !progress.exam)
}

/// How long after the first measurement the second one may be offered: soon
/// enough to fall inside a month of lessons.
pub(super) const SECOND_READING_DAYS: i64 = 21;

/// Called under the child lock, before the session is inserted. Only the
/// first meeting takes precedence over an objective. A later measurement
/// waits until a session with nothing else requested. With `diagnosis_only`
/// the family may only have the first meeting (`plans::Admission`): the
/// conversation it asked for waits for its plan, as one after another would
/// each be free without ever being that meeting.
pub(crate) async fn pick(
    state: &AppState,
    db: &impl ConnectionTrait,
    child: &Child,
    has_objective: bool,
    diagnosis_only: bool,
) -> ApiResult<Option<Value>> {
    let Some(grade) = child.grade.as_deref().filter(|g| learning::is_grade(g)) else { return Ok(None) };
    let program = program(state)?;
    let now = when::now();
    let local = now + Duration::minutes(i64::from(state.config.timezone_offset_minutes));
    let day = u16::from(u8::from(local.month())) * 100 + u16::from(local.day());
    // With the exam on the screen the meeting asks no challenges, and it is
    // not what is free without a plan.
    let exam = sheets::on(state, child).await?;
    if exam && diagnosis_only {
        return Ok(None);
    }
    let new = |form| Progress { exam, ..Progress::new(program, grade, child.age(now), day, form) };
    let requested = crate::entity::child::Entity::find_by_id(child.id)
        .select_only()
        .column(crate::entity::child::Column::RapportRequest)
        .into_tuple::<Option<Uuid>>()
        .one(db)
        .await?
        .flatten();
    if let Some(requested) = requested.filter(|_| !diagnosis_only)
        && meetings(child.id)
            .filter(Expr::cust_with_values(
                "engine_start #>> '{first_session,rapport_request}' = $1",
                [requested.to_string()],
            ))
            .one(db)
            .await?
            .is_none()
    {
        let mut progress = new(Form::A);
        progress.rapport_request = Some(requested);
        progress.forget = true;
        return Ok(Some(json!({"first_session":progress})));
    }
    let progress = if let Some(row) = full_meetings(child.id).one(db).await? {
        let mut progress = restore(row.engine_start)?;
        if row.ended_at.is_none() || progress.phase == Phase::Declined {
            return Ok(None);
        }
        if exam {
            // What is left of an earlier meeting is its interviews: its
            // challenges, and the second measurement, are the exam's.
            if !matches!(progress.phase, Phase::Rapport | Phase::T1) {
                return Ok(None);
            }
            progress.exam = true;
        }
        if progress.phase == Phase::Finished {
            if progress.assessment.form != Form::A
                || has_objective
                || row.ended_at.is_none_or(|at| now - at < Duration::days(SECOND_READING_DAYS))
            {
                return Ok(None);
            }
            let mut again = new(Form::B);
            // Repeat on the same scale even across a school year boundary.
            again.grade = progress.grade;
            again.assessment.follow_baseline(progress.assessment);
            again
        } else {
            // An unfinished first meeting comes before anything asked for: it
            // is taken up where it stopped (`status`). A later measurement
            // still waits for a session with nothing requested.
            if has_objective && progress.assessment.form != Form::A {
                return Ok(None);
            }
            // A new room continues the phase, the graded items and the
            // interviews' answered questions. Their answers and the pet's name
            // come along only under the family's consent (`Dialogue::carried`).
            progress.assessment.carried = progress.assessment.evidence.len();
            if progress.phase == Phase::T2 {
                // Another room must ask again before revealing the next item.
                progress.phase = Phase::Ready;
            }
            progress.resumed = Some(progress.phase);
            progress
        }
    } else {
        // Existing students can enter the guided flow too. Let them do
        // work they deliberately brought before offering the first meeting.
        if has_objective
            && session::Entity::find()
                .filter(session::Column::ChildId.eq(child.id))
                .filter(session::Column::Audience.eq("child"))
                .filter(session::Column::StartedAt.is_not_null())
                .filter(session::Column::LearningErased.eq(false))
                .filter(Expr::cust("engine_start #>> '{first_session,rapport_request}' is null"))
                .one(db)
                .await?
                .is_some()
        {
            return Ok(None);
        }
        new(Form::A)
    };
    Ok(Some(json!({"first_session":progress})))
}

/// Only the grade, form and provisional levels go to the learner profile.
pub(crate) async fn levels(db: &impl ConnectionTrait, child_id: Uuid) -> ApiResult<Option<Value>> {
    // A finished exam is the later and the longer measurement.
    if let Some(bands) = sheets::bands(db, child_id).await? {
        return Ok(Some(bands));
    }
    // Opening a follow-up, or declining it, cannot erase the first
    // measurement. Preserve the baseline when there is a second reading.
    let scored = meetings(child_id)
        .filter(Expr::cust("engine_start #> '{first_session,assessment,levels}' <> '{}'::jsonb"));
    let Some(row) = scored.clone().one(db).await? else { return Ok(None) };
    let p = restore(row.engine_start)?;
    let mut result = json!({"grade":p.grade,"form":p.assessment.form,"levels":p.assessment.levels});
    if p.assessment.form == Form::B
        && let Some(row) = scored
            .filter(Expr::cust("engine_start #>> '{first_session,assessment,form}' = 'A'"))
            .one(db)
            .await?
    {
        result["baseline"] = json!(restore(row.engine_start)?.assessment.levels);
    }
    Ok(Some(result))
}

async fn snapshot(db: &impl ConnectionTrait, id: Uuid) -> ApiResult<Dialogue> {
    let Some(row) = input::Entity::find_by_id((id, 0)).one(db).await? else { return Ok(Dialogue::default()) };
    serde_json::from_value(row.input).map_err(|_| ApiError::Conflict("unknown interview state"))
}

pub(crate) async fn care(db: &impl ConnectionTrait, id: Uuid) -> ApiResult<bool> {
    Ok(session_flag::Entity::find()
        .filter(session_flag::Column::SessionId.eq(id))
        .filter(session_flag::Column::Action.is_in(["support", "adult_help"]))
        .one(db)
        .await?
        .is_some())
}

/// What Jev read of an answer, outside the transaction.
enum Reading {
    /// The one value it chose, or the pet's name, when rules read none.
    Chosen(String),
    /// Of the values an answer that denies something or speaks of someone
    /// else names, those that are the student's own, for the question (its id).
    Own(String, Vec<String>),
}

/// A model may only choose from the offered values when rules could not, or
/// tell which of those an answer names are the student's own. Wait for it
/// outside the transaction. A concurrent change invalidates the reading
/// instead of applying one answer to the next question.
async fn classify(state: &AppState, id: Uuid, raw: &str) -> ApiResult<Option<(u32, Reading)>> {
    if !state.intents.on() {
        return Ok(None);
    }
    let program = program(state)?;
    // What the answer tells, without what it asks back ("¿por qué?"): an
    // answer that also asks is still read for what it tells.
    let told = dialogue::statement(raw);
    let text = normalizar(&told);
    let common = &program.common;
    if !matches!(common.intent(&text), None | Some("por_que" | "ya_dicho" | "no_sabe" | "cuanto_falta"))
        || common.recognizes(&text, "pregunta")
        || common.pregunta_al_tutor.iter().any(|r| super::dialogue::matches_phrase(&text, &r.palabras))
    {
        return Ok(None);
    }
    let dialogue = snapshot(&state.db, id).await?;
    if dialogue.paused || dialogue.closed || dialogue.following_up || dialogue.silences > 0 {
        return Ok(None);
    }
    let Some(active) = dialogue.active.as_deref() else { return Ok(None) };
    let Some(node) = program.rapport.node(active).or_else(|| program.t1.node(active)) else {
        return Ok(None);
    };
    let Some(slot) = program.slot(&node.llena) else { return Ok(None) };
    if node.opciones.values().flatten().any(|b| b.texto == raw.trim()) || care(&state.db, id).await? {
        return Ok(None);
    }
    let asked = for_age(&node.pregunta, "9_12").and_then(|lines| lines.first()).map_or("", String::as_str);
    // "fútbol no, prefiero series", "Alianza, aunque mi hermano es de la
    // U": which of the values named are the student's own.
    if slot.tipo != Kind::Nombre
        && !slot.permission()
        && !slot.names_by_negation(&told, common)
        && common.nuanced(&text)
        && !dialogue::sensitive(&told, common)
        && let Some(own) = dialogue::own_by_jev(&state.intents, slot, asked, &told, common).await
    {
        return Ok(Some((dialogue.revision, Reading::Own(node.id.clone(), own))));
    }
    if !slot.read(node, "6_17", &told, common).is_empty() {
        return Ok(None);
    }
    if slot.tipo == Kind::Nombre {
        // Jev points at the words of the answer that are the pet's name; an
        // empty reading is its "no name", which no rule reads again.
        let heard = dialogue::name_by_jev(&state.intents, asked, raw).await;
        return Ok(heard.map(|name| (dialogue.revision, Reading::Chosen(name.unwrap_or_default()))));
    }
    Ok(slot.classify(&state.intents, &told, common).await.map(|v| (dialogue.revision, Reading::Chosen(v))))
}

/// A pet named on the way in an answer to another question of the rapport,
/// where the program's words find no name ("le doy de comer a Nemo, mi pez"):
/// Jev points at it among the answer's own words, with the revision it was
/// read at. Asked only of an answer that tells of a pet, while its name is
/// unknown; the name is read like any other before anything says it
/// (`check_pet_name`).
async fn pet_on_the_way(state: &AppState, id: Uuid, raw: &str) -> ApiResult<Option<(u32, String)>> {
    if !state.intents.on() {
        return Ok(None);
    }
    let program = program(state)?;
    let common = &program.common;
    let pets = program.pet_words();
    let Some((told, candidates)) = dialogue::pet_on_the_way(raw, &pets, common) else { return Ok(None) };
    let dialogue = snapshot(&state.db, id).await?;
    if dialogue.paused || dialogue.closed || !dialogue.pet_unknown() {
        return Ok(None);
    }
    // In the rapport only, and not at the question about the name itself,
    // which has its own reading (`classify`).
    let Some(node) = dialogue.active.as_deref().and_then(|active| program.rapport.node(active)) else {
        return Ok(None);
    };
    if program.slot(&node.llena).is_none_or(|slot| slot.tipo == Kind::Nombre) || care(&state.db, id).await? {
        return Ok(None);
    }
    let asked = for_age(&node.pregunta, "9_12").and_then(|lines| lines.first()).map_or("", String::as_str);
    let name = dialogue::pet_by_jev(&state.intents, asked, &told, &candidates, &pets, common).await;
    Ok(name.map(|name| (dialogue.revision, name)))
}

/// Whether an answer asks to leave the meeting now while it says more than
/// that ("…, ¿falta mucho? quiero salir ya"): the student is offered the
/// choice. Jev reads the whole answer with the question it answers, so a word
/// of `parar` that tells what the student does ("salir con mis amigas") offers
/// nothing. Without Jev's reading, and for an answer no model may read, a
/// phrase of two words or more does (`Common::says_leave`). An answer that as
/// a whole asks to stop closes on its own (`Runner::stops`), and impatience
/// to start the challenges starts them.
async fn leaving(state: &AppState, id: Uuid, raw: &str) -> ApiResult<bool> {
    let program = program(state)?;
    let common = &program.common;
    // Read without its clauses with a disclosure, which no model may read: a
    // number in a long story ("puse 15 en vez de 25") does not keep Jev from
    // telling "quiero terminar y ver qué sigue" from a goodbye.
    let (screened, _) = dialogue::screened(raw, None, common);
    let raw = if common.may_leave(&normalizar(&screened)) { screened.as_str() } else { raw };
    let text = normalizar(raw);
    // Impatience ("…o me voy a otra cosa") asks for the challenges.
    if !common.may_leave(&text) || matches!(common.intent(&text), Some("parar" | "empezar_ya")) {
        return Ok(false);
    }
    let dialogue = snapshot(&state.db, id).await?;
    if dialogue.closed {
        return Ok(false);
    }
    let asked = dialogue
        .active
        .as_deref()
        .and_then(|active| program.rapport.node(active).or_else(|| program.t1.node(active)))
        .and_then(|node| for_age(&node.pregunta, "9_12"))
        .and_then(|lines| lines.first())
        .map_or("", String::as_str);
    let read = if state.intents.on() && !dialogue::sensitive(raw, common) {
        dialogue::leaves_by_jev(&state.intents, asked, raw).await
    } else {
        None
    };
    Ok(read.unwrap_or_else(|| common.says_leave(&text)))
}

async fn update(
    state: &AppState,
    session: &Session,
    said: Option<&str>,
    cared: bool,
    worker: Worker,
) -> ApiResult<Turn> {
    let program = program(state)?;
    // The readings may wait for Jev: at once, not one after the other.
    let (reading, leaves, pet) = match said {
        Some(raw) if !cared => tokio::try_join!(
            classify(state, session.id, raw),
            leaving(state, session.id, raw),
            pet_on_the_way(state, session.id, raw)
        )?,
        _ => (None, false, None),
    };
    let db = state.db.begin().await?;
    let row = session::Entity::find_by_id(session.id)
        .lock_exclusive()
        .one(&db)
        .await?
        .ok_or(ApiError::NotFound("session"))?;
    if row.status != "active" {
        return Err(ApiError::Conflict("the session is not active"));
    }
    let child_id = row.child_id.ok_or(ApiError::NotFound("child"))?;
    let (name, family_care) = child::Entity::find_by_id(child_id)
        .select_only()
        .columns([child::Column::Nickname, child::Column::FamilyCare])
        .into_tuple::<(String, Option<String>)>()
        .one(&db)
        .await?
        .ok_or(ApiError::NotFound("child"))?;
    let progress = restore(row.engine_start)?;
    let now = when::now();
    let elapsed = (now - row.started_at.unwrap_or(now)).whole_seconds().max(0) as u32;
    let mut dialogue = snapshot(&db, session.id).await?;
    // The answers a room may take up, and keep for a later one, follow the
    // family's consent to memory and the student's "olvidar".
    let keep = row.use_memory && !progress.forget;
    let took_up = dialogue.revision == 0 && progress.resumed.is_some();
    if took_up {
        dialogue.take_up(&progress.interview, keep);
    }
    let ended_before = matches!(progress.phase, Phase::Finished | Phase::Declined);
    let heard = dialogue.pet_name.clone();
    let family_care = family_care.as_deref();
    let mut runner = Runner { program, progress, dialogue, name: &name, family_care, now, elapsed };
    // A revocation clears use_memory for every existing room, including
    // one that is currently asking the student for assent.
    if !row.use_memory || runner.progress.forget {
        runner.without_memory();
    }
    let stopped = cared || said.is_some_and(|raw| runner.stops(raw)) || care(&db, session.id).await?;
    let out = if stopped {
        runner.answer("", None, true, false, false)
    } else if runner.dialogue.revision == 0 {
        // Speech before the first opening answers no question.
        runner.opening()
    } else if let Some(text) = said {
        let interpretation = match reading {
            Some((revision, _)) if revision != runner.dialogue.revision => {
                return Err(ApiError::Conflict("the interview question changed"));
            }
            Some((_, Reading::Own(question, own))) => {
                runner.dialogue.own = Some((question, own));
                None
            }
            Some((_, Reading::Chosen(value))) => Some(value),
            None => None,
        };
        if !text.trim().is_empty() && !runner.dialogue.closed {
            super::super::count_child_turn(&db, session.id, text, None).await?;
        }
        runner.dialogue.bridge = worker.bridge;
        runner.dialogue.unheard = worker.unheard;
        runner.dialogue.early = worker.early;
        // A name read for another question's answer is no name of this one's.
        runner.dialogue.pet_heard =
            pet.filter(|(revision, _)| *revision == runner.dialogue.revision).map(|(_, name)| name);
        runner.answer(text, interpretation, false, worker.followup, leaves)
    } else {
        runner.opening()
    };
    // A pet's name heard in this turn is read like a child's name before
    // anything says it, after this turn is answered (`check_pet_name`).
    // Without the readers nothing reads it, and nothing ever says it.
    let named = runner.dialogue.pet_name.clone().filter(|name| heard.as_ref() != Some(name));
    if named.is_some() && state.names.is_none() {
        runner.dialogue.name_checked = Some("unavailable".into());
        runner.dialogue.pet_name = None;
    }
    runner.dialogue.revision = runner.dialogue.revision.saturating_add(1);
    if runner.progress.forget && row.keep_transcript {
        keep_no_words(&db, session.id).await?;
    }
    let ended = matches!(runner.progress.phase, Phase::Finished | Phase::Declined);
    runner.progress.interview = if ended || runner.progress.rapport_request.is_some() {
        Carried::default()
    } else {
        runner.dialogue.carried(program, keep && !runner.progress.forget)
    };
    session::Entity::update_many()
        .filter(session::Column::Id.eq(session.id))
        .col_expr(session::Column::EngineStart, Expr::value(json!({"first_session":runner.progress})))
        .exec(&db)
        .await?;
    input::Entity::insert(input::ActiveModel {
        session_id: Set(session.id),
        seq: Set(0),
        at_ms: Set(i64::from(elapsed) * 1000),
        at: Set(now),
        input: Set(json!(runner.dialogue)),
        queued: Set(None),
    })
    .on_conflict(
        OnConflict::columns([input::Column::SessionId, input::Column::Seq])
            .update_columns([input::Column::Input, input::Column::At, input::Column::AtMs])
            .to_owned(),
    )
    .exec_without_returning(&db)
    .await?;
    db.commit().await?;
    // Only the room that took the answers up last holds them, and no room
    // once the meeting has ended. After the turn, so consent never waits on it.
    let ends = ended && !ended_before && runner.progress.rapport_request.is_none();
    if took_up || ends {
        let mut rows = Condition::all().add(session::Column::ChildId.eq(child_id));
        if !ends {
            rows = rows.add(session::Column::Id.ne(session.id));
        }
        if let Err(error) = drop_kept(&state.db, rows).await {
            tracing::warn!(%error, "an earlier room of a first meeting still holds its answers");
        }
    }
    if let Some(name) = named {
        check_pet_name(state, session.id, name);
    }
    Ok(out)
}

/// A student who asks to keep nothing: what this room wrote down goes, and what
/// is still on its way is not stored (`sessions::agent_turns`).
async fn keep_no_words(db: &impl ConnectionTrait, id: Uuid) -> Result<(), DbErr> {
    session::Entity::update_many()
        .filter(session::Column::Id.eq(id))
        .col_expr(session::Column::KeepTranscript, Expr::value(false))
        .exec(db)
        .await?;
    session_turn::Entity::delete_many().filter(session_turn::Column::SessionId.eq(id)).exec(db).await?;
    Ok(())
}

/// Reads the pet's name with the platform's readers of a child's name
/// (`names`), off the turn: the tutor does not wait for them. The verdict is
/// written into the interview's snapshot under the session lock, so it never
/// races a turn, and only while the snapshot still holds that name. Neither
/// the name nor the verdict is logged.
fn check_pet_name(state: &AppState, session_id: Uuid, name: String) {
    let Some(names) = state.names.clone() else { return };
    let db = state.db.clone();
    tokio::spawn(async move {
        let verdict = match names.read(&name).await {
            Ok(crate::names::Verdict::Fine) => "fine",
            Ok(crate::names::Verdict::Unsafe) => "refused",
            Err(crate::names::Unavailable) => "unavailable",
        };
        if let Err(error) = keep_name_check(&db, session_id, &name, verdict).await {
            tracing::warn!(%error, "the check of a pet's name could not be kept");
        }
    });
}

async fn keep_name_check(db: &DatabaseConnection, id: Uuid, name: &str, verdict: &str) -> Result<(), DbErr> {
    let txn = db.begin().await?;
    session::Entity::find_by_id(id).lock_exclusive().one(&txn).await?;
    let checked = txn
        .execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            // A name not found fine is dropped with its verdict: nothing keeps it.
            "update session_engine_inputs set input = case when $3 = 'fine' \
               then jsonb_set(input, '{name_checked}', to_jsonb($3::text)) \
               else jsonb_set(input - 'pet_name', '{name_checked}', to_jsonb($3::text)) end \
             where session_id = $1 and seq = 0 and input ->> 'pet_name' = $2",
            [id.into(), name.into(), verdict.into()],
        ))
        .await?
        .rows_affected();
    // A name found fine after the room's last turn still reaches a later
    // room, where the last turn kept the answers and the name's slot.
    if checked > 0 && verdict == "fine" {
        txn.execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "update sessions set engine_start = \
               jsonb_set(engine_start, '{first_session,interview,kept,pet_name}', to_jsonb($2::text)) \
             where id = $1 and use_memory \
               and engine_start #> '{first_session,interview,kept,slots,mascota_nombre}' = jsonb_build_array($3::text)",
            [id.into(), name.into(), super::content::SAID.into()],
        ))
        .await?;
    }
    txn.commit().await
}

pub(crate) async fn open(state: &AppState, session: &Session) -> ApiResult<Value> {
    Ok(update(state, session, None, false, Worker::default()).await?.script())
}

/// What the voice worker says of a turn beside the student's words.
#[derive(Clone, Copy, Default)]
pub(crate) struct Worker {
    /// It can say the model's question about a story.
    pub followup: bool,
    /// It can say the model's sentence in place of an acknowledgement.
    pub bridge: bool,
    /// It left the question for the student: the pass is not theirs.
    pub unheard: bool,
    /// The student spoke before the pending question began to be heard.
    pub early: bool,
}

pub(crate) async fn said(
    state: &AppState,
    session: &Session,
    raw: &str,
    cared: bool,
    worker: Worker,
) -> ApiResult<Value> {
    Ok(update(state, session, Some(raw), cared, worker).await?.reply())
}

pub(crate) async fn step(state: &AppState, session: &Session) -> ApiResult<Value> {
    let db = state.db.begin().await?;
    let row = session::Entity::find_by_id(session.id)
        .lock_shared()
        .one(&db)
        .await?
        .ok_or(ApiError::NotFound("session"))?;
    if row.status == "ended" {
        return Err(ApiError::Conflict("the session has ended"));
    }
    let now = when::now();
    let mut runner = Runner {
        program: program(state)?,
        progress: restore(row.engine_start)?,
        dialogue: snapshot(&db, session.id).await?,
        name: "",
        family_care: None,
        now,
        elapsed: (now - row.started_at.unwrap_or(now)).whole_seconds().max(0) as u32,
    };
    if !row.use_memory || runner.progress.forget {
        runner.without_memory();
    }
    let step = runner.step();
    db.commit().await?;
    Ok(step)
}

pub(crate) async fn conclude(
    state: &AppState,
    session: &Session,
    child_id: Uuid,
) -> ApiResult<Option<String>> {
    let Some(row) = session::Entity::find_by_id(session.id).one(&state.db).await? else {
        return Ok(None);
    };
    if row.started_at.is_none() {
        return Ok(None);
    }
    let progress = restore(row.engine_start)?;
    let now = when::now();
    let evidence = &progress.assessment;
    let attempts: Vec<_> = evidence.evidence.iter().skip(evidence.carried).map(|o| o.attempt()).collect();
    learning::record(&state.db, child_id, Some(session.id), "engine", &attempts, now).await?;
    let program = program(state)?;
    let child = crate::families::find_child(&state.db, child_id).await?;
    let cared = care(&state.db, session.id).await?;
    if !row.use_memory || progress.forget || cared {
        drop_kept(&state.db, session::Column::Id.eq(session.id)).await?;
    }
    if row.use_memory && !progress.forget && !cared {
        let dialogue = snapshot(&state.db, session.id).await?;
        let context = super::Context { band: &progress.band, period: &progress.period, minutes: 0 };
        let memories = dialogue.memories(program, &context);
        // remember rechecks current and session consent under the child
        // lock after embedding, and deduplicates a retried review.
        memory::remember_session(state, session, child_id, &memories)
            .await
            .map_err(|_| ApiError::Internal("first session memories could not be stored".into()))?;
    }
    let language = crate::families::language(&state.db, child.family_id).await?;
    input::Entity::delete_many().filter(input::Column::SessionId.eq(session.id)).exec(&state.db).await?;
    // One summary per meeting: the room that ends it tells the family about
    // all of it. A room cut before the end leaves the meeting in progress.
    let ended = matches!(progress.phase, Phase::Finished | Phase::Declined);
    Ok((ended && progress.rapport_request.is_none()).then(|| progress.report(program, &language)))
}
