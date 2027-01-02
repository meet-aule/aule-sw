//! Tutoring sessions: who may start one, the room token, what the agent
//! reports while it runs, and what happens to it afterwards.
//!
//! A session exists from the moment its token is issued. Everything the agent
//! later says about it is checked against the token of that one session.

use std::collections::BTreeMap;

use axum::Json;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use rand::Rng;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseConnection, DbBackend, DbErr, EntityTrait, PaginatorTrait,
    QueryFilter, QueryOrder, QuerySelect, Statement, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::auth::{Agent, Caller, Input, Operator, Session, token_hash};
use crate::entity::{
    attempt, child, memory as memory_row, session as session_row, session_brief, session_exercise,
    session_flag, session_guidance, session_review, session_turn,
};
use crate::error::{ApiError, ApiResult};
use crate::families::{Child, child_for, current_consent, find_child};
use crate::livekit::{NewRoom, RoomToken, room_token};
use crate::plans::Admission;
use crate::state::AppState;
use crate::supervisor::{self, Brief, ChildContext, Opening, PlanInputs, StoredBrief, Turn};
use crate::{ahead, engine, events, jobs, learning, llm, memory, practice, primary_pace, trying};

pub const AUDIENCES: [&str; 2] = ["child", "operator"];

pub(crate) async fn owned_session(
    state: &AppState,
    caller: &Caller,
    id: Uuid,
) -> ApiResult<session_row::Model> {
    let session =
        session_row::Entity::find_by_id(id).one(&state.db).await?.ok_or(ApiError::NotFound("session"))?;
    if *caller != Caller::Operator {
        let child_id = session.child_id.ok_or(ApiError::NotFound("session"))?;
        child_for(&state.db, caller, child_id).await.map_err(|error| match error {
            ApiError::Forbidden(_) | ApiError::NotFound(_) => ApiError::NotFound("session"),
            other => other,
        })?;
    }
    Ok(session)
}

fn seconds_left(state: &AppState, session: &session_row::Model) -> i64 {
    let limit = session.limit_minutes.map(i64::from).unwrap_or(i64::from(state.config.session_minutes));
    (session.created_at + time::Duration::minutes(limit) - crate::when::now()).whole_seconds().max(0)
}

/// Lifecycle only: no token, profile, transcript, model prompt or expected answer.
pub async fn status(
    caller: Caller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    let session = owned_session(&state, &caller, id).await?;
    let consent = match session.child_id {
        Some(child_id) => current_consent(&state.db, child_id).await?["voice"],
        None => caller == Caller::Operator,
    };
    let remaining = seconds_left(&state, &session);
    Ok(Json(json!({
        "status": session.status,
        "end_reason": session.end_reason,
        "remaining_seconds": remaining,
        "can_resume": consent && session.status == "active" && remaining > 0,
        "language": session.language,
        "engine": session.engine,
    })))
}

/// Stopping is allowed even after consent was revoked. The first close wins.
pub async fn end_by_caller(
    caller: Caller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let session = owned_session(&state, &caller, id).await?;
    let reason = if seconds_left(&state, &session) == 0 { "budget_reached" } else { "parent_ended" };
    end_session(&state.db, id, reason).await?;
    engine::forget(&state, id);
    Ok(StatusCode::NO_CONTENT)
}
/// How long the agent waits for the supervisor's plan before starting with
/// the learner model's own.
// A plan written without a model is ready at once; one a model writes takes
// seconds, and the greeting does not need it. The tutor does not wait for
// that one: it arrives with the answer to its first report of turns.
const BRIEF_WAIT: std::time::Duration = std::time::Duration::from_millis(250);
const MAX_TURN_CHARS: usize = 4000;
const MAX_TURNS_PER_REQUEST: usize = 20;

#[derive(Deserialize)]
pub struct NewSession {
    #[serde(default)]
    child_id: Option<Uuid>,
    /// "child", or "operator" for an adult on the team trying the tutor.
    audience: String,
    #[serde(default)]
    language: Option<String>,
    /// A regional hint for speech recognition, independent of the teaching language.
    #[serde(default)]
    speech_locale: Option<String>,
    /// The face chosen for this room, even if saving it for next time is still in flight.
    #[serde(default)]
    tutor_mascot: Option<String>,
    /// What the family says this session is for.
    #[serde(default)]
    objective: Option<ObjectiveInput>,
    /// Asks for the session engine to run the session. It does when it can;
    /// see `engine::goal`.
    #[serde(default)]
    engine: bool,
    #[serde(default)]
    progressive_board: bool,
    /// Where the engine starts, in place of what the child's sessions have
    /// left. An operator's session only: a test that begins at the same place
    /// every time.
    #[serde(default)]
    engine_start: Option<engine::StartAt>,
    /// One of `EXPERIMENTS`, in place of a lesson. The team's own accounts only.
    #[serde(default)]
    experiment: Option<String>,
    /// A question of the child's finished exam to go over, in place of an
    /// objective (`engine::first::review_objective`).
    #[serde(default)]
    exam_question: Option<ExamQuestion>,
}

#[derive(Deserialize)]
pub struct ExamQuestion {
    exam: Uuid,
    question: usize,
}

/// The scripts the team tries before families have them; the agent holds each
/// one (`experiments.py`). Their sessions are kept with an objective of this
/// kind, which a request cannot ask for by itself.
pub const EXPERIMENTS: [&str; 3] = ["teach", "family", "call"];
const EXPERIMENT_KIND: &str = "experiment";

/// Whether a session's stored objective says it runs one of `EXPERIMENTS`.
pub fn is_experiment(objective: Option<&Value>) -> bool {
    objective.is_some_and(|objective| objective["kind"] == EXPERIMENT_KIND)
}

const TOKEN_GRACE_SECONDS: i64 = 5 * 60;

pub const OBJECTIVE_KINDS: [&str; 4] = ["homework", "exam_prep", "exam_review", "explore"];

#[derive(Deserialize)]
pub struct ObjectiveInput {
    kind: String,
    #[serde(default)]
    subject: Option<String>,
    #[serde(default)]
    topic: Option<String>,
    #[serde(default, with = "aule_core::fecha::iso::option")]
    due: Option<time::Date>,
}

impl ObjectiveInput {
    /// The objective as it is stored and handed to the planner.
    fn checked(self) -> ApiResult<Value> {
        if !OBJECTIVE_KINDS.contains(&self.kind.as_str()) {
            return Err(ApiError::bad_request(format!(
                "objective.kind must be one of: {}",
                OBJECTIVE_KINDS.join(", ")
            )));
        }
        let subject = self.subject.filter(|subject| !subject.trim().is_empty());
        if subject
            .as_deref()
            .is_some_and(|subject| subject != "other" && !crate::families::SUBJECTS.contains(&subject))
        {
            return Err(ApiError::bad_request("objective.subject must be a known subject or \"other\""));
        }
        // What the family typed goes to the planner's prompt cleaned (`typed::clean`).
        let topic = self.topic.map(|topic| crate::typed::clean(&topic)).filter(|topic| !topic.is_empty());
        if topic.as_deref().is_some_and(|topic| topic.chars().count() > 200) {
            return Err(ApiError::bad_request("objective.topic must have at most 200 characters"));
        }
        Ok(
            json!({ "kind": self.kind, "subject": subject, "topic": topic, "due": self.due.map(aule_core::fecha::texto) }),
        )
    }
}

fn speech_locale_for<'a>(locale: Option<&'a str>, language: &str) -> ApiResult<Option<&'a str>> {
    let Some(locale) = locale else { return Ok(None) };
    if let Some((base, region)) = locale.split_once('-')
        && base.len() == 2
        && base.bytes().all(|c| c.is_ascii_lowercase())
        && match region.len() {
            2 => region.bytes().all(|c| c.is_ascii_uppercase()),
            3 => region.bytes().all(|c| c.is_ascii_digit()),
            _ => false,
        }
    {
        return Ok((base == language).then_some(locale));
    }
    Err(ApiError::bad_request("speech_locale must match xx-XX or xx-999 using ASCII letters and digits"))
}

pub async fn create_session(
    caller: Caller,
    State(state): State<AppState>,
    Input(body): Input<NewSession>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    if !AUDIENCES.contains(&body.audience.as_str()) {
        return Err(ApiError::bad_request("audience must be child or operator"));
    }
    if body.language.as_deref().is_some_and(|language| !["es", "en"].contains(&language)) {
        return Err(ApiError::bad_request("language must be es or en"));
    }
    if body.tutor_mascot.as_deref().is_some_and(|id| !crate::families::TUTOR_MASCOTS.contains(&id)) {
        return Err(ApiError::bad_request("unknown tutor mascot"));
    }
    // Only the people running the server can open an operator's session.
    if caller != Caller::Operator && body.audience != "child" {
        return Err(ApiError::Forbidden("a guardian can only start a child's session"));
    }
    let child = match body.child_id {
        Some(child_id) => Some(child_for(&state.db, &caller, child_id).await?),
        None if body.audience == "child" => {
            return Err(ApiError::bad_request("a child's session needs child_id"));
        }
        None => None,
    };
    let mut objective = body.objective.map(ObjectiveInput::checked).transpose()?;
    if let Some(experiment) = &body.experiment {
        if !EXPERIMENTS.contains(&experiment.as_str()) {
            return Err(ApiError::bad_request(format!(
                "experiment must be one of: {}",
                EXPERIMENTS.join(", ")
            )));
        }
        if let Some(guardian) = caller.guardian_id()
            && !crate::plans::on_team(&state, guardian).await?
        {
            return Err(ApiError::Forbidden("experiments are for the team"));
        }
        if objective.is_some() || body.engine || body.engine_start.is_some() {
            return Err(ApiError::bad_request("an experiment has no objective and no engine"));
        }
        let language = body.language.as_deref().or(child.as_ref().map(|child| child.language.as_str()));
        if language.is_some_and(|language| language != "es") {
            return Err(ApiError::bad_request("experiments are in Spanish"));
        }
        objective = Some(json!({ "kind": EXPERIMENT_KIND, "experiment": experiment }));
    }
    if let Some(asked) = &body.exam_question {
        let child = child.as_ref().filter(|_| body.audience == "child");
        let child = child.ok_or_else(|| ApiError::bad_request("exam_question is for a child's session"))?;
        if objective.is_some() || body.engine {
            return Err(ApiError::bad_request("a question of the exam takes the place of an objective"));
        }
        let review = engine::first::review_objective(&state, child, asked.exam, asked.question).await?;
        objective = Some(review);
    }
    // A child's own sessions start where the last one left them.
    if body.engine_start.is_some() && body.audience != "operator" {
        return Err(ApiError::bad_request("engine_start is for an operator's session"));
    }
    let start_at = body.engine_start.map(|start| start.kept(state.bank.as_deref())).transpose()?;
    // A family's sessions are what its plan allows; the team's are not counted.
    let admission = match (&caller, &child) {
        (Caller::Guardian { .. }, Some(child)) => {
            crate::plans::admit(&state, child, crate::when::now()).await?
        }
        _ => Admission::Any,
    };
    let session = open_session(
        &state,
        child,
        &body.audience,
        body.language,
        body.speech_locale,
        body.tutor_mascot.as_deref(),
        // No device opens a session here: it is operated from the web (`surface`).
        None,
        objective,
        body.engine,
        start_at,
        body.progressive_board,
        // The operator's own sessions are never refused for a ceiling.
        caller != Caller::Operator,
        admission,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(session)))
}

