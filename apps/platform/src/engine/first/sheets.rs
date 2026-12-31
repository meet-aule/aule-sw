//! A child's exams (`exam`): handing out a sheet, keeping each answer as it is
//! given, and what a finished one says to the family, the learner model, the
//! plans and the session that goes over what was not right.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use sea_orm::ActiveValue::{Set, Unchanged};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
    TransactionTrait,
};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::collections::BTreeSet;
use time::Duration;
use uuid::Uuid;

use super::assessment::Form;
use super::exam::{Answered, Answers, Exam, OnSheet, Question, Reply, Score, Words, attempts};
use super::store::{self, SECOND_READING_DAYS};
use super::{Phase, Program, visuals};
use crate::auth::{Caller, Input};
use crate::config::ExamFor;
use crate::entity::{child, exam, guardian, session};
use crate::error::{ApiError, ApiResult};
use crate::families::{Child, child_for};
use crate::learning::{Skill, skill_model::SkillTrace};
use crate::state::AppState;
use crate::supervisor::Turn;
use crate::{events, learning, when};

/// How many questions a session goes over: with one more like each, they fit
/// in the time of a primary student's session.
const REVIEWED_AT_ONCE: usize = 3;
/// A session the student said less in than this did not get to a question.
const REVIEW_BEGUN_TURNS: i32 = 3;
/// How many topics a plan has at most.
const PLAN_TOPICS: usize = 6;
/// How many of them a class is planned with: the next one, and the one after
/// it for a student who gets through the first.
const TOPICS_A_CLASS: usize = 2;
/// How many times a student speaks, about, over each question gone over.
const TURNS_A_QUESTION: usize = 8;
/// And how many more where they then correct a mistake of the tutor's: two at
/// most about it, and one to go on.
const TURNS_TO_TEACH: usize = 3;

/// The program and its exam, when the platform has one to offer.
fn offered(state: &AppState) -> Option<(&Program, &Exam)> {
    let program = state.first_session.as_deref()?;
    (state.config.exam != ExamFor::Nobody).then_some(())?;
    Some((program, program.exam.as_ref()?))
}

fn program(state: &AppState) -> ApiResult<(&Program, &Exam)> {
    offered(state).ok_or(ApiError::Unavailable("the exam is not available"))
}

/// Whether the child's diagnosis is the exam on the screen.
pub(crate) async fn on(state: &AppState, child: &Child) -> ApiResult<bool> {
    if offered(state).is_none()
        || child.language != "es"
        || !child.grade.as_deref().is_some_and(learning::is_grade)
    {
        return Ok(false);
    }
    if state.config.exam == ExamFor::Everyone {
        return Ok(true);
    }
    let emails: Vec<String> = guardian::Entity::find()
        .select_only()
        .column(guardian::Column::Email)
        .filter(guardian::Column::FamilyId.eq(child.family_id))
        .into_tuple()
        .all(&state.db)
        .await?;
    Ok(emails.iter().any(|email| state.config.admin_emails.contains(email)))
}

/// The child's sheets, the latest first.
async fn taken(db: &impl ConnectionTrait, child_id: Uuid) -> Result<Vec<exam::Model>, DbErr> {
    exam::Entity::find()
        .filter(exam::Column::ChildId.eq(child_id))
        .order_by_desc(exam::Column::StartedAt)
        .order_by_desc(exam::Column::Id)
        .all(db)
        .await
}

fn kept<T: DeserializeOwned>(value: &Value) -> ApiResult<T> {
    serde_json::from_value(value.clone()).map_err(|_| ApiError::Conflict("unknown exam state"))
}

fn score_of(row: &exam::Model) -> ApiResult<Option<Score>> {
    row.result.as_ref().map(kept).transpose()
}

/// When the sheet of the other form may be taken after a finished one.
fn again_at(row: &exam::Model) -> Option<time::OffsetDateTime> {
    Some(row.finished_at? + Duration::days(SECOND_READING_DAYS))
}

