//! A guardian reported something Aule's AI said as offensive or wrong: an
//! answer the tutor gave in a session, or the summary a session's review
//! wrote for the family. Which session, what, why and when. Never the words:
//! they stay where they were already kept (the session's turns while their
//! time lasts, the review), so a report keeps nothing a child said.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "ai_reports")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub session_id: Uuid,
    /// `answer`, an answer of the tutor's in the session, or `summary`, the
    /// summary its review wrote for the family.
    #[sea_orm(column_type = "Text")]
    pub about: String,
    /// `offensive` or `wrong`.
    #[sea_orm(column_type = "Text")]
    pub reason: String,
    /// An answer: about when the page showed it. None for a summary, and for
    /// an answer whose page did not say.
    pub said_at: Option<TimeDateTimeWithTimeZone>,
    pub created_at: TimeDateTimeWithTimeZone,
    #[sea_orm(belongs_to, from = "session_id", to = "id", on_delete = "Cascade")]
    pub session: BelongsTo<super::session::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
