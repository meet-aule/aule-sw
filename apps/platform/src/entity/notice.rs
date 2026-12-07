//! Something the family is told: a session's review, a stop, a safety note.
//! Shown in the app, and sent by email and push as the guardian chose.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "notices")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub family_id: Uuid,
    pub child_id: Option<Uuid>,
    #[sea_orm(unique_key = "session_kind")]
    pub session_id: Option<Uuid>,
    #[sea_orm(unique_key = "session_kind", column_type = "Text")]
    pub kind: String,
    /// What the notice is about, within its kind: for a safety note, what the
    /// gate did (`support`, `adult_help`), so that a session can leave one of
    /// each. Empty for the kinds a session leaves one of.
    #[sea_orm(unique_key = "session_kind")]
    pub topic: String,
    #[sea_orm(column_type = "Text")]
    pub title: String,
    #[sea_orm(column_type = "Text")]
    pub body: String,
    pub created_at: TimeDateTimeWithTimeZone,
    pub read_at: Option<TimeDateTimeWithTimeZone>,
    pub emailed_at: Option<TimeDateTimeWithTimeZone>,
    pub pushed_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(belongs_to, from = "family_id", to = "id", on_delete = "Cascade")]
    pub family: BelongsTo<super::family::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
