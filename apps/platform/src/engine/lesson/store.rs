//! Selection runs under the existing child lock. Each answer and the new
//! revision of its question commit together under the session lock.

use aule_core::texto::normalizar;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect, TransactionTrait,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;

use super::{Bank, Phase, Progress, Reading, Runner};
use crate::auth::Session;
use crate::entity::{attempt, child, session};
use crate::error::{ApiError, ApiResult};
use crate::families::Child;
use crate::state::AppState;
use crate::{learning, when};

impl Bank {
    /// An unambiguous, whole topic, never a word buried in a longer request.
    pub(super) fn requested(&self, grade: &str, topic: &str) -> Option<&str> {
        let text = normalizar(topic);
        let mut found =
            self.routes.iter().filter(|(_, r)| r.grade.as_str() <= grade && r.aliases.contains(&text));
        let best = found.by_ref().map(|(_, r)| &r.grade).max()?;
        let mut matches = self.routes.iter().filter(|(_, r)| &r.grade == best && r.aliases.contains(&text));
        let (id, _) = matches.next()?;
        matches.next().is_none().then_some(id.as_str())
    }

    pub(super) fn suggested<'a>(
        &self,
        grade: &str,
        latest: &'a [attempt::Model],
        declined: Option<&str>,
    ) -> Option<&'a str> {
        let mut considered = BTreeSet::new();
        latest.iter().find_map(|row| {
            let skill = row.skill_id.as_str();
            if !considered.insert(skill) || row.correct || declined == Some(skill) {
                return None;
            }
            self.routes.get(skill).filter(|r| r.grade.as_str() <= grade).map(|_| skill)
        })
    }
}

pub(crate) async fn pick(
    state: &AppState,
    db: &impl ConnectionTrait,
    child: &Child,
    objective: Option<&Value>,
    full_course: bool,
) -> ApiResult<Option<Value>> {
    let Some(grade) = child.grade.as_deref().filter(|s| learning::is_grade(s)) else { return Ok(None) };
    let bank = &state.practice_bank;
    if !bank.active() {
        return Ok(None);
    }
    let mut requested = None;
    if let Some(objective) = objective {
        if objective["kind"] != "explore"
            || objective["subject"].as_str().is_some_and(|subject| subject != super::super::BANK_SUBJECT)
        {
            return Ok(None);
        }
        if let Some(topic) = objective["topic"].as_str().filter(|s| !s.trim().is_empty()) {
            if full_course && state.bank.as_ref().is_some_and(|b| super::super::course_title(topic, &b.tema))
            {
                return Ok(None);
            }
            let Some(id) = bank.requested(grade, topic) else { return Ok(None) };
            requested = Some(id);
        } else if objective["subject"] != super::super::BANK_SUBJECT {
            return Ok(None);
        }
    }
    let last = session::Entity::find()
        .filter(session::Column::ChildId.eq(child.id))
        .filter(session::Column::Audience.eq("child"))
        .filter(session::Column::LearningErased.eq(false))
        .filter(session::Column::StartedAt.is_not_null())
        .order_by_desc(session::Column::StartedAt)
        .one(db)
        .await?;
    // Leave the child's first open meeting to the normal onboarding.
    if requested.is_none() && last.is_none() {
        return Ok(None);
    }
    let previous = last.and_then(|row| row.engine_start);
    let declined = previous
        .as_ref()
        .map(|s| &s["skill_practice"])
        .filter(|p| p["declined"] == true)
        .and_then(|p| p["skill"].as_str());
    let mut query=attempt::Entity::find().filter(attempt::Column::ChildId.eq(child.id))
        .filter(attempt::Column::Source.is_in(["engine","tutor"]))
        .filter(attempt::Column::EvaluatorRevision.is_not_null())
        .filter(attempt::Column::At.lte(when::now()))
        .filter(Expr::cust("not exists (select 1 from corrections c where c.child_id = attempts.child_id and c.skill_id = attempts.skill_id and c.at >= attempts.at)"));
    if let Some(id) = requested {
        query = query.filter(attempt::Column::SkillId.eq(id));
    }
    let history = query
        .order_by_desc(attempt::Column::At)
        .order_by_desc(attempt::Column::Id)
        .limit(256)
        .all(db)
        .await?;
    // With nothing asked for, the plan the family is shown says what comes next.
    // A topic of it with no guided practice is the tutor's to teach.
    let catalog = learning::catalog(db).await?;
    let planned = if requested.is_none() {
        let (trace, _) = learning::trace_within(db, child.id, when::now()).await?;
        let next = super::super::first::next_topics(state, db, child.id, &trace.skills, &catalog).await?;
        next.first().map(|skill| skill.id.as_str())
    } else {
        None
    };
    let guided = |skill: &&str| {
        declined != Some(*skill) && bank.routes.get(*skill).is_some_and(|route| route.grade.as_str() <= grade)
    };
    let chosen = match (requested, planned) {
        (Some(skill), _) => Some(skill),
        (None, Some(skill)) => Some(skill).filter(guided),
        (None, None) => bank.suggested(grade, &history, declined),
    };
    let Some(skill) = chosen else { return Ok(None) };
    let latest = history
        .iter()
        .filter(|row| row.skill_id == skill)
        .filter_map(|row| row.question_id.clone())
        .collect::<Vec<_>>();
    let progress = Progress::new(skill, &bank.routes[skill], &latest);
    Ok(Some(json!({"skill_practice":progress})))
}

