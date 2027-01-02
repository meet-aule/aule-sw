//! HTTP and persistence for tutor-led exercises. The practice policy decides how a learner moves
//! through diagnosis and practice, given their answer and recent exercises.

mod policy;
pub mod recheck;

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, ExprTrait};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseConnection, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect, Select, TransactionTrait,
};
use serde::Deserialize;
use serde_json::{Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::auth::{Agent, Input, Session};
use crate::entity::{session, session_exercise as exercise_row, skill};
use crate::error::{ApiError, ApiResult};
use crate::exercise::{Form, Verdict, notation};
use crate::learning::{self, NewAttempt};
use crate::state::AppState;

use policy::{Current, Past, Posed, Stage, Status, judge, stage};

/// What an answer is worth to the learner model when it needed help.
pub(crate) const ASSISTED_CREDIT: f64 = 0.5;

impl Status {
    /// As it is stored.
    fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Correct => "correct",
            Self::Failed => "failed",
            Self::Dropped => "dropped",
        }
    }

    /// A stored status; anything else is read as dropped, which counts for nothing.
    fn stored(text: &str) -> Self {
        match text {
            "open" => Self::Open,
            "correct" => Self::Correct,
            "failed" => Self::Failed,
            _ => Self::Dropped,
        }
    }
}

fn form_of(name: &str) -> Form {
    match name {
        "simplified" => Form::Simplified,
        "mixed" => Form::Mixed,
        "expanded" => Form::Expanded,
        "factored" => Form::Factored,
        _ => Form::Any,
    }
}

async fn past(
    db: &impl ConnectionTrait,
    session_id: Uuid,
    skill_id: Option<&str>,
    except: i64,
) -> Result<Vec<Past>, DbErr> {
    let same_skill = match skill_id {
        Some(id) => exercise_row::Column::SkillId.eq(id),
        None => exercise_row::Column::SkillId.is_null(),
    };
    let rows: Vec<(bool, String)> = exercise_row::Entity::find()
        .filter(exercise_row::Column::SessionId.eq(session_id))
        .filter(same_skill)
        // The student's own problems are on no skill's track.
        .filter(exercise_row::Column::Brought.eq(false))
        .filter(exercise_row::Column::Id.ne(except))
        .order_by_asc(exercise_row::Column::Id)
        .select_only()
        .column(exercise_row::Column::Probe)
        .column(exercise_row::Column::Status)
        .into_tuple()
        .all(db)
        .await?;
    Ok(rows.into_iter().map(|(probe, status)| Past { probe, status: Status::stored(&status) }).collect())
}

/// The session's open exercise, the newest if there were ever two.
fn open_query(session_id: Uuid) -> Select<exercise_row::Entity> {
    exercise_row::Entity::find()
        .filter(exercise_row::Column::SessionId.eq(session_id))
        .filter(exercise_row::Column::Status.eq(Status::Open.as_str()))
        .order_by_desc(exercise_row::Column::Id)
}

/// Whether a skill is in the curriculum.
async fn known_skill(db: &impl ConnectionTrait, id: &str) -> Result<Option<String>, DbErr> {
    skill::Entity::find_by_id(id.to_string())
        .select_only()
        .column(skill::Column::Id)
        .into_tuple()
        .one(db)
        .await
}

fn running(session: &Session) -> ApiResult<()> {
    if session.status == "ended" {
        return Err(ApiError::Conflict("the session has ended"));
    }
    // The engine poses and checks its own exercises.
    crate::engine::free(session)
}

#[derive(Deserialize)]
pub struct ExerciseInput {
    /// The arithmetic, as the tutor would write it: "3/4 + 1/8".
    expression: String,
    /// The skill from the plan this exercise is for, if it is for one.
    #[serde(default)]
    skill_id: Option<String>,
    #[serde(default)]
    form: Form,
    /// The problem is the student's own, from their homework, not one the
    /// tutor chose. It is never a question to find out what they can do: a
    /// right answer is told so. It stays off its skill's track, which is the
    /// tutor's own exercises, and gives the learner model nothing: what a
    /// student brings may have been worked out before, by anyone.
    #[serde(default)]
    brought: bool,
}

