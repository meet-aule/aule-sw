//! A plan a family may have: its monthly price and how much it gives. The team
//! sets them (`plans::upsert_tier`); a subscription or a checkout without one
//! is on `paid`, the plan there was before tiers. A tier is never deleted, only
//! made inactive: what was bought with it keeps reading it.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "plan_tiers")]
pub struct Model {
    /// A lowercase slug, like `paid` or `ten-hours`.
    #[sea_orm(primary_key, auto_increment = false, column_type = "Text")]
    pub id: String,
    #[sea_orm(column_type = "Text")]
    pub name: String,
    /// A month's price, in céntimos; 0 is a tier the team grants and nobody buys.
    pub price_cents: i32,
    #[sea_orm(column_type = "Text")]
    pub currency: String,
    /// The minutes of sessions in any 30 days; none is no cap.
    pub minutes_per_month: Option<i32>,
    /// The sessions in any seven days; none is no cap.
    pub sessions_per_week: Option<i32>,
    /// Whether it can be bought or granted now.
    pub active: bool,
    /// Where it goes when the tiers are listed, the lowest first.
    pub position: i32,
    pub created_at: TimeDateTimeWithTimeZone,
    pub updated_at: TimeDateTimeWithTimeZone,
}

impl ActiveModelBehavior for ActiveModel {}