/// The skills of the plan a finished sheet leaves (`exam::to_learn`), each
/// after those it builds on, and whether the child has learned it since.
fn plan<'a>(
    row: &exam::Model,
    score: &Score,
    trace: &[SkillTrace],
    catalog: &'a [Skill],
) -> ApiResult<Vec<(&'a Skill, bool)>> {
    let questions: Vec<Question> = kept(&row.questions)?;
    let answers: Answers = kept(&row.answers)?;
    let skills = super::exam::to_learn(&score.areas, &questions, &answers)
        .into_iter()
        .filter_map(|id| catalog.iter().find(|skill| skill.id == id))
        .take(PLAN_TOPICS)
        .collect();
    let learned = |skill: &Skill| trace.iter().any(|known| known.skill_id == skill.id && known.learned);
    Ok(learning::after_prerequisites(skills).into_iter().map(|skill| (skill, learned(skill))).collect())
}

/// What a class with nothing asked for goes on with: the next topics of the
/// plan the family is shown. None without an exam handed in, and once the
/// child has learned them all.
pub(crate) async fn next_topics<'a>(
    state: &AppState,
    db: &impl ConnectionTrait,
    child_id: Uuid,
    trace: &[SkillTrace],
    catalog: &'a [Skill],
) -> ApiResult<Vec<&'a Skill>> {
    if offered(state).is_none() {
        return Ok(Vec::new());
    }
    let rows = taken(db, child_id).await?;
    let Some(row) = rows.iter().find(|row| row.finished_at.is_some()) else { return Ok(Vec::new()) };
    let Some(score) = score_of(row)? else { return Ok(Vec::new()) };
    let topics = plan(row, &score, trace, catalog)?;
    let open = topics.into_iter().filter(|(_, learned)| !learned);
    Ok(open.map(|(skill, _)| skill).take(TOPICS_A_CLASS).collect())
}

/// How the child's exam stands, for the family's page; null when their
/// diagnosis is not one. `due` when it is what the child does first: nothing
/// finished yet, and no session of theirs that counts.
pub(crate) async fn standing(state: &AppState, child: &Child) -> ApiResult<Value> {
    if !on(state, child).await? {
        return Ok(Value::Null);
    }
    let rows = taken(&state.db, child.id).await?;
    let latest = rows.first();
    let status = match latest {
        None => "not_started",
        Some(row) if row.finished_at.is_none() => "in_progress",
        Some(_) => "finished",
    };
    let due = rows.iter().all(|row| row.finished_at.is_none())
        && !crate::plans::has_studied(&state.db, child.id).await?;
    let again = latest.and_then(again_at).is_some_and(|at| at <= when::now());
    Ok(json!({
        "status": status,
        "due": due,
        // Whether a finished one can be taken again now, on its other form.
        "again": again,
        "result": rows.iter().any(|row| row.finished_at.is_some()),
    }))
}

/// How the child's diagnosis stands, for what is free without a plan
/// (`plans::diagnosis_left`): the exam's where it is their diagnosis, and
/// `examined` once finished, when only the session that goes over it is left;
/// else the first meeting's (`store::status`).
pub(crate) async fn diagnosis(state: &AppState, child: &Child) -> ApiResult<Option<&'static str>> {
    if !on(state, child).await? {
        return store::status(state, child).await;
    }
    let rows = taken(&state.db, child.id).await?;
    if rows.iter().any(|row| row.finished_at.is_some()) {
        return Ok(Some("examined"));
    }
    // One measured in conversation, before the exam, had its diagnosis.
    Ok(Some(match store::measured(state, child.id).await? {
        Some(Phase::Finished) => "finished",
        Some(Phase::Declined) => "declined",
        _ if rows.is_empty() => "not_started",
        _ => "in_progress",
    }))
}

/// The provisional bands for the tutor's plans, of the latest finished sheet,
/// with those of the one before as the baseline.
pub(crate) async fn bands(db: &impl ConnectionTrait, child_id: Uuid) -> ApiResult<Option<Value>> {
    let rows = taken(db, child_id).await?;
    let mut finished = rows.iter().filter(|row| row.finished_at.is_some());
    let Some(row) = finished.next() else { return Ok(None) };
    let Some(score) = score_of(row)? else { return Ok(None) };
    let mut bands = json!({
        "grade": row.grade, "form": row.form, "levels": score.bands,
        "right": score.right, "total": score.total, "level": score.level,
    });
    if let Some(before) = finished.next().map(score_of).transpose()?.flatten() {
        bands["baseline"] = json!(before.bands);
    }
    Ok(Some(bands))
}

