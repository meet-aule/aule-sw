//! What a family may use, and how much of it is left.
//!
//! A new family has a trial: four sessions, within 30 days of its start
//! (`trial`). After that it needs a plan, paid every month or granted by the
//! team for as long as the team says. What a plan gives is its tier's (`plan_tier`): at
//! most so many sessions in any seven days, at most so many minutes of
//! sessions in any 30 days, or both; `paid`, the tier every plan from before
//! tiers is on, gives three sessions in any seven days and no cap on minutes.
//! A session counts once the tutor has started it, unless it ended within two
//! minutes: a slip of the finger costs nothing. Team and developer families
//! have unlimited access for testing.
//!
//! While the beta is closed (`AULE_CLOSED_BETA`), a family the team has not
//! accepted waits (`Plan::Waitlist`): no session, no payment, no trial. Its
//! trial starts when the team accepts it, not at its first session.
//!
//! The team may ask for a card instead (`family_limits::CardTrial`): then what
//! is free without one is each child's diagnosis (`diagnosis_left`), and the
//! family has so many free days from the day it leaves its card, once
//! (`card_trial_left`), as a plan of its own (`Plan::CardTrial`).
//!
//! Apart from the plans, three ceilings keep the service from being used up
//! (`hold`), each only when its setting is there: how many sessions are open at
//! once, how many a family opens in a day while access is free, and how many
//! minutes the families without a plan take in a day, all together.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use sea_orm::ActiveValue::Set;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbBackend, DbErr, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QueryResult, QuerySelect, Statement, TransactionTrait,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::auth::{Guardian, Input, Staff};
use crate::billing;
use crate::entity::{billing_checkout, family, guardian, plan_tier, subscription};
use crate::error::{ApiError, ApiResult};
use crate::families::Child;
use crate::family_limits;
use crate::state::AppState;
use crate::team::{self, Cursor};

pub const CURRENCY: &str = "PEN";
/// A session shorter than this does not count.
pub const SHORT_MINUTES: i32 = 2;
/// The tier of a subscription or a checkout that names none: the one plan
/// there was before tiers.
pub const DEFAULT_TIER: &str = "paid";
/// A subscription's `plan` while it is a renewal's free days.
pub const CARD_TRIAL: &str = "card_trial";
/// How long what a renewal pays for goes on past its end while the charge
/// that follows it arrives, so a late one does not close a family that pays.
const CHARGE_GRACE: Duration = Duration::DAY;
/// The days a tier's minutes are counted over.
pub const MONTH_DAYS: i64 = 30;
/// Under a cap on minutes, a session shorter than this is not worth starting:
/// with fewer left, the month is used.
pub const MIN_SESSION_MINUTES: i64 = 5;
/// The longest the team grants a plan for, in days.
pub const MAX_GRANT_DAYS: i64 = 366;
/// The families one request looks at, at most: the list's page when no plan
/// is asked for, and how far a search by plan goes before it answers.
const FAMILIES_PAGE: i64 = 300;
/// The link codes the list names, the most used first.
const MAX_SOURCES: i64 = 100;
/// What the team may set a tier to: a month at most S/ 10 000, as many
/// minutes as 30 days have, and a session every hour of a week.
pub const MAX_PRICE_CENTS: i64 = 1_000_000;
pub const MAX_MINUTES_PER_MONTH: i64 = MONTH_DAYS * 24 * 60;
pub const MAX_SESSIONS_PER_WEEK: i64 = 7 * 24;
pub const MAX_POSITION: i64 = 1_000;

/// A plan a family may have, as the team set it.
pub type Tier = plan_tier::Model;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Plan {
    Trial,
    /// Before the card trial, while the team asks for a card: only each
    /// child's diagnosis is free.
    Diagnosis,
    /// The free days of a renewal, before its first charge.
    CardTrial,
    Paid,
    Granted,
    /// The trial is over and there is no plan.
    None,
    /// A family of Aule's team: no limit.
    Team,
    /// Temporary free access, without changing the family's stored plan.
    Free,
    /// The beta is closed and the team has not accepted the family yet.
    Waitlist,
}

impl Plan {
    /// Every plan, as the team filters the families by it.
    pub const ALL: [Self; 9] = [
        Self::Trial,
        Self::Diagnosis,
        Self::CardTrial,
        Self::Paid,
        Self::Granted,
        Self::None,
        Self::Team,
        Self::Free,
        Self::Waitlist,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::Trial => "trial",
            Self::Diagnosis => "diagnosis",
            Self::CardTrial => "card_trial",
            Self::Paid => "paid",
            Self::Granted => "granted",
            Self::None => "none",
            Self::Team => "team",
            Self::Free => "free",
            Self::Waitlist => "waitlist",
        }
    }
}

#[derive(Debug)]
pub struct Standing {
    pub plan: Plan,
    /// When the plan or the trial ends; a trial not yet started has none.
    pub ends_at: Option<OffsetDateTime>,
    pub used: i64,
    /// The sessions the period allows; none is no cap.
    pub allowed: Option<i64>,
    /// `trial` for the whole trial, `week` (any seven days) for a plan.
    pub period: &'static str,
    /// What the family's plan gives, as it was when the plan was bought or
    /// granted; without a plan, the tier it would buy (`offered_tier`). None
    /// when there is neither.
    pub tier: Option<Terms>,
    /// Minutes of the family's sessions that count, since `minutes_from`.
    pub minutes_used: i64,
    /// Where the minutes are counted from: 30 days ago, or when the plan
    /// started if that was later, so what a family used before its plan
    /// (its trial, another plan) does not count against it.
    pub minutes_from: OffsetDateTime,
    /// The minutes the family's plan allows in any 30 days; none is no cap.
    pub minutes_allowed: Option<i64>,
    /// Whether a child whose diagnosis is not finished may go on with it
    /// although nothing else can start (`admit`).
    pub free_diagnosis: bool,
    /// The free days the family would have by leaving its card now; none when
    /// it has had them, or none are offered.
    pub card_trial_days: Option<i32>,
    /// Whether the plan's card is charged when it ends. With `Plan::None`, that
    /// it was to be charged and has not been yet (`charge_missing`).
    pub renews: bool,
}

impl Standing {
    pub fn left(&self) -> Option<i64> {
        self.allowed.map(|allowed| (allowed - self.used).max(0))
    }

    pub fn minutes_left(&self) -> Option<i64> {
        self.minutes_allowed.map(|allowed| (allowed - self.minutes_used).max(0))
    }

    pub fn json(&self) -> Value {
        json!({
            "plan": self.plan.name(),
            "ends_at": crate::when::json(self.ends_at),
            "used": self.used,
            "allowed": self.allowed,
            "left": self.left(),
            "period": self.period,
            // As it was before tiers: what the family pays, or would.
            "price": self.tier.as_ref().map(|tier| json!({
                "amount_cents": tier.price_cents,
                "currency": tier.currency,
                "sessions_per_week": tier.sessions_per_week,
            })),
            "tier": self.tier.as_ref().map(Terms::json),
            "minutes_used": self.minutes_used,
            "minutes_allowed": self.minutes_allowed,
            "minutes_left": self.minutes_left(),
            "waitlist": self.plan == Plan::Waitlist,
            "free_diagnosis": self.free_diagnosis,
            "card_trial_days": self.card_trial_days,
            "renews": self.renews,
        })
    }

    /// Why no session can start now, for the page to say; none while one can.
    pub fn limit(&self) -> Option<&'static str> {
        match self.plan {
            Plan::Team | Plan::Free => None,
            Plan::Waitlist => Some("beta_pending"),
            Plan::None => Some("trial_over"),
            Plan::Diagnosis => Some("card_needed"),
            Plan::Trial => (self.left() == Some(0)).then_some("trial_used"),
            // The month first: a family that used it waits longer than a week.
            Plan::CardTrial | Plan::Paid | Plan::Granted => {
                if self.minutes_left().is_some_and(|left| left < MIN_SESSION_MINUTES) {
                    Some("month_hours_used")
                } else if self.left() == Some(0) {
                    Some("week_used")
                } else {
                    None
                }
            }
        }
    }
}

/// A tier as the API shows it.
pub fn tier_json(tier: &Tier) -> Value {
    json!({
        "id": tier.id,
        "name": tier.name,
        "price_cents": tier.price_cents,
        "currency": tier.currency,
        "minutes_per_month": tier.minutes_per_month,
        "sessions_per_week": tier.sessions_per_week,
        "active": tier.active,
        "position": tier.position,
    })
}

/// The name the first plan comes with (`Terms::before_tiers`), until the team
/// gives it another.
const FIRST_PLAN: &str = "Monthly plan";

/// What the plan named `name` is called in `language`: as the team named it,
/// or in that language while it has the name it came with, as the app and the
/// store show it.
pub fn name_in<'a>(name: &'a str, language: &str) -> &'a str {
    if name == FIRST_PLAN && language != "en" { "Plan mensual" } else { name }
}

/// What a plan gives, kept with it when it is bought or granted: the tier it
/// is of, that tier's name and price then, and its caps (none is no cap).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Terms {
    pub tier_id: String,
    pub name: String,
    pub price_cents: i32,
    pub currency: String,
    pub minutes_per_month: Option<i32>,
    pub sessions_per_week: Option<i32>,
}

impl Terms {
    /// What the tier gives now.
    pub fn of_tier(tier: &Tier) -> Self {
        Self {
            tier_id: tier.id.clone(),
            name: tier.name.clone(),
            price_cents: tier.price_cents,
            currency: tier.currency.clone(),
            minutes_per_month: tier.minutes_per_month,
            sessions_per_week: tier.sessions_per_week,
        }
    }

    /// The one plan there was before tiers, which a row that names no tier is
    /// on: S/59, three sessions in any seven days, no cap on minutes.
    pub fn before_tiers() -> Self {
        Self {
            tier_id: DEFAULT_TIER.into(),
            name: FIRST_PLAN.into(),
            price_cents: 5900,
            currency: CURRENCY.into(),
            minutes_per_month: None,
            sessions_per_week: Some(3),
        }
    }

    /// What a subscription was given.
    pub fn of_subscription(row: &subscription::Model) -> Self {
        match &row.tier_id {
            None => Self::before_tiers(),
            Some(id) => Self {
                tier_id: id.clone(),
                name: row.tier_name.clone().unwrap_or_else(|| id.clone()),
                price_cents: row.price_cents.unwrap_or(0),
                currency: CURRENCY.into(),
                minutes_per_month: row.minutes_per_month,
                sessions_per_week: row.sessions_per_week,
            },
        }
    }

    /// What a plan's checkout bought, at the price it charges every month.
    pub fn of_checkout(row: &billing_checkout::Model) -> Self {
        match &row.tier_id {
            None => Self {
                price_cents: i32::try_from(row.amount_cents).unwrap_or(i32::MAX),
                ..Self::before_tiers()
            },
            Some(id) => Self {
                tier_id: id.clone(),
                name: row.tier_name.clone().unwrap_or_else(|| id.clone()),
                price_cents: i32::try_from(row.amount_cents).unwrap_or(i32::MAX),
                currency: row.currency.clone(),
                minutes_per_month: row.minutes_per_month,
                sessions_per_week: row.sessions_per_week,
            },
        }
    }