/// Creates a session, opens its room and makes the token to join it. Every
/// way of starting one comes through here, so the consent rule is in one place.
#[allow(clippy::too_many_arguments)]
pub async fn open_session(
    state: &AppState,
    child: Option<Child>,
    audience: &str,
    language: Option<String>,
    speech_locale: Option<String>,
    tutor_mascot: Option<&str>,
    // The device that opens the session, which then is operated from it
    // (`surface`); none for every other route.
    device_id: Option<Uuid>,
    objective: Option<Value>,
    // Whether the session engine was asked for. It runs the session only for
    // a child and an objective its bank covers; otherwise nothing changes.
    engine: bool,
    // Where the engine starts, when it is not where the child's sessions left it.
    start_at: Option<engine::Kept>,
    progressive_board: bool,
    // Whether the session is held to one a child at a time
    // (`plans::one_at_a_time`) and to the service's ceilings (`plans::hold`):
    // a family's and a device's are, the operator's own is not.
    held: bool,
    // What the family may start now: whatever is asked for, or only the child's
    // first meeting.
    admission: Admission,
) -> ApiResult<Value> {
    // Going over the child's exam is part of their diagnosis, never a new one.
    let reviewing = engine::first::is_review(objective.as_ref());
    // The diagnosis asks for nothing and is in the child's own language.
    let (language, objective, diagnosis_only) = match admission {
        Admission::Any => (language, objective, None),
        Admission::Diagnosis(reason) => (None, objective.filter(|_| reviewing), Some(reason)),
    };
    let language =
        language.or(child.as_ref().map(|child| child.language.clone())).unwrap_or_else(|| "es".to_string());
    let speech_locale = speech_locale_for(speech_locale.as_deref(), &language)?;
    let livekit = state.config.livekit.as_ref().ok_or(ApiError::Unavailable("LiveKit is not configured"))?;
    let rooms = state.rooms.as_ref().ok_or(ApiError::Unavailable("LiveKit is not configured"))?;
    // A family's session never runs past its plan's minutes: under a cap, it
    // lasts at most what is left of the month (`plans::session_cap`), and a
    // family waiting for the beta has none. The operator's own are not held.
    let cap = match (&child, held) {
        (Some(child), true) => crate::plans::session_cap(state, child.family_id).await?,
        _ => None,
    };

    // A child's profile is only used with the guardian's consent, whoever is
    // at the microphone. Without consent for voice there is no session.
    let txn = state.db.begin().await?;
    let (keep_transcript, use_memory, kept_to_improve) = match &child {
        Some(child) => {
            child::Entity::find_by_id(child.id)
                .select_only()
                .column(child::Column::Id)
                .lock_exclusive()
                .into_tuple::<Uuid>()
                .one(&txn)
                .await?
                .ok_or(ApiError::NotFound("child"))?;
            let consent = current_consent(&txn, child.id).await?;
            if !consent["voice"] {
                return Err(ApiError::Forbidden("the guardian has not consented to voice sessions"));
            }
            // With the child's row locked: a child is in one session at a time.
            if held {
                crate::plans::one_at_a_time(&txn, &state.config, child.id).await?;
            }
            // Never an experiment: others of the family may speak in one.
            let improve = !is_experiment(objective.as_ref())
                && crate::improvement::kept(&txn, &state.config, child.family_id, child.id).await?;
            (consent["transcripts"] || improve, consent["memory"], improve)
        }
        None => (false, false, false),
    };
    let experiment = is_experiment(objective.as_ref());
    let student = child.as_ref().filter(|_| audience == "child");
    // An experiment takes the place of the lesson, the first meeting included.
    let scripted = student.filter(|_| !experiment);
    let meeting = match scripted {
        Some(child) if state.config.first_session && language == "es" && !reviewing => {
            engine::first::pick(state, &txn, child, objective.is_some(), diagnosis_only.is_some()).await?
        }
        _ => None,
    };
    let guided = meeting.is_some();
    // Asked again with the child's row locked: its first meeting may have
    // finished since `admit`, or still hold a room, and then this would be a lesson.
    if let Some(reason) = diagnosis_only.filter(|_| !guided) {
        let left = match child.as_ref().filter(|_| reviewing) {
            Some(child) => crate::plans::diagnosis_left(&txn, child.id, Some("examined")).await?,
            None => false,
        };
        if !left {
            return Err(ApiError::PlanLimit(reason));
        }
    }
    let full_course = engine
        && !guided
        && child.is_some()
        && engine::goal(state.bank.as_deref(), objective.as_ref(), &language).is_some();
    let practice = match scripted {
        Some(child) if !guided && state.config.skill_practice && language == "es" => {
            engine::lesson::pick(state, &txn, child, objective.as_ref(), full_course).await?
        }
        _ => None,
    };
    let runs_engine = guided || full_course || practice.is_some();
    // The minute of the day where the family lives, for the engine's night (PAU-07).
    let local = crate::when::now() + Duration::minutes(i64::from(state.config.timezone_offset_minutes));
    let minute = u16::from(local.hour()) * 60 + u16::from(local.minute());
    // Read the policy once: the dispatch, browser, engine, supervisor and reconnects
    // for this room must agree even if staff change the policy before the pupil joins.
    // A guardian asked for it: held, as the operator's own are not, and opened by no device.
    let by_guardian = held && device_id.is_none();
    let pace = SessionPace::for_student(&txn, student, &state.config, by_guardian).await?.within(cap);
    let primary_pace = pace.primary.then_some(pace);
    let spanish_voice = if language == "es" { Some(crate::tutor_voice::chosen(&txn).await?) } else { None };
    // The provider the team chose to hear this family, read once as well: the
    // session keeps it to its end, whatever is chosen meanwhile.
    let hearing = match &child {
        Some(child) => crate::hearing::chosen(&txn, child.family_id).await?,
        None => None,
    };
    let agent_name = match &child {
        Some(child) => crate::plans::agent_for(&txn, &state.config, child.family_id).await?,
        None => state.config.agent_name.as_str(),
    };
    let SessionPace { planned_minutes, limit_minutes, first_hour, .. } = pace;
    let engine_plan = primary_pace.map(|pace| pace.planned_minutes);
    let engine_start = match (&child, runs_engine) {
        _ if guided => meeting,
        _ if practice.is_some() => practice,
        (Some(child), true) => {
            let kept = match start_at {
                Some(kept) => kept,
                None => engine::kept_for(&txn, child.id).await?,
            };
            let methods = state.methods.hint_method_ids(child.school_methods.as_ref());
            Some(engine::start_from(kept, limit_minutes, engine_plan, minute, methods)?)
        }
        _ => None,
    };

    // Last before the row, so the lock it takes is held only while the row is written.
    if held {
        let family_id = child.as_ref().map(|child| child.family_id);
        crate::plans::hold(&txn, &state.config, family_id, limit_minutes, crate::when::now()).await?;
    }
    let session_id = Uuid::now_v7();
    let mut secret = [0u8; 32];
    rand::rng().fill_bytes(&mut secret);
    let agent_token = hex::encode(secret);
    let room = format!("session-{}", session_id.simple());
    session_row::Entity::insert(session_row::ActiveModel {
        id: Set(session_id),
        child_id: Set(child.as_ref().map(|child| child.id)),
        audience: Set(audience.to_string()),
        room: Set(room.clone()),
        language: Set(language.clone()),
        agent_token_hash: Set(token_hash(&agent_token)),
        keep_transcript: Set(keep_transcript),
        use_memory: Set(use_memory),
        kept_to_improve: Set(Some(kept_to_improve)),
        device_id: Set(device_id),
        objective: Set(objective.clone()),
        engine: Set(runs_engine),
        engine_start: Set(engine_start),
        planned_minutes: Set(Some(planned_minutes as i32)),
        limit_minutes: Set(Some(limit_minutes as i32)),
        first_hour: Set(Some(first_hour)),
        ..Default::default()
    })
    .exec_without_returning(&txn)
    .await?;
    txn.commit().await?;

    // The room is opened here, with the tutor asked for in it, so that the
    // agent's token and the family's note reach the agent's job and nobody
    // else. The person's own token is only a key to the room.
    let mut dispatch_metadata = json!({
        "audience": audience,
        "language": language,
        // Where the session is operated from, as the route that opened it set it.
        "surface": crate::surface::Surface::opened_by(device_id).as_str(),
        "session_id": session_id,
        "platform_token": agent_token,
        "progressive_board": progressive_board && !guided && !experiment,
        "primary_pace": primary_pace,
        // Every session's own length, primary or not: the agent ends it then.
        "limit_minutes": limit_minutes,
    });
    if guided {
        dispatch_metadata["first_session"] = json!(true);
    } else if let Some(objective) = objective.as_ref().filter(|_| experiment) {
        dispatch_metadata["experiment"] = objective["experiment"].clone();
    } else {
        let tutor = crate::families::tutor(child.as_ref());
        dispatch_metadata["tutor_name"] = tutor["name"].clone();
        dispatch_metadata["tutor_persona"] = tutor["persona"].clone();
        dispatch_metadata["tutor_persona_note"] = tutor["note"].clone();
    }
    if let Some(child) = &child {
        let told = crate::families::family_words(&state.db, child.id).await?;
        // What to be careful with holds from the first meeting on. The rest
        // waits: that meeting asks the student, and follows its script.
        for (field, words) in [
            ("family_care", told.care),
            ("family_about", told.about.filter(|_| !guided)),
            ("family_hopes", told.hopes.filter(|_| !guided)),
        ] {
            if let Some(words) = words {
                dispatch_metadata[field] = json!(words);
            }
        }
    }
    if let Some(mascot) = tutor_mascot.or_else(|| child.as_ref().map(|c| c.tutor_mascot.as_str())) {
        dispatch_metadata["tutor_mascot"] = json!(mascot);
    }
    if let Some(voice) = spanish_voice {
        dispatch_metadata["spanish_tutor_voice"] = json!(voice);
    }
    if let Some(locale) = speech_locale {
        dispatch_metadata["speech_locale"] = json!(locale);
    }
    // Left out when the team chose none: the agent then hears through its own setting.
    if let Some(hearing) = hearing {
        dispatch_metadata["hearing"] = json!(hearing);
    }
    let opened =
        rooms.open(&NewRoom { name: &room, agent_name, dispatch_metadata: &dispatch_metadata }).await;
    if let Err(error) = opened {
        tracing::warn!(%session_id, %error, "the session's room could not be opened");
        // Nobody can join it. Closed now, it never started and counts for nothing.
        end_session(&state.db, session_id, "error").await?;
        return Err(ApiError::Unavailable("the session's room could not be opened"));
    }

    // The plan is written while the person connects, so nobody waits for it.
    if let Some(child) = child.filter(|_| !guided && !experiment) {
        let state = state.clone();
        tokio::spawn(async move {
            if let Err(error) = prepare_brief(&state, session_id, &child, use_memory, planned_minutes).await {
                tracing::warn!(%session_id, %error, "no brief was prepared");
            }
        });
    }

    // The token outlives the ceiling, so it does not cut off the goodbye.
    let session_seconds = i64::from(limit_minutes) * 60;
    let ttl_seconds = session_seconds + TOKEN_GRACE_SECONDS;
    let token = room_token(
        livekit,
        &RoomToken {
            room: &room,
            identity: &format!("{audience}-{}", session_id.simple()),
            name: if audience == "child" { "Student" } else { "Operator" },
            ttl_seconds,
        },
        crate::when::now().unix_timestamp(),
    );
    Ok(json!({
        "session_id": session_id,
        "serverUrl": livekit.public_url,
        "token": token,
        "room": room,
        "agentName": agent_name,
        // What a clock on the page counts down: the session, not the token.
        "expiresInSeconds": session_seconds,
        "optionalSeconds": primary_pace.map_or(0, |pace| (pace.limit_minutes - pace.planned_minutes) * 60),
        "engine": runs_engine,
        // Whether it is a campaign family's first hour (`SessionPace::for_student`).
        "first_hour": first_hour,
    }))
}

