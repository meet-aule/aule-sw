//! The days and the hour a student has class with Aule: what the family chose
//! and the student signed, on which days of this week they studied, and when
//! the family is to be reminded (`notices::class_day` writes the mail).
//!
//! A plan opens and closes nothing: a student starts a class whenever they
//! like. The dates and the hour are the family's own, by the offset from UTC
//! its page sent with the plan.

use std::collections::{BTreeSet, HashMap};

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use time::format_description::FormatItem;
use time::macros::{format_description, time};
use time::{Date, Duration, OffsetDateTime, Time, UtcOffset};
use uuid::Uuid;

use crate::auth::{Guardian, Input};
use crate::entity::class_plan::{self, Model as Plan};
use crate::entity::{exam, session};
use crate::error::{ApiError, ApiResult};
use crate::families::own_child;
use crate::state::AppState;

/// "17:05".
const HOUR: &[FormatItem<'static>] = format_description!("[hour]:[minute]");
/// A class starts between these two, both included.
const EARLIEST: Time = time!(5:00);
const LATEST: Time = time!(22:00);
/// How long before the class its family is reminded.
const AHEAD: Duration = Duration::minutes(30);
/// How many reminders in a row may go without a class before they stop.
const MOST_UNANSWERED: i16 = 3;
/// A signature says nothing but that there is one: no drawing fits.
pub(crate) const SIGNATURE_BYTES: usize = 64;

/// A student's plan, as their family's page reads it.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ClassPlan {
    pub days: Vec<i16>,
    pub time: String,
    /// The dates of this week, Monday to Sunday, the student had a class on.
    pub studied: Vec<String>,
    pub signed_on: Option<String>,
}

/// The plan of each of these students who has one.
pub async fn plans(
    db: &impl ConnectionTrait,
    children: &[Uuid],
    now: OffsetDateTime,
) -> ApiResult<HashMap<Uuid, ClassPlan>> {
    let rows = class_plan::Entity::find()
        .filter(class_plan::Column::ChildId.is_in(children.iter().copied()))
        .all(db)
        .await?;
    let Some(since) = rows.iter().map(|plan| monday(now, plan.utc_offset_minutes)).min() else {
        return Ok(HashMap::new());
    };
    let classes = classes(db, rows.iter().map(|plan| plan.child_id), since).await?;
    Ok(rows
        .into_iter()
        .map(|plan| {
            let had = classes.get(&plan.child_id).map_or(&[][..], Vec::as_slice);
            let studied = studied(had, now, plan.utc_offset_minutes);
            let shown = ClassPlan {
                days: plan.days,
                time: plan.time.format(HOUR).expect("an hour always formats"),
                studied: studied.into_iter().map(aule_core::fecha::texto).collect(),
                signed_on: plan.signed_on.map(aule_core::fecha::texto),
            };
            (plan.child_id, shown)
        })
        .collect())
}

/// When each of these students had a class since `since`: what a class they
/// had is, for the week the family sees and for the reminders. It is a session
/// of the student's own in which they said, wrote or tapped something, however
/// it ended, at its start; or an exam on the screen, when they handed it in.
/// One they never spoke in is not, nor the team's with the student's profile.
async fn classes(
    db: &impl ConnectionTrait,
    children: impl Iterator<Item = Uuid>,
    since: OffsetDateTime,
) -> ApiResult<HashMap<Uuid, Vec<OffsetDateTime>>> {
    let children: Vec<Uuid> = children.collect();
    let sessions: Vec<(Uuid, OffsetDateTime)> = session::Entity::find()
        .select_only()
        .column(session::Column::ChildId)
        .column(session::Column::StartedAt)
        .filter(session::Column::ChildId.is_in(children.iter().copied()))
        .filter(session::Column::Audience.eq("child"))
        .filter(session::Column::StartedAt.gte(since))
        // Counted when a session ends, and as it goes where the engine runs it.
        .filter(Expr::cust(
            "coalesce(sessions.child_turns > 0, exists (select 1 from session_turns
               where session_turns.session_id = sessions.id and session_turns.role = 'child'))",
        ))
        .into_tuple()
        .all(db)
        .await?;
    let exams: Vec<(Uuid, OffsetDateTime)> = exam::Entity::find()
        .select_only()
        .column(exam::Column::ChildId)
        .column(exam::Column::FinishedAt)
        .filter(exam::Column::ChildId.is_in(children))
        .filter(exam::Column::FinishedAt.gte(since))
        .into_tuple()
        .all(db)
        .await?;
    let mut had: HashMap<Uuid, Vec<OffsetDateTime>> = HashMap::new();
    for (child_id, at) in sessions.into_iter().chain(exams) {
        had.entry(child_id).or_default().push(at);
    }
    Ok(had)
}