    /// A new subscription with these terms; the caller sets the rest.
    pub fn subscription(&self) -> subscription::ActiveModel {
        subscription::ActiveModel {
            tier_id: Set(Some(self.tier_id.clone())),
            tier_name: Set(Some(self.name.clone())),
            price_cents: Set(Some(self.price_cents)),
            minutes_per_month: Set(self.minutes_per_month),
            sessions_per_week: Set(self.sessions_per_week),
            ..Default::default()
        }
    }

    pub fn json(&self) -> Value {
        json!({
            "id": self.tier_id,
            "name": self.name,
            "price_cents": self.price_cents,
            "currency": self.currency,
            "minutes_per_month": self.minutes_per_month,
            "sessions_per_week": self.sessions_per_week,
        })
    }
}

/// The start of today where the family lives, as an instant.
pub fn start_of_day(now: OffsetDateTime, offset_minutes: i32) -> OffsetDateTime {
    let offset = Duration::minutes(offset_minutes.into());
    (now + offset).replace_time(time::Time::MIDNIGHT) - offset
}

/// Whole minutes from seconds, a started minute counted: a cap is never
/// passed by the seconds rounding leaves out.
pub fn minutes_of(seconds: i64) -> i64 {
    let seconds = seconds.max(0);
    seconds / 60 + i64::from(seconds % 60 != 0)
}

/// How long a new session may last under a cap on minutes, given the seconds
/// the month has used and those the sessions open now may still take: whole
/// minutes, or none when fewer than `MIN_SESSION_MINUTES` are left.
pub fn minutes_for_session(cap_minutes: i64, used_seconds: i64, held_seconds: i64) -> Option<i64> {
    let left = (cap_minutes * 60 - used_seconds.max(0) - held_seconds.max(0)).div_euclid(60);
    (left >= MIN_SESSION_MINUTES).then_some(left)
}

/// A session's planned length and its limit, neither past `cap` minutes.
pub fn within_cap(planned: u32, limit: u32, cap: Option<u32>) -> (u32, u32) {
    let limit = cap.map_or(limit, |cap| limit.min(cap));
    (planned.min(limit), limit)
}

/// What makes a session count for a plan, the trial and the pilot, with
/// `SHORT_MINUTES` as `$3`: a child's (the operator's own sessions with a
/// child's profile are not the family's), started and not ended within
/// `SHORT_MINUTES`, and not one that failed on Aule's side: its tutor was lost
/// (`agent_lost`), a provider failed (`provider_error`), or the service could
/// not run it (`error`).
pub(crate) const COUNTS: &str = "sessions.audience = 'child' and sessions.started_at is not null
   and (sessions.ended_at is null or sessions.ended_at - sessions.started_at >= make_interval(mins => $3))
   and coalesce(sessions.end_reason, '') not in ('agent_lost', 'provider_error', 'error')";

/// The family's sessions that count against a weekly cap, started since
/// `since`.
async fn counted(db: &impl ConnectionTrait, family_id: Uuid, since: OffsetDateTime) -> ApiResult<i64> {
    Ok(trial_sessions(db, family_id, since, false).await?.0)
}

/// The longest a tutor may run a session, whatever the session's own length:
/// the platform's, or the agent's own when it is longer.
fn longest_minutes(config: &crate::config::Config) -> u32 {
    config.session_minutes.max(config.agent_max_minutes.unwrap_or(0))
}

/// The seconds of the family's sessions that count (`COUNTS`), started since
/// `since`. Each counts as long as it really ran, from its start to its end
/// or to now, so a tutor that ran past the session's own length is counted as
/// it ran; but never past the longest a tutor may run and the grace of its
/// room (`longest_minutes`, `OPEN_GRACE_MINUTES`), so a session the
/// housekeeping closed hours later is not charged those hours.
async fn seconds_used(
    db: &impl ConnectionTrait,
    config: &crate::config::Config,
    family_id: Uuid,
    since: OffsetDateTime,
) -> ApiResult<i64> {
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "select coalesce(sum(least(
                          extract(epoch from coalesce(sessions.ended_at, now()) - sessions.started_at),
                          (greatest(coalesce(sessions.limit_minutes, $4), $5) + $6) * 60)), 0)::bigint as seconds
                 from sessions join children on children.id = sessions.child_id
                 where children.family_id = $1 and sessions.started_at >= $2 and {COUNTS}"
            ),
            [
                family_id.into(),
                since.into(),
                SHORT_MINUTES.into(),
                i32::try_from(config.session_minutes).unwrap_or(i32::MAX).into(),
                i32::try_from(longest_minutes(config)).unwrap_or(i32::MAX).into(),
                OPEN_GRACE_MINUTES.into(),
            ],
        ))
        .await?;
    Ok(row.map(|row| row.try_get::<i64>("", "seconds")).transpose()?.unwrap_or(0))
}

/// The seconds the family's sessions open now may still take: each one's own
/// length less what it has run. A session that has not started yet may take
/// all of it. Open is what holds a place (`hold`).
async fn seconds_held(db: &impl ConnectionTrait, family_id: Uuid, default_minutes: u32) -> ApiResult<i64> {
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select coalesce(sum(greatest(
                      coalesce(sessions.limit_minutes, $2) * 60
                        - coalesce(extract(epoch from now() - sessions.started_at), 0), 0)), 0)::bigint as seconds
             from sessions join children on children.id = sessions.child_id
             where children.family_id = $1 and sessions.audience = 'child' and sessions.status <> 'ended'
               and sessions.created_at > now() - make_interval(mins => coalesce(sessions.limit_minutes, $2) + $3)",
            [
                family_id.into(),
                i32::try_from(default_minutes).unwrap_or(i32::MAX).into(),
                OPEN_GRACE_MINUTES.into(),
            ],
        ))
        .await?;
    Ok(row.map(|row| row.try_get::<i64>("", "seconds")).transpose()?.unwrap_or(0))
}

/// The seconds the sessions opened since `since` by the families without a
/// plan have taken or may still take, every family's together: a session
/// whose family had no plan, paid or granted, when it was opened and has no
/// testing exemption. Each is counted as `seconds_used` and `seconds_held` count a
/// family's: one that ended, what it ran if it counts (`COUNTS`); one open
/// now, all of its own length.
async fn unpaid_seconds(
    db: &impl ConnectionTrait,
    config: &crate::config::Config,
    since: OffsetDateTime,
) -> ApiResult<i64> {
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "select coalesce(sum(
                          case when {COUNTS} then least(
                              extract(epoch from coalesce(sessions.ended_at, now()) - sessions.started_at),
                              (greatest(coalesce(sessions.limit_minutes, $4), $5) + $6) * 60)
                            else 0 end
                          + case when sessions.status <> 'ended' and sessions.created_at
                                > now() - make_interval(mins => coalesce(sessions.limit_minutes, $4) + $6)
                              then greatest(coalesce(sessions.limit_minutes, $4) * 60
                                - coalesce(extract(epoch from now() - sessions.started_at), 0), 0)
                            else 0 end), 0)::bigint as seconds
                 from sessions join children on children.id = sessions.child_id
                 where sessions.audience = 'child' and sessions.created_at >= $1
                   and not exists (select 1 from subscriptions
                     where subscriptions.family_id = children.family_id
                       and subscriptions.starts_at <= sessions.created_at
                       and subscriptions.ends_at > sessions.created_at)
                   and not exists (select 1 from guardians
                     where guardians.family_id = children.family_id
                       and guardians.email = any(string_to_array($2, ',')))"
            ),
            [
                since.into(),
                // The addresses were checked at start: none has a comma.
                config.quota_exempt_emails().into(),
                SHORT_MINUTES.into(),
                i32::try_from(config.session_minutes).unwrap_or(i32::MAX).into(),
                i32::try_from(longest_minutes(config)).unwrap_or(i32::MAX).into(),
                OPEN_GRACE_MINUTES.into(),
            ],
        ))
        .await?;
    Ok(row.map(|row| row.try_get::<i64>("", "seconds")).transpose()?.unwrap_or(0))
}

/// The family's sessions that count for the trial (`COUNTS`), started since
/// `since` and, with `off_plan`, not while a plan of the family held: those
/// are the plan's. And when the first of them started.
async fn trial_sessions(
    db: &impl ConnectionTrait,
    family_id: Uuid,
    since: OffsetDateTime,
    off_plan: bool,
) -> ApiResult<(i64, Option<OffsetDateTime>)> {
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "select count(*) as counted, min(sessions.started_at) as first
                 from sessions join children on children.id = sessions.child_id
                 where children.family_id = $1 and sessions.started_at >= $2 and {COUNTS}
                   and not ($4 and exists (select 1 from subscriptions
                     where subscriptions.family_id = $1 and subscriptions.starts_at <= sessions.started_at
                       and subscriptions.ends_at > sessions.started_at))"
            ),
            [family_id.into(), since.into(), SHORT_MINUTES.into(), off_plan.into()],
        ))
        .await?;
    let Some(row) = row else { return Ok((0, None)) };
    Ok((row.try_get("", "counted")?, row.try_get("", "first")?))
}

/// Whether the family's next session would be its first hour
/// (`AULE_FIRST_HOUR_MINUTES`, `sessions::SessionPace`): it signed up from a
/// campaign's link and none of its sessions counts yet (`COUNTS`). One that
/// ended within `SHORT_MINUTES`, failed on Aule's side or never started leaves
/// it the hour.
pub(crate) async fn first_hour_left(db: &impl ConnectionTrait, family_id: Uuid) -> ApiResult<bool> {
    if !from_campaign(db, family_id).await? {
        return Ok(false);
    }
    let (counted, _) = trial_sessions(db, family_id, OffsetDateTime::UNIX_EPOCH, false).await?;
    Ok(counted == 0)
}

/// A family's trial: when it started and ends (none while it has not
/// started), the sessions it has used of it and those it has in all (none is
/// no cap), as the team set them (`family_limits`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Trial {
    pub starts_at: Option<OffsetDateTime>,
    pub ends_at: Option<OffsetDateTime>,
    pub used: i64,
    pub sessions: Option<i64>,
}

impl Trial {
    /// Whether it started before the team asked for a card: it goes on as it was.
    fn before(&self, card: family_limits::CardTrial) -> bool {
        self.starts_at.is_some_and(|at| at < card.since)
    }
}

/// When a trial of `days` that starts at `start` ends, given the family's
/// plans (when each started and ended): `days` later, not counting the time a plan
/// held. A family accepted with a grant, as every family was when the closed
/// beta began, has its whole trial once the grant ends, whichever came
/// first by a few hours; one given a plan halfway through has the rest of
/// its days after it.
pub fn trial_ends(
    start: OffsetDateTime,
    days: i32,
    plans: &[(OffsetDateTime, OffsetDateTime)],
) -> OffsetDateTime {
    let mut plans = plans.to_vec();
    plans.sort();
    let mut left = Duration::days(i64::from(days));
    let mut at = start;
    for (from, to) in plans {
        if to <= at {
            continue;
        }
        if from > at {
            if from - at >= left {
                break;
            }
            left -= from - at;
        }
        at = to;
    }
    at + left
}

