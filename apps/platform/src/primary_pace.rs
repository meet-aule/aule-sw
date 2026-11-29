//! The team's primary lesson timing for new sessions on this installation.

use axum::Json;
use axum::extract::State;
use sea_orm::sea_query::OnConflict;
use sea_orm::{ConnectionTrait, DbErr, EntityTrait, Set};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::auth::{Input, Staff};
use crate::entity::primary_pace_setting as setting;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const SINGLETON: i16 = 1;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Settings {
    pub planned_minutes: u32,
    pub extra_minutes: u32,
}

impl Settings {
    fn within(self, ceiling: u32) -> Self {
        let planned_minutes = self.planned_minutes.min(ceiling);
        Self { planned_minutes, extra_minutes: self.extra_minutes.min(ceiling - planned_minutes) }
    }

    fn response(self, ceiling: u32) -> Json<Value> {
        Json(json!({
            "planned_minutes": self.planned_minutes,
            "extra_minutes": self.extra_minutes,
            "ceiling_minutes": ceiling,
        }))
    }
}

pub async fn read(db: &impl ConnectionTrait, ceiling: u32) -> Result<Settings, DbErr> {
    let saved = setting::Entity::find_by_id(SINGLETON).one(db).await?;
    let settings = match saved {
        Some(row) => {
            Settings { planned_minutes: row.planned_minutes as u32, extra_minutes: row.extra_minutes as u32 }
        }
        None => Settings { planned_minutes: 20, extra_minutes: 10 },
    };
    // Lowering the installation ceiling takes effect on the next read. Its saved
    // preference survives a temporary reduction.
    Ok(settings.within(ceiling))
}

pub async fn get(_: Staff, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let ceiling = state.config.primary_ceiling_minutes();
    Ok(read(&state.db, ceiling).await?.response(ceiling))
}

pub async fn update(
    staff: Staff,
    State(state): State<AppState>,
    Input(settings): Input<Settings>,
) -> ApiResult<Json<Value>> {
    let ceiling = state.config.primary_ceiling_minutes();
    if settings.planned_minutes == 0 || settings.planned_minutes > ceiling {
        return Err(ApiError::bad_request(format!("planned_minutes must be from 1 to {ceiling}")));
    }
    if settings.extra_minutes > ceiling - settings.planned_minutes {
        return Err(ApiError::bad_request(format!(
            "planned_minutes plus extra_minutes must be at most {ceiling}"
        )));
    }
    setting::Entity::insert(setting::ActiveModel {
        id: Set(SINGLETON),
        planned_minutes: Set(settings.planned_minutes as i16),
        extra_minutes: Set(settings.extra_minutes as i16),
    })
    .on_conflict(
        OnConflict::column(setting::Column::Id)
            .update_columns([setting::Column::PlannedMinutes, setting::Column::ExtraMinutes])
            .to_owned(),
    )
    .exec_without_returning(&state.db)
    .await?;
    tracing::info!(planned_minutes = settings.planned_minutes, extra_minutes = settings.extra_minutes, by = %crate::plans::who(&staff), "primary tutoring pace updated");
    Ok(settings.response(ceiling))
}
