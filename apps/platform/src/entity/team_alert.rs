//! The team was told of a safeguarding flag in a session, or of a family's
//! report of what the AI said in it: which kind, when, and when the mail about
//! it went out. One row for a session and kind, so that the team is mailed
//! once. Never what was said.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "team_alerts")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub session_id: Uuid,
    /// The flag category the alert is about: `harm_disclosure`, `self_harm`,
    /// `sexual/minors` or `sexual_image`; or a family's report of what the AI
    /// said (`reports`), `report_offensive` or `report_wrong`.
    #[sea_orm(primary_key, auto_increment = false)]
    pub topic: String,
    pub created_at: TimeDateTimeWithTimeZone,
    /// When a mail server took the mail for at least one of the team's
    /// addresses. Null: nobody was mailed, and nothing sends it again.
    pub mailed_at: Option<TimeDateTimeWithTimeZone>,
    #[sea_orm(belongs_to, from = "session_id", to = "id", on_delete = "Cascade")]
    pub session: BelongsTo<super::session::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