/// The family's trial. While the beta is closed it starts when the team
/// accepted the family, and time and sessions under a plan are not the
/// trial's (`trial_ends`): a family waits for the team, not for its first
/// session, and one the team has not accepted has none. With the beta open,
/// it starts at the family's first session that counts and lasts the days the
/// team set (`family_limits`).
pub async fn trial(state: &AppState, family_id: Uuid) -> ApiResult<Trial> {
    let db = &state.db;
    let limits = family_limits::read(db).await?;
    let sessions = limits.trial_sessions.map(i64::from);
    if !state.config.closed_beta {
        let (used, first) = trial_sessions(db, family_id, OffsetDateTime::UNIX_EPOCH, false).await?;
        let ends_at = first.map(|first| trial_ends(first, limits.trial_days, &[]));
        return Ok(Trial { starts_at: first, ends_at, used, sessions });
    }
    let accepted_at: Option<Option<OffsetDateTime>> = family::Entity::find_by_id(family_id)
        .select_only()
        .column(family::Column::BetaAcceptedAt)
        .into_tuple()
        .one(db)
        .await?;
    let Some(start) = accepted_at.flatten() else {
        return Ok(Trial { starts_at: None, ends_at: None, used: 0, sessions });
    };
    let plans: Vec<(OffsetDateTime, OffsetDateTime)> = subscription::Entity::find()
        .select_only()
        .column(subscription::Column::StartsAt)
        .column(subscription::Column::EndsAt)
        .filter(subscription::Column::FamilyId.eq(family_id))
        .filter(subscription::Column::EndsAt.gt(start))
        .into_tuple()
        .all(db)
        .await?;
    let (used, _) = trial_sessions(db, family_id, start, true).await?;
    let ends_at = Some(trial_ends(start, limits.trial_days, &plans));
    Ok(Trial { starts_at: Some(start), ends_at, used, sessions })
}

// Recheck at the claim in case the family bought a plan during the scan.
const WITHOUT_PLAN: &str = "not exists (select 1 from subscriptions
    where subscriptions.family_id = families.id
      and subscriptions.starts_at <= now() and subscriptions.ends_at > now())";

/// Find a page of possible trial endings. The date test is only a lower bound in
/// closed enrollment because grants may pause the trial. `standing` decides.
/// Keep the time the quota was reached, even if more sessions followed; with
/// no cap on the trial's sessions, only its days end it. A family whose trial
/// is the one with a card (`cardless_trial`) is never read: nothing would take
/// it out of the next scan.
pub(crate) async fn trials_to_close(
    state: &AppState,
    after: Option<Uuid>,
) -> ApiResult<Vec<(Uuid, Option<OffsetDateTime>)>> {
    let limits = family_limits::read(&state.db).await?;
    let rows = state
        .db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "select families.id,
                    (array_agg(sessions.ended_at order by sessions.ended_at))[$1] as used_at
             from families
             join children on children.family_id = families.id
             join sessions on sessions.child_id = children.id
             where families.trial_end_seen_at is null and sessions.ended_at is not null and {COUNTS}
               and ($7::uuid is null or families.id > $7) and {WITHOUT_PLAN}
               and not exists (select 1 from subscriptions
                 where subscriptions.family_id = families.id and subscriptions.plan = '{CARD_TRIAL}')
               and (not $5 or (sessions.started_at >= families.beta_accepted_at
                 and not exists (select 1 from subscriptions
                   where subscriptions.family_id = families.id
                     and subscriptions.starts_at <= sessions.started_at
                     and subscriptions.ends_at > sessions.started_at)))
               and not exists (select 1 from sessions waiting
                 join children theirs on theirs.id = waiting.child_id
                 where theirs.family_id = families.id and waiting.audience = 'child'
                   and (waiting.ended_at is null
                     or (waiting.created_at > now() - make_interval(hours => $4)
                       and (waiting.reviewed_at is null or exists (
                         select 1 from outbox where outbox.subject = waiting.id::text
                           and outbox.type = $6 and outbox.delivered_at is null)))))
             group by families.id
             having (count(*) >= $1
                 or (case when $5 then families.beta_accepted_at else min(sessions.started_at) end)
                    <= now() - make_interval(days => $2))
               and ($9::timestamptz is null
                 or (case when $5 then families.beta_accepted_at else min(sessions.started_at) end) < $9)
             order by families.id limit $8"
            ),
            [
                limits.trial_sessions.into(),
                limits.trial_days.into(),
                SHORT_MINUTES.into(),
                // Allow a lost session to close and its summary to go first.
                (crate::jobs::STALE_SESSION_HOURS + 1).into(),
                state.config.closed_beta.into(),
                crate::events::SESSION_REVIEWED.into(),
                after.into(),
                FAMILIES_PAGE.into(),
                limits.card_trial().map(|card| card.since).into(),
            ],
        ))
        .await?;
    rows.iter().map(|row| Ok((row.try_get("", "id")?, row.try_get("", "used_at")?))).collect()
}

/// Claim before contacting the mail server. Even a concurrent worker or
/// restart after an uncertain SMTP response must not repeat the notice.
pub(crate) async fn claim_trial_end(state: &AppState, family_id: Uuid) -> ApiResult<bool> {
    use sea_orm::sea_query::Expr;
    let claim = family::Entity::update_many()
        .col_expr(family::Column::TrialEndSeenAt, Expr::current_timestamp())
        .filter(family::Column::Id.eq(family_id))
        .filter(family::Column::TrialEndSeenAt.is_null())
        .filter(Expr::cust(WITHOUT_PLAN))
        .exec(&state.db)
        .await?;
    Ok(claim.rows_affected == 1)
}

/// Whether a plan of the family held at any time from `from` to `until`.
pub(crate) async fn held_between(
    db: &impl ConnectionTrait,
    family_id: Uuid,
    from: OffsetDateTime,
    until: OffsetDateTime,
) -> ApiResult<bool> {
    let plan = subscription::Entity::find()
        .filter(subscription::Column::FamilyId.eq(family_id))
        .filter(subscription::Column::StartsAt.lte(until))
        .filter(subscription::Column::EndsAt.gt(from))
        .one(db)
        .await?;
    Ok(plan.is_some())
}

/// Whether the family has an approved guardian for unlimited testing.
pub(crate) async fn quota_exempt(
    db: &impl ConnectionTrait,
    config: &crate::config::Config,
    family_id: Uuid,
) -> ApiResult<bool> {
    guardian_among(db, config.quota_exempt_emails(), family_id).await
}

/// The tutor the rooms of the family ask for: the one on trial for its testers
/// (`config::TrialAgent`), and the one of every session for anyone else.
pub(crate) async fn agent_for<'a>(
    db: &impl ConnectionTrait,
    config: &'a crate::config::Config,
    family_id: Uuid,
) -> ApiResult<&'a str> {
    match config.livekit.as_ref().and_then(|livekit| livekit.trial_agent.as_ref()) {
        Some(trial) if guardian_among(db, trial.emails.join(","), family_id).await? => Ok(&trial.name),
        _ => Ok(&config.agent_name),
    }
}

/// Whether a guardian of the family signs in with one of these addresses.
async fn guardian_among(db: &impl ConnectionTrait, emails: String, family_id: Uuid) -> ApiResult<bool> {
    if emails.is_empty() {
        return Ok(false);
    }
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            // The addresses were checked at start: none has a comma.
            "select exists(select 1 from guardians
               where family_id = $1 and email = any(string_to_array($2, ','))) as among",
            [family_id.into(), emails.into()],
        ))
        .await?;
    Ok(row.map(|row| row.try_get::<bool>("", "among")).transpose()?.unwrap_or(false))
}

/// Whether the team has accepted the family into the beta. One that is not
/// there is not.
async fn accepted(db: &impl ConnectionTrait, family_id: Uuid) -> ApiResult<bool> {
    let at: Option<Option<OffsetDateTime>> = family::Entity::find_by_id(family_id)
        .select_only()
        .column(family::Column::BetaAcceptedAt)
        .into_tuple()
        .one(db)
        .await?;
    Ok(at.flatten().is_some())
}

/// Whether the family signed up from a campaign's link (`signin::is_campaign`).
/// One that is not there did not.
pub(crate) async fn from_campaign(db: &impl ConnectionTrait, family_id: Uuid) -> ApiResult<bool> {
    let source: Option<Option<String>> = family::Entity::find_by_id(family_id)
        .select_only()
        .column(family::Column::Source)
        .into_tuple()
        .one(db)
        .await?;
    Ok(source.flatten().as_deref().is_some_and(crate::signin::is_campaign))
}

/// Whether the family waits to be let into the closed beta: the beta is
/// closed, the family has no testing exemption, and the team has not accepted it.
/// With `AULE_CLOSED_BETA` off, no family waits.
pub async fn waiting(state: &AppState, family_id: Uuid) -> ApiResult<bool> {
    let db = &state.db;
    Ok(state.config.closed_beta
        && !quota_exempt(db, &state.config, family_id).await?
        && !accepted(db, family_id).await?)
}