/// The tutor states the exercise it is about to ask. The answer is worked out
/// and kept here.
pub async fn pose(
    Agent(session): Agent,
    State(state): State<AppState>,
    Input(body): Input<ExerciseInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    running(&session)?;
    let expression = body.expression.trim();
    if expression.is_empty() || expression.chars().count() > 120 {
        return Err(ApiError::bad_request("expression must have 1 to 120 characters"));
    }
    // A number alone is an answer, not an exercise ("100" for "how many
    // hundredths make a whole"). A fraction alone still is one: to simplify.
    if expression.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | ' ')) {
        return Err(ApiError::bad_request(
            "expression is only a number: give the calculation the child does, like 1 : 0.01, or carry on without checking",
        ));
    }
    let Some(exercise) = Posed::parse(expression, notation(&session.language)) else {
        // Counted, never quoted: how often the tutor asks for something this cannot check.
        tracing::info!(session_id = %session.id, "exercise not checked: not arithmetic or algebra it can work out");
        session::Entity::update_many()
            .col_expr(
                session::Column::UncheckedExercises,
                Expr::col(session::Column::UncheckedExercises).add(1),
            )
            .filter(session::Column::Id.eq(session.id))
            .exec(&state.db)
            .await?;
        return Err(ApiError::bad_request(
            "expression is not arithmetic or algebra that can be checked; carry on without checking",
        ));
    };
    // Only a skill of the curriculum counts. An id the tutor made up is
    // treated as none, so it does not start a track of its own.
    let skill_id = match body.skill_id.as_deref().map(str::trim).filter(|id| learning::is_slug(id)) {
        Some(id) => known_skill(&state.db, id).await?,
        None => None,
    };
    let skill_id = skill_id.as_deref();

    // Stating the open exercise again (a retry, or "¿me repites?") changes
    // nothing: its tries and hints stay.
    if let Some(exercise_row::Model { id, expression: open_expression, probe, .. }) =
        open_query(session.id).one(&state.db).await?
        && Posed::parse(&open_expression, notation(&session.language)).is_some_and(|open| open == exercise)
    {
        let stage = Stage::for_open_exercise(probe);
        let say = "Same exercise as before: carry on with it.";
        return Ok((
            StatusCode::OK,
            Json(json!({ "exercise": id, "stage": stage, "probe": probe, "say": say })),
        ));
    }
    // One exercise at a time: asking a new one leaves the last one behind.
    exercise_row::Entity::update_many()
        .col_expr(exercise_row::Column::Status, Expr::value(Status::Dropped.as_str()))
        .col_expr(exercise_row::Column::ResolvedAt, Expr::current_timestamp())
        .filter(exercise_row::Column::SessionId.eq(session.id))
        .filter(exercise_row::Column::Status.eq(Status::Open.as_str()))
        .exec(&state.db)
        .await?;
    // Nor is there anything to find out in a session over their exam, which found it.
    let stage = if body.brought || session.reviewing {
        Stage::Practice
    } else {
        stage(&past(&state.db, session.id, skill_id, 0).await?)
    };
    let probe = stage == Stage::Diagnose;
    let form = exercise.form(stage, body.form);
    let id = exercise_row::Entity::insert(exercise_row::ActiveModel {
        session_id: Set(session.id),
        skill_id: Set(skill_id.map(str::to_string)),
        expression: Set(expression.to_string()),
        answer: Set(exercise.answer()),
        form: Set(serde_json::to_value(form)
            .ok()
            .and_then(|value| value.as_str().map(str::to_string))
            .unwrap_or_default()),
        probe: Set(probe),
        brought: Set(body.brought),
        ..Default::default()
    })
    .exec(&state.db)
    .await?
    .last_insert_id;
    let say = stage.opening_instruction();
    Ok((StatusCode::CREATED, Json(json!({ "exercise": id, "stage": stage, "probe": probe, "say": say }))))
}

#[derive(Deserialize)]
pub struct HomeworkCheck {
    expression: String,
    cross_check: String,
    proposed: String,
}

/// A learner may ask about the final result while practice is on a smaller step.
/// Check the homework calculation without modifying that exercise or granting credit.
pub async fn verify_homework(
    Agent(session): Agent,
    State(state): State<AppState>,
    Input(body): Input<HomeworkCheck>,
) -> ApiResult<Json<Value>> {
    running(&session)?;
    if body.expression.len() > 240 || body.cross_check.len() > 40 || body.proposed.len() > 40 {
        return Err(ApiError::bad_request("homework calculation too long"));
    }
    let probe: Option<bool> = open_query(session.id)
        .select_only()
        .column(exercise_row::Column::Probe)
        .into_tuple()
        .one(&state.db)
        .await?;
    let verified = if probe == Some(true) {
        None
    } else {
        crate::exercise::verify_homework(&body.expression, &body.cross_check, &body.proposed)
    };
    Ok(Json(json!({ "correct": verified })))
}

