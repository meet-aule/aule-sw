//! How often a family's names are read (`names`). Reading a name asks two
//! models, so a family whose names keep being refused waits longer before
//! each new one is read, and no family's names are read more than
//! `READINGS_A_DAY` times in a day. Both are counted in the database
//! (`entity::name_reading`), so a restart forgets nothing: a row says when a
//! name was read, or refused for its characters, and how it ended, never the
//! name. A row counts for a day and is removed after that.
//!
//! A name refused for what it was written with (`typed::name`) was read by
//! nothing, so it is no reading; it counts as half a refusal, so that names
//! tried one after another slow down whatever they are written with.

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseConnection, DbBackend, EntityTrait, QueryFilter,
    Statement, TransactionTrait,
};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::entity::name_reading;
use crate::error::{ApiError, ApiResult};

/// The refusals that make a family wait are this recent.
pub const WINDOW: Duration = Duration::hours(1);
/// The names a family may have refused in `WINDOW` and still try another at
/// once: a few nicknames tried, or a real name a reader took for something
/// else, hold nobody up.
pub const FREE_REFUSALS: u32 = 3;
/// The wait after one refusal more than the free ones, from the latest. Each
/// refusal after that doubles it, up to `LONGEST_WAIT`: 1, 2, 4, 8, 16 and 30
/// minutes.
pub const FIRST_WAIT: Duration = Duration::minutes(1);
pub const LONGEST_WAIT: Duration = Duration::minutes(30);
/// The names a family's names are read in a day: more than a family adding
/// its children and renaming them needs, and a bound on what the readers cost.
pub const READINGS_A_DAY: usize = 20;
const DAY: Duration = Duration::days(1);

/// How a row ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// The readers are reading it.
    Reading,
    Kept,
    Refused,
    /// A reader did not answer: the name waits, and no refusal counts.
    Unread,
    /// Refused for its characters before anything read it.
    Misspelt,
}

impl Outcome {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Reading => "reading",
            Self::Kept => "kept",
            Self::Refused => "refused",
            Self::Unread => "unread",
            Self::Misspelt => "misspelt",
        }
    }

    fn parse(text: &str) -> Option<Self> {
        [Self::Reading, Self::Kept, Self::Refused, Self::Unread, Self::Misspelt]
            .into_iter()
            .find(|outcome| outcome.as_str() == text)
    }

    /// Whether the readers were asked.
    fn read(self) -> bool {
        self != Self::Misspelt
    }

    /// The halves of a refusal it counts as.
    fn halves(self) -> u32 {
        match self {
            Self::Refused => 2,
            Self::Misspelt => 1,
            Self::Reading | Self::Kept | Self::Unread => 0,
        }
    }
}

/// Why a family waits before another name is read, and until when.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Wait {
    /// Its names were refused too often in `WINDOW`.
    Refusals(OffsetDateTime),
    /// Its names were read `READINGS_A_DAY` times in the last day.
    Day(OffsetDateTime),
}

/// What a family's rows say of a name tried `now`: none, or the wait. A name
/// that would be read (`reading`) is held to the day's readings too; one
/// refused for its characters only to the refusals.
pub fn wait(rows: &[(OffsetDateTime, Outcome)], now: OffsetDateTime, reading: bool) -> Option<Wait> {
    let recent: Vec<&(OffsetDateTime, Outcome)> = rows.iter().filter(|(at, _)| *at > now - WINDOW).collect();
    let refusals = recent.iter().map(|(_, outcome)| outcome.halves()).sum::<u32>() / 2;
    let latest = recent.iter().filter(|(_, outcome)| outcome.halves() > 0).map(|(at, _)| *at).max();
    let refused = latest.filter(|_| refusals >= FREE_REFUSALS).map(|latest| {
        let doublings = (refusals - FREE_REFUSALS).min(8);
        latest + (FIRST_WAIT * 2_i32.pow(doublings)).min(LONGEST_WAIT)
    });
    let mut read: Vec<OffsetDateTime> =
        rows.iter().filter(|(at, outcome)| outcome.read() && *at > now - DAY).map(|(at, _)| *at).collect();
    read.sort_unstable();
    // The day frees a reading when the oldest of the ones over the ceiling is a day old.
    let day = (reading && read.len() >= READINGS_A_DAY).then(|| read[read.len() - READINGS_A_DAY] + DAY);
    match (refused.filter(|until| *until > now), day) {
        (Some(refused), Some(day)) if day > refused => Some(Wait::Day(day)),
        (Some(refused), _) => Some(Wait::Refusals(refused)),
        (None, day) => day.map(Wait::Day),
    }
}

