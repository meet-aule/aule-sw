//! A name of a family's read before it was kept (`crate::names`), or refused
//! for what it was written with before anything read it: when, and how it
//! ended (`crate::name_readings`). Never the name, nor whose it was. A row
//! counts for a day, and the housekeeping removes it after that.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "name_readings")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub family_id: Uuid,
    pub at: TimeDateTimeWithTimeZone,
    /// `reading` while the readers read it, then `kept`, `refused` or
    /// `unread`; `misspelt` for a name refused before anything read it.
    #[sea_orm(column_type = "Text")]
    pub outcome: String,
    #[sea_orm(belongs_to, from = "family_id", to = "id", on_delete = "Cascade")]
    pub family: BelongsTo<super::family::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
