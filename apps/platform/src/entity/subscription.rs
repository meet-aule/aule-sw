//! A family's plan when it is not the trial: paid every month, or granted by
//! the team. The plan holds from `starts_at` until `ends_at`.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "subscriptions")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub family_id: Uuid,
    /// `paid` or `granted`.
    pub plan: String,
    pub starts_at: TimeDateTimeWithTimeZone,
    /// Paid: moved on by each payment. Granted: the day the team chose.
    pub ends_at: TimeDateTimeWithTimeZone,
    /// Paid with Izipay: the card's token and the recurring charge made with it.
    pub payment_token: Option<String>,
    pub provider_subscription: Option<String>,
    pub cancelled_at: Option<TimeDateTimeWithTimeZone>,
    /// Granted: who on the team granted it, and why.
    pub granted_by: Option<String>,
    pub note: Option<String>,
    pub created_at: TimeDateTimeWithTimeZone,
    /// The tier it gives (`plan_tier`); none is `paid`, as every row from
    /// before tiers is.
    #[sea_orm(column_type = "Text")]
    pub tier_id: Option<String>,
    #[sea_orm(belongs_to, from = "tier_id", to = "id", on_delete = "Restrict")]
    pub tier: HasOne<super::plan_tier::Entity>,
    #[sea_orm(belongs_to, from = "family_id", to = "id", on_delete = "Cascade")]
    pub family: BelongsTo<super::family::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
