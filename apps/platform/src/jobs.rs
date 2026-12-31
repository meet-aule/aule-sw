//! Work that happens outside a request, in the worker process: the review of
//! a finished session and the housekeeping that keeps data from outliving its
//! purpose. Jobs live in Postgres, so they commit together with the change
//! that caused them and no broker is needed.

use std::collections::HashMap;
use std::time::Duration;

use sea_orm::ActiveValue::Set;
use sea_orm::{
    ConnectionTrait, DatabaseConnection, DbBackend, DbErr, EntityTrait, Statement, TransactionTrait,
};
use serde_json::Value;
use tokio::time::Instant;
use uuid::Uuid;

use crate::entity::job;
use crate::state::AppState;
use crate::{events, sessions};

pub const REVIEW_SESSION: &str = "review_session";
/// Queued by a review: the plan for the child's next session (see `ahead`).
pub const PLAN_AHEAD: &str = "plan_ahead";
const REPAIR_EMBEDDINGS: &str = "repair_embeddings";
const MAX_ATTEMPTS: i32 = 5;
/// Hours a transcript survives a session whose review keeps failing, when the
/// guardian did not agree to keep transcripts.
const UNREVIEWED_TRANSCRIPT_HOURS: i32 = 2;
/// Hours after which a session that never reported its end is closed, when
/// LiveKit could not say its tutor was gone (`close_lost_agents`).
pub const STALE_SESSION_HOURS: i32 = 3;
/// How often the worker asks LiveKit whether each open session's tutor is
/// still in its room.
pub const AGENT_CHECK_EVERY: Duration = Duration::from_secs(15);
/// How long a session's room may be seen without its tutor before the session
/// is closed as `agent_lost`: longer than a tutor takes to join a room just
/// opened, and than it takes to report an end it is already reporting.
pub const AGENT_LOST_AFTER: Duration = Duration::from_secs(30);

/// Queues a job, in the caller's transaction.
pub async fn enqueue(db: &impl ConnectionTrait, kind: &str, payload: &Value) -> Result<(), sea_orm::DbErr> {
    job::Entity::insert(job::ActiveModel {
        kind: Set(kind.to_string()),
        payload: Set(payload.clone()),
        ..Default::default()
    })
    .exec_without_returning(db)
    .await?;
    Ok(())
}

/// Takes the next due job, hiding it from other workers for five minutes.
async fn claim(db: &DatabaseConnection) -> Result<Option<(i64, String, Value, i32)>, DbErr> {
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "update jobs set locked_until = now() + interval '5 minutes', attempts = attempts + 1
             where id = (
                 select id from jobs
                 where done_at is null and run_at <= now() and attempts < $1
                   and (locked_until is null or locked_until < now())
                 order by (kind = $2), run_at, id for update skip locked limit 1
             )
             returning id, kind, payload, attempts",
            [MAX_ATTEMPTS.into(), REPAIR_EMBEDDINGS.into()],
        ))
        .await?;
    row.map(|row| {
        Ok((
            row.try_get("", "id")?,
            row.try_get("", "kind")?,
            row.try_get("", "payload")?,
            row.try_get("", "attempts")?,
        ))
    })
    .transpose()
}

async fn run(state: &AppState, kind: &str, payload: &Value) -> Result<(), String> {
    let id = |key: &str| -> Result<Uuid, String> {
        payload[key].as_str().and_then(|id| id.parse().ok()).ok_or_else(|| format!("{kind} needs {key}"))
    };
    let payment_id = || payload["payment_id"].as_str().ok_or("missing payment id");
    let done = match kind {
        REPAIR_EMBEDDINGS => {
            if let Some(embedder) = state.embedder.as_deref() {
                // Stay well inside the interval between room checks. During
                // an outage, reviews and safety events still take precedence.
                let repair = crate::memory::repair_missing(&state.db, embedder, id("child_id")?);
                let restored = tokio::time::timeout(Duration::from_secs(8), repair)
                    .await
                    .map_err(|_| "memory vector repair timed out".to_string())?
                    .map_err(|error| error.to_string())?;
                tracing::info!(restored, "memory vector repair finished");
            }
            return Ok(());
        }
        "compact_memories" => {
            sqlx::query("select compact_child_memories($1)")
                .bind(id("child_id")?)
                .execute(&state.pool)
                .await
                .map_err(|e| e.to_string())?;
            return Ok(());
        }
        REVIEW_SESSION => sessions::review_session(state, id("session_id")?).await,
        PLAN_AHEAD => sessions::plan_ahead(state, id("session_id")?).await,
        crate::alerts::CONSOLE_OPENED => crate::alerts::tell_console_opened(state, payload).await,
        crate::alerts::AI_REPORTED => crate::alerts::tell_ai_report(state, payload).await,
        crate::billing::RECONCILE => crate::billing::reconcile(state, payload).await,
        crate::billing::ORDER_NOTICE => crate::billing::send_order_notice(state, payment_id()?).await,
        crate::billing::RECEIPT => crate::billing::send_receipt(state, payment_id()?).await,
        crate::billing::REMINDER => crate::billing::send_reminder(state, payload).await,
        crate::billing::CHARGE_REMINDER => crate::billing::send_charge_reminder(state, payload).await,
        other => return Err(format!("unknown job kind {other}")),
    };
    done.map_err(|error| match error {
        crate::error::ApiError::Internal(detail) => detail,
        other => other.to_string(),
    })
}

