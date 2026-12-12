//! A sheet of the Libro de Reclamaciones, as the shop's form sent it, kept
//! with its number: Peru's consumer code asks a virtual complaints book for a
//! correlative number and a record that stays. An adult's complaint about a
//! purchase or the service: it is linked to no family and holds nothing of a
//! child's sessions.

use sea_orm::entity::prelude::*;

#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "complaints")]
pub struct Model {
    /// The key the shop made for this sheet: sent again, it stores nothing new.
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    /// `LR-2026-000001`: `seq` within `year`, which a check keeps equal to it.
    #[sea_orm(unique)]
    pub number: String,
    /// The year the sheet was written in, where the company is.
    pub year: i32,
    /// The next of the year's count (`complaint_years`), which only grows.
    pub seq: i32,
    pub language: String,
    /// The form's fields, checked (`complaints::checked`).
    #[sea_orm(column_type = "JsonBinary")]
    pub sheet: Json,
    pub created_at: TimeDateTimeWithTimeZone,
    /// A sheet the team filed to try the form, not a customer's. It is marked
    /// by hand and kept, never deleted: its number was given (BILLING.md).
    #[sea_orm(default_value = false)]
    pub test: bool,
}

impl ActiveModelBehavior for ActiveModel {}