pub async fn standing(state: &AppState, family_id: Uuid, now: OffsetDateTime) -> ApiResult<Standing> {
    let db = &state.db;
    let month_ago = now - Duration::days(MONTH_DAYS);
    let minutes_used = minutes_of(seconds_used(db, &state.config, family_id, month_ago).await?);
    let unlimited = |plan| Standing {
        plan,
        ends_at: None,
        used: 0,
        allowed: None,
        period: "week",
        tier: None,
        minutes_used,
        minutes_from: month_ago,
        minutes_allowed: None,
        free_diagnosis: false,
        card_trial_days: None,
        renews: false,
    };
    if quota_exempt(db, &state.config, family_id).await? {
        return Ok(Standing {
            used: counted(db, family_id, now - Duration::days(7)).await?,
            // The price is said as it always was: what a plan would cost.
            tier: offered_tier(db).await?,
            ..unlimited(Plan::Team)
        });
    }
    // The closed beta comes before free access: free or not, it is closed.
    if state.config.closed_beta && !accepted(db, family_id).await? {
        return Ok(Standing { allowed: Some(0), tier: offered_tier(db).await?, ..unlimited(Plan::Waitlist) });
    }
    if state.config.free_access {
        return Ok(Standing {
            used: counted(db, family_id, now - Duration::days(7)).await?,
            tier: offered_tier(db).await?,
            ..unlimited(Plan::Free)
        });
    }
    // A plan that holds now. With two at once, a paid one before a granted
    // one, whatever each lasts: a grant the team gave for long does not hide
    // what the family has just bought. Of two of a kind, the one that started
    // last: the family's latest purchase, or the team's latest word. What a
    // renewal is about to charge for goes on while the charge arrives: a
    // card's free days always, and a paid month only while the team asks for
    // a card, so that without it every family's plan ends when it always did.
    let card = family_limits::read(db).await?.card_trial();
    let renews = billing::renews(db, family_id).await?;
    let mut holds = Condition::any().add(subscription::Column::EndsAt.gt(now));
    if renews {
        let mut late = Condition::all()
            .add(subscription::Column::EndsAt.gt(now - CHARGE_GRACE))
            .add(subscription::Column::ProviderSubscription.is_not_null());
        if card.is_none() {
            late = late.add(subscription::Column::Plan.eq(CARD_TRIAL));
        }
        holds = holds.add(late);
    }
    let plan = subscription::Entity::find()
        .filter(subscription::Column::FamilyId.eq(family_id))
        .filter(subscription::Column::StartsAt.lte(now))
        .filter(holds)
        .order_by(sea_orm::sea_query::Expr::cust("plan = 'paid'"), sea_orm::sea_query::Order::Desc)
        .order_by_desc(subscription::Column::StartsAt)
        .order_by_desc(subscription::Column::Id)
        .one(db)
        .await?;
    if let Some(plan) = plan {
        // What it was bought or granted with, whatever the tier is now.
        let terms = Terms::of_subscription(&plan);
        let minutes_from = plan.starts_at.max(month_ago);
        return Ok(Standing {
            plan: match plan.plan.as_str() {
                "paid" => Plan::Paid,
                CARD_TRIAL => Plan::CardTrial,
                _ => Plan::Granted,
            },
            ends_at: Some(plan.ends_at),
            used: counted(db, family_id, now - Duration::days(7)).await?,
            allowed: terms.sessions_per_week.map(i64::from),
            period: "week",
            minutes_allowed: terms.minutes_per_month.map(i64::from),
            tier: Some(terms),
            minutes_used: minutes_of(seconds_used(db, &state.config, family_id, minutes_from).await?),
            minutes_from,
            free_diagnosis: false,
            card_trial_days: None,
            renews: renews && plan.provider_subscription.is_some(),
        });
    }
    let tier = offered_tier(db).await?;
    let missing = renews && charge_missing(db, family_id, card.is_some()).await?;
    let Some(trial) = cardless_trial(state, family_id).await? else {
        let days = card_trial_left(state, family_id).await?;
        return Ok(Standing {
            allowed: Some(0),
            tier,
            free_diagnosis: card.is_some(),
            card_trial_days: days,
            renews: missing,
            ..unlimited(if days.is_some() { Plan::Diagnosis } else { Plan::None })
        });
    };
    // The trial's sessions until its days are over: one more is refused as
    // `trial_used`, and after its days, used or not, it is `trial_over`.
    let trial_ends = trial.ends_at;
    if trial_ends.is_none_or(|ends| now < ends) {
        return Ok(Standing {
            plan: Plan::Trial,
            ends_at: trial_ends,
            used: trial.used,
            allowed: trial.sessions,
            period: "trial",
            tier,
            ..unlimited(Plan::Trial)
        });
    }
    Ok(Standing {
        ends_at: trial_ends,
        allowed: Some(0),
        tier,
        free_diagnosis: card.is_some(),
        renews: missing,
        ..unlimited(Plan::None)
    })
}

/// Whether what the family's card pays for is over and its renewal still
/// authorized: the charge has not gone through. Asked when no plan holds. A
/// renewal that has given nothing yet is not one: its first charge is on its
/// way. As with the day of grace, a paid month's is told of only while the
/// team asks for a card (`paid_too`).
async fn charge_missing(db: &impl ConnectionTrait, family_id: Uuid, paid_too: bool) -> ApiResult<bool> {
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "select exists(select 1 from subscriptions
                   join billing_checkouts on billing_checkouts.provider_id = subscriptions.provider_subscription
                   where subscriptions.family_id = $1 and (subscriptions.plan = '{CARD_TRIAL}' or $2)
                     and billing_checkouts.kind = 'plan' and billing_checkouts.status = 'authorized'
                     and billing_checkouts.cancelled_at is null) as missing"
            ),
            [family_id.into(), paid_too.into()],
        ))
        .await?;
    Ok(row.map(|row| row.try_get::<bool>("", "missing")).transpose()?.unwrap_or(false))
}

/// The family's trial without a card (`trial`), or none when the one with a
/// card took its place: the team asks for one and this had not begun, or the
/// family has had its card's free days. A family has one trial, so those were
/// it, also once the team stops asking for a card.
pub(crate) async fn cardless_trial(state: &AppState, family_id: Uuid) -> ApiResult<Option<Trial>> {
    let trial = trial(state, family_id).await?;
    let card = family_limits::read(&state.db).await?.card_trial();
    if card.is_some_and(|card| !trial.before(card)) {
        return Ok(None);
    }
    let had = subscription::Entity::find()
        .filter(subscription::Column::FamilyId.eq(family_id))
        .filter(subscription::Column::Plan.eq(CARD_TRIAL))
        .one(&state.db)
        .await?;
    Ok(had.is_none().then_some(trial))
}

/// The free days the family would have by leaving its card now, while the
/// team asks for one: once a family. None when it has had a trial, with a
/// card or without, or has ever paid for a plan, refunded or not.
pub async fn card_trial_left(state: &AppState, family_id: Uuid) -> ApiResult<Option<i32>> {
    let db = &state.db;
    let Some(card) = family_limits::read(db).await?.card_trial() else { return Ok(None) };
    if cardless_trial(state, family_id).await?.is_some() {
        return Ok(None);
    }
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select exists(select 1 from subscriptions
                           where family_id = $1 and plan in ('paid', 'card_trial'))
                 or exists(select 1 from billing_payments p
                           join billing_checkouts c on c.id = p.checkout_id
                           where c.family_id = $1 and c.kind in ('plan', 'month')
                             and p.approved_at is not null) as had",
            [family_id.into()],
        ))
        .await?;
    let had = row.map(|row| row.try_get::<bool>("", "had")).transpose()?.unwrap_or(false);
    Ok((!had).then_some(card.days))
}

/// Whether the child has had a session that counts, other than a first meeting
/// beside the exam (`first::sheets`), which is a conversation.
pub(crate) async fn has_studied(db: &impl ConnectionTrait, child_id: Uuid) -> ApiResult<bool> {
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "select exists(select 1 from sessions
                   where sessions.child_id = $1 and {COUNTS}
                     and coalesce(sessions.engine_start #>> $2::text[], 'false') = 'false') as had"
            ),
            [child_id.into(), "{first_session,exam}".into(), SHORT_MINUTES.into()],
        ))
        .await?;
    Ok(row.map(|row| row.try_get::<bool>("", "had")).transpose()?.unwrap_or(false))
}

/// Whether the child's diagnosis is still to be finished, which is what every
/// child has free while the team asks for a card. A first meeting cut short
/// goes on free until it ends. One whose learning the family erased had its
/// own. A child who is not offered the guided one (`first::diagnosis`) has its
/// first session that counts instead, and so has one whose exam on the screen
/// is finished (`examined`): the session that goes over it is part of it.
pub(crate) async fn diagnosis_left(
    db: &impl ConnectionTrait,
    child_id: Uuid,
    first_meeting: Option<&str>,
) -> ApiResult<bool> {
    match first_meeting {
        Some("in_progress") => return Ok(true),
        Some("not_started" | "examined") | None => {}
        Some(_) => return Ok(false),
    }
    let any_session = matches!(first_meeting, Some("examined") | None);
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "select exists(select 1 from sessions
                   where sessions.child_id = $1 and (sessions.learning_erased or $2) and {COUNTS}) as had"
            ),
            [child_id.into(), any_session.into(), SHORT_MINUTES.into()],
        ))
        .await?;
    Ok(!row.map(|row| row.try_get::<bool>("", "had")).transpose()?.unwrap_or(false))
}

/// Whether the child's diagnosis (`diagnosis_left`) finished in this session:
/// its guided meeting did, or, for a child who is not offered one, it is the
/// first session that counts. A meeting the student declined did not finish.
pub(crate) async fn diagnosis_finished_in(
    state: &AppState,
    child: &Child,
    session_id: Uuid,
) -> ApiResult<bool> {
    // The exam is finished on the screen: the session that ends its diagnosis
    // is the first that counts, which goes over it.
    if !matches!(crate::engine::first::diagnosis(state, child).await?, Some("examined") | None) {
        return crate::engine::first::finished_in(&state.db, child.id, session_id).await;
    }
    let row = state
        .db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "select coalesce((select sessions.id from sessions where sessions.child_id = $1 and {COUNTS}
                                  order by sessions.started_at, sessions.id limit 1) = $2, false) as finished"
            ),
            [child.id.into(), session_id.into(), SHORT_MINUTES.into()],
        ))
        .await?;
    Ok(row.map(|row| row.try_get::<bool>("", "finished")).transpose()?.unwrap_or(false))
}

/// Every tier, the lowest position first: what the team lists.
pub async fn tiers(db: &impl ConnectionTrait) -> ApiResult<Vec<Tier>> {
    Ok(plan_tier::Entity::find()
        .order_by_asc(plan_tier::Column::Position)
        .order_by_asc(plan_tier::Column::Id)
        .all(db)
        .await?)
}

/// The tiers a family can buy now: active, and with a price. A tier of no
/// price is one the team grants.
pub async fn buyable_tiers(db: &impl ConnectionTrait) -> ApiResult<Vec<Tier>> {
    Ok(plan_tier::Entity::find()
        .filter(plan_tier::Column::Active.eq(true))
        .filter(plan_tier::Column::PriceCents.gt(0))
        .order_by_asc(plan_tier::Column::Position)
        .order_by_asc(plan_tier::Column::Id)
        .all(db)
        .await?)
}

/// The tier a family without a plan is shown: the first it can buy.
async fn offered_tier(db: &impl ConnectionTrait) -> ApiResult<Option<Terms>> {
    Ok(buyable_tiers(db).await?.first().map(Terms::of_tier))
}

/// The tier a family buys: the one asked for, which must be on sale, or with
/// none asked for, the only one on sale.
pub async fn tier_to_buy(db: &impl ConnectionTrait, asked: Option<&str>) -> ApiResult<Tier> {
    let mut on_sale = buyable_tiers(db).await?;
    match asked {
        Some(id) => on_sale
            .into_iter()
            .find(|tier| tier.id == id)
            .ok_or_else(|| ApiError::bad_request("tier_id is not a plan that can be bought")),
        None if on_sale.len() == 1 => Ok(on_sale.remove(0)),
        None if on_sale.is_empty() => Err(ApiError::Conflict("no plan can be bought now")),
        None => {
            let ids: Vec<&str> = on_sale.iter().map(|tier| tier.id.as_str()).collect();
            Err(ApiError::bad_request(format!("tier_id is needed: one of {}", ids.join(", "))))
        }
    }
}

/// The longest a new session of the family may last, for `sessions::open_session`:
/// none when nothing caps it, the minutes left of its tier's month when
/// something does. Refused while the family waits for the beta, or when too
/// little of the month is left, counting what the sessions open now may still
/// take: two children at once share one month.
pub async fn session_cap(state: &AppState, family_id: Uuid) -> ApiResult<Option<u32>> {
    let now = crate::when::now();
    let standing = standing(state, family_id, now).await?;
    if standing.plan == Plan::Waitlist {
        return Err(ApiError::PlanLimit("beta_pending"));
    }
    let Some(cap) = standing.minutes_allowed else { return Ok(None) };
    let used = seconds_used(&state.db, &state.config, family_id, standing.minutes_from).await?;
    let held = seconds_held(&state.db, family_id, state.config.session_minutes).await?;
    let minutes = minutes_for_session(cap, used, held).ok_or(ApiError::PlanLimit("month_hours_used"))?;
    Ok(Some(u32::try_from(minutes).unwrap_or(u32::MAX)))
}