/// Runs one job if one is due. Returns whether there was one.
pub async fn work_once(state: &AppState) -> Result<bool, DbErr> {
    let Some((id, kind, payload, attempts)) = claim(&state.db).await? else { return Ok(false) };
    match run(state, &kind, &payload).await {
        Ok(()) => {
            // Some work is queued again with the same payload (a payment's
            // reconcile, every 15 minutes). Once it is done, its earlier jobs
            // that ran out of attempts are moot: they are closed with it and
            // keep their error, instead of reading as failing for good.
            state
                .db
                .execute_raw(Statement::from_sql_and_values(
                    DbBackend::Postgres,
                    "with done as (
                         update jobs set done_at = now(), locked_until = null, last_error = null
                         where id = $1 returning id, kind, payload
                     )
                     update jobs set done_at = now() from done
                     where jobs.kind = done.kind and jobs.payload = done.payload and jobs.id <> done.id
                       and jobs.done_at is null and jobs.attempts >= $2",
                    [id.into(), MAX_ATTEMPTS.into()],
                ))
                .await?;
        }
        Err(error) => {
            tracing::warn!(job = id, %kind, attempts, %error, "job failed");
            // Wait longer after each failure: 1, 4, 9, 16 minutes.
            state
                .db
                .execute_raw(Statement::from_sql_and_values(
                    DbBackend::Postgres,
                    "update jobs set locked_until = null, last_error = $2,
                       run_at = now() + make_interval(mins => $3) where id = $1",
                    [
                        id.into(),
                        error.chars().take(500).collect::<String>().into(),
                        (attempts * attempts).into(),
                    ],
                ))
                .await?;
        }
    }
    Ok(true)
}

/// Deletes what has outlived its purpose and closes what was left open.
pub async fn housekeeping(state: &AppState) -> Result<(), DbErr> {
    let db = &state.db;
    let stale = db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select id from sessions where status <> 'ended' and created_at < now() - make_interval(hours => $1)",
            [STALE_SESSION_HOURS.into()],
        ))
        .await?;
    for row in stale {
        let session_id: Uuid = row.try_get("", "id")?;
        sessions::end_session(db, session_id, "device_offline").await?;
    }

    crate::improvement::hide_names(db, UNREVIEWED_TRANSCRIPT_HOURS).await?;

    // What the student said, the turns and what went into the session engine,
    // goes after its time. Only the turns are kept longer to improve.
    for (table, longer) in [("session_turns", "sessions.kept_to_improve"), ("session_engine_inputs", "false")]
    {
        let deleted = db
            .execute_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                format!(
                    "delete from {table} using sessions
                     where {table}.session_id = sessions.id and sessions.status = 'ended'
                       and sessions.ended_at < now() - make_interval(hours =>
                           case when sessions.keep_transcript and {longer} then $3
                                when sessions.keep_transcript then $1 else $2 end)"
                ),
                [
                    (state.config.transcript_hours as i32).into(),
                    UNREVIEWED_TRANSCRIPT_HOURS.into(),
                    (crate::improvement::HOURS as i32).into(),
                ],
            ))
            .await?
            .rows_affected();
        if table == "session_turns" && deleted > 0 {
            tracing::info!(turns = deleted, "transcripts past their time were deleted");
        }
    }

    for expired in [
        "delete from session_guidance using sessions
         where session_guidance.session_id = sessions.id and sessions.reviewed_at < now() - interval '1 day'",
        "delete from jobs where done_at < now() - interval '7 days'",
        "delete from outbox where delivered_at < now() - interval '30 days'",
        "delete from login_codes where expires_at < now() - interval '1 hour'",
        "delete from guardian_sessions where expires_at < now()",
        "delete from device_claims where expires_at < now()",
    ] {
        db.execute_raw(Statement::from_string(DbBackend::Postgres, expired)).await?;
    }
    db.execute_raw(Statement::from_string(DbBackend::Postgres,
        "insert into jobs(kind,payload)
         select 'compact_memories', jsonb_build_object('child_id',child_id,'day',(now() at time zone 'UTC')::date)
         from memories group by child_id having count(*) > 1 on conflict do nothing"
    )).await?;
    if state.embedder.is_some() {
        // Schedule at most one new batch per sweep, even with concurrent
        // workers. A child waiting for a retry must not block another.
        let txn = db.begin().await?;
        txn.execute_raw(Statement::from_string(
            DbBackend::Postgres,
            "select pg_advisory_xact_lock(hashtextextended('repair_embeddings', 0))",
        ))
        .await?;
        txn.execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "insert into jobs (kind,payload)
             select $1, jsonb_build_object('child_id', m.child_id) from memories m
             where m.embedding is null
               and not exists (select 1 from jobs where kind=$1 and done_at is null
                   and payload->>'child_id' = m.child_id::text
                   and (attempts < $2 or run_at > now() - interval '30 minutes'))
               and (m.session_id is null or exists (
                   select 1 from sessions s where s.id=m.session_id and s.child_id=m.child_id and s.use_memory))
               and (select granted from consent_records where child_id=m.child_id and purpose='memory'
                    order by created_at desc,id desc limit 1)
             order by m.created_at, m.id limit 1",
            [REPAIR_EMBEDDINGS.into(), MAX_ATTEMPTS.into()],
        )).await?;
        txn.commit().await?;
    }
    Ok(())
}