/// A sheet as the page shows it: open, its questions without their key and the
/// answers given; finished, what it says.
async fn view(state: &AppState, row: &exam::Model, rows: &[exam::Model]) -> ApiResult<Value> {
    let (program, exam) = program(state)?;
    let questions: Vec<Question> = kept(&row.questions)?;
    let answers: Answers = kept(&row.answers)?;
    let base = json!({
        "id": row.id,
        "grade": row.grade,
        "form": row.form,
        "total": questions.len(),
    });
    let with = |mut base: Value, more: Value| {
        if let (Some(base), Value::Object(more)) = (base.as_object_mut(), more) {
            base.extend(more);
        }
        base
    };
    let Some(score) = score_of(row)?.filter(|_| row.finished_at.is_some()) else {
        let sheet: Vec<Value> = questions
            .iter()
            .enumerate()
            .map(|(index, question)| {
                let options: Vec<&str> = question.options.iter().map(|option| option.text.as_str()).collect();
                json!({
                    "n": index + 1,
                    "text": question.text,
                    "figure": question.figure,
                    "options": options,
                    "unit": question.unit,
                    "keys": question.keys(),
                    "audio": recording_of(program, question).is_file(),
                })
            })
            .collect();
        let given: serde_json::Map<String, Value> =
            answers.iter().map(|(n, answer)| (n.to_string(), json!(answer.reply))).collect();
        return Ok(with(base, json!({ "status": "in_progress", "questions": sheet, "answers": given })));
    };
    let level = |id: &str| exam.niveles.iter().find(|level| level.id == id);
    let areas: Vec<Value> = score
        .areas
        .iter()
        .map(|area| {
            json!({ "id": area.id, "name": exam.areas.get(&area.id), "right": area.right, "total": area.total })
        })
        .collect();
    // Where the next session with the tutor starts: what is left to go over,
    // or the first again when nothing is.
    let to_go = super::exam::to_go_over(&score.areas, &questions, &answers);
    let gone = if to_go.is_empty() { BTreeSet::new() } else { gone_over(state, program, row).await? };
    let review = to_go.iter().find(|n| !gone.contains(n)).or(to_go.first());
    let catalog = learning::catalog(&state.db).await?;
    let reinforce: Vec<&str> = score
        .reinforce
        .iter()
        .filter_map(|id| catalog.iter().find(|skill| &skill.id == id))
        .map(|skill| skill.name.trim())
        .collect();
    let trace = learning::trace_child(&state.db, row.child_id, when::now()).await?;
    let plan: Vec<Value> = plan(row, &score, &trace.skills, &catalog)?
        .into_iter()
        .map(|(skill, learned)| json!({ "name": skill.name.trim(), "learned": learned }))
        .collect();
    // The finished one before it, to see what changed.
    let before = rows
        .iter()
        .skip_while(|other| other.id != row.id)
        .skip(1)
        .find(|other| other.finished_at.is_some())
        .map(score_of)
        .transpose()?
        .flatten()
        .map(|score| {
            json!({ "right": score.right, "total": score.total, "level": level(&score.level).map(|l| &l.nombre) })
        });
    Ok(with(
        base,
        json!({
            "status": "finished",
            "finished_at": row.finished_at.map(when::rfc3339),
            "again_at": again_at(row).map(when::rfc3339),
            "right": score.right,
            "level": {
                "id": score.level,
                "position": exam.niveles.iter().position(|level| level.id == score.level),
                "says": level(&score.level).map(|level| &level.dice),
            },
            "levels": exam.niveles.iter().map(|level| &level.nombre).collect::<Vec<_>>(),
            "areas": areas,
            "reinforce": reinforce,
            "plan": plan,
            "review": review,
            "before": before,
        }),
    ))
}

