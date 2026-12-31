//! The HTTP API: routes, and the handlers small enough to live next to them.

use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::auth::{Caller, Guardian, Input, Operator};
use crate::error::{ApiError, ApiResult};
use crate::families::{self, child_for};
use crate::learning::{self, NewAttempt, Skill, is_slug};
use crate::state::AppState;
use crate::{
    board, class_days, devices, engine, memory, notices, passkeys, practice, push, sessions, signin,
};

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(health))
        // Operator API
        .route("/v1/families", post(families::create_family))
        .route("/v1/families/{family_id}/children", post(families::create_child))
        .route(
            "/v1/children/{child_id}",
            get(families::get_child).put(families::update_child).delete(families::delete_child),
        )
        .route("/v1/children/{child_id}/rapport", post(families::restart_rapport))
        .route("/v1/children/{child_id}/consents", post(families::record_consent))
        .route(
            "/v1/children/{child_id}/statistics",
            get(crate::learning_statistics::read).put(crate::learning_statistics::save),
        )
        .route(
            "/v1/children/{child_id}/improvement",
            get(crate::improvement::read).put(crate::improvement::save),
        )
        .route("/v1/children/{child_id}/tutor_mascot", put(families::set_tutor_mascot))
        .route(
            "/v1/children/{child_id}/family_words",
            get(families::get_family_words).put(families::set_family_words),
        )
        .route("/v1/children/{child_id}/class_plan", put(class_days::save))
        .route(
            "/v1/children/{child_id}/class_plan/signature",
            put(class_days::sign).layer(DefaultBodyLimit::max(class_days::SIGNATURE_BYTES)),
        )
        .route(
            "/v1/children/{child_id}/exam",
            get(engine::first::sheets::latest).post(engine::first::sheets::start),
        )
        .route("/v1/exams/{exam_id}/answers/{question}", put(engine::first::sheets::answer))
        .route("/v1/exams/{exam_id}/questions/{question}/audio", get(engine::first::sheets::recording))
        .route("/v1/exams/{exam_id}/finish", post(engine::first::sheets::finish))
        .route("/v1/children/{child_id}/skills", get(child_skills))
        .route("/v1/children/{child_id}/attempts", post(record_attempts))
        .route("/v1/children/{child_id}/corrections", post(record_correction))
        .route("/v1/children/{child_id}/memories", get(child_memories))
        .route("/v1/children/{child_id}/memories/{memory_id}", delete(forget_memory))
        .route("/v1/children/{child_id}/reviews", get(child_reviews))
        .route("/v1/children/{child_id}/sessions", get(child_sessions))
        .route("/v1/children/{child_id}/sessions/facts", get(child_session_facts))
        .route("/v1/skills", put(put_skills).get(get_skills))
        .route("/v1/sessions", post(sessions::create_session))
        .route("/v1/sessions/{session_id}", get(sessions::status))
        .route("/v1/sessions/{session_id}/end", post(sessions::end_by_caller))
        // A family reports what the AI said (reports)
        .route("/v1/sessions/{session_id}/reports", post(crate::reports::report))
        .route("/v1/sessions/{session_id}/supervisor", get(sessions::supervisor_view))
        // The page of a session the engine runs
        .route("/v1/sessions/{session_id}/step", get(engine::step))
        .route("/v1/sessions/{session_id}/answers", post(engine::typed))
        .route("/v1/metrics/daily", get(crate::metrics::daily))
        .route("/v1/metrics/weekly", get(crate::metrics::weekly))
        // What the school methods lack for the skills plans ask for
        .route("/v1/metrics/method-gaps", get(learning::method_gaps::report))
        // The same numbers and the team's actions, for the team's AI agents
        .route("/v1/mcp", post(crate::mcp::handle).layer(DefaultBodyLimit::max(crate::mcp::BODY_BYTES)))
        // Guardians: sign-in, their account, their notices
        .route("/v1/auth/start", post(signin::start))
        .route("/v1/auth/verify", post(signin::verify))
        // The team's console signs Aule's team in with codes of its own
        .route("/v1/auth/team/start", post(signin::team_start))
        .route("/v1/auth/team/verify", post(signin::team_verify))
        // ...or with a passkey, from the console's sign-in page
        .route("/v1/auth/team/passkey/options", post(passkeys::sign_in_options))
        .route(
            "/v1/auth/team/passkey/verify",
            post(passkeys::sign_in).layer(DefaultBodyLimit::max(passkeys::BODY_BYTES)),
        )
        .route("/v1/auth/google", get(signin::google_client).post(signin::google))
        .route("/v1/auth/providers", get(signin::providers))
        .route("/v1/auth/github", post(signin::github))
        .route("/v1/auth/meta", post(signin::meta))
        .route("/v1/auth/apple", post(signin::apple))
        .route("/v1/auth/signout", post(signin::sign_out))
        .route("/v1/me", get(signin::me).put(signin::update_me).delete(signin::erase_family))
        .route("/v1/me/plan", get(crate::plans::mine))
        .route("/v1/me/billing", get(crate::billing::mine))
        .route("/v1/me/billing/subscribe", post(crate::billing::subscribe))
        .route("/v1/me/billing/month", post(crate::billing::month))
        .route("/v1/me/billing/cancel", post(crate::billing::cancel))
        .route("/v1/me/billing/refund", post(crate::billing::refund))
        .route("/v1/me/billing/refresh", post(crate::billing::refresh))
        .route("/v1/me/billing/redeem", post(crate::billing::redeem))
        .route("/v1/payments/webhook", post(crate::billing::webhook).layer(DefaultBodyLimit::max(16_384)))
        .route("/v1/store/catalog", get(crate::billing::catalog))
        .route("/v1/store/orders", post(crate::billing::device_order))
        .route("/v1/store/order", get(crate::billing::order_status))
        .route(
            "/v1/store/complaints",
            post(crate::complaints::store).layer(DefaultBodyLimit::max(crate::complaints::BODY_BYTES)),
        )
        .route(
            "/v1/admin/settings/primary-pace",
            get(crate::primary_pace::get).put(crate::primary_pace::update),
        )
        .route(
            "/v1/admin/settings/family-limits",
            get(crate::family_limits::get).put(crate::family_limits::update),
        )
        .route(
            "/v1/admin/settings/spanish-tutor-voice",
            get(crate::tutor_voice::get).put(crate::tutor_voice::update),
        )
        .route("/v1/admin/orders", get(crate::billing::orders))
        // Aule's team: the families, their plans, and who is in a session now
        .route("/v1/admin/families", get(crate::plans::families))
        .route("/v1/admin/families/{family_id}", get(crate::team::family))
        .route(
            "/v1/admin/families/{family_id}/grant",
            post(crate::plans::grant).delete(crate::plans::ungrant),
        )
        .route(
            "/v1/admin/families/{family_id}/beta",
            post(crate::plans::accept_beta).delete(crate::plans::revoke_beta),
        )
        .route("/v1/admin/tiers", get(crate::plans::list_tiers))
        .route("/v1/admin/tiers/{tier_id}", put(crate::plans::put_tier))
        .route(
            "/v1/admin/families/{family_id}/hearing",
            put(crate::hearing::choose).delete(crate::hearing::clear),
        )
        .route(
            "/v1/admin/families/{family_id}/session-duration",
            get(crate::session_duration::get)
                .put(crate::session_duration::set)
                .delete(crate::session_duration::clear),
        )
        .route("/v1/admin/families/{family_id}/sessions", get(crate::team::family_sessions))
        .route("/v1/admin/families/{family_id}/notices", get(crate::team::family_notices))
        .route("/v1/admin/sessions/open", get(crate::team::open_sessions))
        .route(
            "/v1/admin/teacher",
            post(crate::teacher::console).layer(DefaultBodyLimit::max(crate::teacher::BODY_BYTES)),
        )
        .route(
            "/v1/agent/session/teacher",
            post(crate::teacher::agent).layer(DefaultBodyLimit::max(crate::teacher::BODY_BYTES)),
        )
        // A team member's own passkeys for the console, from a session the
        // team's sign-in opened (auth::TeamMember)
        .route(
            "/v1/admin/passkeys",
            get(passkeys::list).post(passkeys::register).layer(DefaultBodyLimit::max(passkeys::BODY_BYTES)),
        )
        .route("/v1/admin/passkeys/options", post(passkeys::register_options))
        .route("/v1/admin/passkeys/{passkey_id}", delete(passkeys::delete))
        .route("/v1/notices", get(notices::list))
        .route(
            "/v1/notices/unsubscribe",
            post(crate::unsubscribe::unsubscribe).layer(DefaultBodyLimit::max(1024)),
        )
        .route("/v1/notices/{notice_id}/read", post(notices::mark_read))
        .route("/v1/push/tokens", put(push::register).delete(push::unregister))
        // Devices: made by the operator, claimed by a guardian
        .route("/v1/devices", post(devices::register).get(devices::list))
        .route("/v1/devices/claim", post(devices::claim))
        .route("/v1/devices/{device_id}", put(devices::assign).delete(devices::release))
        .route("/v1/firmware", post(devices::publish_firmware))
        // What a device itself calls: it proves who it is by signing
        .route("/ota/", post(devices::check_in))
        .route("/ota/activate", post(devices::activate))
        .route("/ota/session", post(devices::start_session))
        // What the device bridge asks before it joins a device to its room
        // (not one of the devices' Worker's routes: only this machine reaches it)
        .route("/ota/session/check", get(devices::session_check))
        // Agent API, one session per token
        .route("/v1/agent/session/flags", post(sessions::agent_flag))
        .route("/v1/agent/session", get(sessions::agent_start))
        .route("/v1/agent/session/turns", post(sessions::agent_turns))
        .route("/v1/agent/session/end", post(sessions::agent_end))
        .route("/v1/agent/session/exercises", post(practice::pose))
        .route("/v1/agent/session/homework/verify", post(practice::verify_homework))
        .route("/v1/agent/session/homework/read", post(practice::read_homework))
        .route("/v1/agent/session/answers", post(practice::answer))
        .route("/v1/agent/session/board/check", post(board::check))
        .route("/v1/agent/session/said", post(engine::said))
        .route("/v1/agent/session/homework", post(engine::homework))
        .with_state(state)
}

