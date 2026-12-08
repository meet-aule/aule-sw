//! How many plans named a skill that the school method of their child has no
//! guide for (AUL-19): what to curate next. A method's id (`desconocido` when
//! the guardian chose none) and a skill's, a count and when it last happened.
//! Nothing of a child, a family or a session, and nothing anybody typed.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "method_gaps")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false, column_type = "Text")]
    pub method_id: String,
    #[sea_orm(primary_key, auto_increment = false, column_type = "Text")]
    pub skill_id: String,
    pub plans: i64,
    pub last_at: TimeDateTimeWithTimeZone,
}

impl ActiveModelBehavior for ActiveModel {}