/// A tier as the team sends it. A field left out stays as the tier has it,
/// so changing one thing resets nothing else; a new tier needs `name` and
/// `price_cents`, and has no cap, is active and goes first where it says
/// nothing. A cap sent as null is no cap.
#[derive(Deserialize, Default)]
pub struct TierInput {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub price_cents: Option<i64>,
    /// Only `CURRENCY` for now.
    #[serde(default)]
    pub currency: Option<String>,
    #[serde(default, deserialize_with = "sent")]
    pub minutes_per_month: Option<Option<i64>>,
    #[serde(default, deserialize_with = "sent")]
    pub sessions_per_week: Option<Option<i64>>,
    #[serde(default)]
    pub active: Option<bool>,
    #[serde(default)]
    pub position: Option<i64>,
}

/// A field that was sent, null or not, apart from one left out (`None`).
fn sent<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

/// Whether a tier's id is a lowercase slug, as its table checks.
pub fn valid_tier_id(id: &str) -> bool {
    let mut bytes = id.bytes();
    id.len() <= 32
        && bytes.next().is_some_and(|first| first.is_ascii_lowercase())
        && bytes
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-' || byte == b'_')
}

/// A whole number within `range`, or the request's error naming `field`.
fn within(value: i64, range: std::ops::RangeInclusive<i64>, field: &str) -> ApiResult<i32> {
    if !range.contains(&value) {
        return Err(ApiError::bad_request(format!(
            "{field} must be from {} to {}",
            range.start(),
            range.end()
        )));
    }
    i32::try_from(value).map_err(|_| ApiError::bad_request(format!("{field} is too large")))
}

/// Creates the tier or changes what is sent of it (`TierInput`). A change is
/// for what is bought or granted from then on: a plan already paid or
/// granted keeps what it was given (`Terms`), and a checkout charges the
/// price it was made with on every renewal.
pub async fn upsert_tier(db: &impl ConnectionTrait, id: &str, input: TierInput) -> ApiResult<Tier> {
    if !valid_tier_id(id) {
        return Err(ApiError::bad_request(
            "the tier's id must be 1 to 32 lowercase letters, digits, - or _, starting with a letter",
        ));
    }
    let old = plan_tier::Entity::find_by_id(id).one(db).await?;
    let name = match (input.name, &old) {
        (Some(name), _) => name.trim().to_string(),
        (None, Some(old)) => old.name.clone(),
        (None, None) => return Err(ApiError::bad_request("a new tier needs name and price_cents")),
    };
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err(ApiError::bad_request("name must be one line of 1 to 60 characters"));
    }
    let price_cents = match (input.price_cents, &old) {
        (Some(price), _) => within(price, 0..=MAX_PRICE_CENTS, "price_cents")?,
        (None, Some(old)) => old.price_cents,
        (None, None) => return Err(ApiError::bad_request("a new tier needs name and price_cents")),
    };
    if input.currency.as_deref().is_some_and(|currency| currency != CURRENCY) {
        return Err(ApiError::bad_request(format!("currency must be {CURRENCY}")));
    }
    let minutes = match input.minutes_per_month {
        Some(sent) => sent.map(|m| within(m, 1..=MAX_MINUTES_PER_MONTH, "minutes_per_month")).transpose()?,
        None => old.as_ref().and_then(|old| old.minutes_per_month),
    };
    let sessions = match input.sessions_per_week {
        Some(sent) => sent.map(|s| within(s, 1..=MAX_SESSIONS_PER_WEEK, "sessions_per_week")).transpose()?,
        None => old.as_ref().and_then(|old| old.sessions_per_week),
    };
    let position = match input.position {
        Some(position) => within(position, 0..=MAX_POSITION, "position")?,
        None => old.as_ref().map_or(0, |old| old.position),
    };
    let active = input.active.or(old.as_ref().map(|old| old.active)).unwrap_or(true);
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "insert into plan_tiers (id, name, price_cents, currency, minutes_per_month, sessions_per_week, active, position)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (id) do update set name = excluded.name, price_cents = excluded.price_cents,
           currency = excluded.currency, minutes_per_month = excluded.minutes_per_month,
           sessions_per_week = excluded.sessions_per_week, active = excluded.active,
           position = excluded.position, updated_at = now()",
        [
            id.into(),
            name.into(),
            price_cents.into(),
            CURRENCY.into(),
            minutes.into(),
            sessions.into(),
            active.into(),
            position.into(),
        ],
    ))
    .await?;
    plan_tier::Entity::find_by_id(id).one(db).await?.ok_or(ApiError::NotFound("tier"))
}

/// Lets a family that is not in the beta into it, as part of something that
/// gives it a plan or a device (a grant, a payment, the months of a device, a
/// device linked): nobody gets what they cannot use. One already in keeps
/// when and by whom it first was.
pub(crate) async fn accept_with_plan(
    db: &impl ConnectionTrait,
    family_id: Uuid,
    by: Option<String>,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    family::Entity::update_many()
        .col_expr(family::Column::BetaAcceptedAt, sea_orm::sea_query::Expr::value(now))
        .col_expr(family::Column::BetaAcceptedBy, sea_orm::sea_query::Expr::value(by))
        .filter(family::Column::Id.eq(family_id))
        .filter(family::Column::BetaAcceptedAt.is_null())
        .exec(db)
        .await?;
    Ok(())
}

/// The team accepts the family into the closed beta, once: accepting it again
/// keeps when and by whom it first was. Returns when.
pub async fn accept_into_beta(state: &AppState, family_id: Uuid, staff: &Staff) -> ApiResult<OffsetDateTime> {
    let row = state
        .db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "update families set beta_accepted_by = case when beta_accepted_at is null then $2 else beta_accepted_by end,
                                 beta_accepted_at = coalesce(beta_accepted_at, now())
             where id = $1 returning beta_accepted_at",
            [family_id.into(), staff.email.clone().into()],
        ))
        .await?
        .ok_or(ApiError::NotFound("family"))?;
    tracing::info!(%family_id, by = %who(staff), "a family was accepted into the beta");
    Ok(row.try_get("", "beta_accepted_at")?)
}

/// The team takes the family's acceptance back: while the beta is closed it
/// waits again, from its next session. A session going on is not stopped.
pub async fn remove_from_beta(state: &AppState, family_id: Uuid, staff: &Staff) -> ApiResult<()> {
    // A family that pays keeps what it paid for: not while a paid plan or
    // a device's months run or wait their turn, nor while a monthly renewal
    // it authorized may still charge it.
    let row = state
        .db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select exists(select 1 from subscriptions
                           where family_id = $1 and plan = 'paid' and ends_at > now())
                 or exists(select 1 from billing_checkouts
                           where family_id = $1 and kind = 'plan' and status = 'authorized'
                             and cancelled_at is null) as paying",
            [family_id.into()],
        ))
        .await?;
    if row.map(|row| row.try_get::<bool>("", "paying")).transpose()?.unwrap_or(false) {
        return Err(ApiError::Conflict(
            "the family pays for a plan: it stays in the beta while the plan lasts or renews",
        ));
    }
    let removed = family::Entity::update_many()
        .col_expr(family::Column::BetaAcceptedAt, sea_orm::sea_query::Expr::value(None::<OffsetDateTime>))
        .col_expr(family::Column::BetaAcceptedBy, sea_orm::sea_query::Expr::value(None::<String>))
        .filter(family::Column::Id.eq(family_id))
        .exec(&state.db)
        .await?;
    if removed.rows_affected == 0 {
        return Err(ApiError::NotFound("family"));
    }
    tracing::info!(%family_id, by = %who(staff), "a family's acceptance into the beta was taken back");
    Ok(())
}

/// How long past its own length a session still holds a place: the token to
/// its room works that long (`sessions::TOKEN_GRACE_SECONDS`). After it nobody
/// can be in the room, and a session not closed yet is stuck, not running.
const OPEN_GRACE_MINUTES: i32 = 5;

/// A child is in one session at a time: a new one for a child who still has
/// one open is refused, with a code of its own for the page to word. It is
/// the whole rule, and the family's follows from it: every open session is
/// one child's, so a family holds no more places than it has children,
/// whatever its day's number allows. Called with the child's row locked, in
/// the transaction that writes the session's row, so of two requests at once
/// for one child the second finds the first's. Open is what holds a place
/// (`hold`): not ended, and not past its own length and the grace of its
/// room's token, so a session that got stuck does not keep a child out. The
/// operator's own sessions with a child's profile are not the child's, and
/// the operator is not refused (`sessions::open_session`).
pub async fn one_at_a_time(
    db: &impl ConnectionTrait,
    config: &crate::config::Config,
    child_id: Uuid,
) -> ApiResult<()> {
    let open = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select 1 as open_now from sessions
             where child_id = $1 and audience = 'child' and status <> 'ended'
               and created_at > now() - make_interval(mins => coalesce(limit_minutes, $2) + $3)
             limit 1",
            [
                child_id.into(),
                i32::try_from(config.session_minutes).unwrap_or(i32::MAX).into(),
                OPEN_GRACE_MINUTES.into(),
            ],
        ))
        .await?;
    if open.is_some() { Err(ApiError::SessionOpen) } else { Ok(()) }
}