/// Whether the platform can answer, and which build it is. It listens on
/// loopback only; the team's console shows the build to the team.
async fn health(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    state.db.ping().await?;
    Ok(Json(json!({
        "ok": true,
        "version": crate::VERSION,
        "commit": state.config.commit,
        "supervisor": state.llm.is_some(),
        "embeddings": state.embedder.is_some(),
        "livekit": state.config.livekit.is_some(),
    })))
}

/// What the child knows now and what the learner model would work on next.
async fn child_skills(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    let child = child_for(&state.db, &caller, child_id).await?;
    let now = crate::when::now();
    let trace = learning::trace_child(&state.db, child_id, now).await?;
    let catalog = learning::catalog(&state.db).await?;
    let next = learning::candidates(&trace.skills, &catalog, child.grade.as_deref(), now);
    // What the summary's email tells the family to reinforce, over every session.
    let missed = learning::missed(&state.db, child_id, None).await?;
    let reinforce = learning::to_reinforce(&trace.skills, &missed, &catalog, learning::TO_REINFORCE);
    let mut answer =
        json!({ "ability": trace.ability, "skills": trace.skills, "next": next, "reinforce": reinforce });
    if let Some(levels) = engine::first::levels(&state.db, child_id).await? {
        answer["screening"] = levels;
    }
    Ok(Json(answer))
}

