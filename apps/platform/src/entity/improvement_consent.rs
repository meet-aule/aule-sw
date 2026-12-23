//! A family's answers on keeping what is said for `improvement::HOURS`, to find
//! errors and teach better. The latest row is the current answer; the original
//! consent_records table has a frozen SQL check for the tutoring purposes.
use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "improvement_consents")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub family_id: Uuid,
    #[sea_orm(indexed)]
    pub child_id: Uuid,
    pub guardian_id: Uuid,
    pub granted: bool,
    #[sea_orm(column_type = "Text")]
    pub policy_version: String,
    #[sea_orm(column_type = "Text")]
    pub locale: String,
    pub created_at: TimeDateTimeWithTimeZone,
}

impl ActiveModelBehavior for ActiveModel {}
