//! One thing said in a session, by the child or the tutor. Deleted after the
//! review unless the family keeps transcripts.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "session_turns")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub session_id: Uuid,
    #[sea_orm(primary_key, auto_increment = false)]
    pub seq: i32,
    #[sea_orm(column_type = "Text")]
    pub role: String,
    #[sea_orm(column_type = "Text")]
    pub content: String,
    pub at: TimeDateTimeWithTimeZone,
    /// What a child's turn states that was verified with exact arithmetic:
    /// `[{expression, said, right}]`. It holds what the child said, so it
    /// goes with the turn.
    #[sea_orm(column_type = "JsonBinary")]
    pub verified: Option<Json>,
    #[sea_orm(belongs_to, from = "session_id", to = "id", on_delete = "Cascade")]
    pub session: BelongsTo<super::session::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
