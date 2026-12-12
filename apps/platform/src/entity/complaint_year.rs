//! How far the Libro de Reclamaciones has counted in a year: the last number
//! it gave. It only grows, in the statement that keeps a sheet, so a number
//! once given is never given again, even when its sheet is gone (AUL-41).

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "complaint_years")]
pub struct Model {
    /// The year where the company is, as `complaints.year`.
    #[sea_orm(primary_key, auto_increment = false)]
    pub year: i32,
    /// The `seq` of the last sheet numbered in `year`, kept or not.
    pub last_seq: i32,
}

impl ActiveModelBehavior for ActiveModel {}