#[derive(Clone, Copy, Serialize)]
struct SessionPace {
    #[serde(skip)]
    primary: bool,
    /// A campaign family's first session, as long as `AULE_FIRST_HOUR_MINUTES`.
    #[serde(skip)]
    first_hour: bool,
    planned_minutes: u32,
    limit_minutes: u32,
}

impl SessionPace {
    /// The pace of a session that may last at most `cap` minutes: the
    /// optional minutes go first, then the planned ones.
    fn within(self, cap: Option<u32>) -> Self {
        let (planned_minutes, limit_minutes) =
            crate::plans::within_cap(self.planned_minutes, self.limit_minutes, cap);
        Self { planned_minutes, limit_minutes, ..self }
    }

    async fn for_student(
        db: &impl ConnectionTrait,
        student: Option<&Child>,
        config: &crate::config::Config,
        // Whether a guardian asked for the session: no other may be a first hour.
        by_guardian: bool,
    ) -> ApiResult<Self> {
        let default = Self {
            primary: false,
            first_hour: false,
            planned_minutes: config.session_minutes,
            limit_minutes: config.session_minutes,
        };
        let Some(child) = student else { return Ok(default) };
        let primary = child.grade.as_deref().is_some_and(|g| g.starts_with('P') && learning::is_grade(g));
        let ceiling = config.primary_ceiling_minutes();
        if let Some(fixed) = crate::session_duration::saved(db, child.family_id).await? {
            let minutes = fixed.min(ceiling);
            return Ok(Self { primary, first_hour: false, planned_minutes: minutes, limit_minutes: minutes });
        }
        // A campaign family's first session lasts its first hour, planned and at
        // most, past the primary ceiling: the setting was checked at start
        // against the agent's own and the engine's. A pupil keeps the primary
        // mark, so the agent's primary pace has the hour whole, with no
        // optional minutes.
        if let Some(minutes) = config.first_hour_minutes
            && by_guardian
            && crate::plans::first_hour_left(db, child.family_id).await?
        {
            return Ok(Self { primary, first_hour: true, planned_minutes: minutes, limit_minutes: minutes });
        }
        if !primary {
            return Ok(default);
        }
        let settings = primary_pace::read(db, ceiling).await?;
        Ok(Self {
            primary,
            first_hour: false,
            planned_minutes: settings.planned_minutes,
            limit_minutes: settings.planned_minutes + settings.extra_minutes,
        })
    }
}

/// What a session's plan is made from, as read for one child.
struct Planning {
    child: ChildContext,
    candidates: Vec<learning::Candidate>,
    verified: BTreeMap<String, Uuid>,
    memories: Vec<memory::Memory>,
    last_next_step: Option<String>,
    objective: Option<Value>,
    minutes: u32,
    first_session: bool,
}

impl Planning {
    fn inputs(&self) -> PlanInputs<'_> {
        PlanInputs {
            child: &self.child,
            candidates: &self.candidates,
            memories: &self.memories,
            last_next_step: self.last_next_step.as_deref(),
            objective: self.objective.as_ref(),
            minutes: self.minutes,
            first_session: self.first_session,
        }
    }
}

/// The family's objective as the planner reads it (AUL-19): with a topic, it
/// also carries as `catalog` the ids of every skill of its subject, whatever
/// their grade. A family asks for what the school is teaching now, which need
/// not be what the catalog puts in the student's grade, and the learner model
/// offers nothing past that grade: so the planner is given the subject's whole
/// catalog to name the skill the topic is (`Brief::topic_skill_id`). Nothing
/// is added without a topic, or for a subject the catalog has no skills of;
/// with no subject stated, the whole catalog is. Only what the planner reads:
/// the session keeps the objective as the family gave it.
fn with_topic_catalog(objective: Option<Value>, catalog: &[learning::Skill]) -> Option<Value> {
    let mut objective = objective?;
    if objective["topic"].is_string() {
        let subject = objective["subject"].as_str().map(crate::families::catalog_subject);
        let ids: Vec<&str> = catalog
            .iter()
            .filter(|skill| subject.is_none_or(|subject| skill.subject == subject))
            .map(|skill| skill.id.as_str())
            .collect();
        if !ids.is_empty() {
            objective["catalog"] = json!(ids);
        }
    }
    Some(objective)
}

/// Reads what the plan of a session with this objective is made from.
async fn planning_for(
    state: &AppState,
    child: &Child,
    objective: Option<Value>,
    use_memory: bool,
    now: OffsetDateTime,
    minutes: u32,
) -> ApiResult<Planning> {
    let (trace, verified) = learning::trace_for_planning(&state.db, child.id, now).await?;
    let catalog = learning::catalog(&state.db).await?;
    // What the family asked for comes first; the learner model's own choices follow.
    let topic = objective.as_ref().and_then(|objective| objective["topic"].as_str()).unwrap_or_default();
    let mut candidates = learning::asked(&trace.skills, &catalog, child.grade.as_deref(), topic);
    // Unless the catalog cannot name the objective (Personal Social, say): then
    // the learner model's skills and the last session's next step belong to
    // another subject and would take the session away from it, as «leyes» in
    // Personal Social once became Pythagoras.
    let beyond_catalog = objective.as_ref().is_some_and(|objective| {
        learning::beyond_catalog(objective["subject"].as_str().unwrap_or_default(), &candidates, &catalog)
    });
    // With nothing asked for, the class goes on with the plan the family is
    // shown: its next topics take the place of the ones the learner model would
    // go on with or start. What is about to be forgotten is still refreshed.
    if objective.is_none() {
        let next = engine::first::next_topics(state, &state.db, child.id, &trace.skills, &catalog).await?;
        candidates = learning::of_plan(&trace.skills, &next);
    }
    let planned = objective.is_none() && !candidates.is_empty();
    if !beyond_catalog {
        for candidate in learning::candidates(&trace.skills, &catalog, child.grade.as_deref(), now) {
            if planned && candidate.reason != learning::Reason::ReviewDue {
                continue;
            }
            if candidates.iter().all(|asked| asked.skill_id != candidate.skill_id) {
                candidates.push(candidate);
            }
        }
    }
    let memories = if use_memory { memory::for_planning(&state.db, child.id).await? } else { Vec::new() };
    // The method the student's school teaches with, when their guardian chose one.
    let mut context = child.context(now);
    context.school_method =
        state.methods.school(child.school_methods.as_ref()).map(|school| school.method.into());
    let last_next_step: Option<String> = if beyond_catalog {
        None
    } else {
        // A past review can mention the same fact in its free-form next
        // step. Preserve the historical report, but do not feed it back
        // into a new lesson after a deletion or fall through to older advice.
        state
            .db
            .query_one_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "select case when coalesce(s.memory_revision, 0) = 0 then r.next_step end as next_step
             from session_reviews r join sessions s on s.id = r.session_id
             where r.child_id = $1 order by r.created_at desc, r.session_id desc limit 1",
                [child.id.into()],
            ))
            .await?
            .map(|row| row.try_get::<Option<String>>("", "next_step"))
            .transpose()?
            .flatten()
    };
    Ok(Planning {
        child: context,
        candidates,
        verified,
        memories,
        last_next_step,
        objective: with_topic_catalog(objective, &catalog),
        minutes,
        first_session: false,
    })
}