/// Open sessions whose room was seen without its tutor, and since when.
/// Lost at a restart, which only delays a close.
pub type Unattended = HashMap<Uuid, Instant>;

/// Closes each open session whose tutor has been gone from its room for
/// `AGENT_LOST_AFTER`, seen at two checks at least that far apart: an agent
/// that crashed or whose worker restarted never says the session ended, and
/// until it is closed the family cannot start another and a device would
/// rejoin a room nobody serves. A session is closed only on LiveKit's word:
/// when LiveKit cannot say, nothing is closed and the wait starts again.
/// Returns how many sessions were closed.
pub async fn close_lost_agents(
    state: &AppState,
    unattended: &mut Unattended,
    now: Instant,
) -> Result<usize, DbErr> {
    let Some(rooms) = state.rooms.as_ref() else { return Ok(0) };
    let open = state
        .db
        .query_all_raw(Statement::from_string(
            DbBackend::Postgres,
            "select id, room from sessions where status <> 'ended' order by created_at",
        ))
        .await?;
    let mut still_open = Vec::with_capacity(open.len());
    let mut closed = 0;
    for row in open {
        let session_id: Uuid = row.try_get("", "id")?;
        let room: String = row.try_get("", "room")?;
        match rooms.tutor_in(&room).await {
            Ok(true) => {
                unattended.remove(&session_id);
            }
            Ok(false) => {
                let since = *unattended.entry(session_id).or_insert(now);
                if now.duration_since(since) < AGENT_LOST_AFTER {
                    still_open.push(session_id);
                } else if sessions::end_session(&state.db, session_id, "agent_lost").await? {
                    tracing::warn!(%session_id, "the tutor left the session's room without ending it: closed");
                    closed += 1;
                }
            }
            Err(error) => {
                // One answer LiveKit cannot give says the others would fail too.
                tracing::warn!(%error, "LiveKit could not say whether the tutors are in their rooms");
                unattended.clear();
                return Ok(closed);
            }
        }
    }
    unattended.retain(|session_id, _| still_open.contains(session_id));
    Ok(closed)
}

pub async fn run_worker(state: AppState) {
    // Slow SMTP must not delay session reviews, safety events or room checks.
    tokio::join!(run_jobs(&state), timed_notices(&state));
}

/// The mails that go at a time of their own, not when something happens.
async fn timed_notices(state: &AppState) {
    loop {
        // The class first: its reminder is of no use once it has started.
        if let Err(error) = crate::notices::tell_class_days(state, crate::when::now()).await {
            tracing::error!(%error, "class day reminders could not be processed");
        }
        if let Err(error) = crate::notices::tell_trials_over(state).await {
            tracing::error!(%error, "trial end notices could not be processed");
        }
        tokio::time::sleep(Duration::from_secs(60)).await;
    }
}

async fn run_jobs(state: &AppState) {
    let mut last_housekeeping = tokio::time::Instant::now() - Duration::from_secs(3600);
    let mut last_agent_check = tokio::time::Instant::now() - AGENT_CHECK_EVERY;
    let mut unattended = Unattended::new();
    loop {
        if last_agent_check.elapsed() >= AGENT_CHECK_EVERY {
            if let Err(error) = close_lost_agents(state, &mut unattended, Instant::now()).await {
                tracing::error!(%error, "sessions without their tutor could not be checked");
            }
            last_agent_check = tokio::time::Instant::now();
        }
        if last_housekeeping.elapsed() >= Duration::from_secs(60) {
            if let Err(error) = housekeeping(state).await {
                tracing::error!(%error, "housekeeping failed");
            }
            if let Err(error) = crate::billing::schedule(state).await {
                tracing::error!(%error, "billing reconciliation could not be scheduled");
            }
            last_housekeeping = tokio::time::Instant::now();
        }
        let worked = match (work_once(state).await, events::deliver_once(state).await) {
            (Ok(job), Ok(event)) => Ok(job || event),
            (Err(error), _) | (_, Err(error)) => Err(error),
        };
        match worked {
            Ok(true) => {}
            Ok(false) => tokio::time::sleep(Duration::from_secs(2)).await,
            Err(error) => {
                tracing::error!(%error, "the worker could not reach the database");
                tokio::time::sleep(Duration::from_secs(10)).await;
            }
        }
    }
}