fn restore<'a>(state: &'a AppState, start: Option<Value>) -> ApiResult<Runner<'a>> {
    let conflict = || ApiError::Conflict("practice has changed");
    let program = state.practice_bank.program.as_ref().ok_or_else(conflict)?;
    let progress: Progress = serde_json::from_value(
        start.and_then(|mut s| s.get_mut("skill_practice").map(Value::take)).ok_or_else(conflict)?,
    )
    .map_err(|_| conflict())?;
    let route =
        state.practice_bank.routes.get(&progress.skill).filter(|r| progress.valid(r)).ok_or_else(conflict)?;
    Ok(Runner { program, route, progress })
}

// As in the first meeting, read only unresolved speech before taking the lock.
// update rechecks the revision, active session and care response after the await.
async fn understand(state: &AppState, room: &Session, text: &str, revision: u64) -> ApiResult<Reading> {
    if !state.intents.on() || !room.engine || text.trim().is_empty() || text.chars().count() > 500 {
        return Ok(Reading::default());
    }
    let Some(row) = session::Entity::find_by_id(room.id).one(&state.db).await? else {
        return Ok(Reading::default());
    };
    if row.status != "active" || !row.engine || row.learning_erased {
        return Ok(Reading::default());
    }
    let runner = restore(state, row.engine_start)?;
    if runner.progress.revision != revision
        || !runner.needs_reading(text)
        || super::super::first::care(&state.db, room.id).await?
    {
        return Ok(Reading::default());
    }
    let Some(child_id) = row.child_id else { return Ok(Reading::default()) };
    let Some(name) = child::Entity::find_by_id(child_id)
        .select_only()
        .column(child::Column::Nickname)
        .into_tuple::<String>()
        .one(&state.db)
        .await?
    else {
        return Ok(Reading::default());
    };
    let words = normalizar(text);
    if normalizar(&name).split_whitespace().any(|n| words.split_whitespace().any(|w| w == n)) {
        return Ok(Reading::default());
    }
    Ok(runner.understand(&state.intents, text).await)
}

async fn update(
    state: &AppState,
    room: &Session,
    answer: Option<(&str, u64, bool)>,
    cared: bool,
) -> ApiResult<Value> {
    let reading = match answer {
        Some((text, revision, false)) if !cared => understand(state, room, text, revision).await?,
        _ => Reading::default(),
    };
    let db = state.db.begin().await?;
    let row = session::Entity::find_by_id(room.id)
        .lock_exclusive()
        .one(&db)
        .await?
        .ok_or(ApiError::NotFound("session"))?;
    if row.status != "active" || row.learning_erased {
        return Err(ApiError::Conflict("practice is not active"));
    }
    let child = row.child_id.ok_or(ApiError::NotFound("child"))?;
    let mut runner = restore(state, row.engine_start)?;
    let stopped = cared || super::super::first::care(&db, room.id).await?;
    let mut reply = if stopped && runner.progress.active() {
        runner.answer("", true)
    } else if let Some((text, revision, handoff)) = answer
        && revision == runner.progress.revision
        && row.engine
        && runner.progress.active()
    {
        if !text.trim().is_empty() {
            super::super::count_child_turn(&db, room.id, text, None).await?;
        }
        if handoff {
            runner.progress.revision += 1;
            runner.release(&mut super::Reply::empty(), false);
            runner.opening()
        } else {
            runner.respond(text, false, reading)
        }
    } else {
        // Reconnect or a retried POST. Never apply an old answer to a new item.
        let reply = runner.opening().wire(&runner.progress);
        db.commit().await?;
        return Ok(reply);
    };
    if let Some(attempt) = reply.evidence.take() {
        learning::record(&db, child, Some(room.id), "tutor", &[attempt], when::now()).await?;
    }
    let start = json!({"skill_practice":runner.progress});
    session::Entity::update_many()
        .col_expr(session::Column::EngineStart, Expr::value(start))
        .col_expr(session::Column::Engine, Expr::value(runner.progress.phase != Phase::Released))
        .filter(session::Column::Id.eq(room.id))
        .exec(&db)
        .await?;
    db.commit().await?;
    Ok(reply.wire(&runner.progress))
}

pub(crate) async fn open(state: &AppState, room: &Session) -> ApiResult<Value> {
    update(state, room, None, false).await
}

pub(crate) async fn said(
    state: &AppState,
    room: &Session,
    text: &str,
    revision: Option<u64>,
    cared: bool,
    handoff: bool,
) -> ApiResult<Value> {
    let revision = revision.ok_or_else(|| ApiError::bad_request("practice revision required"))?;
    update(state, room, Some((text, revision, handoff)), cared).await
}

pub(crate) async fn step(state: &AppState, room: &Session) -> ApiResult<Value> {
    let row =
        session::Entity::find_by_id(room.id).one(&state.db).await?.ok_or(ApiError::NotFound("session"))?;
    if row.status == "ended" || row.learning_erased {
        return Err(ApiError::Conflict("practice is not active"));
    }
    let mut runner = restore(state, row.engine_start)?;
    // The screen draws them again, and under a clue they answer nothing.
    let options = if runner.progress.clue_asked {
        None
    } else {
        runner.opening().turn.lines.pop().and_then(|line| line.choices)
    };
    let p = &runner.progress;
    let card=(p.phase==Phase::Question).then(|| {
        let task=runner.task();
        json!({"mode":"practica","statement":task.display(),"visual":task.question().show,
            "options":[],"asks_answer":false,"asks_explanation":false,"is_exercise":false,"hints_allowed":false})
    });
    let now = when::now();
    let mut step = json!({"stage":p.phase,"route":[],"progress":null,"card":card,
        "elapsed_seconds":(now-row.started_at.unwrap_or(now)).whole_seconds().max(0),"closed":p.phase==Phase::Stopped});
    if let Some(options) = options {
        step["choices"] = json!(options);
    }
    Ok(step)
}