/// The child's open sheet and their latest finished one, each null when there is none.
pub(crate) async fn latest(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    child_for(&state.db, &caller, child_id).await?;
    let rows = taken(&state.db, child_id).await?;
    let open = match rows.first().filter(|row| row.finished_at.is_none()) {
        Some(row) => view(&state, row, &rows).await?,
        None => Value::Null,
    };
    let finished = match rows.iter().find(|row| row.finished_at.is_some()) {
        Some(row) => view(&state, row, &rows).await?,
        None => Value::Null,
    };
    Ok(Json(json!({ "open": open, "finished": finished })))
}

/// Hands the child a sheet, or the one they have open. After a finished one,
/// the other form, once enough lessons may have passed.
pub(crate) async fn start(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let child = child_for(&state.db, &caller, child_id).await?;
    let (program, _) = program(&state)?;
    if !on(&state, &child).await? {
        return Err(ApiError::Unavailable("the exam is not offered to this child"));
    }
    let txn = state.db.begin().await?;
    // One sheet at a time, however many screens ask for it.
    child::Entity::find_by_id(child_id)
        .select_only()
        .column(child::Column::Id)
        .lock_exclusive()
        .into_tuple::<Uuid>()
        .one(&txn)
        .await?
        .ok_or(ApiError::NotFound("child"))?;
    let rows = taken(&txn, child_id).await?;
    let now = when::now();
    let grade = child.grade.clone().unwrap_or_default();
    let (form, grade) = match rows.first() {
        Some(row) if row.finished_at.is_none() => {
            let open = view(&state, row, &rows).await?;
            txn.commit().await?;
            return Ok((StatusCode::OK, Json(open)));
        }
        Some(row) if again_at(row).is_some_and(|at| at > now) => {
            return Err(ApiError::Conflict("the exam can be taken again later"));
        }
        // On the same scale as the first, even across a school year.
        Some(row) if row.form == "A" => (Form::B, row.grade.clone()),
        _ => (Form::A, grade),
    };
    let questions = program.sheet(&grade, form);
    if questions.is_empty() {
        return Err(ApiError::Unavailable("there is no exam for this grade"));
    }
    let row = exam::ActiveModel {
        id: Set(Uuid::now_v7()),
        child_id: Set(child_id),
        grade: Set(grade),
        form: Set(if form == Form::A { "A" } else { "B" }.to_string()),
        questions: Set(json!(questions)),
        answers: Set(json!({})),
        started_at: Set(now),
        finished_at: Set(None),
        result: Set(None),
        told_at: Set(None),
    }
    .insert(&txn)
    .await?;
    txn.commit().await?;
    let sheet = view(&state, &row, &rows).await?;
    Ok((StatusCode::CREATED, Json(sheet)))
}

/// A sheet of a child of the caller's.
async fn own(state: &AppState, caller: &Caller, id: Uuid) -> ApiResult<exam::Model> {
    let row = exam::Entity::find_by_id(id).one(&state.db).await?.ok_or(ApiError::NotFound("exam"))?;
    child_for(&state.db, caller, row.child_id).await.map_err(|error| match error {
        ApiError::NotFound(_) => ApiError::NotFound("exam"),
        other => other,
    })?;
    Ok(row)
}

