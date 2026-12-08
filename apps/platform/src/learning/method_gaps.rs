//! What the methods lack (AUL-19): each time a plan names a skill that the
//! school method of its child has no guide for, the pair is counted, so the
//! team knows which guide to write next. A count of methods and skills by
//! their ids: nothing of a child, a family or a session is kept, and nothing
//! a family typed.

use axum::Json;
use axum::extract::State;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbBackend, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
    Statement,
};
use serde_json::{Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use super::methods::gap;
use crate::auth::Staff;
use crate::entity::{session, skill};
use crate::error::ApiResult;
use crate::families::Child;
use crate::state::AppState;
use crate::supervisor::Brief;

/// The most pairs the team is shown: the ones most plans asked for.
const SHOWN: i64 = 200;

/// Counts what the plan of a session of `child` finds missing: each skill it
/// works on, and the skill the family's topic is, that their school's method
/// has no guide for (`methods::gap`). Only skills of the catalog in the
/// subject the methods teach are counted: an id a model made up names nothing
/// to curate, and nothing but a method's id and a catalog skill's is ever
/// written. Without methods there is nothing to be missing, and in a session
/// the engine runs the tutor follows no plan, so nothing is counted.
pub async fn count(state: &AppState, session_id: Uuid, child: &Child, brief: &Brief) -> Result<(), DbErr> {
    let methods = &state.methods;
    if methods.is_empty() {
        return Ok(());
    }
    let runs_engine = session::Entity::find_by_id(session_id)
        .select_only()
        .column(session::Column::Engine)
        .into_tuple::<bool>()
        .one(&state.db)
        .await?
        .unwrap_or(false);
    if runs_engine {
        return Ok(());
    }
    let mut planned: Vec<&str> = brief
        .skills
        .iter()
        .map(|skill| skill.skill_id.as_str())
        .chain(brief.topic_skill_id.as_deref())
        .collect();
    planned.sort_unstable();
    planned.dedup();
    if planned.is_empty() {
        return Ok(());
    }
    let known: Vec<String> = skill::Entity::find()
        .filter(skill::Column::Id.is_in(planned))
        .filter(skill::Column::Subject.eq(methods.subject()))
        .order_by_asc(skill::Column::Id)
        .select_only()
        .column(skill::Column::Id)
        .into_tuple()
        .all(&state.db)
        .await?;
    let school = methods.school(child.school_methods.as_ref());
    for skill_id in &known {
        let Some(method) = gap(school, &state.explanations, skill_id) else { continue };
        state
            .db
            .execute_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "insert into method_gaps (method_id, skill_id, plans, last_at) values ($1, $2, 1, now())
                 on conflict (method_id, skill_id)
                 do update set plans = method_gaps.plans + 1, last_at = excluded.last_at",
                [method.into(), skill_id.as_str().into()],
            ))
            .await?;
    }
    Ok(())
}

/// What to curate next, for the team: each method and skill that plans found
/// no guide for, the most asked for first, with the skill's name in the
/// catalog, how many plans and when the last one was. `desconocido` is the
/// children whose guardian chose no method: which skills are asked for most.
pub async fn report(_: Staff, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let rows = state
        .db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select g.method_id, g.skill_id, s.name, g.plans, g.last_at
             from method_gaps g left join skills s on s.id = g.skill_id
             order by g.plans desc, g.last_at desc, g.method_id, g.skill_id
             limit $1",
            [SHOWN.into()],
        ))
        .await?;
    let gaps: Vec<Value> = rows
        .iter()
        .map(|row| {
            Ok(json!({
                "method": row.try_get::<String>("", "method_id")?,
                "skill_id": row.try_get::<String>("", "skill_id")?,
                "skill": row.try_get::<Option<String>>("", "name")?,
                "plans": row.try_get::<i64>("", "plans")?,
                "last_at": crate::when::json(row.try_get::<OffsetDateTime>("", "last_at")?),
            }))
        })
        .collect::<Result<_, DbErr>>()?;
    Ok(Json(json!({ "gaps": gaps })))
}