#[derive(Deserialize)]
struct AttemptsInput {
    attempts: Vec<NewAttempt>,
    /// "guardian" for answers a guardian reports, "import" for past records.
    source: String,
}

async fn record_attempts(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
    Input(body): Input<AttemptsInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    // Only the operator can import past records.
    let source = if caller.guardian_id().is_some() { "guardian" } else { body.source.as_str() };
    if !["guardian", "import"].contains(&source) {
        return Err(ApiError::bad_request("source must be guardian or import"));
    }
    if body.attempts.is_empty() || body.attempts.len() > 500 {
        return Err(ApiError::bad_request("send 1 to 500 attempts"));
    }
    child_for(&state.db, &caller, child_id).await?;
    let recorded =
        learning::record(&state.db, child_id, None, source, &body.attempts, crate::when::now()).await?;
    Ok((StatusCode::CREATED, Json(json!({ "recorded": recorded }))))
}

#[derive(Deserialize)]
struct CorrectionInput {
    skill_id: String,
    /// Chance, from 0 to 1, that the child gets an average question right.
    level: f64,
}

/// A guardian or teacher overrides the model: "they already know this".
async fn record_correction(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
    Input(body): Input<CorrectionInput>,
) -> ApiResult<StatusCode> {
    if !is_slug(&body.skill_id) || !(0.0..=1.0).contains(&body.level) {
        return Err(ApiError::bad_request("skill_id must be a valid id and level a number from 0 to 1"));
    }
    child_for(&state.db, &caller, child_id).await?;
    <crate::entity::correction::Entity as sea_orm::EntityTrait>::insert(
        crate::entity::correction::ActiveModel {
            id: sea_orm::ActiveValue::Set(Uuid::now_v7()),
            child_id: sea_orm::ActiveValue::Set(child_id),
            skill_id: sea_orm::ActiveValue::Set(body.skill_id.clone()),
            level: sea_orm::ActiveValue::Set(body.level),
            at: sea_orm::ActiveValue::Set(crate::when::now()),
            ..Default::default()
        },
    )
    .exec_without_returning(&state.db)
    .await?;
    Ok(StatusCode::CREATED)
}

