//! A tutoring session, from its token to its review.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "sessions")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub child_id: Option<Uuid>,
    #[sea_orm(column_type = "Text")]
    pub audience: String,
    #[sea_orm(unique, column_type = "Text")]
    pub room: String,
    #[sea_orm(column_type = "Text")]
    pub language: String,
    #[sea_orm(column_type = "Text")]
    pub status: String,
    pub planned_minutes: Option<i32>,
    pub limit_minutes: Option<i32>,
    /// Whether the session is a campaign family's first hour, as long as
    /// `AULE_FIRST_HOUR_MINUTES` (`sessions::SessionPace`). None for a session
    /// opened before the platform kept it.
    pub first_hour: Option<bool>,
    #[sea_orm(unique, column_type = "Text")]
    pub agent_token_hash: String,
    pub keep_transcript: bool,
    pub use_memory: bool,
    /// Whether what is said is kept for `improvement::HOURS`, without the
    /// student's name. None for a session opened before the platform asked.
    pub kept_to_improve: Option<bool>,
    /// Null until the first erasure. Lets a worker or connected tutor detect
    /// stale context even if the guardian forgot just one observation.
    pub memory_revision: Option<i64>,
    pub created_at: TimeDateTimeWithTimeZone,
    pub started_at: Option<TimeDateTimeWithTimeZone>,
    pub ended_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "Text")]
    pub end_reason: Option<String>,
    pub speaking_seconds: Option<i32>,
    #[sea_orm(default_value = false)]
    pub learning_erased: bool,
    pub reviewed_at: Option<TimeDateTimeWithTimeZone>,
    pub device_id: Option<Uuid>,
    pub not_trying_streak: i32,
    #[sea_orm(column_type = "Text")]
    pub stop_step: Option<String>,
    /// The last turn when the student had heard the warning that they are not
    /// working. None until the agent says it was heard.
    pub warned_after: Option<i32>,
    pub child_turns: Option<i32>,
    pub tutor_turns: Option<i32>,
    pub child_chars: Option<i32>,
    pub tutor_chars: Option<i32>,
    pub unchecked_exercises: i32,
    #[sea_orm(column_type = "JsonBinary")]
    pub agent_metrics: Option<Json>,
    pub breaks: i32,
    pub last_break_at: Option<TimeDateTimeWithTimeZone>,
    pub pause_offered_at: Option<TimeDateTimeWithTimeZone>,
    pub tired_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(column_type = "JsonBinary")]
    pub objective: Option<Json>,
    /// Whether the session engine runs the session.
    pub engine: bool,
    #[sea_orm(column_type = "JsonBinary")]
    pub engine_start: Option<Json>,
}

impl ActiveModelBehavior for ActiveModel {}