/// An instant as the family's clock and calendar show it.
fn local(at: OffsetDateTime, offset_minutes: i32) -> OffsetDateTime {
    at.to_offset(UtcOffset::from_whole_seconds(offset_minutes * 60).unwrap_or(UtcOffset::UTC))
}

/// The start of the family's week.
fn monday(now: OffsetDateTime, offset_minutes: i32) -> OffsetDateTime {
    let today = local(now, offset_minutes);
    today.replace_time(Time::MIDNIGHT) - Duration::days(today.weekday().number_days_from_monday().into())
}

/// The dates of the family's week with one of these classes, each once.
fn studied(classes: &[OffsetDateTime], now: OffsetDateTime, offset_minutes: i32) -> BTreeSet<Date> {
    let monday = monday(now, offset_minutes);
    let this_week = classes.iter().filter(|at| **at >= monday);
    this_week.map(|at| local(*at, offset_minutes).date()).collect()
}

/// The date of the class the family is to be reminded of now: from `AHEAD`
/// before it until it starts, and once. A worker that was down then does not
/// make up for it. Whoever saved the plan within that time has just seen the
/// hour, and is reminded from the next class on.
fn due(plan: &Plan, now: OffsetDateTime) -> Option<Date> {
    let now = local(now, plan.utc_offset_minutes);
    let starts = now.replace_time(plan.time);
    let opens = starts - AHEAD;
    let today = plan.days.contains(&i16::from(now.weekday().number_from_monday()));
    let known = plan.reminded_on == Some(now.date()) || plan.saved_at > opens;
    (today && opens <= now && now < starts && !known).then_some(now.date())
}

/// How many reminders in a row have no class since the first of them, with
/// the one to go now. None when `MOST_UNANSWERED` went before it: the family
/// is not reminded until the student has a class or it saves the plan again.
fn in_a_row(plan: &Plan, classes: &[OffsetDateTime]) -> Option<i16> {
    let unanswered = plan.unanswered_since.is_some_and(|first| classes.iter().all(|at| *at < first));
    let before = if unanswered { plan.unanswered } else { 0 };
    (before < MOST_UNANSWERED).then_some(before + 1)
}

/// A reminder that is to go now, still to be claimed.
pub(crate) struct Reminder {
    pub plan: Plan,
    day: Date,
    in_a_row: i16,
}

impl Reminder {
    /// How long until the class starts.
    pub fn starts_in(&self, now: OffsetDateTime) -> std::time::Duration {
        let now = local(now, self.plan.utc_offset_minutes);
        (now.replace_time(self.plan.time) - now).try_into().unwrap_or_default()
    }
}

/// The reminders that are due, of students with no class yet today, in the
/// order they were added. Who reads them, and whether the family may start a
/// class, is for `notices::class_day` to see.
pub(crate) async fn reminders(db: &impl ConnectionTrait, now: OffsetDateTime) -> ApiResult<Vec<Reminder>> {
    let plans = class_plan::Entity::find().order_by_asc(class_plan::Column::ChildId).all(db).await?;
    let mut reminders = Vec::new();
    for (plan, day) in plans.into_iter().filter_map(|plan| due(&plan, now).map(|day| (plan, day))) {
        let today = local(now, plan.utc_offset_minutes).replace_time(Time::MIDNIGHT);
        let since = plan.unanswered_since.map_or(today, |first| first.min(today));
        let had = classes(db, std::iter::once(plan.child_id), since).await?;
        let had = had.get(&plan.child_id).map_or(&[][..], Vec::as_slice);
        if had.iter().any(|at| *at >= today) {
            continue;
        }
        if let Some(in_a_row) = in_a_row(&plan, had) {
            reminders.push(Reminder { plan, day, in_a_row });
        }
    }
    Ok(reminders)
}