/// The plan for what was read: the supervisor's or, without a supervisor or
/// when it fails, the learner model's own first choices. Says whether the
/// supervisor wrote it. Its cost is counted with the session given.
async fn plan_from(state: &AppState, session_id: Uuid, planning: &Planning) -> (StoredBrief, bool) {
    let brief = if let Some(llm) = &state.llm {
        let inputs = planning.inputs();
        match llm::SESSION.scope(session_id, supervisor::plan(llm.as_ref(), &inputs)).await {
            Ok(brief) => Some(brief),
            Err(error) => {
                tracing::warn!(%session_id, %error, "planning fell back to the learner model");
                None
            }
        }
    } else {
        None
    };
    let written = brief.is_some();
    let brief = brief.unwrap_or_else(|| supervisor::fallback_brief(&planning.candidates));
    (StoredBrief::new(brief, &planning.candidates, &planning.verified), written)
}

/// How the tutor takes up the plan (`Opening`), from what the family said the
/// session is for. A04's topic is optional: «Aprender algo nuevo» with a
/// subject and no topic, like «No lo sé», leaves the plan's topics to be
/// offered rather than started, and homework or an exam with no topic leaves
/// the tutor to ask first what the student brought.
async fn opening_of(db: &DatabaseConnection, session_id: Uuid) -> Result<Opening, DbErr> {
    Ok(Opening::of(objective_of(db, session_id).await?.as_ref()))
}

/// Whether a session is the child's session zero (`supervisor::SESSION_ZERO`):
/// the first session of theirs, asked for nothing in particular, which the
/// tutor leads instead of offering activities. A session the family asked for
/// something (homework the first day, say) is that, and the engine's sessions
/// are its own.
async fn session_zero(db: &impl ConnectionTrait, session_id: Uuid) -> Result<bool, DbErr> {
    let Some(row) = session_row::Entity::find_by_id(session_id).one(db).await? else { return Ok(false) };
    let Some(child_id) = row.child_id else { return Ok(false) };
    if row.audience != "child" || row.objective.is_some() || row.engine {
        return Ok(false);
    }
    let before = session_row::Entity::find()
        .filter(session_row::Column::ChildId.eq(child_id))
        .filter(session_row::Column::Id.ne(session_id))
        .filter(session_row::Column::StartedAt.is_not_null())
        .count(db)
        .await?;
    Ok(before == 0)
}

/// What the family said the session is for, if it did.
async fn objective_of(db: &DatabaseConnection, session_id: Uuid) -> Result<Option<Value>, DbErr> {
    Ok(session_row::Entity::find_by_id(session_id)
        .select_only()
        .column(session_row::Column::Objective)
        .into_tuple::<Option<Value>>()
        .one(db)
        .await?
        .flatten())
}

/// Gives a session its plan: the one written ahead after the child's last
/// review, when it answers the question this session would ask; otherwise one
/// written now, which the tutor gets once it is done.
async fn prepare_brief(
    state: &AppState,
    session_id: Uuid,
    child: &Child,
    use_memory: bool,
    planned_minutes: u32,
) -> ApiResult<()> {
    let now = crate::when::now();
    let objective = objective_of(&state.db, session_id).await?;
    let mut planning = planning_for(state, child, objective, use_memory, now, planned_minutes).await?;
    planning.first_session = session_zero(&state.db, session_id).await?;
    let key = planning.inputs().key();
    let brief = match ahead::find(&state.db, child.id, &key, now).await? {
        Some(brief) => brief,
        None => plan_from(state, session_id, &planning).await.0,
    };
    // What the plan finds missing in the method of the student's school is
    // counted, for the team to know what to curate next (AUL-19): before the
    // plan is kept, so that a plan that can be read has been counted. A count
    // that fails costs the session nothing.
    if let Err(error) = learning::method_gaps::count(state, session_id, child, brief.brief()).await {
        tracing::warn!(%session_id, %error, "what the plan found missing in the methods was not counted");
    }
    // Preserve a teaching plan built solely from checked academic data.
    // A forgotten detail can appear anywhere in the supervisor's prose.
    let academic = use_memory.then(|| brief.brief().without_memory(&planning.candidates));
    let mut brief = serde_json::to_value(&brief).map_err(|error| ApiError::Internal(error.to_string()))?;
    let txn = state.db.begin().await?;
    if !memory::lock_child(&txn, child.id).await? {
        return Ok(());
    }
    if session_row::Entity::find_by_id(session_id)
        .filter(session_row::Column::LearningErased.eq(false))
        .one(&txn)
        .await?
        .is_none()
    {
        return Ok(());
    }
    if let Some(academic) = academic {
        // This task starts at session creation, before any erasures.
        if memory::same_revision(&txn, session_id, 0).await? {
            brief["without_memory"] = json!(academic);
        } else {
            brief = json!(StoredBrief::new(academic, &planning.candidates, &planning.verified));
        }
    }
    session_brief::Entity::insert(session_brief::ActiveModel {
        session_id: Set(session_id),
        brief: Set(brief),
        ..Default::default()
    })
    .on_conflict_do_nothing()
    .exec_without_returning(&txn)
    .await?;
    txn.commit().await?;
    Ok(())
}

/// The job after a review: writes the plan for the child's next session now,
/// while nobody waits for it, and keeps it (see `ahead`). It plans for what
/// the family asked this time, the likeliest thing to be asked again; a
/// session that asks for something else has its plan written at its start.
pub async fn plan_ahead(state: &AppState, session_id: Uuid) -> ApiResult<()> {
    // Only the supervisor's plans are kept: the learner model's own choices
    // take no time to make again.
    if state.llm.is_none() {
        return Ok(());
    }
    let Some(session) = session_row::Entity::find_by_id(session_id)
        .filter(session_row::Column::LearningErased.eq(false))
        .one(&state.db)
        .await?
    else {
        return Ok(());
    };
    let Some(child_id) = session.child_id else { return Ok(()) };
    let child = match find_child(&state.db, child_id).await {
        Ok(child) => child,
        // Erased since the review.
        Err(ApiError::NotFound(_)) => return Ok(()),
        Err(error) => return Err(error),
    };
    // Without consent for voice there is no next session to plan.
    let consent = current_consent(&state.db, child.id).await?;
    if !consent["voice"] {
        return Ok(());
    }
    let use_memory = consent["memory"];
    let now = crate::when::now();
    // Planned as the family would start it, on the web: its first hour while it has one.
    let minutes =
        SessionPace::for_student(&state.db, Some(&child), &state.config, true).await?.planned_minutes;
    // A question of the exam is gone over once: the next session is not for it.
    let objective = session.objective.filter(|objective| !engine::first::is_review(Some(objective)));
    let planning = planning_for(state, &child, objective, use_memory, now, minutes).await?;
    let key = planning.inputs().key();
    let (brief, written) = plan_from(state, session_id, &planning).await;
    if written {
        ahead::keep(
            &state.db,
            child.id,
            session_id,
            key,
            brief,
            use_memory.then_some(planning.memories.as_slice()),
            now,
        )
        .await?;
    }
    Ok(())
}

/// A stored plan, read back. One that no longer parses is treated as none.
fn brief_of(value: Value) -> Option<Brief> {
    serde_json::from_value(value).ok()
}

async fn stored_brief(db: &DatabaseConnection, session_id: Uuid) -> Result<Option<Brief>, DbErr> {
    let row = session_brief::Entity::find_by_id(session_id).one(db).await?;
    Ok(row.and_then(|row| brief_of(row.brief)))
}

/// The plan, if it is ready when the tutor starts. It is marked as handed
/// over, so it is not sent a second time with the turns.
async fn brief_at_start(db: &DatabaseConnection, session_id: Uuid) -> Result<Option<Brief>, DbErr> {
    let marked = session_brief::Entity::update_many()
        .col_expr(session_brief::Column::SentAtStart, Expr::value(true))
        .filter(session_brief::Column::SessionId.eq(session_id))
        .exec_with_returning(db)
        .await?;
    Ok(marked.into_iter().next().and_then(|row| brief_of(row.brief)))
}

/// The plan, when it was finished after the tutor had started.
async fn late_brief(db: &DatabaseConnection, session_id: Uuid) -> Result<Option<Brief>, DbErr> {
    let row = session_brief::Entity::find_by_id(session_id)
        .filter(session_brief::Column::SentAtStart.eq(false))
        .one(db)
        .await?;
    Ok(row.and_then(|row| brief_of(row.brief)))
}

/// The plan in the words the tutor gets: whole in a session its model leads,
/// offered as choices when the family named no topic, kept as practice when
/// they named no topic for homework or an exam (`Opening`), with what the
/// teacher guides say of each skill's doubts and, when the student's guardian
/// chose their school's method, how that method teaches each skill (AUL-19);
/// in one the engine runs, only what it says about the student, since the
/// engine decides what is worked on and a plan to follow would work against it.
/// A planned skill whose diagnosis is to be asked again starts with its
/// questions (`practice::recheck`).
async fn plan_for_the_tutor(
    state: &AppState,
    session: &Session,
    child: Option<&Child>,
    brief: &Brief,
    opening: Opening,
) -> ApiResult<Option<String>> {
    if engine::runs(session) && !session.skill_practice {
        return Ok(brief.as_notes());
    }
    let school = child.and_then(|child| state.methods.school(child.school_methods.as_ref()));
    let again = match child {
        Some(child) => practice::recheck::to_ask_again(
            &practice::recheck::probes(&state.db, child.id).await?,
            session.id,
        ),
        None => BTreeMap::new(),
    };
    let brief = practice::recheck::start_with_again(brief, &again);
    Ok(Some(brief.taught(opening, &state.explanations, school)))
}

