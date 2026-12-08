//! An exercise the tutor posed in a session: what it asked, the answer worked
//! out here, and how the student got on. The answer never reaches the
//! student's screen.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "session_exercises")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub session_id: Uuid,
    #[sea_orm(column_type = "Text")]
    pub skill_id: Option<String>,
    #[sea_orm(column_type = "Text")]
    pub expression: String,
    #[sea_orm(column_type = "Text")]
    pub answer: String,
    #[sea_orm(column_type = "Text")]
    pub form: String,
    pub probe: bool,
    pub attempts: i32,
    pub hints: i32,
    #[sea_orm(column_type = "Text")]
    pub status: String,
    pub first_try: Option<bool>,
    #[sea_orm(column_type = "Text")]
    pub misconception: Option<String>,
    pub created_at: TimeDateTimeWithTimeZone,
    pub resolved_at: Option<TimeDateTimeWithTimeZone>,
    pub answer_said: bool,
    /// The student's own problem, from their homework: it gets a verdict, is
    /// on no skill's track and gives the learner model nothing.
    pub brought: bool,
    #[sea_orm(belongs_to, from = "session_id", to = "id", on_delete = "Cascade")]
    pub session: BelongsTo<super::session::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