/// Holds a new session to the service's ceilings, in the transaction that
/// writes its row: the family's day (`family_limits`), then the minutes
/// the families without a plan take today, then the sessions open at once.
/// One lock makes the counts and the row one step, so of two requests at once
/// only one takes the last place; it is released when the row is committed,
/// before the room is opened. With no ceiling set nothing is locked.
/// `family_id` is none for a session without a child, and `limit_minutes` is
/// the new session's own length. The operator's own sessions are not held
/// (`sessions::open_session`).
pub async fn hold(
    db: &impl ConnectionTrait,
    config: &crate::config::Config,
    family_id: Option<Uuid>,
    limit_minutes: u32,
    now: OffsetDateTime,
) -> ApiResult<()> {
    let per_day = family_limits::read(db).await?.sessions_per_day.zip(family_id);
    let unpaid = config.unpaid_minutes_per_day.zip(family_id);
    if per_day.is_none() && unpaid.is_none() && config.max_open_sessions.is_none() {
        return Ok(());
    }
    db.execute_raw(Statement::from_string(
        DbBackend::Postgres,
        "select pg_advisory_xact_lock(hashtextextended('session ceilings', 71425))",
    ))
    .await?;
    // The day first: a family that used its day is told so, full or not.
    if let Some((ceiling, family_id)) = per_day
        && !quota_exempt(db, config, family_id).await?
    {
        // Every session opened for the family's children today counts, however
        // short: each one took a room and a plan. One the service itself could
        // not start does not, nor one whose tutor it lost, nor the operator's
        // own. One that closed before its tutor started it is given back, at
        // most as many a day as the day has, so opening and closing sessions
        // has an end.
        let row = db
            .query_one_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "select count(*) filter (where sessions.started_at is not null or sessions.status <> 'ended') as taken,
                        count(*) filter (where sessions.started_at is null and sessions.status = 'ended') as unstarted
                 from sessions join children on children.id = sessions.child_id
                 where children.family_id = $1 and sessions.audience = 'child' and sessions.created_at >= $2
                   and not (sessions.started_at is null and sessions.end_reason is not distinct from 'error')
                   and sessions.end_reason is distinct from 'agent_lost'",
                [family_id.into(), start_of_day(now, config.timezone_offset_minutes).into()],
            ))
            .await?;
        let ceiling = i64::from(ceiling);
        let (taken, unstarted) = match row {
            Some(row) => (row.try_get::<i64>("", "taken")?, row.try_get::<i64>("", "unstarted")?),
            None => (0, 0),
        };
        if taken + (unstarted - ceiling).max(0) >= ceiling {
            return Err(ApiError::PlanLimit("day_used"));
        }
    }
    // Then today's free minutes, before the places open now: those come back
    // tomorrow, not in a few minutes. Only a family without a plan, paid or
    // granted, takes from them, on its trial too, as every new address has
    // sessions free; families with a plan or testing exemption are not held.
    if let Some((ceiling, family_id)) = unpaid
        && !quota_exempt(db, config, family_id).await?
        && !held_between(db, family_id, now, now).await?
    {
        let taken = unpaid_seconds(db, config, start_of_day(now, config.timezone_offset_minutes)).await?;
        // The new session may take all of its own length.
        if taken + i64::from(limit_minutes) * 60 > i64::from(ceiling) * 60 {
            tracing::warn!(
                taken_minutes = minutes_of(taken),
                ceiling,
                "a session was refused: today's free minutes are used"
            );
            return Err(ApiError::PlanLimit("free_today_full"));
        }
    }
    if let Some(ceiling) = config.max_open_sessions {
        let row = db
            .query_one_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "select count(*) as open_now from sessions
                 where status <> 'ended'
                   and created_at > now() - make_interval(mins => coalesce(limit_minutes, $1) + $2)",
                [i32::try_from(config.session_minutes).unwrap_or(i32::MAX).into(), OPEN_GRACE_MINUTES.into()],
            ))
            .await?;
        let open = row.map(|row| row.try_get::<i64>("", "open_now")).transpose()?.unwrap_or(0);
        if open >= i64::from(ceiling) {
            tracing::warn!(open, ceiling, "a session was refused: the service is full");
            return Err(ApiError::Full);
        }
    }
    Ok(())
}

/// What a family may start now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Admission {
    /// The session it asks for, whatever it is.
    Any,
    /// Only the child's guided diagnosis, which is free, and why nothing else:
    /// what a session that turns out not to be it is refused with.
    Diagnosis(&'static str),
}

/// Whether a session of the child may start now, and which. A refusal says
/// which limit.
pub async fn admit(state: &AppState, child: &Child, now: OffsetDateTime) -> ApiResult<Admission> {
    let standing = standing(state, child.family_id, now).await?;
    let Some(reason) = standing.limit() else { return Ok(Admission::Any) };
    if standing.free_diagnosis {
        let meeting = crate::engine::first::diagnosis(state, child).await?;
        if diagnosis_left(&state.db, child.id, meeting).await? {
            return Ok(if meeting.is_some() { Admission::Diagnosis(reason) } else { Admission::Any });
        }
    }
    Err(ApiError::PlanLimit(reason))
}

/// What a linked device may start. A device's session was never checked
/// against the plan, and is not, except while the team asks for a card and for
/// a family whose trial is that one (`cardless_trial`): the device would give
/// it every lesson without leaving the card.
pub async fn admit_on_device(state: &AppState, child: &Child) -> ApiResult<Admission> {
    let asks = family_limits::read(&state.db).await?.card_trial().is_some();
    if asks && cardless_trial(state, child.family_id).await?.is_none() {
        return admit(state, child, crate::when::now()).await;
    }
    Ok(Admission::Any)
}

/// Whether a guardian is on Aule's team, by the address of their account.
pub async fn on_team(state: &AppState, guardian_id: Uuid) -> ApiResult<bool> {
    let email: Option<String> = guardian::Entity::find_by_id(guardian_id)
        .select_only()
        .column(guardian::Column::Email)
        .into_tuple()
        .one(&state.db)
        .await?;
    Ok(email.is_some_and(|email| state.config.admin_emails.contains(&email)))
}

/// The signed-in family's plan and what is left of it, and whether the person
/// is on Aule's team (the page then shows the way to the team's console).
pub async fn mine(guardian: Guardian, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let standing = standing(&state, guardian.family_id, crate::when::now()).await?;
    let mut answer = standing.json();
    answer["team"] = json!(on_team(&state, guardian.id).await?);
    Ok(Json(answer))
}

#[derive(Deserialize)]
pub struct FamiliesQuery {
    #[serde(default)]
    q: Option<String>,
    #[serde(default)]
    source: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    before: Option<String>,
    #[serde(default)]
    limit: Option<String>,
}

/// The families a search and a link ask for: `$1` a pattern found in the
/// family's name or in a guardian's address, `$2` the link it came from. A
/// null asks for every family.
const FAMILIES_MATCHING: &str = r"($1::text is null or families.name ilike $1 escape '\'
       or exists (select 1 from guardians where guardians.family_id = families.id
                    and guardians.email::text ilike $1 escape '\'))
   and ($2::text is null or families.source = $2)";

/// How much each family in `page` (a CTE with the families' `id`) used Aule:
/// the `used` CTE, which follows `page` in a `with`, and its columns.
const FAMILY_USE: &str = "used as (
                   select children.family_id,
                          count(*) filter (where sessions.started_at > now() - interval '7 days') as sessions_7d,
                          count(*) filter (where sessions.started_at > now() - interval '30 days') as sessions_30d,
                          coalesce(sum(extract(epoch from (coalesce(sessions.ended_at, now()) - sessions.started_at)))
                            filter (where sessions.started_at > now() - interval '30 days'), 0)::float8 / 60 as minutes_30d,
                          max(sessions.started_at) as last_session
                   from sessions join children on children.id = sessions.child_id
                   where sessions.started_at is not null and children.family_id in (select id from page)
                   group by children.family_id
                 )";
const FAMILY_USE_COLUMNS: &str = "(select count(*) from children where children.family_id = page.id) as children,
                        coalesce(used.sessions_7d, 0) as sessions_7d, coalesce(used.sessions_30d, 0) as sessions_30d,
                        coalesce(used.minutes_30d, 0) as minutes_30d, used.last_session";

/// Every family, newest first, with its plan, the link it signed up from and
/// how much it uses Aule: what the team needs to look after the families, and
/// nothing a child said. `q` finds a family by its name or by a guardian's
/// address, `source` by the link it came from and `status` by the plan it has
/// now; `before` and `limit` page through them. With none of them, it is the
/// newest 300.
pub async fn families(
    _: Staff,
    State(state): State<AppState>,
    Query(query): Query<FamiliesQuery>,
) -> ApiResult<Json<Value>> {
    let search = team::given(&query.q).map(team::search_pattern).transpose()?;
    let source = match team::given(&query.source) {
        None => None,
        Some(code) => Some(
            crate::signin::source_code(Some(code))
                .ok_or_else(|| ApiError::bad_request("source is not a link code"))?,
        ),
    };
    let status = match team::given(&query.status) {
        None => None,
        Some(name) => Some(Plan::ALL.into_iter().find(|plan| plan.name() == name).ok_or_else(|| {
            let names: Vec<&str> = Plan::ALL.iter().map(|plan| plan.name()).collect();
            ApiError::bad_request(format!("status must be one of: {}", names.join(", ")))
        })?),
    };
    let before = team::given(&query.before).map(Cursor::read).transpose()?;
    let limit = team::page_size(team::given(&query.limit), FAMILIES_PAGE, FAMILIES_PAGE)?;
    // A plan is known only once `standing` has worked it out, family by
    // family: a search by plan looks at up to a page of them, and `next` goes
    // on from the last one it looked at.
    let scan = if status.is_some() { FAMILIES_PAGE } else { limit };
    let rows = state
        .db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "with page as (
                   select families.id, families.name, families.created_at, families.source,
                          families.beta_accepted_at
                   from families
                   where {FAMILIES_MATCHING}
                     and ($3::timestamptz is null or (families.created_at, families.id) < ($3, $4::uuid))
                   order by families.created_at desc, families.id desc
                   limit $5
                 ), {FAMILY_USE}
                 select page.id, page.name, page.created_at, page.source, page.beta_accepted_at,
                        (select string_agg(guardians.email, ', ' order by guardians.created_at)
                           from guardians where guardians.family_id = page.id) as emails,
                        {FAMILY_USE_COLUMNS}
                 from page left join used on used.family_id = page.id
                 order by page.created_at desc, page.id desc"
            ),
            [
                search.clone().into(),
                source.clone().into(),
                before.map(|cursor| cursor.at).into(),
                before.map(|cursor| cursor.id).into(),
                (scan + 1).into(),
            ],
        ))
        .await?;
    let now = crate::when::now();
    let looked_at = rows.len().min(usize::try_from(scan).unwrap_or(usize::MAX));
    let mut families = Vec::new();
    let mut next = None;
    for (index, row) in rows.iter().enumerate().take(looked_at) {
        let id: Uuid = row.try_get("", "id")?;
        let standing = standing(&state, id, now).await?;
        if status.is_some_and(|plan| plan != standing.plan) {
            continue;
        }
        families.push(family_row(row, id, &standing)?);
        if families.len() == usize::try_from(limit).unwrap_or(usize::MAX) {
            if index + 1 < rows.len() {
                next = Some(cursor_of(row)?);
            }
            break;
        }
    }
    // Every row it may look at was looked at and more are left: a search by
    // plan goes on from the last one, even with a page short of its limit.
    if next.is_none() && rows.len() > looked_at && looked_at > 0 {
        next = Some(cursor_of(&rows[looked_at - 1])?);
    }
    // How many there are is known without a plan asked for; with one, it
    // would take the plan of every family.
    let total = match status {
        Some(_) => None,
        None => {
            let row = state
                .db
                .query_one_raw(Statement::from_sql_and_values(
                    DbBackend::Postgres,
                    format!("select count(*) as total from families where {FAMILIES_MATCHING}"),
                    [search.into(), source.into()],
                ))
                .await?;
            Some(row.map(|row| row.try_get::<i64>("", "total")).transpose()?.unwrap_or(0))
        }
    };
    let sources: Vec<Value> = state
        .db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select source, count(*) as families from families where source is not null
             group by source order by count(*) desc, source limit $1",
            [MAX_SOURCES.into()],
        ))
        .await?
        .iter()
        .map(|row| {
            Ok(json!({
                "source": row.try_get::<String>("", "source")?,
                "families": row.try_get::<i64>("", "families")?,
            }))
        })
        .collect::<Result<_, DbErr>>()?;
    Ok(Json(json!({ "families": families, "next": next, "total": total, "sources": sources })))
}