#[derive(Deserialize)]
pub struct HomeworkSaid {
    /// What the student said after their problem, in their words.
    said: String,
}

/// The result a student said for a problem of their own, read as every answer
/// of theirs is read (`exercise::homework_result`), or null when the words give
/// none: the agent asks before it works the problem out, and then compares
/// what this read with `verify_homework`. Nothing is stored.
pub async fn read_homework(
    Agent(session): Agent,
    Input(body): Input<HomeworkSaid>,
) -> ApiResult<Json<Value>> {
    running(&session)?;
    if body.said.chars().count() > 500 {
        return Err(ApiError::bad_request("said must have at most 500 characters"));
    }
    Ok(Json(json!({ "read": crate::exercise::homework_result(&body.said) })))
}

#[derive(Deserialize)]
pub struct AnswerInput {
    /// What the student said or wrote, in their words.
    said: String,
}

/// The tutor reports the student's answer to the open exercise and is told
/// whether it is right and what to do next.
pub async fn answer(
    Agent(session): Agent,
    State(state): State<AppState>,
    Input(body): Input<AnswerInput>,
) -> ApiResult<Json<Value>> {
    running(&session)?;
    if body.said.chars().count() > 500 {
        return Err(ApiError::bad_request("said must have at most 500 characters"));
    }
    let txn = state.db.begin().await?;
    let row = open_query(session.id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .ok_or(ApiError::Conflict("no exercise is open; state one first"))?;
    let exercise = Posed::parse(&row.expression, notation(&session.language))
        .ok_or(ApiError::Conflict("the open exercise cannot be checked"))?;
    let form = form_of(&row.form);
    let reading = exercise.check(&row.expression, form, &body.said, &session.language);
    let history = past(&txn, session.id, row.skill_id.as_deref(), row.id).await?;
    let current = Current {
        probe: row.probe,
        // What follows one is the exam's next question, not a harder exercise.
        settled: row.brought || session.reviewing,
        attempts: row.attempts,
        hints: row.hints,
        answer: &row.answer,
        form,
    };
    let outcome = judge(current, &history, &reading);

    let closed = outcome.status != Status::Open;
    let named = reading
        .misconception
        .and_then(|name| serde_json::to_value(name).ok())
        .and_then(|v| v.as_str().map(str::to_string));
    let mut update = exercise_row::Entity::update_many()
        .col_expr(exercise_row::Column::Status, Expr::value(outcome.status.as_str()))
        .col_expr(exercise_row::Column::Attempts, Expr::value(outcome.attempts))
        .col_expr(exercise_row::Column::Hints, Expr::value(outcome.hints))
        .col_expr(exercise_row::Column::FirstTry, Expr::value(outcome.first_try))
        .col_expr(
            exercise_row::Column::ResolvedAt,
            if closed { Expr::current_timestamp() } else { Expr::value(None::<OffsetDateTime>) },
        )
        .filter(exercise_row::Column::Id.eq(row.id));
    // A misconception once seen stays, even when a later answer shows none.
    if let Some(named) = named {
        update = update.col_expr(exercise_row::Column::Misconception, Expr::value(named));
    }
    update.exec(&txn).await?;

    // A closed exercise on a known skill is evidence for the learner model,
    // from the check itself and not from anyone's reading of the conversation.
    // Not the student's own problem: who worked it out, and when, is not known.
    if let (true, false, Some(child_id), Some(skill_id)) =
        (closed, row.brought, session.child_id, row.skill_id.as_deref())
        && known_skill(&txn, skill_id).await?.is_some()
    {
        let solved = outcome.status == Status::Correct;
        let independent = solved && outcome.first_try == Some(true) && !row.answer_said;
        let attempt = NewAttempt {
            skill_id: skill_id.to_string(),
            question_id: None,
            correct: independent,
            credit: Some(if !solved {
                0.0
            } else if independent {
                1.0
            } else {
                ASSISTED_CREDIT
            }),
            choice: false,
            at: None,
            session_exercise_id: Some(row.id),
            checked_item: Some(learning::CheckedItem::new(
                format!("{}\0{}", row.form, row.expression).as_bytes(),
                // v2: a sign the reader would pass over (3², √9, .5, x!) is no longer read.
                match exercise {
                    Posed::Arithmetic(_) => "arithmetic-v2",
                    Posed::Algebra(_) => "algebra-v2",
                },
                outcome.hints,
            )),
        };
        learning::record(&txn, child_id, Some(session.id), "tutor", &[attempt], crate::when::now()).await?;
    }
    if reading.verdict != Verdict::Unreadable {
        crate::sessions::works_again(&txn, session.id).await?;
    }
    txn.commit().await?;

    Ok(Json(json!({
        "verdict": reading.verdict,
        // Whether the exercise was a question to find the level, whose result
        // the student is never told: the tutor marks no right answer for one.
        "probe": row.probe,
        "read": reading.read,
        "misconception": reading.misconception,
        "attempts": outcome.attempts,
        "hints": outcome.hints,
        "closed": closed,
        "stage": outcome.directive.stage,
        "next": outcome.directive.next,
        "say": outcome.directive.say,
        "reveal": outcome.directive.reveal,
    })))
}

/// The exercise being worked on now, as the supervisor may know it: where it
/// stands, never its answer.
/// Marks the open exercise when something the tutor just said contains its
/// answer. Only the fact is kept. An answer said in the same moment the
/// exercise closes is missed; this undercounts rather than accuse.
pub async fn note_answer_said(
    db: &impl ConnectionTrait,
    session_id: Uuid,
    language: &str,
    tutor_said: &[String],
) -> Result<(), DbErr> {
    if tutor_said.is_empty() {
        return Ok(());
    }
    let Some(row) = open_query(session_id).one(db).await? else { return Ok(()) };
    if row.answer_said {
        return Ok(());
    }
    let Some(exercise) = Posed::parse(&row.expression, notation(language)) else { return Ok(()) };
    if tutor_said.iter().any(|said| exercise.is_given_away_by(&row.expression, said)) {
        exercise_row::Entity::update_many()
            .col_expr(exercise_row::Column::AnswerSaid, Expr::value(true))
            .filter(exercise_row::Column::Id.eq(row.id))
            .filter(exercise_row::Column::Status.eq(Status::Open.as_str()))
            .exec(db)
            .await?;
    }
    Ok(())
}

pub async fn open_exercise(db: &DatabaseConnection, session_id: Uuid) -> Result<Option<Value>, DbErr> {
    Ok(open_query(session_id).one(db).await?.map(|row| {
        json!({
            "exercise": row.expression,
            "step": if row.probe {
                "finding out what the student can do: no hints, and only a right answer is said"
            } else if row.brought {
                "the student's own homework problem: hints, and right or wrong"
            } else {
                "practice with hints"
            },
            "tries": row.attempts,
            "hints_given": row.hints,
        })
    }))
}

/// The session's exercises with their answers, for the team's view. Never for
/// the student's screen.
pub async fn exercises(db: &DatabaseConnection, session_id: Uuid) -> Result<Vec<Value>, DbErr> {
    let rows = exercise_row::Entity::find()
        .filter(exercise_row::Column::SessionId.eq(session_id))
        .order_by_asc(exercise_row::Column::Id)
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            json!({
                "skill_id": row.skill_id, "expression": row.expression, "answer": row.answer, "form": row.form,
                "probe": row.probe, "brought": row.brought, "attempts": row.attempts, "hints": row.hints,
                "status": Status::stored(&row.status), "misconception": row.misconception,
            })
        })
        .collect())
}

