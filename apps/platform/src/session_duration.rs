//! A fixed duration for one family's new tutoring sessions, set by staff.

use axum::Json;
use axum::extract::{Path, State};
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QuerySelect};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::auth::{Input, Staff};
use crate::entity::family;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

pub async fn saved(db: &impl ConnectionTrait, family_id: Uuid) -> ApiResult<Option<u32>> {
    let minutes = family::Entity::find_by_id(family_id)
        .select_only()
        .column(family::Column::SessionMinutes)
        .into_tuple::<Option<i16>>()
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("family"))?;
    Ok(minutes.map(|n| n as u32))
}

pub async fn get(_: Staff, State(state): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    Ok(Json(json!({ "minutes": saved(&state.db, id).await? })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FixedDuration {
    minutes: u32,
}

pub async fn set(
    staff: Staff,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Input(body): Input<FixedDuration>,
) -> ApiResult<Json<Value>> {
    let ceiling = state.config.primary_ceiling_minutes();
    if !(1..=ceiling).contains(&body.minutes) {
        return Err(ApiError::bad_request(format!("minutes must be from 1 to {ceiling}")));
    }
    save(&state, &staff, id, Some(body.minutes as i16)).await
}

pub async fn clear(
    staff: Staff,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    save(&state, &staff, id, None).await
}

async fn save(state: &AppState, staff: &Staff, id: Uuid, minutes: Option<i16>) -> ApiResult<Json<Value>> {
    let updated = family::Entity::update_many()
        .col_expr(family::Column::SessionMinutes, Expr::value(minutes))
        .filter(family::Column::Id.eq(id))
        .exec(&state.db)
        .await?;
    if updated.rows_affected == 0 {
        return Err(ApiError::NotFound("family"));
    }
    tracing::info!(family_id = %id, ?minutes, by = %crate::plans::who(staff), "family session duration updated");
    Ok(Json(json!({ "minutes": minutes })))
}