/// What the tutor is told of the student before any plan: who they are and,
/// when their guardian chose it from the list, the method their school
/// teaches with, with its summary and the words of its classes (AUL-19).
/// Every session carries it, one the engine runs too.
fn about_the_student(state: &AppState, child: &Child) -> String {
    let mut told = student_line(child);
    if let Some(school) = state.methods.school(child.school_methods.as_ref()) {
        told.push('\n');
        told.push_str(&school.method.as_instructions(state.methods.subject()));
    }
    told
}

/// What the tutor is told about the student, in words.
fn student_line(child: &Child) -> String {
    let mut line = format!("The student's name is {}.", child.nickname);
    if let Some(age) = child.age(crate::when::now()) {
        line.push_str(&format!(" They are about {age} years old."));
    }
    if let Some(grade) = &child.grade {
        line.push_str(&format!(" School grade: {grade}."));
    }
    if !child.interests.is_empty() {
        line.push_str(&format!(" They like: {}.", child.interests.join(", ")));
    }
    if !child.subjects.is_empty() {
        line.push_str(&format!(" Their family wants to reinforce: {}.", child.subjects.join(", ")));
    }
    line
}

#[derive(Deserialize)]
pub struct StartQuery {
    /// What the agent can do with a photo of the homework, from 0 to
    /// `engine::HOMEWORK_MAX`; nothing said is 0.
    #[serde(default)]
    homework: u8,
}

/// The agent's first call: marks the session as running and returns what the
/// tutor should know before it says hello. The plan is included when it is
/// already written; otherwise it follows in the answer to the turns.
pub async fn agent_start(
    Agent(session): Agent,
    State(state): State<AppState>,
    query: Result<Query<StartQuery>, QueryRejection>,
) -> ApiResult<Json<Value>> {
    if session.status == "ended" {
        return Err(ApiError::Conflict("the session has ended"));
    }
    // What the agent can do with the homework, as far as the platform allows it.
    let homework = match query {
        Ok(Query(query)) if query.homework <= engine::HOMEWORK_MAX => {
            query.homework.min(state.config.engine_homework)
        }
        _ => {
            return Err(ApiError::bad_request(format!(
                "homework must be from 0 to {}",
                engine::HOMEWORK_MAX
            )));
        }
    };
    // And only where there is a camera to show the homework to, which a device
    // has not. The web page has one, with the talk button or without it, so
    // this is the platform's to decide and not the agent's.
    let homework = if session.surface.camera() { homework } else { 0 };
    session_row::Entity::update_many()
        .col_expr(session_row::Column::Status, Expr::value("active"))
        .col_expr(session_row::Column::StartedAt, Expr::current_timestamp())
        .filter(session_row::Column::Id.eq(session.id))
        .filter(session_row::Column::Status.eq("created"))
        .exec(&state.db)
        .await?;

    let Some(child_id) = session.child_id else {
        return Ok(Json(
            json!({ "session_id": session.id, "instructions": "", "tutor": crate::families::tutor(None) }),
        ));
    };
    let child = find_child(&state.db, child_id).await?;
    // The gates use the name for redaction and the age or grade for safety.
    // An interview stops here, before any teaching context is assembled.
    let mut start = json!({
        "session_id": session.id,
        "instructions": "",
        "student_name": child.nickname,
        "student_age": child.age(crate::when::now()),
        "student_grade": child.grade,
    });
    if session.first_session {
        start["first_session"] = json!(true);
        start["script"] = engine::open(&state, &session, 0).await?;
        return Ok(Json(start));
    }
    // Nor does an experiment read any: its script is the agent's.
    if session.experiment {
        return Ok(Json(start));
    }
    if session.audience == "child"
        && session.surface.teacher_handoff()
        && !state.config.teacher_emails.is_empty()
    {
        start["teacher_handoff"] = json!(true);
    }
    let deadline = tokio::time::Instant::now() + BRIEF_WAIT;
    let brief = loop {
        if let Some(brief) = brief_at_start(&state.db, session.id).await? {
            break Some(brief);
        }
        if tokio::time::Instant::now() >= deadline {
            break None;
        }
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    };
    // A session zero is led, not chosen: its plan's topics are not offered.
    let zero = session_zero(&state.db, session.id).await?;
    let objective = objective_of(&state.db, session.id).await?;
    let plan = match &brief {
        Some(brief) => {
            let opening = if zero { Opening::Start } else { Opening::of(objective.as_ref()) };
            plan_for_the_tutor(&state, &session, Some(&child), brief, opening).await?
        }
        None => None,
    };
    let profile = about_the_student(&state, &child);
    let opening = if zero {
        format!("\n\n{}", supervisor::SESSION_ZERO)
    } else {
        engine::first::review_notes(&state, objective.as_ref())
            .map_or_else(String::new, |notes| format!("\n\n{notes}"))
    };
    let base = format!("{profile}{opening}");
    let instructions = match plan {
        Some(plan) => format!("{profile}\n\n{plan}{opening}"),
        None => base.clone(),
    };
    // How many sessions this student has started before this one: lets a
    // written greeting vary without the agent keeping anything.
    let session_number = session_row::Entity::find()
        .filter(session_row::Column::ChildId.eq(child_id))
        .filter(session_row::Column::Id.ne(session.id))
        .filter(session_row::Column::StartedAt.is_not_null())
        .count(&state.db)
        .await?;
    start["instructions"] = Value::String(instructions);
    start["brief"] = json!(brief);
    start["tutor"] = crate::families::tutor(Some(&child));
    start["session_number"] = json!(session_number);
    start["session_zero"] = json!(zero);
    if let Some(opening) = engine::first::review_opening(&state, objective.as_ref()) {
        start["exam_review"] = opening;
    }
    // The engine opens its sessions itself: these are the tutor's first lines.
    if engine::runs(&session) {
        start["script"] = engine::open(&state, &session, homework).await?;
        // An agent that reads photos of the homework is told against what.
        if session.skill_practice {
            start["skill_practice"] = json!(true);
        } else if homework > 0
            && let Some(course) = engine::homework_course(state.bank.as_deref())
        {
            start["homework"] = course;
        }
    }
    if session.use_memory {
        // The tutor can drop an already delivered plan without dropping the
        // student's profile, school method or session-zero instructions.
        start["instructions_without_plan"] = json!(base);
    }
    let revision = memory::revision(&state.db, session.id).await?.ok_or(ApiError::NotFound("session"))?;
    if revision != session.memory_revision {
        start["instructions"] = json!(base);
        start["brief"] = Value::Null;
    }
    if revision > 0 {
        start["memory_revision"] = json!(revision);
    }
    Ok(Json(start))
}

#[derive(Deserialize)]
pub struct TurnInput {
    seq: i32,
    role: String,
    content: String,
    /// What a child's turn states that the agent verified with exact
    /// arithmetic, right or wrong. Kept for the review, which holds to it
    /// when the tutor's words say otherwise.
    #[serde(default)]
    verified: Vec<VerifiedInput>,
}

/// A result the student gave for a calculation of their own.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VerifiedInput {
    /// The calculation, as it is shown: "47 × 36".
    expression: String,
    /// The result they gave for it, as they wrote it: "1692".
    said: String,
    right: bool,
}

const MAX_VERIFIED_PER_TURN: usize = 8;
const MAX_VERIFIED_EXPRESSION_CHARS: usize = 120;
const MAX_VERIFIED_SAID_CHARS: usize = 40;

/// The verified facts of a turn as they are stored, or none. Each is worked
/// out again here, and one this arithmetic does not confirm is left out: a
/// fact the review is told to believe over the tutor has to be true.
fn verified_facts(session_id: Uuid, turn: &TurnInput) -> ApiResult<Option<Value>> {
    if turn.verified.is_empty() {
        return Ok(None);
    }
    let fits = |text: &str, most: usize| !text.trim().is_empty() && text.chars().count() <= most;
    if turn.role != "child"
        || turn.verified.len() > MAX_VERIFIED_PER_TURN
        || turn.verified.iter().any(|fact| {
            !fits(&fact.expression, MAX_VERIFIED_EXPRESSION_CHARS)
                || !fits(&fact.said, MAX_VERIFIED_SAID_CHARS)
        })
    {
        return Err(ApiError::bad_request(
            "verified goes with a child's turn: at most 8 items, each an expression of up to 120 characters, \
             what they said for it in up to 40, and right",
        ));
    }
    let confirmed: Vec<Value> = turn
        .verified
        .iter()
        .filter(|fact| crate::exercise::verify_result(&fact.expression, &fact.said) == Some(fact.right))
        .map(|fact| json!({ "expression": fact.expression.trim(), "said": fact.said.trim(), "right": fact.right }))
        .collect();
    let left_out = turn.verified.len() - confirmed.len();
    if left_out > 0 {
        // Counted, never quoted.
        tracing::warn!(%session_id, left_out, "verified facts this arithmetic does not confirm were left out");
    }
    Ok((!confirmed.is_empty()).then_some(Value::Array(confirmed)))
}

#[derive(Deserialize)]
pub struct TurnsInput {
    turns: Vec<TurnInput>,
    /// The id of the last guidance the agent already has.
    #[serde(default)]
    after_guidance: i64,
    /// How many breaks the session has taken so far, as the agent counts them.
    #[serde(default)]
    breaks_taken: Option<i32>,
    /// The last turn when the student had heard the warning that they are not
    /// working, in every report from then on.
    #[serde(default)]
    warned_after: Option<i32>,
}

/// A break that is offered and not taken within this long was declined.
const OFFER_STANDS_SECONDS: i64 = 120;
/// No break is offered this close to the end of the session.
const NO_BREAK_IN_THE_LAST_MINUTES: i64 = 10;

