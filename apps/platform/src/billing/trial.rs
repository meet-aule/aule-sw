//! The free days of a purchase, while the team asks for a card
//! (`family_limits::CardTrial`). A renewal's come before its first charge, as
//! an access of their own (`plans::CARD_TRIAL`); what it charges anyway after
//! being cancelled is given back. How many they are is decided here, from what
//! the platform offers the family, never from what a page sends.
use sea_orm::ActiveValue::Set;
use sea_orm::{ConnectionTrait, EntityTrait};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use super::gateway::{Agreement, Gateway};
use super::{configured, provider, record_payment, save_agreement};
use crate::auth::Guardian;
use crate::entity::{billing_checkout as checkout, subscription};
use crate::error::{ApiError, ApiResult};
use crate::family_limits::MAX_CARD_TRIAL_DAYS;
use crate::plans;
use crate::state::AppState;

/// The free days a purchase is made with. `asked` is what the page showed: if
/// it is not what the family would get now, nothing is bought. Someone on the
/// team may ask for any, to try a real card while nobody is offered them.
pub(super) async fn days_for(
    state: &AppState,
    guardian: &Guardian,
    asked: Option<i32>,
) -> ApiResult<Option<i32>> {
    if asked == plans::card_trial_left(state, guardian.family_id).await? {
        return Ok(asked);
    }
    if asked.is_some_and(|days| (1..=MAX_CARD_TRIAL_DAYS).contains(&days))
        && plans::on_team(state, guardian.id).await?
    {
        return Ok(asked);
    }
    Err(ApiError::Conflict("the free days offered changed; reload before going on"))
}

/// Whether an agreement gives exactly the free days its checkout was bought
/// with, until they begin. One that is cancelled charges nothing.
pub(super) fn agreed(row: &checkout::Model, value: &Agreement) -> bool {
    let Some(days) = row.trial_days else { return true };
    row.activated_at.is_some()
        || value.status == "cancelled"
        || value
            .auto_recurring
            .free_trial
            .as_ref()
            .is_some_and(|free| free.frequency == days && free.frequency_type == "days")
}

/// The agreement a checkout left at the provider, found by its reference. A
/// search may leave out the free days, so one that has them is read whole.
pub(super) async fn find_agreement(
    gateway: &dyn Gateway,
    row: &checkout::Model,
) -> ApiResult<Option<Agreement>> {
    match gateway.find_agreement(row.id).await.map_err(provider)? {
        Some(found) if row.trial_days.is_some() => {
            gateway.agreement(&found.id).await.map(Some).map_err(provider)
        }
        found => Ok(found),
    }
}

/// Keeps an agreement just made, or found after its creation was not answered.
/// One without the free days it was bought with would charge on the first day:
/// it is ended before anybody is sent to it, and the next try makes another.
pub(super) async fn keep_agreement(
    state: &AppState,
    row: checkout::Model,
    value: Agreement,
) -> ApiResult<checkout::Model> {
    let (_, gateway) = configured(state)?;
    let value = if agreed(&row, &value) {
        value
    } else {
        tracing::error!(checkout = %row.id, "an agreement came without its free days: ended");
        gateway.cancel(&value.id).await.map_err(provider)?
    };
    save_agreement(state, row, value).await
}

/// Begins a renewal's free days, with its checkout locked, the first time it
/// is seen authorized: one access until the day it charges. Says when they
/// began, or none if there is nothing to begin.
pub(super) async fn begin(
    txn: &impl ConnectionTrait,
    row: &checkout::Model,
    value: &Agreement,
) -> ApiResult<Option<OffsetDateTime>> {
    let (Some(days), Some(family_id), None) = (row.trial_days, row.family_id, row.activated_at) else {
        return Ok(None);
    };
    let now = crate::when::now();
    let promised = now + Duration::days(days.into());
    // The day the provider will charge, if it is the one the family was told.
    let ends = value
        .next_payment_date
        .filter(|charge| *charge > now && (*charge - promised).abs() <= Duration::DAY)
        .unwrap_or(promised);
    subscription::Entity::insert(subscription::ActiveModel {
        id: Set(Uuid::new_v4()),
        family_id: Set(family_id),
        plan: Set(plans::CARD_TRIAL.into()),
        starts_at: Set(now),
        ends_at: Set(ends),
        payment_token: Set(None),
        provider_subscription: Set(Some(value.id.clone())),
        cancelled_at: Set(None),
        granted_by: Set(None),
        note: Set(None),
        created_at: Set(now),
        ..plans::Terms::of_checkout(row).subscription()
    })
    .exec(txn)
    .await?;
    // What a family may use it can use: a closed beta lets it in.
    plans::accept_with_plan(txn, family_id, None, now).await?;
    Ok(Some(now))
}

/// Gives a payment back whole, and keeps what the provider then says of it.
/// While it still says approved the money is on its way, and the
/// reconciliation will find it given back. A payment already given back is not
/// asked for again.
pub(super) async fn give_back(state: &AppState, row: &checkout::Model, payment_id: &str) -> ApiResult<()> {
    let (_, gateway) = configured(state)?;
    let mut value = gateway.payment(payment_id).await.map_err(provider)?;
    if value.status == "approved" {
        gateway.refund(payment_id).await.map_err(provider)?;
        value = gateway.payment(payment_id).await.map_err(provider)?;
    }
    record_payment(state, row, value).await?;
    Ok(())
}