/// Where the families list goes on after this row.
fn cursor_of(row: &QueryResult) -> Result<String, DbErr> {
    Ok(Cursor::write(row.try_get("", "created_at")?, row.try_get("", "id")?))
}

/// A family as the team's list shows it.
fn family_row(row: &QueryResult, id: Uuid, standing: &Standing) -> Result<Value, DbErr> {
    let mut family = family_figures(row, id, standing)?;
    family["name"] = json!(row.try_get::<String>("", "name")?);
    family["emails"] = json!(row.try_get::<Option<String>>("", "emails")?);
    Ok(family)
}

/// A family by its id and its numbers only: no name and no address.
fn family_figures(row: &QueryResult, id: Uuid, standing: &Standing) -> Result<Value, DbErr> {
    Ok(json!({
        "id": id,
        "created_at": crate::when::json(row.try_get::<OffsetDateTime>("", "created_at")?),
        "source": row.try_get::<Option<String>>("", "source")?,
        "beta_accepted_at": crate::when::json(row.try_get::<Option<OffsetDateTime>>("", "beta_accepted_at")?),
        "children": row.try_get::<i64>("", "children")?,
        "sessions_7d": row.try_get::<i64>("", "sessions_7d")?,
        "sessions_30d": row.try_get::<i64>("", "sessions_30d")?,
        "minutes_30d": (row.try_get::<f64>("", "minutes_30d")? * 10.0).round() / 10.0,
        "last_session": crate::when::json(row.try_get::<Option<OffsetDateTime>>("", "last_session")?),
        "standing": standing.json(),
    }))
}

/// The newest families as the team's agents read them (`mcp`): what the
/// team's list has without the family's name or its guardians' addresses,
/// which the query does not even read. With a plan asked for, it looks at the
/// newest `FAMILIES_PAGE` families, as the list does, and says so in
/// `looked_at` and `more`.
pub async fn family_figures_list(
    state: &AppState,
    status: Option<Plan>,
    in_beta_only: bool,
    limit: i64,
) -> ApiResult<Value> {
    let limit = limit.clamp(1, FAMILIES_PAGE);
    let scan = if status.is_some() { FAMILIES_PAGE } else { limit };
    let rows = state
        .db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "with page as (
                   select families.id, families.created_at, families.source, families.beta_accepted_at
                   from families
                   where not $2 or families.beta_accepted_at is not null
                   order by families.created_at desc, families.id desc
                   limit $1
                 ), {FAMILY_USE}
                 select page.id, page.created_at, page.source, page.beta_accepted_at, {FAMILY_USE_COLUMNS}
                 from page left join used on used.family_id = page.id
                 order by page.created_at desc, page.id desc"
            ),
            [(scan + 1).into(), in_beta_only.into()],
        ))
        .await?;
    let now = crate::when::now();
    let looked_at = rows.len().min(usize::try_from(scan).unwrap_or(usize::MAX));
    let mut families = Vec::new();
    let mut more = rows.len() > looked_at;
    for (index, row) in rows.iter().enumerate().take(looked_at) {
        let id: Uuid = row.try_get("", "id")?;
        let standing = standing(state, id, now).await?;
        if status.is_some_and(|plan| plan != standing.plan) {
            continue;
        }
        families.push(family_figures(row, id, &standing)?);
        if families.len() == usize::try_from(limit).unwrap_or(usize::MAX) {
            more = index + 1 < rows.len();
            break;
        }
    }
    Ok(json!({ "families": families, "looked_at": looked_at, "more": more }))
}

/// How many families have each plan now, over the newest `most` of them;
/// `families` is how many there are in all.
pub async fn families_by_plan(state: &AppState, most: u64) -> ApiResult<Value> {
    let ids: Vec<Uuid> = family::Entity::find()
        .select_only()
        .column(family::Column::Id)
        .order_by_desc(family::Column::CreatedAt)
        .limit(most)
        .into_tuple()
        .all(&state.db)
        .await?;
    let total = family::Entity::find().count(&state.db).await?;
    let now = crate::when::now();
    let mut by_plan: std::collections::BTreeMap<&str, u64> =
        Plan::ALL.iter().map(|plan| (plan.name(), 0)).collect();
    for id in &ids {
        *by_plan.entry(standing(state, *id, now).await?.plan.name()).or_default() += 1;
    }
    Ok(json!({ "families": total, "counted": ids.len(), "by_plan": by_plan }))
}

#[derive(Deserialize)]
pub struct GrantInput {
    /// How many days from now the plan is granted for.
    pub days: i64,
    #[serde(default)]
    pub note: Option<String>,
    /// The tier it gives, active; left out, `DEFAULT_TIER`.
    #[serde(default)]
    pub tier_id: Option<String>,
}

/// The team gives a family a plan for free, for a while: the pilot's
/// families, a scholarship, the team's own. A family the team grants a plan
/// is in the beta too: nobody is given a plan they cannot use.
pub async fn grant_plan(
    state: &AppState,
    family_id: Uuid,
    input: GrantInput,
    staff: &Staff,
) -> ApiResult<Standing> {
    if !(1..=MAX_GRANT_DAYS).contains(&input.days) {
        return Err(ApiError::bad_request(format!("days must be from 1 to {MAX_GRANT_DAYS}")));
    }
    let note = input.note.map(|note| note.trim().to_string()).filter(|note| !note.is_empty());
    if note.as_ref().is_some_and(|note| note.chars().count() > 500) {
        return Err(ApiError::bad_request("note must have at most 500 characters"));
    }
    let asked = input.tier_id.is_some();
    let tier_id = input.tier_id.unwrap_or_else(|| DEFAULT_TIER.to_string());
    let tier = plan_tier::Entity::find_by_id(tier_id.as_str()).one(&state.db).await?;
    let Some(tier) = tier.filter(|tier| tier.active) else {
        return Err(ApiError::bad_request(if asked {
            "tier_id is not an active tier"
        } else {
            "tier_id is needed: the default tier, paid, is retired"
        }));
    };
    let txn = state.db.begin().await?;
    family::Entity::find_by_id(family_id).one(&txn).await?.ok_or(ApiError::NotFound("family"))?;
    let now = crate::when::now();
    let ends_at = now + Duration::days(input.days);
    subscription::Entity::insert(subscription::ActiveModel {
        id: Set(Uuid::now_v7()),
        family_id: Set(family_id),
        plan: Set("granted".into()),
        starts_at: Set(now),
        ends_at: Set(ends_at),
        granted_by: Set(staff.email.clone()),
        note: Set(note),
        ..Terms::of_tier(&tier).subscription()
    })
    .exec_without_returning(&txn)
    .await?;
    accept_with_plan(&txn, family_id, staff.email.clone(), now).await?;
    txn.commit().await?;
    tracing::info!(%family_id, days = input.days, tier = %tier_id, by = %who(staff), "a plan was granted");
    standing(state, family_id, now).await
}

pub async fn grant(
    staff: Staff,
    State(state): State<AppState>,
    Path(family_id): Path<Uuid>,
    Input(body): Input<GrantInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let standing = grant_plan(&state, family_id, body, &staff).await?;
    Ok((StatusCode::CREATED, Json(standing.json())))
}

/// The tiers, every one of them, the lowest position first.
pub async fn list_tiers(_: Staff, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let listed: Vec<Value> = tiers(&state.db).await?.iter().map(tier_json).collect();
    Ok(Json(json!({ "tiers": listed })))
}

/// Creates a tier or changes it, whole (`upsert_tier`).
pub async fn put_tier(
    staff: Staff,
    State(state): State<AppState>,
    Path(tier_id): Path<String>,
    Input(body): Input<TierInput>,
) -> ApiResult<Json<Value>> {
    let tier = upsert_tier(&state.db, &tier_id, body).await?;
    tracing::info!(
        tier = %tier.id,
        price_cents = tier.price_cents,
        minutes_per_month = ?tier.minutes_per_month,
        sessions_per_week = ?tier.sessions_per_week,
        active = tier.active,
        by = %who(&staff),
        "a tier was saved"
    );
    Ok(Json(tier_json(&tier)))
}

/// A family's place in the beta, as the team's routes for it answer.
pub(crate) async fn beta_answer(
    state: &AppState,
    family_id: Uuid,
    at: Option<OffsetDateTime>,
) -> ApiResult<Value> {
    let standing = standing(state, family_id, crate::when::now()).await?;
    Ok(json!({
        "family_id": family_id,
        "beta_accepted_at": crate::when::json(at),
        "standing": standing.json(),
    }))
}

