//! The installation-wide limits on what a family may use, changed together by staff.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "family_limit_settings")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: i16,
    /// The sessions of the trial; null is no cap.
    pub trial_sessions: Option<i32>,
    /// The days the trial lasts.
    pub trial_days: i32,
    /// The sessions a family may open in a day, whatever its plan; null is no cap.
    pub sessions_per_day: Option<i32>,
}

impl ActiveModelBehavior for ActiveModel {}