/// Keeps the answer to one question, in place of the one before. An answer
/// that cannot be read is not kept: the page asks for it again. With it the
/// page may say how long the question was in front of the student: the sheet
/// keeps the sum with the answer (`Answered::after`), and shows it to no one.
pub(crate) async fn answer(
    caller: Caller,
    State(state): State<AppState>,
    Path((id, n)): Path<(Uuid, usize)>,
    Input(sent): Input<super::exam::Sent>,
) -> ApiResult<StatusCode> {
    own(&state, &caller, id).await?;
    let (program, _) = program(&state)?;
    let (reply, shown_ms): (Reply, _) = sent.parts();
    let txn = state.db.begin().await?;
    let row =
        exam::Entity::find_by_id(id).lock_exclusive().one(&txn).await?.ok_or(ApiError::NotFound("exam"))?;
    if row.finished_at.is_some() {
        return Err(ApiError::Conflict("the exam is finished"));
    }
    let questions: Vec<Question> = kept(&row.questions)?;
    let question = n.checked_sub(1).and_then(|index| questions.get(index));
    let question = question.ok_or(ApiError::NotFound("question"))?;
    let right = question.mark(&reply, &program.common).map_err(ApiError::bad_request)?;
    let mut answers: Answers = kept(&row.answers)?;
    let answered = Answered::new(reply, right, when::now()).after(answers.get(&n), shown_ms);
    answers.insert(n, answered);
    exam::ActiveModel { id: Unchanged(id), answers: Set(json!(answers)), ..Default::default() }
        .update(&txn)
        .await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Closes a sheet with every question answered, or left as not known, and says
/// what it found. Asked again, it says the same.
pub(crate) async fn finish(
    caller: Caller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    own(&state, &caller, id).await?;
    let (program, exam) = program(&state)?;
    let txn = state.db.begin().await?;
    let row =
        exam::Entity::find_by_id(id).lock_exclusive().one(&txn).await?.ok_or(ApiError::NotFound("exam"))?;
    let row = if row.finished_at.is_some() {
        row
    } else {
        let questions: Vec<Question> = kept(&row.questions)?;
        let answers: Answers = kept(&row.answers)?;
        if (1..=questions.len()).any(|n| !answers.contains_key(&n)) {
            return Err(ApiError::Conflict("some questions have no answer"));
        }
        let now = when::now();
        let score = program.score(exam, &questions, &answers);
        // With the sheet or not at all: it is evidence once.
        let evidence = attempts(&questions, &answers);
        learning::record(&txn, row.child_id, None, "engine", &evidence, now).await?;
        // And the family is told of it once (`notices::exam`).
        let told = json!({ "exam_id": id, "child_id": row.child_id });
        events::publish(&txn, events::EXAM_FINISHED, id, told).await?;
        exam::ActiveModel {
            id: Unchanged(id),
            finished_at: Set(Some(now)),
            result: Set(Some(json!(score))),
            ..Default::default()
        }
        .update(&txn)
        .await?
    };
    txn.commit().await?;
    let rows = taken(&state.db, row.child_id).await?;
    Ok(Json(view(&state, &row, &rows).await?))
}

/// What a finished sheet says in a few words, for the mail a family gets of it
/// (`notices::exam`).
pub(crate) struct Outcome {
    pub child_id: Uuid,
    pub right: usize,
    pub total: usize,
    level: Words,
}

impl Outcome {
    /// The level's name, as the package words it for a family.
    pub fn level(&self, language: &str) -> &str {
        if language == "en" { &self.level.en } else { &self.level.es }
    }
}

/// The outcome of a sheet. None for one that is gone or still open, and while
/// the platform has no exam to name its level by: the page shows none then.
pub(crate) async fn outcome(state: &AppState, id: Uuid) -> Result<Option<Outcome>, DbErr> {
    let Some((_, exam)) = offered(state) else { return Ok(None) };
    let Some(row) = exam::Entity::find_by_id(id).one(&state.db).await? else { return Ok(None) };
    if row.finished_at.is_none() {
        return Ok(None);
    }
    let Some(score) = row.result.as_ref().and_then(|score| kept::<Score>(score).ok()) else {
        return Ok(None);
    };
    let level = exam.niveles.iter().find(|level| level.id == score.level);
    Ok(level.map(|level| Outcome {
        child_id: row.child_id,
        right: score.right,
        total: score.total,
        level: level.nombre.clone(),
    }))
}

fn recording_of(program: &Program, question: &Question) -> std::path::PathBuf {
    program.recordings.join(format!("{}.mp3", question.item))
}

/// A question read aloud, where the package has it recorded.
pub(crate) async fn recording(
    caller: Caller,
    State(state): State<AppState>,
    Path((id, n)): Path<(Uuid, usize)>,
) -> ApiResult<Response> {
    let row = own(&state, &caller, id).await?;
    let (program, _) = program(&state)?;
    let questions: Vec<Question> = kept(&row.questions)?;
    let question = n.checked_sub(1).and_then(|index| questions.get(index));
    let file = recording_of(program, question.ok_or(ApiError::NotFound("question"))?);
    let sound = std::fs::read(file).map_err(|_| ApiError::NotFound("recording"))?;
    Ok(([(CONTENT_TYPE, "audio/mpeg"), (CACHE_CONTROL, "private, max-age=86400")], sound).into_response())
}

/// The objective of a session that goes over the child's finished sheet, from
/// question `n` on: a test already taken, with each question, what the student
/// answered and the key, for the tutor alone.
pub(crate) async fn review_objective(
    state: &AppState,
    child: &Child,
    exam_id: Uuid,
    n: usize,
) -> ApiResult<Value> {
    let row = exam::Entity::find_by_id(exam_id)
        .filter(exam::Column::ChildId.eq(child.id))
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("exam"))?;
    let Some(score) = score_of(&row)?.filter(|_| row.finished_at.is_some()) else {
        return Err(ApiError::Conflict("the exam is not finished"));
    };
    let questions: Vec<Question> = kept(&row.questions)?;
    let answers: Answers = kept(&row.answers)?;
    let question = n.checked_sub(1).and_then(|index| questions.get(index));
    let question = question.ok_or(ApiError::NotFound("question"))?;
    answers.get(&n).ok_or(ApiError::NotFound("answer"))?;
    let catalog = learning::catalog(&state.db).await?;
    let (program, exam) = program(state)?;
    let topic = question
        .taught_skill()
        .and_then(|id| catalog.iter().find(|skill| skill.id == id))
        .map(|skill| skill.name.clone())
        .or_else(|| exam.areas.get(&question.area).map(|area| area.es.clone()));
    let gone = gone_over(state, program, &row).await?;
    let missed = super::exam::to_go_over(&score.areas, &questions, &answers);
    let next = missed.iter().copied().filter(|other| *other != n && !gone.contains(other));
    let now: Vec<usize> = std::iter::once(n).chain(next).take(REVIEWED_AT_ONCE).collect();
    let (before, later): (Vec<usize>, Vec<usize>) =
        missed.iter().filter(|other| !now.contains(other)).partition(|other| gone.contains(other));
    let solved: Vec<usize> = (1..=questions.len()).filter(|other| !missed.contains(other)).collect();
    let asked: Vec<Value> = now
        .into_iter()
        .filter_map(|n| {
            let (question, answer) = (questions.get(n - 1)?, answers.get(&n)?);
            let options: Vec<&str> = question.options.iter().map(|option| option.text.as_str()).collect();
            Some(json!({
                "question": n,
                "item": question.item,
                "text": question.text,
                "figure": question.figure,
                "options": options,
                "answered": question.said(&answer.reply),
                "right": question.right_answer(),
                "mistake": question.mistake(&answer.reply),
            }))
        })
        .collect();
    Ok(json!({
        "kind": "exam_review",
        "subject": super::super::BANK_SUBJECT,
        "topic": topic,
        "due": null,
        "exam": {
            "id": exam_id,
            "questions": asked,
            "rest": { "solved": solved, "before": before, "later": later },
        },
    }))
}

