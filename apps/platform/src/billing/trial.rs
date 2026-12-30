//! The free days of a purchase, while the team asks for a card
//! (`family_limits::CardTrial`). A renewal's come before its first charge, as
//! an access of their own (`plans::CARD_TRIAL`); what it charges anyway after
//! being cancelled is given back. A month paid at once cannot be charged
//! later: in its days the family may have its money back. How many they are is
//! decided here, from what the platform offers the family, never from what a
//! page sends.
use axum::Json;
use axum::extract::State;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Expr;
use sea_orm::{ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter};
use serde_json::Value;
use time::{Date, Duration, OffsetDateTime};
use uuid::Uuid;

use super::gateway::{Agreement, Gateway};
use super::{
    configured, current_renewal, day_words, end_renewal, family_lock, local_day, provider, read_renewal,
    record_payment, save_agreement, unfinished,
};
use crate::auth::Guardian;
use crate::entity::{billing_checkout as checkout, billing_payment as payment, subscription};
use crate::error::{ApiError, ApiResult};
use crate::family_limits::{MAX_CARD_TRIAL_DAYS, card_trials_admitted};
use crate::plans;
use crate::state::AppState;

/// The free days a purchase is made with. `asked` is what the page showed: if
/// it is not what the family would get now, nothing is bought. Someone on the
/// team may ask for any, to try a real card while nobody is offered them. None
/// is sold on a database that could not keep them: the card would be charged
/// when they end, and they would not have been given.
pub(super) async fn days_for(
    state: &AppState,
    guardian: &Guardian,
    asked: Option<i32>,
) -> ApiResult<Option<i32>> {
    let offered = asked == plans::card_trial_left(state, guardian.family_id).await?
        || (asked.is_some_and(|days| (1..=MAX_CARD_TRIAL_DAYS).contains(&days))
            && plans::on_team(state, guardian.id).await?);
    if !offered {
        return Err(ApiError::Conflict("the free days offered changed; reload before going on"));
    }
    if asked.is_some() && !card_trials_admitted(&state.db).await? {
        return Err(ApiError::Conflict("the database does not take a card's free days yet"));
    }
    Ok(asked)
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

/// Closes a checkout the provider refused to make.
pub(super) async fn close(state: &AppState, row: checkout::Model) -> ApiResult<()> {
    let now = crate::when::now();
    let mut update = row.into_active_model();
    update.status = Set("cancelled".into());
    update.active_family_id = Set(None);
    update.cancelled_at = Set(Some(now));
    update.updated_at = Set(now);
    update.update(&state.db).await?;
    Ok(())
}

/// Ends a renewal nobody finished. What the provider says now goes first: one
/// the family has just authorized is its renewal, and stays. One the provider
/// does not have was never shown to anybody.
pub(super) async fn end_unfinished(state: &AppState, row: checkout::Model) -> ApiResult<()> {
    match read_renewal(state, row).await? {
        Some(row) if unfinished(&row) => end_renewal(state, row).await,
        _ => Ok(()),
    }
}

/// Ends the family's unfinished renewal with free days, if it opened one
/// before `paid_at`, when it pays a month instead: left open it could still
/// take a card, and the family would have both.
pub(super) async fn end_unfinished_of(
    state: &AppState,
    family_id: Uuid,
    paid_at: OffsetDateTime,
) -> ApiResult<()> {
    match current_renewal(&state.db, family_id).await? {
        Some(row) if row.trial_days.is_some() && unfinished(&row) && row.created_at < paid_at => {
            end_unfinished(state, row).await
        }
        _ => Ok(()),
    }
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
    let days = Duration::days(days.into());
    let promised = now + days;
    // The day the provider will charge, if it can be the one the family was
    // told, give or take a day. Its days count from when it left the card, which
    // may be learned late (a notice lost, the server down) but is never before
    // it bought.
    let told = row.created_at + days - Duration::DAY..=promised + Duration::DAY;
    let ends =
        value.next_payment_date.filter(|charge| *charge > now && told.contains(charge)).unwrap_or(promised);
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

/// The family's months paid at once that came with days to have the money
/// back, each with a payment that was not given back.
async fn paid_months(
    db: &impl ConnectionTrait,
    family_id: Uuid,
) -> ApiResult<Vec<(checkout::Model, payment::Model)>> {
    let months = checkout::Entity::find()
        .filter(checkout::Column::FamilyId.eq(family_id))
        .filter(checkout::Column::Kind.eq("month"))
        .filter(checkout::Column::TrialDays.is_not_null())
        .all(db)
        .await?;
    if months.is_empty() {
        return Ok(vec![]);
    }
    let paid = payment::Entity::find()
        .filter(payment::Column::CheckoutId.is_in(months.iter().map(|month| month.id)))
        .filter(payment::Column::Status.eq("approved"))
        .all(db)
        .await?;
    Ok(paid
        .into_iter()
        .filter_map(|paid| Some((months.iter().find(|month| month.id == paid.checkout_id)?.clone(), paid)))
        .collect())
}
/// Whether the family asked for a month's money (its `cancelled_at`).
fn asked_for(month: &checkout::Model) -> bool {
    month.cancelled_at.is_some()
}
/// Until when the family may ask for it.
fn until(month: &checkout::Model, paid: &payment::Model) -> Option<OffsetDateTime> {
    Some(paid.approved_at? + Duration::days(month.trial_days?.into()))
}

/// Until when the family may have a month's money back, and whether it asked
/// for one that has not been given back yet.
pub(super) async fn money_back(
    db: &impl ConnectionTrait,
    family_id: Uuid,
) -> ApiResult<(Option<OffsetDateTime>, bool)> {
    let now = crate::when::now();
    let (asked, open): (Vec<_>, Vec<_>) =
        paid_months(db, family_id).await?.into_iter().partition(|(month, _)| asked_for(month));
    let last = open.iter().filter_map(|(month, paid)| until(month, paid)).filter(|at| *at > now).max();
    Ok((last, !asked.is_empty()))
}

/// The family asks for the money of the month it paid at once, in its days.
/// That it did is kept before the provider is asked: one that fails then, or
/// has no balance to give it from, does not cost the family its money. The
/// reconciliation goes on asking (`record_payment`) until it is given back,
/// and the month goes then.
pub async fn refund(guardian: Guardian, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    configured(&state)?;
    let _billing_lock = family_lock(&state, guardian.family_id).await?;
    let now = crate::when::now();
    let mut owed = paid_months(&state.db, guardian.family_id).await?;
    owed.retain(|(month, paid)| asked_for(month) || until(month, paid).is_some_and(|at| at > now));
    if owed.is_empty() {
        return Err(ApiError::Conflict("there is no payment to give back"));
    }
    checkout::Entity::update_many()
        .col_expr(checkout::Column::CancelledAt, Expr::value(now))
        .col_expr(checkout::Column::UpdatedAt, Expr::value(now))
        .filter(checkout::Column::Id.is_in(owed.iter().map(|(month, _)| month.id)))
        .filter(checkout::Column::CancelledAt.is_null())
        .exec(&state.db)
        .await?;
    for (month, paid) in &owed {
        if let Err(error) = give_back(&state, month, &paid.id).await {
            tracing::warn!(checkout = %month.id, payment = %paid.id, %error, "a refund asked for has to wait");
        }
    }
    super::mine(guardian, State(state)).await
}

/// Where the family sees its plan, and cancels or pays it.
pub(super) fn account_link(public_url: &str) -> String {
    format!("{public_url}/?page=billing")
}
fn soles(cents: i64) -> String {
    format!("S/ {:.2}", cents as f64 / 100.0)
}

/// The subject and body of the notice of a renewal's first charge.
fn charge_text(language: &str, charged: Date, amount: &str, link: &str) -> (String, String) {
    let day = day_words(language, charged);
    if language == "en" {
        (
            format!("Aule · Your first charge is on {day}"),
            format!(
                "Your free days of Aule end on {day}. That day {amount} will be charged to the card you left with Mercado Pago, and then {amount} every month until you cancel.\n\nIf you want to carry on, there is nothing to do. If you would rather not, cancel before that day and you pay nothing:\n\n{link}"
            ),
        )
    } else {
        (
            format!("Aule · Tu primer cobro es el {day}"),
            format!(
                "Tus días gratis de Aule terminan el {day}. Ese día se cobrarán {amount} a la tarjeta que dejaste en Mercado Pago, y luego {amount} cada mes hasta que canceles.\n\nSi quieres seguir, no tienes que hacer nada. Si prefieres no seguir, cancela antes de ese día y no pagas nada:\n\n{link}"
            ),
        )
    }
}

/// Tells who left a card that its free days are about to end, what will be
/// charged and how to cancel. Queued once by `schedule`; a renewal cancelled
/// since leaves it unsent.
pub async fn send_charge_reminder(state: &AppState, payload: &Value) -> ApiResult<()> {
    let (settings, _) = configured(state)?;
    let id: Uuid = payload["subscription_id"]
        .as_str()
        .and_then(|id| id.parse().ok())
        .ok_or(ApiError::bad_request("missing subscription id"))?;
    let Some(free) = subscription::Entity::find_by_id(id).one(&state.db).await? else {
        return Ok(());
    };
    let Some(agreement) = free.provider_subscription.as_deref() else {
        return Ok(());
    };
    let renewal = checkout::Entity::find()
        .filter(checkout::Column::ProviderId.eq(agreement))
        .filter(checkout::Column::Status.eq("authorized"))
        .filter(checkout::Column::CancelledAt.is_null())
        .one(&state.db)
        .await?;
    let Some(renewal) = renewal.filter(|_| free.ends_at > crate::when::now()) else {
        return Ok(());
    };
    // Erased with the family's account: there is nobody to write to.
    let Some(email) = renewal.buyer["email"].as_str() else {
        return Ok(());
    };
    let mailer = state.mailer.as_ref().ok_or(ApiError::Unavailable("reminder email is unavailable"))?;
    let (subject, body) = charge_text(
        &renewal.language,
        local_day(state, free.ends_at),
        &soles(renewal.amount_cents),
        &account_link(&settings.public_url),
    );
    mailer.send(email, &subject, &body).await.map_err(|_| ApiError::Unavailable("reminder email failed"))
}

/// The body of a receipt whose general words would not be true: a renewal
/// whose charge failed, and money given back for a month that is no longer
/// there or a renewal that is already cancelled. None for the rest.
pub(super) fn receipt_text(order: &checkout::Model, status: &str, link: &str) -> Option<String> {
    let en = order.language == "en";
    let amount = soles(order.amount_cents);
    let text = match (status, order.kind.as_str(), order.cancelled_at.is_some()) {
        ("rejected", "plan", false) if en => format!(
            "We could not charge your Aule plan: {amount}. When the time you already have runs out, sessions stop until it is paid.\n\nMercado Pago may try again. You can also check the card of your subscription in your Mercado Pago account, or cancel the renewal and pay for a month with Yape, a card or cash from your Aule account:\n\n{link}"
        ),
        ("rejected", "plan", false) => format!(
            "No pudimos cobrar tu plan de Aule: {amount}. Cuando termine el tiempo que ya tienes, las sesiones se detienen hasta que se complete el pago.\n\nMercado Pago puede volver a intentarlo. También puedes revisar la tarjeta de tu suscripción en tu cuenta de Mercado Pago, o cancelar la renovación y pagar un mes con Yape, tarjeta o efectivo desde tu cuenta de Aule:\n\n{link}"
        ),
        ("refunded", "month", _) if en => format!(
            "We gave back the {amount} you paid for a month of Aule, and that month is no longer active. The money goes back through the same means of payment and may take a few days to show."
        ),
        ("refunded", "month", _) => format!(
            "Te devolvimos los {amount} que pagaste por un mes de Aule, y ese mes ya no está activo. El dinero vuelve por el mismo medio de pago y puede tardar unos días en aparecer."
        ),
        ("refunded", "plan", true) if en => format!(
            "We gave back {amount}. The renewal of your Aule plan is cancelled. The money goes back through the same means of payment and may take a few days to show."
        ),
        ("refunded", "plan", true) => format!(
            "Te devolvimos {amount}. La renovación de tu plan de Aule está cancelada. El dinero vuelve por el mismo medio de pago y puede tardar unos días en aparecer."
        ),
        _ => return None,
    };
    Some(format!("{text}\n\n{}: {}.", if en { "Reference" } else { "Referencia" }, order.id))
}
