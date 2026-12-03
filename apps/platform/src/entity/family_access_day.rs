//! Daily totals for the family's email sign-in. No address, account or event history is kept.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "family_access_days")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub day: TimeDate,
    pub issued: i64,
    pub redeemed: i64,
}

impl ActiveModelBehavior for ActiveModel {}