/// The questions of a finished sheet the child's sessions already went over.
/// The tutor does not say how far it got, so it is told from how much the
/// student spoke: the first one, and another for every so many turns.
async fn gone_over(state: &AppState, program: &Program, row: &exam::Model) -> ApiResult<BTreeSet<usize>> {
    let sessions: Vec<(Option<Value>, Option<i32>)> = session::Entity::find()
        .select_only()
        .columns([session::Column::Objective, session::Column::ChildTurns])
        .filter(session::Column::ChildId.eq(row.child_id))
        .filter(session::Column::ChildTurns.gte(REVIEW_BEGUN_TURNS))
        .filter(session::Column::Objective.is_not_null())
        .into_tuple()
        .all(&state.db)
        .await?;
    let id = json!(row.id);
    Ok(sessions
        .iter()
        .filter_map(|(objective, turns)| {
            let objective = objective.as_ref()?;
            let spoke = usize::try_from((*turns)?).ok()?;
            let mut needed = 0;
            let reached = reviewed(Some(objective)).iter().enumerate().take_while(move |(at, asked)| {
                let teaches = still_on_sheet(program, asked).is_some_and(|sheet| sheet.ensena.is_some());
                needed += TURNS_A_QUESTION + if teaches { TURNS_TO_TEACH } else { 0 };
                *at == 0 || needed <= spoke
            });
            (objective["exam"]["id"] == id).then_some(reached)
        })
        .flatten()
        .filter_map(|(_, asked)| asked["question"].as_u64()?.try_into().ok())
        .collect())
}