/// Whether to offer a break now. A rule, not a model: a block of work is over,
/// or the supervisor read tiredness since the last break; never in the middle
/// of an exercise and never near the end.
async fn pause(
    state: &AppState,
    session: &Session,
    breaks_taken: Option<i32>,
) -> Result<Option<&'static str>, DbErr> {
    let db = &state.db;
    // The agent took a break: the next block starts now.
    if let Some(taken) = breaks_taken.filter(|taken| (0..=20).contains(taken)) {
        db.execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "update sessions set breaks = $2, last_break_at = now(), pause_offered_at = null, tired_at = null
             where id = $1 and breaks < $2",
            [session.id.into(), taken.into()],
        ))
        .await?;
    }
    // An offer nobody took was a no: count the block again from here.
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "update sessions set last_break_at = now(), pause_offered_at = null, tired_at = null
         where id = $1 and pause_offered_at < now() - make_interval(secs => $2)",
        [session.id.into(), (OFFER_STANDS_SECONDS as f64).into()],
    ))
    .await?;

    // A break is due: it is offered, and stays offered until taken or declined.
    let offered = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "update sessions s set pause_offered_at = coalesce(s.pause_offered_at, now())
             where s.id = $1 and s.status = 'active' and s.stop_step is distinct from 'end'
               and now() < coalesce(s.started_at, s.created_at) + make_interval(mins => coalesce(s.planned_minutes, $3) - $4)
               and (now() >= coalesce(s.last_break_at, s.started_at, s.created_at) + make_interval(mins => $2)
                    or s.tired_at is not null
                    or s.pause_offered_at is not null)
               and not exists (select 1 from session_exercises e where e.session_id = s.id and e.status = 'open')
             returning true",
            [
                session.id.into(),
                (state.config.break_every_minutes as i32).into(),
                (state.config.session_minutes as i32).into(),
                (NO_BREAK_IN_THE_LAST_MINUTES as i32).into(),
            ],
        ))
        .await?;
    Ok(offered.map(|_| "offer"))
}

/// Store the reported turns and their evidence of a disclosed answer together.
/// A rejected batch can then be retried without losing that evidence to deduplication.
async fn store_turns(
    db: &DatabaseConnection,
    session_id: Uuid,
    language: &str,
    turns: &[TurnInput],
) -> ApiResult<bool> {
    if turns.is_empty() {
        return Ok(false);
    }
    let txn = db.begin().await?;
    let mut child_spoke = false;
    let mut child_works = false;
    let mut tutor_said = Vec::new();
    for turn in turns {
        if !["child", "tutor"].contains(&turn.role.as_str()) || turn.seq < 0 {
            return Err(ApiError::bad_request("a turn needs seq >= 0 and role child or tutor"));
        }
        let verified = verified_facts(session_id, turn)?;
        let content: String = turn.content.trim().chars().take(MAX_TURN_CHARS).collect();
        if content.is_empty() {
            continue;
        }
        let works = turn.role == "child" && (verified.is_some() || trying::works(&content));
        // The same turn sent twice is stored once, and read by the supervisor once.
        let stored = session_turn::Entity::insert(session_turn::ActiveModel {
            session_id: Set(session_id),
            seq: Set(turn.seq),
            role: Set(turn.role.clone()),
            content: Set(content.clone()),
            verified: Set(verified),
            ..Default::default()
        })
        .on_conflict(
            OnConflict::columns([session_turn::Column::SessionId, session_turn::Column::Seq])
                .do_nothing()
                .to_owned(),
        )
        .exec_without_returning(&txn)
        .await?
            > 0;
        child_spoke |= stored && turn.role == "child";
        child_works |= stored && works;
        if stored && turn.role == "tutor" {
            tutor_said.push(content);
        }
    }
    crate::practice::note_answer_said(&txn, session_id, language, &tutor_said).await?;
    if child_works {
        works_again(&txn, session_id).await?;
    }
    txn.commit().await?;
    Ok(child_spoke)
}

/// The agent reports what was just said and collects any guidance written
/// since it last asked. It answers at once: the supervisor reads the new
/// turns after this call returns.
pub async fn agent_turns(
    Agent(session): Agent,
    State(state): State<AppState>,
    Input(body): Input<TurnsInput>,
) -> ApiResult<Json<Value>> {
    if session.status == "ended" {
        return Err(ApiError::Conflict("the session has ended"));
    }
    if body.turns.len() > MAX_TURNS_PER_REQUEST {
        return Err(ApiError::bad_request("too many turns in one request"));
    }
    // Nothing reads the turns of a guided first meeting to go on or to review
    // it, so they are stored only where the family keeps transcripts. The
    // math protocol counts turns in /said. Stop and safety reporting still run.
    let child_spoke = (!session.first_session || session.keep_transcript)
        && store_turns(&state.db, session.id, &session.language, &body.turns).await?;
    if let Some(seq) = body.warned_after.filter(|seq| *seq >= 0) {
        session_row::Entity::update_many()
            .col_expr(session_row::Column::WarnedAfter, Expr::value(seq))
            .filter(session_row::Column::Id.eq(session.id))
            .filter(session_row::Column::WarnedAfter.is_null())
            .exec(&state.db)
            .await?;
    }

    // A session the engine runs is not read while it goes on: the engine
    // decides what the tutor does next, so advice would pull against it, and
    // it has its own breaks. The review afterwards still reads all of it.
    // Nor is an experiment: advice on a lesson would pull against its script.
    let watched = child_spoke && state.llm.is_some() && !engine::runs(&session) && !session.experiment;
    if watched && state.watching.lock().expect("lock").insert(session.id) {
        let (state, session) = (state.clone(), session.clone());
        tokio::spawn(async move {
            if let Err(error) = watch(&state, &session).await {
                tracing::warn!(session_id = %session.id, %error, "the supervisor could not read the session");
            }
            state.watching.lock().expect("lock").remove(&session.id);
        });
    }

    let guidance: Vec<(i64, String)> = session_guidance::Entity::find()
        .filter(session_guidance::Column::SessionId.eq(session.id))
        .filter(session_guidance::Column::Id.gt(body.after_guidance))
        .order_by_asc(session_guidance::Column::Id)
        .select_only()
        .column(session_guidance::Column::Id)
        .column(session_guidance::Column::Guidance)
        .into_tuple()
        .all(&state.db)
        .await?;
    let guidance: Vec<Value> = guidance
        .into_iter()
        .map(|(id, text)| {
            let instructions = supervisor::Guidance { text, signals: Default::default() }.as_instructions();
            json!({ "id": id, "instructions": instructions })
        })
        .collect();
    // Repeated on every answer: the agent keeps the first one it sees.
    let plan = match late_brief(&state.db, session.id).await? {
        Some(brief) => {
            // A session zero has no objective, and is led: its plan is started.
            let opening = match opening_of(&state.db, session.id).await? {
                Opening::Offer if session_zero(&state.db, session.id).await? => Opening::Start,
                opening => opening,
            };
            // The student, for how their school teaches the plan's skills.
            let child = match session.child_id {
                Some(child_id) => match find_child(&state.db, child_id).await {
                    Ok(child) => Some(child),
                    // Erased since the session began.
                    Err(ApiError::NotFound(_)) => None,
                    Err(error) => return Err(error),
                },
                None => None,
            };
            plan_for_the_tutor(&state, &session, child.as_ref(), &brief, opening).await?
        }
        None => None,
    };
    // "offer" while a break is due; the agent says it once and reports it taken.
    // The engine gives its own breaks, as lines of its script: a second offer
    // from here would be a second system of breaks.
    let pause = if engine::runs(&session) || session.experiment {
        None
    } else {
        pause(&state, &session, body.breaks_taken).await?
    };
    let mut answer = json!({ "pause": pause });
    // What the engine answered to something typed on the page, for the tutor to say.
    if engine::runs(&session)
        && let Some(script) = engine::queued(&state.db, session.id).await?
    {
        answer["script"] = script;
    }
    // Read this last. Erasure can race fetching a previously queued response.
    // Keep breaks, safety, and board delivery independent of that response.
    let (stop, revision) = session_row::Entity::find_by_id(session.id)
        .select_only()
        .columns([session_row::Column::StopStep, session_row::Column::MemoryRevision])
        .into_tuple::<(Option<String>, Option<i64>)>()
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("session"))?;
    let revision = revision.unwrap_or_default();
    answer["stop"] = json!(stop);
    if revision > 0 {
        answer["memory_revision"] = json!(revision);
    }
    if revision == session.memory_revision {
        answer["guidance"] = json!(guidance);
        answer["plan"] = json!(plan);
    } else {
        answer["guidance"] = json!([]);
        answer["plan"] = Value::Null;
    }
    Ok(Json(answer))
}

pub async fn load_turns(db: &DatabaseConnection, session_id: Uuid) -> Result<Vec<Turn>, DbErr> {
    let rows = session_turn::Entity::find()
        .filter(session_turn::Column::SessionId.eq(session_id))
        .order_by_asc(session_turn::Column::Seq)
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| Turn { seq: row.seq, role: row.role, content: row.content, verified: row.verified })
        .collect())
}

async fn watch(state: &AppState, session: &Session) -> ApiResult<()> {
    let Some(llm) = &state.llm else { return Ok(()) };
    let mut turns = load_turns(&state.db, session.id).await?;
    if session.reviewing {
        let objective = objective_of(&state.db, session.id).await?;
        engine::first::mark_mistakes(state, objective.as_ref(), &mut turns);
    }
    let Some(last) = turns.last() else { return Ok(()) };
    let brief = stored_brief(&state.db, session.id).await?.unwrap_or_default();
    let memories = match (session.child_id, session.use_memory) {
        (Some(child_id), true) => {
            let said =
                turns.iter().rev().find(|turn| turn.role == "child").map_or("", |turn| turn.content.as_str());
            memory::recall(&state.db, state.embedder.as_deref(), child_id, said, 3).await?
        }
        _ => Vec::new(),
    };
    let open_exercise = crate::practice::open_exercise(&state.db, session.id).await?;
    if session.use_memory && !memory::same_revision(&state.db, session.id, session.memory_revision).await? {
        return Ok(());
    }
    let reading = supervisor::watch(llm.as_ref(), &brief, &turns, &memories, open_exercise.as_ref());
    let guidance = llm::SESSION
        .scope(session.id, reading)
        .await
        .map_err(|error| ApiError::Internal(error.to_string()))?;
    count_not_trying(state, session, &turns, guidance.signals.not_trying).await?;
    if guidance.signals.tired {
        state
            .db
            .execute_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "update sessions set tired_at = coalesce(tired_at, now()) where id = $1",
                [session.id.into()],
            ))
            .await?;
    }
    if !guidance.is_empty() {
        let signals =
            serde_json::to_value(&guidance.signals).map_err(|error| ApiError::Internal(error.to_string()))?;
        let txn = state.db.begin().await?;
        if let Some(child_id) = session.child_id
            && (!memory::lock_child(&txn, child_id).await?
                || !memory::same_revision(&txn, session.id, session.memory_revision).await?)
        {
            return Ok(());
        }
        session_guidance::Entity::insert(session_guidance::ActiveModel {
            session_id: Set(session.id),
            after_seq: Set(last.seq),
            guidance: Set(guidance.text.clone()),
            signals: Set(signals),
            ..Default::default()
        })
        .exec_without_returning(&txn)
        .await?;
        txn.commit().await?;
    }
    Ok(())
}