/// The whole seconds from `now` until `until`, rounded up, and at least one.
pub fn seconds_until(now: OffsetDateTime, until: OffsetDateTime) -> u64 {
    let left = until - now;
    let seconds = left.whole_seconds() + i64::from(left.subsec_nanoseconds() > 0);
    u64::try_from(seconds).unwrap_or(0).max(1)
}

/// Holds a reading of one of the family's names to the waits and, when it may
/// go ahead, writes it down as under way, returning its row for `finish`. One
/// lock a family, so requests at once are counted one after the other.
pub async fn begin(db: &DatabaseConnection, family_id: Uuid, now: OffsetDateTime) -> ApiResult<Uuid> {
    let txn = db.begin().await?;
    let rows = family_rows(&txn, family_id, now).await?;
    hold(&rows, now, true, family_id)?;
    let id = Uuid::now_v7();
    write(&txn, id, family_id, now, Outcome::Reading).await?;
    txn.commit().await?;
    Ok(id)
}

/// How a reading `begin` let through ended.
pub async fn finish(db: &DatabaseConnection, id: Uuid, outcome: Outcome) -> ApiResult<()> {
    name_reading::Entity::update_many()
        .col_expr(name_reading::Column::Outcome, Expr::value(outcome.as_str()))
        .filter(name_reading::Column::Id.eq(id))
        .exec(db)
        .await?;
    Ok(())
}

/// A name of the family's refused for its characters: half a refusal, unless
/// the family is waiting, which it is told instead.
pub async fn misspelt(db: &DatabaseConnection, family_id: Uuid, now: OffsetDateTime) -> ApiResult<()> {
    let txn = db.begin().await?;
    let rows = family_rows(&txn, family_id, now).await?;
    hold(&rows, now, false, family_id)?;
    write(&txn, Uuid::now_v7(), family_id, now, Outcome::Misspelt).await?;
    txn.commit().await?;
    Ok(())
}

/// The family's rows of the last day, under its lock. Older ones count for
/// nothing and go.
async fn family_rows(
    txn: &impl ConnectionTrait,
    family_id: Uuid,
    now: OffsetDateTime,
) -> ApiResult<Vec<(OffsetDateTime, Outcome)>> {
    txn.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "select pg_advisory_xact_lock(hashtextextended('name readings ' || $1::text, 0))",
        [family_id.into()],
    ))
    .await?;
    name_reading::Entity::delete_many()
        .filter(name_reading::Column::FamilyId.eq(family_id))
        .filter(name_reading::Column::At.lte(now - DAY))
        .exec(txn)
        .await?;
    let rows = name_reading::Entity::find().filter(name_reading::Column::FamilyId.eq(family_id)).all(txn).await?;
    Ok(rows.into_iter().filter_map(|row| Some((row.at, Outcome::parse(&row.outcome)?))).collect())
}

fn hold(rows: &[(OffsetDateTime, Outcome)], now: OffsetDateTime, reading: bool, family_id: Uuid) -> ApiResult<()> {
    let Some(wait) = wait(rows, now, reading) else { return Ok(()) };
    let (until, why, error): (_, _, fn(u64) -> ApiError) = match wait {
        Wait::Refusals(until) => (until, "refusals", ApiError::NameWait),
        Wait::Day(until) => (until, "day", ApiError::NameDayUsed),
    };
    let seconds = seconds_until(now, until);
    // Who waits and for how long, never the name.
    tracing::info!(%family_id, why, seconds, "a family waits before another name is read");
    Err(error(seconds))
}

