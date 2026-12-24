//! A child: what the tutor is allowed to know, and what the session engine
//! keeps of them between sessions. FHIR R4 `Patient`.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "children")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub family_id: Uuid,
    #[sea_orm(column_type = "Text")]
    pub nickname: String,
    pub birth_year: Option<i32>,
    #[sea_orm(column_type = "Text")]
    pub grade: Option<String>,
    #[sea_orm(column_type = "Text")]
    pub language: String,
    #[sea_orm(column_type = "Array(RcOrArc::new(ColumnType::Text))")]
    pub interests: Vec<String>,
    #[sea_orm(column_type = "Array(RcOrArc::new(ColumnType::Text))")]
    pub subjects: Vec<String>,
    #[sea_orm(column_type = "Text")]
    pub notes: Option<String>,
    #[sea_orm(column_type = "Text")]
    pub tutor_name: String,
    #[sea_orm(column_type = "Text")]
    pub tutor_persona: String,
    #[sea_orm(column_type = "Text")]
    pub tutor_persona_note: Option<String>,
    /// The tutor's mascot the child chose at the start of their latest session,
    /// one of `families::TUTOR_MASCOTS`; none chosen yet is the cuy.
    pub tutor_mascot: Option<String>,
    pub rapport_request: Option<Uuid>,
    pub created_at: TimeDateTimeWithTimeZone,
    /// The engine's own record of the child, from the latest session it ran.
    #[sea_orm(column_type = "JsonBinary")]
    pub engine_profile: Option<Json>,
    pub engine_profile_at: Option<TimeDateTimeWithTimeZone>,
    /// The method the child's school teaches each subject with, as their
    /// guardian chose it from the list: `{"math": "fichas"}`, by the catalog's
    /// name for the subject. None, or a subject left out, is «No lo sé». A
    /// method's id only: never the school's name.
    #[sea_orm(column_type = "JsonBinary")]
    pub school_methods: Option<Json>,
    /// What the family told Aule, in their own words: how the child is, what
    /// they hope for and what to be careful with. Read by the family and told
    /// to the tutor; no part of the child's profile (`families::FamilyWords`).
    /// A first meeting asks nothing near the last (`engine::first`).
    #[sea_orm(column_type = "Text")]
    pub family_about: Option<String>,
    #[sea_orm(column_type = "Text")]
    pub family_hopes: Option<String>,
    #[sea_orm(column_type = "Text")]
    pub family_care: Option<String>,
    #[sea_orm(belongs_to, from = "family_id", to = "id", on_delete = "Cascade")]
    pub family: BelongsTo<super::family::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