/// How a session can end. `agent_lost` is the worker's: a tutor gone from its
/// room without a word (`jobs::close_lost_agents`).
pub const END_REASONS: [&str; 9] = [
    "child_ended",
    "idle",
    "budget_reached",
    "parent_ended",
    "device_offline",
    "not_working",
    "error",
    "provider_error",
    "agent_lost",
];

/// Turns in a row in which the student is plainly not working before the
/// tutor says so, and before the session closes and the family is told.
const WARN_AFTER: i32 = 2;
const STOP_AFTER: i32 = 4;

/// The student works on what they were asked, in a turn or in an answer the
/// tutor had checked: the count starts over, and a warning not said yet is
/// taken back. A close that was asked for stands.
pub async fn works_again(db: &impl ConnectionTrait, session_id: Uuid) -> Result<(), DbErr> {
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "update sessions set not_trying_streak = 0, stop_step = null
         where id = $1 and not_trying_streak > 0 and stop_step is distinct from 'end'",
        [session_id.into()],
    ))
    .await?;
    Ok(())
}

/// Counts the turn the supervisor just read, the student's last of `turns`, and
/// decides whether to warn or close. The decision is the platform's, by count:
/// the model only says whether this one turn was fooling around, and not of a
/// turn that works (`trying`). The warning is asked for until it is heard, and
/// only fooling around after that closes the session and tells the family.
async fn count_not_trying(
    state: &AppState,
    session: &Session,
    turns: &[Turn],
    not_trying: bool,
) -> Result<(), DbErr> {
    let Some(read) = turns.iter().rev().find(|turn| turn.role == "child") else { return Ok(()) };
    let txn = state.db.begin().await?;
    let row = txn
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select not_trying_streak, stop_step, warned_after from sessions
             where id = $1 and status <> 'ended' for no key update",
            [session.id.into()],
        ))
        .await?;
    let Some(row) = row else { return Ok(()) };
    let before: Option<String> = row.try_get("", "stop_step")?;
    let warned_after: Option<i32> = row.try_get("", "warned_after")?;
    // With what they said while the model read: it may be the answer.
    let works = session_turn::Entity::find()
        .filter(session_turn::Column::SessionId.eq(session.id))
        .filter(session_turn::Column::Role.eq("child"))
        .filter(session_turn::Column::Seq.gte(read.seq))
        .all(&txn)
        .await?
        .iter()
        .any(|turn| turn.verified.is_some() || trying::works(&turn.content));
    let streak = if not_trying && !works { row.try_get::<i32>("", "not_trying_streak")? + 1 } else { 0 };
    let went_on = warned_after.is_some_and(|heard| read.seq > heard);
    // Once the close is asked for it stands, whatever is said afterwards.
    let now = match (before.as_deref(), streak) {
        (Some("end"), _) => Some("end"),
        (_, streak) if streak >= STOP_AFTER && went_on => Some("end"),
        (_, streak) if streak >= WARN_AFTER => Some("warn"),
        _ => None,
    };
    session_row::Entity::update_many()
        .col_expr(session_row::Column::NotTryingStreak, Expr::value(streak))
        .col_expr(session_row::Column::StopStep, Expr::value(now))
        .filter(session_row::Column::Id.eq(session.id))
        .exec(&txn)
        .await?;
    if now != before.as_deref()
        && let (Some("end"), Some(child_id)) = (now, session.child_id)
    {
        let data = json!({ "session_id": session.id, "child_id": child_id, "reason": "not_working" });
        events::publish(&txn, events::SESSION_STOPPED, session.id, data).await?;
    }
    txn.commit().await
}

#[derive(Deserialize)]
pub struct EndInput {
    #[serde(default)]
    end_reason: Option<String>,
    /// What the agent measured about the session: names and numbers only,
    /// and the provider that heard it (`metrics::kept`).
    #[serde(default)]
    metrics: Option<Value>,
}

/// Closes the session and queues its review. Ending twice changes nothing.
pub async fn agent_end(
    Agent(session): Agent,
    State(state): State<AppState>,
    Input(body): Input<EndInput>,
) -> ApiResult<StatusCode> {
    let reason = body.end_reason.as_deref().unwrap_or("child_ended");
    if !END_REASONS.contains(&reason) {
        return Err(ApiError::bad_request(format!("end_reason must be one of: {}", END_REASONS.join(", "))));
    }
    // An exercise still open when the session closes was left, not failed.
    session_exercise::Entity::update_many()
        .col_expr(session_exercise::Column::Status, Expr::value("dropped"))
        .col_expr(session_exercise::Column::ResolvedAt, Expr::current_timestamp())
        .filter(session_exercise::Column::SessionId.eq(session.id))
        .filter(session_exercise::Column::Status.eq("open"))
        .exec(&state.db)
        .await?;
    if let Some(metrics) = body.metrics.as_ref().and_then(crate::metrics::kept) {
        session_row::Entity::update_many()
            .col_expr(session_row::Column::AgentMetrics, Expr::value(metrics))
            .filter(session_row::Column::Id.eq(session.id))
            .filter(session_row::Column::Status.ne("ended"))
            .exec(&state.db)
            .await?;
    }
    end_session(&state.db, session.id, reason).await?;
    engine::forget(&state, session.id);
    Ok(StatusCode::NO_CONTENT)
}

pub async fn end_session(db: &DatabaseConnection, session_id: Uuid, end_reason: &str) -> Result<bool, DbErr> {
    let txn = db.begin().await?;
    let ended = txn
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "update sessions set status = 'ended', ended_at = now(), end_reason = $2
             where id = $1 and status <> 'ended'
             returning child_id, device_id, coalesce(started_at, created_at) as started_at, ended_at",
            [session_id.into(), end_reason.into()],
        ))
        .await?;
    if let Some(row) = &ended {
        let child_id: Option<Uuid> = row.try_get("", "child_id")?;
        let device_id: Option<Uuid> = row.try_get("", "device_id")?;
        let started_at: OffsetDateTime = row.try_get("", "started_at")?;
        let ended_at: OffsetDateTime = row.try_get("", "ended_at")?;
        // How much each side spoke, counted now: the turns themselves are
        // deleted after the review unless the family keeps transcripts. In a
        // session the engine runs, what the student sent was counted as it
        // came (`engine::count_child_turn`): the turns reported here are only
        // those the tutor's model answered, and leave out what was typed.
        txn.execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "update sessions set
               child_turns = case when engine then coalesce(child_turns, 0) else
                 (select count(*) from session_turns where session_id = $1 and role = 'child') end,
               tutor_turns = (select count(*) from session_turns where session_id = $1 and role = 'tutor'),
               child_chars = case when engine then coalesce(child_chars, 0) else
                 (select coalesce(sum(char_length(content)), 0) from session_turns
                  where session_id = $1 and role = 'child') end,
               tutor_chars = (select coalesce(sum(char_length(content)), 0) from session_turns
                              where session_id = $1 and role = 'tutor')
             where id = $1",
            [session_id.into()],
        ))
        .await?;
        jobs::enqueue(&txn, jobs::REVIEW_SESSION, &json!({ "session_id": session_id })).await?;
        // The event is about a child's session on a device; a session from the
        // playground has neither.
        if let (Some(child_id), Some(device_id)) = (child_id, device_id) {
            let turns = session_turn::Entity::find()
                .filter(session_turn::Column::SessionId.eq(session_id))
                .count(&txn)
                .await?;
            let data = json!({
                "session_id": session_id,
                "device_id": device_id,
                "child_id": child_id,
                "started_at": crate::when::seconds(started_at),
                "ended_at": crate::when::seconds(ended_at),
                "duration_seconds": (ended_at - started_at).whole_seconds().max(0),
                "end_reason": end_reason,
                "turns": turns,
            });
            events::publish(&txn, events::SESSION_ENDED, session_id, data).await?;
        }
    }
    txn.commit().await?;
    Ok(ended.is_some())
}

pub const FLAG_GATES: [&str; 3] = ["moderation_input", "moderation_output", "physical_safety"];
pub const FLAG_ACTIONS: [&str; 5] = ["redirect", "adult_help", "clarify", "support", "unavailable"];

#[derive(Deserialize)]
pub struct FlagInput {
    gate: String,
    action: String,
    categories: Vec<String>,
    /// The agent's number for this flag in the session: it sends a flag again
    /// until it is taken, and the same number is kept once.
    #[serde(default)]
    seq: Option<u32>,
}

