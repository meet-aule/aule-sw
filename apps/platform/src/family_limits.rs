//! The team's limits on what a family may use, besides its plan's own
//! (`plan_tiers`): how long the trial lasts, how many sessions it has, how
//! many a family may open in a day, and whether the trial asks for a card.
//! This is the only place they are decided:
//! the plans (`plans::trial`, `plans::hold`), the emails, the console, the
//! family's page and the store's catalog all read them from here, so changing
//! one is a change of data and never of code or of a text.

use std::ops::RangeInclusive;

use axum::Json;
use axum::extract::State;
use sea_orm::sea_query::OnConflict;
use sea_orm::{ConnectionTrait, DbBackend, DbErr, EntityTrait, Set, Statement};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;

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
/// The family is mailed two days before its first charge: fewer free days
/// than this leave no time for it.
const MIN_CARD_TRIAL_DAYS: i32 = 3;
/// A card's free days end before its first month would.
pub const MAX_CARD_TRIAL_DAYS: i32 = 30;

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
    #[serde(deserialize_with = "Option::deserialize")]
    pub card_trial_days: Option<i32>,
    /// Kept by the platform as the team turns the card trial on; nobody sends it.
    #[serde(skip)]
    card_trial_since: Option<OffsetDateTime>,
}

/// The trial with a card, while the team has it on: each child's diagnosis is
/// free without one, and then the family has `days` before its first charge
/// (`plans::standing`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CardTrial {
    pub days: i32,
    /// A trial without a card that started before this goes on as it was.
    pub since: OffsetDateTime,
}

impl Limits {
    pub fn card_trial(&self) -> Option<CardTrial> {
        Some(CardTrial { days: self.card_trial_days?, since: self.card_trial_since? })
    }
}

/// Until the team saves its own.
impl Default for Limits {
    fn default() -> Self {
        Self {
            trial_sessions: Some(4),
            trial_days: 30,
            sessions_per_day: None,
            card_trial_days: None,
            card_trial_since: None,
        }
    }
}

pub async fn read(db: &impl ConnectionTrait) -> Result<Limits, DbErr> {
    let saved = setting::Entity::find_by_id(SINGLETON).one(db).await?;
    Ok(saved.map_or_else(Limits::default, |row| Limits {
        trial_sessions: row.trial_sessions,
        trial_days: row.trial_days,
        sessions_per_day: row.sessions_per_day,
        card_trial_days: row.card_trial_days,
        card_trial_since: row.card_trial_since,
    }))
}

fn check(field: &str, value: Option<i32>, allowed: RangeInclusive<i32>) -> ApiResult<()> {
    match value {
        Some(value) if !allowed.contains(&value) => Err(ApiError::bad_request(format!(
            "{field} must be from {} to {}",
            allowed.start(),
            allowed.end()
        ))),
        _ => Ok(()),
    }
}

/// Whether the database takes a subscription whose plan is a card's free days.
/// The check on that column is a frozen migration's and is widened by hand
/// (README, "Changing the schema"): until then a family would leave its card
/// and get no days.
pub(crate) async fn card_trials_admitted(db: &impl ConnectionTrait) -> ApiResult<bool> {
    let row = db
        .query_one_raw(Statement::from_string(
            DbBackend::Postgres,
            format!(
                "select not exists(select 1 from pg_constraint
                   where conrelid = 'subscriptions'::regclass and conname = 'subscriptions_plan_check'
                     and position('''{}''' in pg_get_constraintdef(oid)) = 0) as admitted",
                crate::plans::CARD_TRIAL
            ),
        ))
        .await?;
    Ok(row.map(|row| row.try_get::<bool>("", "admitted")).transpose()?.unwrap_or(false))
}

pub async fn get(_: Staff, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    Ok(Json(json!(read(&state.db).await?)))
}

/// The trial's limits apply at once, to the trials going on too; a plan
/// already bought or granted keeps its own (`plans::Terms`). Turning the card
/// trial on dates it, so the trials without a card going on then end as they
/// were promised; changing its days later does not date it again.
pub async fn update(
    staff: Staff,
    State(state): State<AppState>,
    Input(mut limits): Input<Limits>,
) -> ApiResult<Json<Value>> {
    check("trial_sessions", limits.trial_sessions, 1..=MAX_TRIAL_SESSIONS)?;
    check("trial_days", Some(limits.trial_days), 1..=MAX_DAYS)?;
    check("sessions_per_day", limits.sessions_per_day, 1..=MAX_SESSIONS_PER_DAY)?;
    check("card_trial_days", limits.card_trial_days, MIN_CARD_TRIAL_DAYS..=MAX_CARD_TRIAL_DAYS)?;
    if limits.card_trial_days.is_some() && !card_trials_admitted(&state.db).await? {
        return Err(ApiError::Conflict(
            "the database does not take a card's free days yet: run the statement in \"Changing the schema\" of apps/platform/README.md, then set card_trial_days",
        ));
    }
    let before = read(&state.db).await?.card_trial().map(|card| card.since);
    limits.card_trial_since = limits.card_trial_days.map(|_| before.unwrap_or_else(crate::when::now));
    setting::Entity::insert(setting::ActiveModel {
        id: Set(SINGLETON),
        trial_sessions: Set(limits.trial_sessions),
        trial_days: Set(limits.trial_days),
        sessions_per_day: Set(limits.sessions_per_day),
        card_trial_days: Set(limits.card_trial_days),
        card_trial_since: Set(limits.card_trial_since),
    })
    .on_conflict(
        OnConflict::column(setting::Column::Id)
            .update_columns([
                setting::Column::TrialSessions,
                setting::Column::TrialDays,
                setting::Column::SessionsPerDay,
                setting::Column::CardTrialDays,
                setting::Column::CardTrialSince,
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
        let whole = json!({ "trial_sessions": null, "trial_days": 7, "sessions_per_day": 3, "card_trial_days": null });
        assert_eq!(
            read(whole.clone()).unwrap(),
            Limits { trial_sessions: None, trial_days: 7, sessions_per_day: Some(3), ..Limits::default() }
        );
        let but = |field: &str, value: Option<Value>| {
            let mut body = whole.clone();
            match value {
                Some(value) => body[field] = value,
                None => drop(body.as_object_mut().unwrap().remove(field)),
            }
            body
        };
        for body in [
            but("trial_sessions", None),
            but("trial_days", None),
            but("sessions_per_day", None),
            but("card_trial_days", None),
            but("trial_days", Some(Value::Null)),
            but("more", Some(json!(1))),
            // Its date is the platform's to keep.
            but("card_trial_since", Some(json!("2026-12-29T00:00:00Z"))),
        ] {
            assert!(read(body.clone()).is_err(), "{body}");
        }
    }
}
