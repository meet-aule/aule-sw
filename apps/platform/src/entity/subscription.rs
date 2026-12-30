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
    /// `paid`, `granted`, or `card_trial`: the free days of a renewal, before
    /// its first charge.
    #[sea_orm(column_type = "Text")]
    pub plan: String,
    pub starts_at: TimeDateTimeWithTimeZone,
    /// Paid: moved on by each payment. Granted: the day the team chose.
    pub ends_at: TimeDateTimeWithTimeZone,
    /// Paid with Izipay: the card's token and the recurring charge made with it.
    #[sea_orm(column_type = "Text")]
    pub payment_token: Option<String>,
    #[sea_orm(column_type = "Text")]
    pub provider_subscription: Option<String>,
    pub cancelled_at: Option<TimeDateTimeWithTimeZone>,
    /// Granted: who on the team granted it, and why.
    #[sea_orm(column_type = "Text")]
    pub granted_by: Option<String>,
    #[sea_orm(column_type = "Text")]
    pub note: Option<String>,
    pub created_at: TimeDateTimeWithTimeZone,
    /// The tier it gives (`plan_tier`), and what that tier was when the plan
    /// was bought or granted: its name, its price, and its caps (none is no
    /// cap). A change to the tier does not reach a plan that already has it.
    /// A row without a tier is the plan from before tiers
    /// (`plans::Terms::before_tiers`).
    #[sea_orm(column_type = "Text")]
    pub tier_id: Option<String>,
    #[sea_orm(column_type = "Text")]
    pub tier_name: Option<String>,
    pub price_cents: Option<i32>,
    pub minutes_per_month: Option<i32>,
    pub sessions_per_week: Option<i32>,
    /// A month paid at once: the last reminder of its end that was sent
    /// (`billing::schedule`), 1 five days before, 2 the day before, 3 the day
    /// it ends. A card trial: 1 once its charge was told. None before the first.
    pub reminded: Option<i16>,
    #[sea_orm(belongs_to, from = "tier_id", to = "id", on_delete = "Restrict")]
    pub tier: HasOne<super::plan_tier::Entity>,
    #[sea_orm(belongs_to, from = "family_id", to = "id", on_delete = "Cascade")]
    pub family: BelongsTo<super::family::Entity>,
}

impl ActiveModelBehavior for ActiveModel {}