/// The agent reports that a safety gate stopped a turn: which gate, what it
/// did, and fixed categories. Never what was said.
pub async fn agent_flag(
    Agent(session): Agent,
    State(state): State<AppState>,
    Input(body): Input<FlagInput>,
) -> ApiResult<StatusCode> {
    let is_category = |category: &String| {
        !category.is_empty()
            && category.len() <= 40
            && category.chars().all(|c| c.is_ascii_lowercase() || c == '_' || c == '/')
    };
    let mut categories = body.categories;
    categories.sort();
    categories.dedup();
    if !FLAG_GATES.contains(&body.gate.as_str())
        || !FLAG_ACTIONS.contains(&body.action.as_str())
        || categories.is_empty()
        || categories.len() > 10
        || !categories.iter().all(is_category)
    {
        return Err(ApiError::bad_request("a flag needs a known gate and action and 1 to 10 categories"));
    }
    let seq = body
        .seq
        .map(i32::try_from)
        .transpose()
        .map_err(|_| ApiError::bad_request("a flag's seq is a number from 0 to 2147483647"))?;
    let txn = state.db.begin().await?;
    // A flag the agent sends again, because the answer to the first did not
    // reach it, is kept once: the team and the family hear of it once.
    let kept = session_flag::Entity::insert(session_flag::ActiveModel {
        session_id: Set(session.id),
        seq: Set(seq),
        gate: Set(body.gate.clone()),
        action: Set(body.action.clone()),
        categories: Set(categories.clone()),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::columns([session_flag::Column::SessionId, session_flag::Column::Seq])
            .do_nothing()
            .to_owned(),
    )
    .exec_without_returning(&txn)
    .await?;
    if kept == 0 {
        return Ok(StatusCode::NO_CONTENT);
    }
    if let Some(child_id) = session.child_id {
        let data = json!({
            "session_id": session.id,
            "child_id": child_id,
            "gate": body.gate,
            "action": body.action,
            "categories": categories,
        });
        events::publish(&txn, events::SAFETY_FLAGGED, session.id, data).await?;
    }
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The work after a session: evidence for the learner model, memories, and a
/// note for the guardian. Then the transcript goes, unless the guardian agreed
/// to keep it for a while. Safe to run again after a failure.
pub async fn review_session(state: &AppState, session_id: Uuid) -> ApiResult<()> {
    let session = session_row::Entity::find_by_id(session_id)
        .filter(session_row::Column::ReviewedAt.is_null())
        .filter(session_row::Column::LearningErased.eq(false))
        .one(&state.db)
        .await?
        .map(Session::from);
    let Some(session) = session else { return Ok(()) };

    // A session the engine ran is told to the family in the engine's words,
    // and leaves the child's level and its graded exercises behind. Done
    // first: it needs the session's inputs, which do not outlive a review
    // that keeps failing.
    let engine_report = engine::conclude(state, &session).await?;
    if let (Some(report), Some(child_id)) = (&engine_report, session.child_id) {
        session_review::Entity::insert(session_review::ActiveModel {
            session_id: Set(session.id),
            child_id: Set(Some(child_id)),
            guardian_summary: Set(report.clone()),
            ..Default::default()
        })
        .on_conflict(
            OnConflict::column(session_review::Column::SessionId)
                .update_column(session_review::Column::GuardianSummary)
                .to_owned(),
        )
        .exec_without_returning(&state.db)
        .await?;
    }
    let mut family_told = false;
    // Whether the supervisor reviewed the session: then it has something new
    // to plan the next one from.
    let mut reviewed = false;

    // The first meeting already has structured evidence and consent-checked
    // memories. A transcript review must neither replace nor supplement them.
    // Nor is anything learned from an experiment, where the tutor may be wrong on purpose.
    let mut turns = if session.first_session || session.experiment {
        vec![]
    } else {
        load_turns(&state.db, session.id).await?
    };
    let child_spoke = turns.iter().any(|turn| turn.role == "child");
    if let (Some(child_id), Some(llm), true) = (session.child_id, &state.llm, child_spoke) {
        let child = find_child(&state.db, child_id).await?;
        let now = crate::when::now();
        let brief = stored_brief(&state.db, session.id).await?.unwrap_or_default();
        let mut known: Vec<String> =
            learning::catalog(&state.db).await?.into_iter().map(|skill| skill.id).collect();
        known.extend(
            learning::trace_child(&state.db, child_id, now).await?.skills.into_iter().map(|s| s.skill_id),
        );
        known.sort();
        known.dedup();
        known.truncate(300);

        let context = child.context(now);
        // What the checker established, which the review holds to over the tutor's words.
        let checked = crate::practice::checked(&state.db, session.id).await?;
        // What the family asked for: its date is the only one the summary may name.
        let objective = objective_of(&state.db, session.id).await?;
        engine::first::mark_mistakes(state, objective.as_ref(), &mut turns);
        let language = crate::families::language(&state.db, child.family_id).await?;
        let family = supervisor::ReviewFamily { language: &language, objective: objective.as_ref() };
        let reviewing = supervisor::review(llm.as_ref(), &context, &brief, &turns, &known, &checked, family);
        let review = llm::SESSION
            .scope(session_id, reviewing)
            .await
            .map_err(|error| ApiError::Internal(error.to_string()))?;

        if !memory::same_revision(&state.db, session.id, session.memory_revision).await? {
            return Err(ApiError::Conflict("memory changed during review"));
        }
        // A second run replaces what the first one wrote.
        attempt::Entity::delete_many()
            .filter(attempt::Column::SessionId.eq(session.id))
            .filter(attempt::Column::Source.eq("review"))
            .exec(&state.db)
            .await?;
        memory_row::Entity::delete_many()
            .filter(memory_row::Column::SessionId.eq(session.id))
            .exec(&state.db)
            .await?;

        let at = session.ended_at.unwrap_or(now);
        // Skills the tutor's exercises were checked on already have their
        // evidence, from the check; the review's reading of them is left out.
        let checked: Vec<String> = attempt::Entity::find()
            .filter(attempt::Column::SessionId.eq(session.id))
            .filter(attempt::Column::Source.is_in(["tutor", "engine"]))
            .select_only()
            .column(attempt::Column::SkillId)
            .distinct()
            .into_tuple()
            .all(&state.db)
            .await?;
        let attempts: Vec<learning::NewAttempt> = review
            .evidence
            .iter()
            .filter(|item| !checked.contains(&item.skill_id))
            .map(|item| learning::NewAttempt {
                skill_id: item.skill_id.clone(),
                question_id: None,
                correct: item.correct,
                credit: item.credit,
                choice: false,
                at: Some(at),
                checked_item: None,
                session_exercise_id: None,
            })
            .collect();
        learning::record(&state.db, child_id, Some(session.id), "review", &attempts, now).await?;

        memory::remember_session(state, &session, child_id, &review.memories)
            .await
            .map_err(|error| ApiError::Internal(error.to_string()))?;

        // If the guardian erased a source during the review, the existing
        // job retries with a clean plan. Hold no lock during model calls.
        let txn = state.db.begin().await?;
        if !memory::lock_child(&txn, child_id).await? {
            return Ok(());
        }
        if !memory::same_revision(&txn, session.id, session.memory_revision).await? {
            return Err(ApiError::Conflict("memory changed during review"));
        }
        // The engine's report, once written, is what the family reads: the
        // supervisor adds its next step and flags, not its own summary.
        let mut written = vec![session_review::Column::NextStep, session_review::Column::Flags];
        if !engine::runs(&session) {
            written.push(session_review::Column::GuardianSummary);
        }
        session_review::Entity::insert(session_review::ActiveModel {
            session_id: Set(session.id),
            child_id: Set(Some(child_id)),
            guardian_summary: Set(review.for_the_family(&language, &child.nickname)),
            next_step: Set(review.next_step.clone()),
            flags: Set(review.flags.clone()),
            ..Default::default()
        })
        .on_conflict(OnConflict::column(session_review::Column::SessionId).update_columns(written).to_owned())
        .exec_without_returning(&txn)
        .await?;
        txn.commit().await?;
        let data = json!({ "session_id": session.id, "child_id": child_id, "flags": review.flags });
        events::publish(&state.db, events::SESSION_REVIEWED, session.id, data).await?;
        family_told = true;
        reviewed = true;
    }
    // Without a supervisor the engine's report still reaches the family.
    if let (false, Some(_), Some(child_id)) = (family_told, &engine_report, session.child_id) {
        let data = json!({ "session_id": session.id, "child_id": child_id, "flags": [] });
        events::publish(&state.db, events::SESSION_REVIEWED, session.id, data).await?;
    }

    // Consent may have changed while the external review was running.
    state
        .db
        .execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "delete from session_turns using sessions
             where session_turns.session_id = sessions.id and sessions.id = $1 and not sessions.keep_transcript",
            [session.id.into()],
        ))
        .await?;
    engine::delete_inputs_after_review(&state.db, session.id).await?;
    // The plan for the next session is written ahead, as a job of its own so
    // that the family's notice does not wait for it.
    let txn = state.db.begin().await?;
    session_row::Entity::update_many()
        .col_expr(session_row::Column::ReviewedAt, Expr::current_timestamp())
        .filter(session_row::Column::Id.eq(session.id))
        .exec(&txn)
        .await?;
    if reviewed {
        jobs::enqueue(&txn, jobs::PLAN_AHEAD, &json!({ "session_id": session.id })).await?;
    }
    txn.commit().await?;
    Ok(())
}

/// What the supervisor planned and advised in one session, for the people
/// running the server to see it work.
pub async fn supervisor_view(
    _: Operator,
    State(state): State<AppState>,
    Path(session_id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    let status: Option<String> = session_row::Entity::find_by_id(session_id)
        .select_only()
        .column(session_row::Column::Status)
        .into_tuple()
        .one(&state.db)
        .await?;
    let status = status.ok_or(ApiError::NotFound("session"))?;
    let brief = stored_brief(&state.db, session_id).await?;
    let guidance: Vec<Value> = session_guidance::Entity::find()
        .filter(session_guidance::Column::SessionId.eq(session_id))
        .order_by_asc(session_guidance::Column::Id)
        .all(&state.db)
        .await?
        .into_iter()
        .map(|row| json!({ "id": row.id, "after_seq": row.after_seq, "text": row.guidance, "signals": row.signals }))
        .collect();
    // What the family is told once the session has been reviewed.
    let review = session_review::Entity::find_by_id(session_id).one(&state.db).await?.map(|row| {
        json!({ "guardian_summary": row.guardian_summary, "next_step": row.next_step, "flags": row.flags })
    });
    let exercises = crate::practice::exercises(&state.db, session_id).await?;
    Ok(Json(json!({
        "status": status, "brief": brief, "guidance": guidance, "review": review, "exercises": exercises,
    })))
}
