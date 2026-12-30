//! The team's limits on what a family may use, besides its plan's own
//! (`plan_tiers`): how long the trial lasts, how many sessions it has and how
//! many a family may open in a day. This is the only place they are decided:
//! the plans (`plans::trial`, `plans::hold`), the emails, the console, the
//! family's page and the store's catalog all read them from here, so changing
//! one is a change of data and never of code or of a text.

use axum::Json;
use axum::extract::State;
use sea_orm::sea_query::OnConflict;
use sea_orm::{ConnectionTrait, DbErr, EntityTrait, Set};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::auth::{Input, Staff};
use crate::entity::family_limit_setting as setting;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const SINGLETON: i16 = 1;
/// What the team may set: a trial of at most a year, and no more sessions
/// than anyone could hold. A cap of none is null, never 0.
const MAX_DAYS: i32 = 366;
const MAX_TRIAL_SESSIONS: i32 = 1_000;
const MAX_SESSIONS_PER_DAY: i32 = 100;

/// Every field is sent, a cap of none as null: one left out is an error and
/// not a cap taken away.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Limits {
    #[serde(deserialize_with = "Option::deserialize")]
    pub trial_sessions: Option<i32>,
    pub trial_days: i32,
    #[serde(deserialize_with = "Option::deserialize")]
    pub sessions_per_day: Option<i32>,
}

/// Until the team saves its own.
impl Default for Limits {
    fn default() -> Self {
        Self { trial_sessions: Some(4), trial_days: 30, sessions_per_day: None }
    }
}

pub async fn read(db: &impl ConnectionTrait) -> Result<Limits, DbErr> {
    let saved = setting::Entity::find_by_id(SINGLETON).one(db).await?;
    Ok(saved.map_or_else(Limits::default, |row| Limits {
        trial_sessions: row.trial_sessions,
        trial_days: row.trial_days,
        sessions_per_day: row.sessions_per_day,
    }))
}

fn check(field: &str, value: Option<i32>, max: i32) -> ApiResult<()> {
    match value {
        Some(value) if !(1..=max).contains(&value) => {
            Err(ApiError::bad_request(format!("{field} must be from 1 to {max}")))
        }
        _ => Ok(()),
    }
}

pub async fn get(_: Staff, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    Ok(Json(json!(read(&state.db).await?)))
}

/// The trial's limits apply at once, to the trials going on too; a plan
/// already bought or granted keeps its own (`plans::Terms`).
pub async fn update(
    staff: Staff,
    State(state): State<AppState>,
    Input(limits): Input<Limits>,
) -> ApiResult<Json<Value>> {
    check("trial_sessions", limits.trial_sessions, MAX_TRIAL_SESSIONS)?;
    check("trial_days", Some(limits.trial_days), MAX_DAYS)?;
    check("sessions_per_day", limits.sessions_per_day, MAX_SESSIONS_PER_DAY)?;
    setting::Entity::insert(setting::ActiveModel {
        id: Set(SINGLETON),
        trial_sessions: Set(limits.trial_sessions),
        trial_days: Set(limits.trial_days),
        sessions_per_day: Set(limits.sessions_per_day),
    })
    .on_conflict(
        OnConflict::column(setting::Column::Id)
            .update_columns([
                setting::Column::TrialSessions,
                setting::Column::TrialDays,
                setting::Column::SessionsPerDay,
            ])
            .to_owned(),
    )
    .exec_without_returning(&state.db)
    .await?;
    tracing::info!(?limits, by = %crate::plans::who(&staff), "family limits updated");
    Ok(Json(json!(limits)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_limit_left_out_is_an_error_and_a_cap_of_none_is_said() {
        let read = |body: Value| serde_json::from_value::<Limits>(body);
        assert_eq!(
            read(json!({ "trial_sessions": null, "trial_days": 7, "sessions_per_day": 3 })).unwrap(),
            Limits { trial_sessions: None, trial_days: 7, sessions_per_day: Some(3) }
        );
        for body in [
            json!({ "trial_days": 7, "sessions_per_day": 3 }),
            json!({ "trial_sessions": 4, "sessions_per_day": 3 }),
            json!({ "trial_sessions": 4, "trial_days": 7 }),
            json!({ "trial_sessions": 4, "trial_days": null, "sessions_per_day": 3 }),
            json!({ "trial_sessions": 4, "trial_days": 7, "sessions_per_day": 3, "more": 1 }),
        ] {
            assert!(read(body.clone()).is_err(), "{body}");
        }
    }
}