pub async fn accept_beta(
    staff: Staff,
    State(state): State<AppState>,
    Path(family_id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    let at = accept_into_beta(&state, family_id, &staff).await?;
    Ok(Json(beta_answer(&state, family_id, Some(at)).await?))
}

pub async fn revoke_beta(
    staff: Staff,
    State(state): State<AppState>,
    Path(family_id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    remove_from_beta(&state, family_id, &staff).await?;
    Ok(Json(beta_answer(&state, family_id, None).await?))
}

/// Who on the team did something, as the log names them: the first 12 hex
/// digits of their address's SHA-256, which the team can match against its
/// own few addresses, or "operator". The log never holds an address; a grant
/// also keeps who made it in `granted_by`.
pub(crate) fn who(staff: &Staff) -> String {
    staff.email.as_deref().map_or_else(|| "operator".into(), team_member)
}

/// A team member as the log names them (`who`).
pub(crate) fn team_member(email: &str) -> String {
    hex::encode(&Sha256::digest(email.as_bytes())[..6])
}

/// Ends what the team granted a family, from now. A paid plan is not touched.
pub async fn ungrant(
    staff: Staff,
    State(state): State<AppState>,
    Path(family_id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    Ok(Json(end_grant(&state, &staff, family_id).await?.json()))
}

/// `ungrant()`'s work, for the route or the team's agents (`mcp`). Answers
/// with the family's plan now.
pub async fn end_grant(state: &AppState, staff: &Staff, family_id: Uuid) -> ApiResult<Standing> {
    let now = crate::when::now();
    subscription::Entity::update_many()
        .col_expr(subscription::Column::EndsAt, sea_orm::sea_query::Expr::value(now))
        .filter(subscription::Column::FamilyId.eq(family_id))
        .filter(subscription::Column::Plan.eq("granted"))
        .filter(subscription::Column::EndsAt.gt(now))
        .filter(subscription::Column::StartsAt.lt(now))
        .exec(&state.db)
        .await?;
    tracing::info!(%family_id, by = %who(staff), "a granted plan was ended");
    standing(state, family_id, now).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plan_with_the_name_it_came_with_is_called_so_in_the_readers_language() {
        let first = Terms::before_tiers().name;
        assert_eq!(name_in(&first, "es"), "Plan mensual");
        assert_eq!(name_in(&first, "en"), first);
        assert_eq!(name_in("Taller", "es"), "Taller");
    }

    #[test]
    fn the_log_names_a_team_member_by_a_short_hash_of_their_address() {
        let staff = Staff { email: Some("team@example.org".into()) };
        let named = who(&staff);
        assert_eq!(named.len(), 12);
        assert!(named.chars().all(|c| c.is_ascii_hexdigit()));
        assert!(!named.contains('@') && !named.contains("team"));
        assert_eq!(
            named,
            who(&Staff { email: Some("team@example.org".into()) }),
            "the same person, the same name"
        );
        assert_ne!(named, who(&Staff { email: Some("otra@example.org".into()) }));
        assert_eq!(who(&Staff { email: None }), "operator");
    }

    #[test]
    fn today_starts_at_midnight_where_the_family_lives() {
        // 03:00 UTC is still the day before in Lima (UTC-5).
        let now = crate::when::parse("2026-11-21T03:00:00Z").unwrap();
        assert_eq!(crate::when::rfc3339_offset(start_of_day(now, -300)), "2026-11-20T05:00:00+00:00");
        assert_eq!(crate::when::rfc3339_offset(start_of_day(now, 0)), "2026-11-21T00:00:00+00:00");
    }

    fn standing(plan: Plan, used: i64, allowed: Option<i64>) -> Standing {
        Standing {
            plan,
            ends_at: None,
            used,
            allowed,
            period: "trial",
            tier: None,
            minutes_used: 0,
            minutes_from: crate::when::now(),
            minutes_allowed: None,
            free_diagnosis: false,
            card_trial_days: None,
            renews: false,
        }
    }

    #[test]
    fn the_limit_is_said_only_when_nothing_is_left() {
        assert_eq!(standing(Plan::Trial, 3, Some(4)).limit(), None);
        assert_eq!(standing(Plan::Trial, 4, Some(4)).limit(), Some("trial_used"));
        assert_eq!(standing(Plan::Trial, 40, None).limit(), None, "a trial with no cap on its sessions");
        assert_eq!(standing(Plan::Granted, 3, Some(3)).limit(), Some("week_used"));
        assert_eq!(standing(Plan::None, 0, Some(0)).limit(), Some("trial_over"));
        assert_eq!(standing(Plan::Diagnosis, 0, Some(0)).limit(), Some("card_needed"));
        assert_eq!(standing(Plan::CardTrial, 3, None).limit(), None);
        assert_eq!(standing(Plan::CardTrial, 3, Some(3)).limit(), Some("week_used"));
        assert_eq!(standing(Plan::Team, 9, None).limit(), None);
        assert_eq!(standing(Plan::Free, 99, None).limit(), None);
        let free = standing(Plan::Free, 99, None).json();
        assert_eq!(free["left"], Value::Null);
        assert_eq!(free["allowed"], Value::Null);
        assert_eq!(standing(Plan::Paid, 5, Some(3)).left(), Some(0));
    }

    #[test]
    fn the_trials_30_days_do_not_count_the_time_a_plan_held() {
        let at = |text: &str| crate::when::parse(text).unwrap();
        let accepted = at("2026-12-03T15:00:00Z");
        // No plan: 30 days from the acceptance.
        assert_eq!(trial_ends(accepted, 30, &[]), at("2027-01-02T15:00:00Z"));
        // Accepted with a 30-day grant, given an hour before or a day after:
        // the whole trial comes once it ends.
        let grant = (at("2026-12-03T14:00:00Z"), at("2027-01-02T14:00:00Z"));
        assert_eq!(trial_ends(accepted, 30, &[grant]), at("2027-02-01T14:00:00Z"));
        let next_day = (at("2026-12-04T15:00:00Z"), at("2027-01-03T15:00:00Z"));
        assert_eq!(trial_ends(accepted, 30, &[next_day]), at("2027-02-01T15:00:00Z"));
        // Plans that touch or overlap, in any order, are one pause.
        let renewal = (at("2027-01-01T00:00:00Z"), at("2027-02-01T00:00:00Z"));
        assert_eq!(trial_ends(accepted, 30, &[renewal, grant]), at("2027-03-03T00:00:00Z"));
        // A plan halfway through: ten days used, twenty after it.
        let halfway = (at("2026-12-13T15:00:00Z"), at("2026-12-23T15:00:00Z"));
        assert_eq!(trial_ends(accepted, 30, &[halfway]), at("2027-01-12T15:00:00Z"));
        // One that ended before, or starts after the trial is over, changes nothing.
        let before = (at("2026-11-01T00:00:00Z"), at("2026-12-01T00:00:00Z"));
        let after = (at("2027-01-05T00:00:00Z"), at("2027-02-05T00:00:00Z"));
        assert_eq!(trial_ends(accepted, 30, &[before, after]), at("2027-01-02T15:00:00Z"));
    }

    #[test]
    fn a_tier_without_a_weekly_cap_never_runs_out_of_sessions() {
        assert_eq!(standing(Plan::Paid, 40, None).limit(), None);
        assert_eq!(standing(Plan::Granted, 40, None).left(), None);
    }

    #[test]
    fn a_used_month_is_said_before_a_used_week() {
        let capped = |used, minutes_used| Standing {
            minutes_used,
            minutes_allowed: Some(600),
            ..standing(Plan::Paid, used, Some(3))
        };
        assert_eq!(capped(0, 0).limit(), None);
        assert_eq!(capped(0, 595).limit(), None, "five minutes are a session");
        assert_eq!(capped(0, 596).limit(), Some("month_hours_used"));
        assert_eq!(capped(3, 600).limit(), Some("month_hours_used"));
        assert_eq!(capped(3, 10).limit(), Some("week_used"));
        assert_eq!(capped(0, 900).minutes_left(), Some(0), "never less than nothing");
        // The team's and free access know no month.
        let team = Standing { minutes_used: 900, ..standing(Plan::Team, 0, None) };
        assert_eq!((team.limit(), team.minutes_left()), (None, None));
    }

    #[test]
    fn a_family_on_the_waitlist_may_not_start_and_is_told_so() {
        let waiting = standing(Plan::Waitlist, 0, Some(0));
        assert_eq!(waiting.limit(), Some("beta_pending"));
        let shown = waiting.json();
        assert_eq!((shown["plan"].as_str(), shown["waitlist"].as_bool()), (Some("waitlist"), Some(true)));
        assert_eq!(standing(Plan::Trial, 0, Some(1)).json()["waitlist"], false);
        assert!(Plan::ALL.iter().any(|plan| plan.name() == "waitlist"), "the team can list who waits");
    }

    #[test]
    fn the_json_keeps_the_old_price_and_adds_the_tier_and_the_minutes() {
        let now = crate::when::now();
        let tier = Tier {
            id: "ten-hours".into(),
            name: "Ten hours".into(),
            price_cents: 2900,
            currency: CURRENCY.into(),
            minutes_per_month: Some(600),
            sessions_per_week: None,
            active: true,
            position: 1,
            created_at: now,
            updated_at: now,
        };
        let shown = Standing {
            tier: Some(Terms::of_tier(&tier)),
            minutes_used: 125,
            minutes_allowed: Some(600),
            ..standing(Plan::Paid, 2, None)
        }
        .json();
        assert_eq!(
            shown["price"],
            json!({ "amount_cents": 2900, "currency": "PEN", "sessions_per_week": null })
        );
        assert_eq!(
            (shown["tier"]["id"].as_str(), shown["tier"]["minutes_per_month"].as_i64()),
            (Some("ten-hours"), Some(600))
        );
        assert_eq!(
            (
                shown["minutes_used"].as_i64(),
                shown["minutes_allowed"].as_i64(),
                shown["minutes_left"].as_i64()
            ),
            (Some(125), Some(600), Some(475))
        );
        assert_eq!((shown["allowed"].clone(), shown["left"].clone()), (Value::Null, Value::Null));
    }

    #[test]
    fn a_plan_keeps_what_it_was_given_and_a_plan_from_before_tiers_is_the_old_plan() {
        let now = crate::when::now();
        let row = |tier_id: Option<&str>| subscription::Model {
            id: Uuid::nil(),
            family_id: Uuid::nil(),
            plan: "granted".into(),
            starts_at: now,
            ends_at: now,
            payment_token: None,
            provider_subscription: None,
            cancelled_at: None,
            granted_by: None,
            note: None,
            created_at: now,
            tier_id: tier_id.map(str::to_string),
            tier_name: tier_id.map(|_| "Two hours".to_string()),
            price_cents: tier_id.map(|_| 2900),
            reminded: None,
            minutes_per_month: tier_id.map(|_| 120),
            sessions_per_week: None,
        };
        // Whatever the tier says now, the row says what was given.
        let given = Terms::of_subscription(&row(Some("two-hours")));
        assert_eq!(
            (given.tier_id.as_str(), given.price_cents, given.minutes_per_month, given.sessions_per_week),
            ("two-hours", 2900, Some(120), None)
        );
        assert_eq!(Terms::of_subscription(&row(None)), Terms::before_tiers());
        assert_eq!(
            (Terms::before_tiers().sessions_per_week, Terms::before_tiers().minutes_per_month),
            (Some(3), None),
            "three sessions a week and no cap on minutes, as before tiers"
        );
    }

    #[test]
    fn a_started_minute_counts_whole() {
        assert_eq!(minutes_of(0), 0);
        assert_eq!(minutes_of(1), 1);
        assert_eq!(minutes_of(60), 1);
        assert_eq!(minutes_of(61), 2);
        assert_eq!(minutes_of(-30), 0, "a clock that went back gives nothing");
    }

    #[test]
    fn a_session_gets_the_whole_minutes_left_of_the_month_and_none_when_too_few() {
        // Ten hours, nine and a half used: thirty minutes.
        assert_eq!(minutes_for_session(600, 570 * 60, 0), Some(30));
        // A sibling's session open now may still take twenty of them.
        assert_eq!(minutes_for_session(600, 570 * 60, 20 * 60), Some(10));
        // A part of a minute is not given.
        assert_eq!(minutes_for_session(600, 570 * 60 + 1, 0), Some(29));
        assert_eq!(minutes_for_session(600, 595 * 60, 0), Some(MIN_SESSION_MINUTES));
        assert_eq!(minutes_for_session(600, 595 * 60 + 1, 0), None);
        assert_eq!(minutes_for_session(600, 700 * 60, 0), None, "a month past its cap");
        assert_eq!(minutes_for_session(600, 0, 0), Some(600));
    }

    #[test]
    fn a_session_is_clipped_to_the_cap_and_its_plan_with_it() {
        assert_eq!(within_cap(20, 30, None), (20, 30), "no cap, no change");
        assert_eq!(within_cap(20, 30, Some(45)), (20, 30));
        // The optional minutes go first, then the planned ones.
        assert_eq!(within_cap(20, 30, Some(25)), (20, 25));
        assert_eq!(within_cap(20, 30, Some(12)), (12, 12));
        assert_eq!(within_cap(20, 20, Some(5)), (5, 5));
    }

    #[test]
    fn a_tier_id_is_a_short_lowercase_slug() {
        for good in ["paid", "ten-hours", "plan_2", "a"] {
            assert!(valid_tier_id(good), "{good}");
        }
        let long = "a".repeat(33);
        for bad in ["", "Paid", "2plans", "-paid", "ten hours", "plán", long.as_str(), "paid;drop"] {
            assert!(!valid_tier_id(bad), "{bad}");
        }
    }
}