async fn write(
    txn: &impl ConnectionTrait,
    id: Uuid,
    family_id: Uuid,
    at: OffsetDateTime,
    outcome: Outcome,
) -> ApiResult<()> {
    name_reading::ActiveModel {
        id: Set(id),
        family_id: Set(family_id),
        at: Set(at),
        outcome: Set(outcome.as_str().to_string()),
    }
    .insert(txn)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> OffsetDateTime {
        crate::when::parse("2026-12-08T15:00:00Z").unwrap()
    }

    fn minutes(minutes: i64) -> Duration {
        Duration::minutes(minutes)
    }

    #[test]
    fn a_family_waits_only_after_a_few_refusals_and_then_longer_each_time() {
        let now = now();
        let at = now - Duration::seconds(1);
        let mut rows = Vec::new();
        for _ in 0..FREE_REFUSALS {
            assert_eq!(wait(&rows, now, true), None);
            rows.push((at, Outcome::Refused));
        }
        // From the latest refusal: 1, 2, 4, 8, 16 minutes, and then 30 at most.
        let mut waits = Vec::new();
        for _ in 0..8 {
            let Some(Wait::Refusals(until)) = wait(&rows, now, true) else { panic!("{rows:?}") };
            waits.push((until - at).whole_minutes());
            rows.push((at, Outcome::Refused));
        }
        assert_eq!(waits, [1, 2, 4, 8, 16, 30, 30, 30]);
    }

    #[test]
    fn only_refusals_of_the_last_hour_count_and_the_wait_runs_from_the_latest() {
        let now = now();
        let old = vec![(now - minutes(61), Outcome::Refused); 10];
        assert_eq!(wait(&old, now, true), None);
        let mut rows = vec![
            (now - minutes(50), Outcome::Refused),
            (now - minutes(40), Outcome::Refused),
            (now - minutes(30), Outcome::Refused),
        ];
        // The latest was 30 minutes ago: its minute of wait is long over.
        assert_eq!(wait(&rows, now, true), None);
        let latest = now - Duration::seconds(20);
        rows.push((latest, Outcome::Refused));
        assert_eq!(wait(&rows, now, true), Some(Wait::Refusals(latest + minutes(2))));
    }

    #[test]
    fn a_name_refused_for_its_characters_counts_half_and_what_was_kept_or_unread_nothing() {
        let now = now();
        let at = now - Duration::seconds(5);
        let mut rows = vec![(at, Outcome::Kept), (at, Outcome::Unread), (at, Outcome::Reading)];
        for _ in 0..(2 * FREE_REFUSALS - 1) {
            rows.push((at, Outcome::Misspelt));
        }
        assert_eq!(wait(&rows, now, true), None);
        rows.push((at, Outcome::Misspelt));
        assert_eq!(wait(&rows, now, true), Some(Wait::Refusals(at + FIRST_WAIT)));
        // Two of them are one refusal.
        rows.push((at, Outcome::Refused));
        assert_eq!(wait(&rows, now, true), Some(Wait::Refusals(at + FIRST_WAIT * 2)));
    }

    #[test]
    fn a_familys_names_are_read_so_many_times_a_day() {
        let now = now();
        let first = now - Duration::hours(23);
        let mut rows: Vec<_> =
            (0..READINGS_A_DAY - 1).map(|i| (first + minutes(i64::try_from(i).unwrap()), Outcome::Kept)).collect();
        rows.push((now - Duration::hours(25), Outcome::Kept));
        assert_eq!(wait(&rows, now, true), None);
        rows.push((now - minutes(10), Outcome::Unread));
        // The oldest reading of the day frees its place when it is a day old.
        assert_eq!(wait(&rows, now, true), Some(Wait::Day(first + DAY)));
        // A name refused for its characters reads nothing, and is not held to the day.
        assert_eq!(wait(&rows, now, false), None);
        // Of two waits, the longer: eight refusals more are eight readings more.
        let latest = now - Duration::seconds(1);
        rows.extend(vec![(latest, Outcome::Refused); 8]);
        assert_eq!(wait(&rows, now, true), Some(Wait::Day(first + minutes(8) + DAY)));
        assert_eq!(wait(&rows, now, false), Some(Wait::Refusals(latest + LONGEST_WAIT)));
    }

    #[test]
    fn the_wait_is_said_in_whole_seconds_rounded_up() {
        let now = now();
        assert_eq!(seconds_until(now, now + minutes(1)), 60);
        assert_eq!(seconds_until(now, now + Duration::milliseconds(60_001)), 61);
        assert_eq!(seconds_until(now, now - minutes(1)), 1);
    }

    #[test]
    fn every_outcome_is_kept_as_the_text_it_is_read_back_from() {
        for outcome in [Outcome::Reading, Outcome::Kept, Outcome::Refused, Outcome::Unread, Outcome::Misspelt] {
            assert_eq!(Outcome::parse(outcome.as_str()), Some(outcome));
        }
        assert_eq!(Outcome::parse("Mati"), None);
    }
}
