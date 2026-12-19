//! The session row keeps the same program for the room's lifetime and
//! only the assessment progress that may outlive it. The latest interpreted
//! interview replaces a single temporary input, removed on review even if
//! transcripts are kept. No raw utterance is needed to replay a question.

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseConnection, DbBackend, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect, Statement, TransactionTrait,
};
use serde_json::{Value, json};
use time::Duration;
use uuid::Uuid;

use super::content::{Kind, for_age};
use super::{Dialogue, Form, Phase, Program, Progress, Runner, Turn, dialogue, normalizar};
use crate::auth::Session;
use crate::entity::{child, session, session_engine_input as input, session_flag};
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

/// Called under the child lock, before the session is inserted. Only the
/// first meeting takes precedence over an objective. A later measurement
/// waits until a session with nothing else requested.
pub(crate) async fn pick(
    state: &AppState,
    db: &impl ConnectionTrait,
    child: &Child,
    has_objective: bool,
) -> ApiResult<Option<Value>> {
    let Some(grade) = child.grade.as_deref().filter(|g| learning::is_grade(g)) else { return Ok(None) };
    let program = program(state)?;
    let now = when::now();
    let local = now + Duration::minutes(i64::from(state.config.timezone_offset_minutes));
    let day = u16::from(u8::from(local.month())) * 100 + u16::from(local.day());
    let new = |form| Progress::new(program, grade, child.age(now), day, form);
    let requested = crate::entity::child::Entity::find_by_id(child.id)
        .select_only()
        .column(crate::entity::child::Column::RapportRequest)
        .into_tuple::<Option<Uuid>>()
        .one(db)
        .await?
        .flatten();
    if let Some(requested) = requested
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
    let full_meetings =
        meetings(child.id).filter(Expr::cust("engine_start #>> '{first_session,rapport_request}' is null"));
    let progress = if let Some(row) = full_meetings.one(db).await? {
        let mut progress = restore(row.engine_start)?;
        if row.ended_at.is_none() || progress.phase == Phase::Declined || has_objective {
            return Ok(None);
        }
        if progress.phase == Phase::Finished {
            if progress.assessment.form != Form::A
                || row.ended_at.is_none_or(|at| now - at < Duration::days(30))
            {
                return Ok(None);
            }
            let mut again = new(Form::B);
            // Repeat on the same scale even across a school year boundary.
            again.grade = progress.grade;
            again.assessment.follow_baseline(progress.assessment);
            again
        } else {
            // A new room can continue completed phases and already graded
            // items, never names or personal answers from the previous room.
            progress.assessment.carried = progress.assessment.evidence.len();
            if progress.phase == Phase::T2 {
                // Another room must ask again before revealing the next item.
                progress.phase = Phase::Ready;
            }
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

/// A model may only choose from the offered values when rules could not.
/// Wait for it outside the transaction. A concurrent change invalidates the
/// reading instead of applying one answer to the next question.
async fn classify(state: &AppState, id: Uuid, raw: &str) -> ApiResult<Option<(u32, String)>> {
    if !state.intents.on() {
        return Ok(None);
    }
    let program = program(state)?;
    let text = normalizar(raw);
    let common = &program.common;
    if common.intent(&text).is_some()
        || common.recognizes(&text, "pregunta")
        || common.pregunta_al_tutor.iter().any(|r| super::dialogue::matches_phrase(&text, &r.palabras))
    {
        return Ok(None);
    }
    let dialogue = snapshot(&state.db, id).await?;
    if dialogue.paused || dialogue.closed || dialogue.silences > 0 {
        return Ok(None);
    }
    let Some(active) = dialogue.active.as_deref() else { return Ok(None) };
    let Some(node) = program.rapport.node(active).or_else(|| program.t1.node(active)) else {
        return Ok(None);
    };
    let Some(slot) = program.slot(&node.llena) else { return Ok(None) };
    if node.opciones.values().flatten().any(|b| b.texto == raw.trim())
        || !slot.read(node, "6_17", raw, common).is_empty()
        || care(&state.db, id).await?
    {
        return Ok(None);
    }
    if slot.tipo == Kind::Nombre {
        // Jev points at the words of the answer that are the pet's name; an
        // empty reading is its "no name", which no rule reads again.
        let asked =
            for_age(&node.pregunta, "9_12").and_then(|lines| lines.first()).map_or("", String::as_str);
        let heard = dialogue::name_by_jev(&state.intents, asked, raw).await;
        return Ok(heard.map(|name| (dialogue.revision, name.unwrap_or_default())));
    }
    Ok(slot.classify(&state.intents, raw, common).await.map(|v| (dialogue.revision, v)))
}

async fn update(state: &AppState, session: &Session, said: Option<&str>, cared: bool) -> ApiResult<Turn> {
    let program = program(state)?;
    let interpretation = match said {
        Some(raw) if !cared => classify(state, session.id, raw).await?,
        _ => None,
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
    let name = child::Entity::find_by_id(child_id)
        .select_only()
        .column(child::Column::Nickname)
        .into_tuple::<String>()
        .one(&db)
        .await?
        .ok_or(ApiError::NotFound("child"))?;
    let progress = restore(row.engine_start)?;
    let now = when::now();
    let elapsed = (now - row.started_at.unwrap_or(now)).whole_seconds().max(0) as u32;
    let dialogue = snapshot(&db, session.id).await?;
    let heard = dialogue.pet_name.clone();
    let mut runner = Runner { program, progress, dialogue, name: &name, now, elapsed };
    // A revocation clears use_memory for every existing room, including
    // one that is currently asking the student for assent.
    if !row.use_memory || runner.progress.forget {
        runner.without_memory();
    }
    let stopped = cared
        || said.is_some_and(|raw| program.common.intent(&normalizar(raw)) == Some("parar"))
        || care(&db, session.id).await?;
    let out = if stopped {
        runner.answer("", None, true)
    } else if runner.dialogue.revision == 0 {
        // Speech before the first opening answers no question.
        runner.opening()
    } else if let Some(text) = said {
        if interpretation.as_ref().is_some_and(|(rev, _)| *rev != runner.dialogue.revision) {
            return Err(ApiError::Conflict("the interview question changed"));
        }
        if !text.trim().is_empty() && !runner.dialogue.closed {
            super::super::count_child_turn(&db, session.id, text, None).await?;
        }
        runner.answer(text, interpretation.map(|(_, id)| id), false)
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
    if let Some(name) = named {
        check_pet_name(state, session.id, name);
    }
    Ok(out)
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
    txn.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        // A name not found fine is dropped with its verdict: nothing keeps it.
        "update session_engine_inputs set input = case when $3 = 'fine' \
           then jsonb_set(input, '{name_checked}', to_jsonb($3::text)) \
           else jsonb_set(input - 'pet_name', '{name_checked}', to_jsonb($3::text)) end \
         where session_id = $1 and seq = 0 and input ->> 'pet_name' = $2",
        [id.into(), name.into(), verdict.into()],
    ))
    .await?;
    txn.commit().await
}

pub(crate) async fn open(state: &AppState, session: &Session) -> ApiResult<Value> {
    Ok(update(state, session, None, false).await?.script())
}

pub(crate) async fn said(state: &AppState, session: &Session, raw: &str, cared: bool) -> ApiResult<Value> {
    Ok(update(state, session, Some(raw), cared).await?.reply())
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
    if row.use_memory && !progress.forget && !care(&state.db, session.id).await? {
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
    Ok(progress.rapport_request.is_none().then(|| progress.report(program, &language)))
}