#[derive(Deserialize)]
struct MemoryQuery {
    #[serde(default)]
    groups: bool,
    before: Option<String>,
    #[serde(default)]
    query: String,
    #[serde(default)]
    limit: Option<i64>,
}

/// What is remembered about the child: the closest to `query`, or the latest.
async fn child_memories(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
    Query(params): Query<MemoryQuery>,
) -> ApiResult<Json<Value>> {
    child_for(&state.db, &caller, child_id).await?;
    let limit = params.limit.unwrap_or(20).clamp(1, 100);
    if params.groups && params.query.is_empty() {
        let before = params
            .before
            .map(|cursor| {
                cursor
                    .split_once('~')
                    .and_then(|(at, id)| Some((crate::when::parse(at)?, id.parse().ok()?)))
                    .ok_or_else(|| ApiError::bad_request("invalid memory cursor"))
            })
            .transpose()?;
        let page = memory::family_groups(&state.db, child_id, limit, before).await?;
        return Ok(Json(json!(page)));
    }
    let memories =
        memory::recall(&state.db, state.embedder.as_deref(), child_id, &params.query, limit).await?;
    Ok(Json(json!({ "memories": memories })))
}

async fn forget_memory(
    caller: Caller,
    State(state): State<AppState>,
    Path((child_id, memory_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    child_for(&state.db, &caller, child_id).await?;
    if memory::forget(&state.db, child_id, memory_id).await? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::NotFound("memory"))
    }
}

#[derive(serde::Serialize)]
struct ReviewRow {
    session_id: Uuid,
    summary: String,
    next_step: Option<String>,
    flags: Vec<String>,
    #[serde(with = "crate::when::rfc3339")]
    created_at: OffsetDateTime,
}

async fn child_reviews(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    child_for(&state.db, &caller, child_id).await?;
    use crate::entity::session_review;
    use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
    let reviews: Vec<ReviewRow> = session_review::Entity::find()
        .filter(session_review::Column::ChildId.eq(child_id))
        .order_by_desc(session_review::Column::CreatedAt)
        .limit(20)
        .all(&state.db)
        .await?
        .into_iter()
        .map(|row| ReviewRow {
            session_id: row.session_id,
            summary: row.guardian_summary,
            next_step: row.next_step,
            flags: row.flags,
            created_at: row.created_at,
        })
        .collect();
    Ok(Json(json!({ "reviews": reviews })))
}