/// What the checker established in a session, for the review that writes the
/// family's summary and the memories: each exercise that got an answer, with
/// the right one and how the student got on. Worked out in code, so it holds
/// whatever the tutor said about it.
pub async fn checked(db: &DatabaseConnection, session_id: Uuid) -> Result<Vec<Value>, DbErr> {
    let rows = exercise_row::Entity::find()
        .filter(exercise_row::Column::SessionId.eq(session_id))
        .filter(exercise_row::Column::Attempts.gt(0))
        .order_by_asc(exercise_row::Column::Id)
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let result = match (Status::stored(&row.status), row.first_try) {
                (Status::Correct, _) if row.answer_said => "right after the tutor gave the answer",
                (Status::Correct, Some(true)) => "right at the first try",
                (Status::Correct, _) => "right after a wrong try or a hint",
                // A question to find out what they can do is answered once.
                (Status::Failed, _) if row.probe => "wrong",
                (Status::Failed, _) => "not solved: worked out together with the tutor",
                (Status::Open | Status::Dropped, _) => "not solved: every answer given was wrong",
            };
            json!({
                "exercise": row.expression, "right_answer": row.answer, "result": result,
                "tries": row.attempts, "hints": row.hints, "students_own_problem": row.brought,
            })
        })
        .collect())
}