/// Takes the reminder for the caller, who then sends it: of two workers only
/// one gets it, and nobody again that day. Not taken if the family has saved
/// the plan since it was read.
pub(crate) async fn claim(
    db: &impl ConnectionTrait,
    reminder: &Reminder,
    now: OffsetDateTime,
) -> ApiResult<bool> {
    let Reminder { plan, day, in_a_row } = reminder;
    let mut claim = class_plan::Entity::update_many()
        .col_expr(class_plan::Column::RemindedOn, Expr::value(*day))
        .col_expr(class_plan::Column::Unanswered, Expr::value(*in_a_row))
        .filter(class_plan::Column::ChildId.eq(plan.child_id))
        .filter(class_plan::Column::SavedAt.eq(plan.saved_at))
        .filter(
            Condition::any()
                .add(class_plan::Column::RemindedOn.is_null())
                .add(class_plan::Column::RemindedOn.ne(*day)),
        );
    if *in_a_row == 1 {
        claim = claim.col_expr(class_plan::Column::UnansweredSince, Expr::value(now));
    }
    Ok(claim.exec(db).await?.rows_affected == 1)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PlanInput {
    days: Vec<i16>,
    /// The two below may be left out only without days.
    #[serde(default)]
    time: Option<String>,
    #[serde(default)]
    utc_offset_minutes: Option<i32>,
}

#[derive(Debug, PartialEq, Eq)]
struct Chosen {
    days: Vec<i16>,
    time: Time,
    utc_offset_minutes: i32,
}

impl PlanInput {
    /// What the family chose; none removes the plan.
    fn checked(self) -> ApiResult<Option<Chosen>> {
        if self.days.is_empty() {
            return Ok(None);
        }
        let days: BTreeSet<i16> = self.days.into_iter().collect();
        if days.iter().any(|day| !(1..=7).contains(day)) {
            return Err(ApiError::bad_request("days must be from 1, Monday, to 7, Sunday"));
        }
        let time = self
            .time
            .and_then(|time| Time::parse(&time, HOUR).ok())
            .filter(|time| (EARLIEST..=LATEST).contains(time))
            .ok_or_else(|| ApiError::bad_request("time must be HH:MM, from 05:00 to 22:00"))?;
        let utc_offset_minutes =
            self.utc_offset_minutes.filter(|minutes| (-720..=840).contains(minutes)).ok_or_else(|| {
                ApiError::bad_request("utc_offset_minutes must be a whole number from -720 to 840")
            })?;
        Ok(Some(Chosen { days: days.into_iter().collect(), time, utc_offset_minutes }))
    }
}

/// Saves the days a guardian chose for their student, or removes them. The
/// reminders start again. The student's signature is of the days, so it stays
/// with another hour and goes with other days.
pub(crate) async fn save(
    guardian: Guardian,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Input(input): Input<PlanInput>,
) -> ApiResult<Json<Option<ClassPlan>>> {
    let now = crate::when::now();
    let txn = state.db.begin().await?;
    own_child(&guardian, id).lock_exclusive().one(&txn).await?.ok_or(ApiError::NotFound("child"))?;
    if let Some(chosen) = input.checked()? {
        let before = class_plan::Entity::find_by_id(id).one(&txn).await?;
        let signed_on = before.filter(|plan| plan.days == chosen.days).and_then(|plan| plan.signed_on);
        class_plan::Entity::insert(class_plan::ActiveModel {
            child_id: Set(id),
            days: Set(chosen.days),
            time: Set(chosen.time),
            utc_offset_minutes: Set(chosen.utc_offset_minutes),
            saved_at: Set(now),
            signed_on: Set(signed_on),
            unanswered: Set(0),
            unanswered_since: Set(None),
            ..Default::default()
        })
        .on_conflict(
            // All but `reminded_on`: a class moved to later today has had its reminder.
            OnConflict::column(class_plan::Column::ChildId)
                .update_columns([
                    class_plan::Column::Days,
                    class_plan::Column::Time,
                    class_plan::Column::UtcOffsetMinutes,
                    class_plan::Column::SavedAt,
                    class_plan::Column::SignedOn,
                    class_plan::Column::Unanswered,
                    class_plan::Column::UnansweredSince,
                ])
                .to_owned(),
        )
        .exec_without_returning(&txn)
        .await?;
    } else {
        class_plan::Entity::delete_by_id(id).exec(&txn).await?;
    }
    let saved = plans(&txn, &[id], now).await?.remove(&id);
    txn.commit().await?;
    Ok(Json(saved))
}

/// A body with nothing in it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Nothing {}

/// The student signed the days they have now. The drawing never leaves the
/// family's browser: there is no field for it, and a body with any is refused.
pub(crate) async fn sign(
    guardian: Guardian,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    body: Bytes,
) -> ApiResult<Json<Option<ClassPlan>>> {
    if !body.is_empty() && serde_json::from_slice::<Nothing>(&body).is_err() {
        return Err(ApiError::bad_request("a signature is sent with no fields"));
    }
    let now = crate::when::now();
    let txn = state.db.begin().await?;
    own_child(&guardian, id).lock_exclusive().one(&txn).await?.ok_or(ApiError::NotFound("child"))?;
    let plan = class_plan::Entity::find_by_id(id).one(&txn).await?;
    let plan = plan.ok_or(ApiError::Conflict("the student has no class days to sign"))?;
    let today = local(now, plan.utc_offset_minutes).date();
    let mut plan: class_plan::ActiveModel = plan.into();
    plan.signed_on = Set(Some(today));
    plan.update(&txn).await?;
    let signed = plans(&txn, &[id], now).await?.remove(&id);
    txn.commit().await?;
    Ok(Json(signed))
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMA: i32 = -300;

    fn at(text: &str) -> OffsetDateTime {
        crate::when::parse(text).unwrap()
    }

    /// Monday, Wednesday and Friday at five in Lima.
    fn plan() -> Plan {
        Plan {
            child_id: Uuid::nil(),
            days: vec![1, 3, 5],
            time: time!(17:00),
            utc_offset_minutes: LIMA,
            saved_at: at("2026-11-29T12:00:00Z"),
            signed_on: None,
            reminded_on: None,
            unanswered: 0,
            unanswered_since: None,
        }
    }

    fn dates(classes: &[&str], now: &str, offset_minutes: i32) -> Vec<String> {
        let classes: Vec<_> = classes.iter().map(|text| at(text)).collect();
        studied(&classes, at(now), offset_minutes).into_iter().map(aule_core::fecha::texto).collect()
    }

    #[test]
    fn the_week_is_the_familys_from_monday_to_sunday() {
        let classes = [
            "2026-11-30T04:59:59Z", // Sunday, 23:59:59 in Lima: last week's
            "2026-11-30T05:00:00Z", // Monday, 00:00
            "2026-12-02T04:30:00Z", // Tuesday, 23:30, though Wednesday in UTC
            "2026-12-02T22:00:00Z", // Wednesday, twice
            "2026-12-02T23:00:00Z",
            "2026-12-07T04:30:00Z", // Sunday, 23:30
        ];
        let sunday_night = "2026-12-07T04:59:00Z";
        assert_eq!(
            dates(&classes, sunday_night, LIMA),
            ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-06"]
        );
        // A minute later it is Monday there, and nothing is studied yet.
        assert_eq!(dates(&classes, "2026-12-07T05:00:00Z", LIMA), [""; 0]);
        // For a family in Madrid the same Sunday night is already Monday.
        assert_eq!(dates(&classes, sunday_night, 60), ["2026-12-07"]);
    }

    #[test]
    fn a_reminder_is_due_from_half_an_hour_before_the_class_until_it_starts() {
        let monday = aule_core::fecha::ymd(2026, 11, 30);
        // Five in Lima is 22:00 in UTC.
        for (now, day) in [
            ("2026-11-30T21:29:59Z", None),
            ("2026-11-30T21:30:00Z", monday),
            ("2026-11-30T21:59:59Z", monday),
            ("2026-11-30T22:00:00Z", None),
            ("2026-11-30T23:00:00Z", None),
            // Tuesday is not a day of theirs.
            ("2026-12-01T21:45:00Z", None),
        ] {
            assert_eq!(due(&plan(), at(now)), day, "{now}");
        }
        // The day is the family's: a class on Wednesday at 20:00 is on Thursday in UTC.
        let late = Plan { time: time!(20:00), ..plan() };
        assert_eq!(due(&late, at("2026-12-03T00:40:00Z")), aule_core::fecha::ymd(2026, 12, 2));
        assert_eq!(due(&late, at("2026-12-02T00:40:00Z")), None);
        // Reminded of today's already; Monday's says nothing of Wednesday's.
        let reminded = Plan { reminded_on: monday, ..plan() };
        assert_eq!(due(&reminded, at("2026-11-30T21:45:00Z")), None);
        assert!(due(&reminded, at("2026-12-02T21:45:00Z")).is_some());
    }

    #[test]
    fn a_plan_saved_within_the_half_hour_is_reminded_from_the_next_class_on() {
        let monday = aule_core::fecha::ymd(2026, 11, 30);
        for (saved_at, day) in [
            ("2026-11-30T21:29:00Z", monday),
            ("2026-11-30T21:30:00Z", monday),
            ("2026-11-30T21:30:01Z", None),
            ("2026-11-30T21:44:00Z", None),
        ] {
            let saved = Plan { saved_at: at(saved_at), ..plan() };
            assert_eq!(due(&saved, at("2026-11-30T21:45:00Z")), day, "{saved_at}");
            let wednesday = aule_core::fecha::ymd(2026, 12, 2);
            assert_eq!(due(&saved, at("2026-12-02T21:30:00Z")), wednesday, "{saved_at}");
        }
    }

    #[test]
    fn three_reminders_in_a_row_without_a_class_are_the_last() {
        let first = at("2026-11-30T21:30:00Z");
        let after = |unanswered| Plan { unanswered, unanswered_since: Some(first), ..plan() };
        assert_eq!(in_a_row(&plan(), &[]), Some(1));
        assert_eq!(in_a_row(&after(1), &[]), Some(2));
        assert_eq!(in_a_row(&after(2), &[]), Some(3));
        assert_eq!(in_a_row(&after(3), &[]), None);
        // A class since the first of them starts the count again; one before it does not.
        assert_eq!(in_a_row(&after(3), &[at("2026-12-01T15:00:00Z")]), Some(1));
        assert_eq!(in_a_row(&after(3), &[at("2026-11-30T15:00:00Z")]), None);
    }

    fn asked(days: &[i16], time: Option<&str>, utc_offset_minutes: Option<i32>) -> PlanInput {
        PlanInput { days: days.to_vec(), time: time.map(str::to_string), utc_offset_minutes }
    }

    #[test]
    fn days_are_kept_in_order_and_once_and_none_removes_the_plan() {
        let chosen = asked(&[5, 1, 3, 1], Some("17:00"), Some(LIMA)).checked().unwrap();
        let kept = Chosen { days: vec![1, 3, 5], time: time!(17:00), utc_offset_minutes: LIMA };
        assert_eq!(chosen, Some(kept));
        assert_eq!(asked(&[], None, None).checked().unwrap(), None);
        for time in ["05:00", "22:00"] {
            assert!(asked(&[7], Some(time), Some(0)).checked().is_ok(), "{time}");
        }
    }

    #[test]
    fn days_an_hour_or_an_offset_that_are_not_one_are_refused() {
        let refused: [(&[i16], Option<&str>, Option<i32>); 14] = [
            (&[0], Some("17:00"), Some(LIMA)),
            (&[1, 8], Some("17:00"), Some(LIMA)),
            (&[-1], Some("17:00"), Some(LIMA)),
            (&[1], None, Some(LIMA)),
            (&[1], Some("04:59"), Some(LIMA)),
            (&[1], Some("22:01"), Some(LIMA)),
            (&[1], Some("24:00"), Some(LIMA)),
            (&[1], Some("7:00"), Some(LIMA)),
            (&[1], Some("17:00:00"), Some(LIMA)),
            (&[1], Some(" 17:00"), Some(LIMA)),
            (&[1], Some(""), Some(LIMA)),
            (&[1], Some("17:00"), None),
            (&[1], Some("17:00"), Some(-721)),
            (&[1], Some("17:00"), Some(841)),
        ];
        for (days, time, offset) in refused {
            let answer = asked(days, time, offset).checked();
            assert!(matches!(answer, Err(ApiError::BadRequest(_))), "{days:?} {time:?} {offset:?}");
        }
    }
}