#[derive(Deserialize)]
struct SessionListQuery {
    #[serde(default)]
    limit: Option<String>,
}

/// How many of a child's sessions to answer with: 20 unless asked, 1 to 50.
fn session_list_limit(asked: Option<&str>) -> ApiResult<u64> {
    match asked.map(str::parse::<u64>) {
        None => Ok(20),
        Some(Ok(limit @ 1..=50)) => Ok(limit),
        Some(_) => Err(ApiError::bad_request("limit must be 1 to 50")),
    }
}

/// A child's sessions, newest first, for the family's app: every one, the one
/// going on now and those that never started included, so a session still open
/// can be seen and ended. How each one stands and what it was for, as its kind
/// and subject: never the topic or day typed for it, the review's words or
/// anything said. Only the child's own guardians ask for it; the team reads a
/// family's sessions on its own page (`team::family_sessions`).
async fn child_sessions(
    guardian: Guardian,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
    Query(params): Query<SessionListQuery>,
) -> ApiResult<Json<Value>> {
    let limit = session_list_limit(params.limit.as_deref())?;
    let caller = Caller::Guardian { id: guardian.id, family_id: guardian.family_id };
    child_for(&state.db, &caller, child_id).await?;
    use crate::entity::session;
    use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
    let sessions: Vec<Value> = session::Entity::find()
        .filter(session::Column::ChildId.eq(child_id))
        .filter(session::Column::Audience.eq("child"))
        .order_by_desc(session::Column::CreatedAt)
        .order_by_desc(session::Column::Id)
        .limit(limit)
        .all(&state.db)
        .await?
        .into_iter()
        .map(|row| {
            let objective = row.objective.as_ref();
            let kind = objective.and_then(|objective| objective.get("kind")?.as_str());
            let subject = objective.and_then(|objective| objective.get("subject")?.as_str());
            json!({
                "id": row.id,
                "status": row.status,
                "created_at": crate::when::json(row.created_at),
                "started_at": crate::when::json(row.started_at),
                "ended_at": crate::when::json(row.ended_at),
                "end_reason": row.end_reason,
                "engine": row.engine,
                "language": row.language,
                "objective": kind.map(|kind| json!({ "kind": kind, "subject": subject })),
                "on_device": row.device_id.is_some(),
                "reviewed": row.reviewed_at.is_some(),
            })
        })
        .collect();
    Ok(Json(json!({ "sessions": sessions })))
}

#[derive(Deserialize)]
struct SessionsQuery {
    #[serde(default)]
    limit: Option<i64>,
}

