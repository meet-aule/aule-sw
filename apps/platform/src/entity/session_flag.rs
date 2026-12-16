//! A safety gate stopped a turn: which gate, what it did, fixed categories.
//! Never what was said. `seq` is the agent's number for the flag, which it
//! sends again until the platform takes it: a flag is kept once per session
//! and number. A flag sent without one, by an older agent, is kept as it comes.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "session_flags")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    #[sea_orm(unique_key = "session_seq")]
    pub session_id: Uuid,
    #[sea_orm(unique_key = "session_seq")]
    pub seq: Option<i32>,
    #[sea_orm(column_type = "Text")]
    pub gate: String,
    #[sea_orm(column_type = "Text")]
    pub action: String,
    #[sea_orm(column_type = "Array(RcOrArc::new(ColumnType::Text))")]
    pub categories: Vec<String>,
    pub created_at: TimeDateTimeWithTimeZone,
    #[sea_orm(belongs_to, from = "session_id", to = "id", on_delete = "Cascade")]
    pub session: BelongsTo<super::session::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
