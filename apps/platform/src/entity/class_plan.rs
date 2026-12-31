//! The days and the hour a student has class with Aule, as their family chose
//! them, and the reminders of them that went out (`class_days`).

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "class_plans")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub child_id: Uuid,
    /// ISO weekdays, 1 Monday to 7 Sunday: in order, each once, never none.
    #[sea_orm(column_type = "Array(RcOrArc::new(ColumnType::SmallInteger))")]
    pub days: Vec<i16>,
    /// When the class starts where the family lives, which was
    /// `utc_offset_minutes` from UTC when it saved the plan.
    pub time: TimeTime,
    pub utc_offset_minutes: i32,
    pub saved_at: TimeDateTimeWithTimeZone,
    /// The family's date on which the student signed these days. Only the
    /// date: the signature stays in the family's browser.
    pub signed_on: Option<TimeDate>,
    /// The date of the last class its family was reminded of. Whoever sets it
    /// sends the mail, so a class has one reminder.
    pub reminded_on: Option<TimeDate>,
    /// The reminders in a row with no class since the first of them, and when
    /// that one was taken (`class_days::in_a_row`).
    pub unanswered: i16,
    pub unanswered_since: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(belongs_to, from = "child_id", to = "id", on_delete = "Cascade")]
    pub child: BelongsTo<super::child::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
