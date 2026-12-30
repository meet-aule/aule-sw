//! A durable checkout, before the provider is called. No card data is stored.
use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "billing_checkouts")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub family_id: Option<Uuid>,
    /// Null after cancellation. A normal unique constraint also works in schema sync.
    #[sea_orm(unique)]
    pub active_family_id: Option<Uuid>,
    pub kind: String,
    pub amount_cents: i64,
    pub quantity: i32,
    pub included_months: i32,
    pub activated_at: Option<TimeDateTimeWithTimeZone>,
    pub currency: String,
    pub language: String,
    /// Adult contact and delivery details for a device; never a child's data.
    #[sea_orm(column_type = "JsonBinary")]
    pub buyer: Json,
    pub status: String,
    #[sea_orm(unique)]
    pub provider_id: Option<String>,
    pub checkout_url: Option<String>,
    pub created_at: TimeDateTimeWithTimeZone,
    pub updated_at: TimeDateTimeWithTimeZone,
    pub checked_at: Option<TimeDateTimeWithTimeZone>,
    pub cancelled_at: Option<TimeDateTimeWithTimeZone>,
    /// A plan's checkout: the tier it bought, at the price in `amount_cents`
    /// that every renewal keeps; none is `paid`. A device's has none.
    #[sea_orm(column_type = "Text")]
    pub tier_id: Option<String>,
    /// The tier's name and caps when it was bought, for every month it pays.
    #[sea_orm(column_type = "Text")]
    pub tier_name: Option<String>,
    pub minutes_per_month: Option<i32>,
    pub sessions_per_week: Option<i32>,
    /// The free days it was bought with (`plans::card_trial_left`): of a
    /// renewal (`plan`), those before its first charge; of a month paid at
    /// once (`month`), those in which the family may take its money back. None
    /// is none. A renewal's `activated_at` is when those days began.
    pub trial_days: Option<i32>,
    #[sea_orm(belongs_to, from = "tier_id", to = "id", on_delete = "Restrict")]
    pub tier: HasOne<super::plan_tier::Entity>,
    #[sea_orm(belongs_to, from = "family_id", to = "id", on_delete = "SetNull")]
    pub family: HasOne<super::family::Entity>,
}
impl ActiveModelBehavior for ActiveModel {}
