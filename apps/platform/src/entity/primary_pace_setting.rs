//! The installation-wide primary lesson and extension lengths, changed together by staff.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "primary_pace_settings")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: i16,
    pub planned_minutes: i16,
    pub extra_minutes: i16,
}

impl ActiveModelBehavior for ActiveModel {}
