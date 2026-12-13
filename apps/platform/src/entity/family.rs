//! A family: the account. FHIR R4 `Group`, whose members are its children.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "families")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    #[sea_orm(column_type = "Text")]
    pub name: String,
    pub created_at: TimeDateTimeWithTimeZone,
    /// The link the family signed up from, when it came with one: a short code
    /// the team gives each place it shares the page (`signin::source_code`).
    #[sea_orm(column_type = "Text")]
    pub source: Option<String>,
    /// The speech recognition provider Aule's team chose for this family's
    /// sessions (`hearing::FAMILY_CHOICES`); none is the agent's own setting.
    #[sea_orm(column_type = "Text")]
    pub hearing: Option<String>,
    /// Acceptance can be automatic at sign-up or recorded by the team.
    /// Only closed enrollment uses this date to decide who waits.
    pub beta_accepted_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "Text")]
    pub beta_accepted_by: Option<String>,
    /// Optional fixed length of a new student session, in minutes.
    pub session_minutes: Option<i16>,
    /// Claimed once before attempting the trial email. Also records old
    /// expirations so the worker never backfills mail to those families.
    pub trial_end_seen_at: Option<TimeDateTimeWithTimeZone>,
}

impl ActiveModelBehavior for ActiveModel {}