/// The child's latest sessions, newest first, as facts a guardian can be shown,
/// on the playground's home, where a child lands too: when, how long, what for,
/// the skills by their catalog name, the exercises tried and got right, the
/// questions of a screening, the breaks and how each ended. Never what was
/// said: no topic or date typed for it, no review, no transcript, no count of
/// turns or characters, and no id.
///
/// A screening's questions are counted apart, and without how many were right:
/// they find a level, with no right or wrong said, and a session of five of
/// them once read as «5 ejercicios» to a family whose child had done none.
async fn child_session_facts(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
    Query(params): Query<SessionsQuery>,
) -> ApiResult<Json<Value>> {
    child_for(&state.db, &caller, child_id).await?;
    use sea_orm::{ConnectionTrait, DbBackend, DbErr, Statement};
    let limit = params.limit.unwrap_or(3).clamp(1, 10);
    let rows = state
        .db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select s.started_at, s.end_reason, s.breaks,
                    s.objective->>'kind' as kind, s.objective->>'subject' as subject,
                    -- One the housekeeping closed hours later has no known length.
                    case when s.ended_at < s.created_at + make_interval(hours => $3)
                         then extract(epoch from (s.ended_at - s.started_at))::float8 end as seconds,
                    -- The tutor's exercises are rows of session_exercises (their `tutor`
                    -- attempts would count them twice); the engine's are its attempts.
                    (select count(*) from session_exercises x
                      where x.session_id = s.id and x.status in ('correct', 'failed'))
                    + (select count(*) from attempts a
                      where a.child_id = $1 and a.session_id = s.id and a.source = 'engine'
                        and s.engine_start -> 'first_session' is null
                        and coalesce(a.question_id, '') <> all(string_to_array($4, ','))) as tried,
                    (select count(*) from session_exercises x
                      where x.session_id = s.id and x.status = 'correct')
                    + (select count(*) from attempts a
                      where a.child_id = $1 and a.session_id = s.id and a.source = 'engine'
                        and coalesce(a.question_id, '') <> all(string_to_array($4, ','))
                        and s.engine_start -> 'first_session' is null
                        and a.correct) as right_ones,
                    (select count(*) from attempts a
                      where a.child_id = $1 and a.session_id = s.id and a.source = 'engine'
                        and (s.engine_start -> 'first_session' is not null
                          or a.question_id = any(string_to_array($4, ',')))) as screening,
                    -- From any attempt of the session, the review's too, but only by
                    -- catalog name: an id outside the catalog is left out.
                    coalesce((select jsonb_agg(k.name order by k.first) from (
                        select sk.name, min(src.at) as first
                        from (select skill_id, created_at as at from session_exercises
                               where session_id = s.id and skill_id is not null
                              union all
                              select skill_id, at from attempts where child_id = $1 and session_id = s.id) src
                        join skills sk on sk.id = src.skill_id
                        group by sk.name order by first limit 3) k), '[]'::jsonb) as skills
             from sessions s
             where s.child_id = $1 and s.audience = 'child' and s.status = 'ended'
               and not s.learning_erased
               and s.started_at is not null and s.ended_at is not null
             order by s.started_at desc
             limit $2",
            [
                child_id.into(),
                limit.into(),
                crate::jobs::STALE_SESSION_HOURS.into(),
                // No id of the bank has a comma.
                engine::screening_questions(state.bank.as_deref()).join(",").into(),
            ],
        ))
        .await?;
    let sessions: Vec<Value> = rows
        .iter()
        .map(|row| {
            let kind: Option<String> = row.try_get("", "kind")?;
            let subject: Option<String> = row.try_get("", "subject")?;
            Ok(json!({
                "started_at": crate::when::json(row.try_get::<OffsetDateTime>("", "started_at")?),
                "seconds": row.try_get::<Option<f64>>("", "seconds")?,
                "end_reason": row.try_get::<Option<String>>("", "end_reason")?,
                "breaks": row.try_get::<i32>("", "breaks")?,
                "objective": kind.map(|kind| json!({ "kind": kind, "subject": subject })),
                "exercises": {
                    "tried": row.try_get::<i64>("", "tried")?,
                    "right": row.try_get::<i64>("", "right_ones")?,
                },
                "screening": row.try_get::<i64>("", "screening")?,
                "skills": row.try_get::<Value>("", "skills")?,
            }))
        })
        .collect::<Result<_, DbErr>>()?;
    Ok(Json(json!({ "sessions": sessions })))
}

#[derive(Deserialize)]
struct SkillsInput {
    skills: Vec<Skill>,
}

async fn put_skills(
    _: Operator,
    State(state): State<AppState>,
    Input(body): Input<SkillsInput>,
) -> ApiResult<Json<Value>> {
    if body.skills.len() > 2000 {
        return Err(ApiError::bad_request("at most 2000 skills per request"));
    }
    Ok(Json(json!({ "stored": learning::upsert_skills(&state.db, &body.skills).await? })))
}

async fn get_skills(_: Caller, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    Ok(Json(json!({ "skills": learning::catalog(&state.db).await? })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_childs_session_list_is_twenty_long_unless_asked_from_one_to_fifty() {
        assert_eq!(session_list_limit(None).unwrap(), 20);
        for (asked, limit) in [("1", 1), ("20", 20), ("50", 50)] {
            assert_eq!(session_list_limit(Some(asked)).unwrap(), limit, "{asked}");
        }
        for asked in ["0", "51", "-1", "abc", "", " 5", "5.0", "99999999999999999999"] {
            assert!(session_list_limit(Some(asked)).is_err(), "{asked}");
        }
    }
}