/// How today's package puts a question of a session, with what is written for
/// going over it: a sheet keeps its questions, not these, so one handed in
/// before they were written has them too. None once the item says something else
/// than the sheet did.
fn still_on_sheet<'a>(program: &'a Program, asked: &Value) -> Option<&'a OnSheet> {
    let item = program.bank.item(asked["item"].as_str()?)?;
    let sheet = item.examen.as_ref()?;
    let now = Question::of(item, sheet);
    let options: Vec<&str> = now.options.iter().map(|option| option.text.as_str()).collect();
    let same = asked["text"] == json!(now.text)
        && asked["options"] == json!(options)
        && asked["right"] == json!(now.right_answer());
    same.then_some(sheet)
}

/// Marks the mistakes the tutor said on purpose for whoever reads the
/// conversation afterwards: they are no error of the tutor's, and agreeing
/// with one is no wrong answer of the student.
pub(crate) fn mark_mistakes(state: &AppState, objective: Option<&Value>, turns: &mut [Turn]) {
    let Some((program, _)) = offered(state) else { return };
    let teach = |asked| still_on_sheet(program, asked)?.ensena.as_ref();
    for mistake in reviewed(objective).iter().filter_map(teach).map(|teach| teach.dice.trim()) {
        for turn in turns.iter_mut().filter(|turn| turn.role == "tutor") {
            if turn.content.contains(mistake) {
                turn.content = turn.content.replace(
                    mistake,
                    &format!("[wrong on purpose, for the student to correct, and no evidence: {mistake}]"),
                );
            }
        }
    }
}

/// The questions a session goes over, as its objective keeps them; none for
/// a session that is for something else.
fn reviewed(objective: Option<&Value>) -> &[Value] {
    objective.and_then(|objective| objective["exam"]["questions"].as_array()).map_or(&[], Vec::as_slice)
}

/// Whether a session's objective is to go over questions of the exam.
pub(crate) fn is_review(objective: Option<&Value>) -> bool {
    objective.is_some_and(|objective| objective["exam"].is_object())
}

/// The question the session opens on, for the tutor's first words: its drawing,
/// the words to read when no drawing has them, and whether the student answered
/// it. With it, every question of the session with its drawing and its key, for
/// the agent alone: it follows in code which one is at hand and whether it was
/// answered right, and says what is `written` for it. Each one too says whether
/// the student `answered` it. And the numbers of the `rest`, in case they ask
/// for one: those `solved` in the exam, those missed that a session went over
/// `before`, and those left for `later`. Null in a session opened before they
/// were kept.
pub(crate) fn review_opening(state: &AppState, objective: Option<&Value>) -> Option<Value> {
    opening(offered(state).map(|(program, _)| program), objective)
}

fn opening(program: Option<&Program>, objective: Option<&Value>) -> Option<Value> {
    let asked = reviewed(objective);
    let first = asked.first()?;
    let text = first["text"].as_str()?;
    // The figure it came with, else its words written, when they fit.
    let show = |question: &Value| match &question["figure"] {
        Value::Null => visuals::statement(None, question["text"].as_str()?),
        figure => Some(figure.clone()),
    };
    let opens_on = show(first);
    let written = first["figure"].is_null() && opens_on.is_some();
    let questions: Vec<Value> = asked
        .iter()
        .map(|question| {
            let mut sent = json!({
                "question": question["question"],
                "text": question["text"],
                "show": show(question),
                "options": question["options"],
                "right": question["right"],
                "answered": question["answered"].is_string(),
            });
            if let Some(written) = program.and_then(|program| still_on_sheet(program, question)?.written()) {
                sent["written"] = written;
            }
            sent
        })
        .collect();
    Some(json!({
        "show": opens_on,
        "reads": (!written).then_some(text),
        "answered": first["answered"].is_string(),
        "questions": questions,
        "rest": objective.map(|objective| &objective["exam"]["rest"]),
    }))
}

