//! Something the tutor remembers about a child between sessions, with its
//! embedding (bge-m3, 1024 dimensions) for finding it by meaning.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "memories")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub child_id: Uuid,
    pub session_id: Option<Uuid>,
    #[sea_orm(column_type = "Text")]
    pub kind: String,
    #[sea_orm(column_type = "Text")]
    pub content: String,
    pub related_to: Option<Uuid>,
    /// `vector(1024)` in the database, as the baseline migration made it
    /// (`memory::DIMENSIONS`, checked before a write). Declared without the
    /// dimension: SeaORM's sync cannot read one back from the database, and
    /// would warn at every start that the two differ.
    #[sea_orm(column_type = "Vector(None)")]
    pub embedding: Option<PgVector>,
    pub created_at: TimeDateTimeWithTimeZone,
    #[sea_orm(belongs_to, from = "child_id", to = "id", on_delete = "Cascade")]
    pub child: BelongsTo<super::child::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
