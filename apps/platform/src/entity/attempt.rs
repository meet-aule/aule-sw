//! One answer of a child to a skill or question. The learner model is a replay
//! of these.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "attempts")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub child_id: Uuid,
    pub session_id: Option<Uuid>,
    #[sea_orm(column_type = "Text")]
    pub skill_id: String,
    #[sea_orm(column_type = "Text")]
    pub question_id: Option<String>,
    #[sea_orm(unique)]
    pub session_exercise_id: Option<i64>,
    pub item_revision: Option<String>,
    pub evaluator_revision: Option<String>,
    pub hints: Option<i32>,
    pub correct: bool,
    pub credit: Option<f64>,
    pub choice: bool,
    pub difficulty: Option<f64>,
    #[sea_orm(column_type = "Text")]
    pub source: String,
    pub at: TimeDateTimeWithTimeZone,
    pub created_at: TimeDateTimeWithTimeZone,
    #[sea_orm(belongs_to, from = "child_id", to = "id", on_delete = "Cascade")]
    pub child: BelongsTo<super::child::Entity>,
    #[sea_orm(belongs_to, from = "session_exercise_id", to = "id", on_delete = "SetNull")]
    pub exercise: HasOne<super::session_exercise::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