/// What the tutor is told of the questions the session goes over.
pub(crate) fn review_notes(state: &AppState, objective: Option<&Value>) -> Option<String> {
    let asked = reviewed(objective);
    if asked.is_empty() {
        return None;
    }
    let program = offered(state).map(|(program, _)| program);
    let alike =
        |asked| program.and_then(|program| still_on_sheet(program, asked)?.parecida.as_ref()).is_some();
    let (all, some) = (asked.iter().all(alike), asked.iter().any(alike));
    let mut notes = vec![
        "This session goes over the diagnosis the student took on the screen, with these questions, one at a \
         time and in this order."
            .to_string(),
    ];
    for exam in asked {
        let said = |key: &str| exam[key].as_str().map(str::trim).filter(|text| !text.is_empty());
        let mut about = vec![format!("Question {}: \"{}\"", exam["question"], said("text")?)];
        if let Some(options) = exam["options"].as_array().filter(|options| !options.is_empty()) {
            let options: Vec<&str> = options.iter().filter_map(Value::as_str).collect();
            about.push(format!("Its options: {}.", options.join("; ")));
        }
        if exam["figure"].is_object() {
            about.push(format!("It came with this drawing: {}.", exam["figure"]));
        }
        about.push(match said("answered") {
            Some(answer) => format!("They answered \"{answer}\"."),
            None => "They said they did not know it.".into(),
        });
        about.push(format!("The right answer is \"{}\": never say it before they reach it.", said("right")?));
        if let Some(mistake) = said("mistake") {
            about.push(format!("That answer usually comes from this: {mistake}"));
        }
        notes.push(about.join(" "));
    }
    let then = match (all, some) {
        (true, _) => "what comes next is said for you",
        (_, true) => {
            "what comes next is said for you, or else give one more like it and, that solved, go to the next \
             question"
        }
        _ => "give one more like it and, that solved, go to the next question",
    };
    notes.push(format!(
        "Put each one on the board when its turn comes, the first at once unless it is up already, and ask how \
         they thought about it, or where they would start if they did not know it. Once they say its right \
         answer, ask no more of it: {then}. These are the whole session, so here you do end it: after the \
         last, say in one short line what they can do now and call end_session, which asks them whether to \
         stop. Go on with the plan only if they want more."
    ));
    Some(notes.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An objective that goes over these questions, with invented words.
    fn going_over(questions: Value) -> Value {
        json!({ "kind": "exam_review", "topic": null, "exam": { "id": "x", "questions": questions } })
    }

    // Regression: #885. With no drawing and no words sent, the tutor could not
    // open on the question, and asked how their day went.
    #[test]
    fn a_question_too_long_to_write_is_sent_to_be_read() {
        let long = "Sam puts seven red marbles and nine green marbles in every single bag. ".repeat(6);
        let asked = |text: &str, figure: Value| {
            let question = json!({
                "question": 4, "text": text, "figure": figure, "options": [], "answered": null,
                "right": "16", "mistake": null,
            });
            opening(None, Some(&going_over(json!([question])))).unwrap()
        };
        let opening = asked(&long, Value::Null);
        assert_eq!((&opening["show"], &opening["reads"]), (&Value::Null, &json!(long)));
        assert_eq!((&opening["answered"], &opening["questions"][0]["show"]), (&json!(false), &Value::Null));
        // One that fits is written, and read by the student; a figure has no
        // words, so they are read with it.
        let opening = asked("7 + 9 = ?", Value::Null);
        assert_eq!(opening["show"]["lines"], json!(["7 + 9 = ?"]));
        assert_eq!(opening["reads"], Value::Null);
        let figure = json!({ "kind": "fraction_bars" });
        let opening = asked("7 + 9 = ?", figure.clone());
        assert_eq!((&opening["show"], &opening["reads"]), (&figure, &json!("7 + 9 = ?")));
        assert_eq!(opening["questions"][0]["show"], figure);
    }

    #[test]
    fn any_other_session_opens_on_no_question() {
        assert_eq!(opening(None, None), None);
        assert_eq!(opening(None, Some(&json!({ "kind": "homework", "topic": "sumas" }))), None);
        assert_eq!(opening(None, Some(&going_over(json!([])))), None);
    }
}
