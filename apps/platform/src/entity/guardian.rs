//! An adult of a family, signed in by email. FHIR R4 `RelatedPerson`, one per
//! child they are related to.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "guardians")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub family_id: Uuid,
    #[sea_orm(column_type = "custom(\"citext\")", unique)]
    pub email: String,
    #[sea_orm(column_type = "Text")]
    pub name: String,
    pub created_at: TimeDateTimeWithTimeZone,
    #[sea_orm(column_type = "Text")]
    pub language: String,
    pub notices_by_email: bool,
    pub notices_by_push: bool,
    /// The email on the day of a class (`notices::class_day`), whatever
    /// `notices_by_email` says: the guardian has a switch for each.
    #[sea_orm(default_value = true)]
    pub class_reminders: bool,
    #[sea_orm(belongs_to, from = "family_id", to = "id", on_delete = "Cascade")]
    pub family: BelongsTo<super::family::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
