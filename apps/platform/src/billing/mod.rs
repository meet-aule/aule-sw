//! Durable billing, independent of the redirect the browser comes back with.
pub mod gateway;
mod trial;

use axum::Json;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use hmac::{Hmac, KeyInit, Mac};
use sea_orm::ActiveValue::Set;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DbBackend, EntityTrait, IntoActiveModel, QueryFilter,
    QueryOrder, QuerySelect, Statement, TransactionTrait,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;
use std::collections::HashMap;
use time::{Date, Duration, OffsetDateTime, UtcOffset};
use uuid::Uuid;

use crate::auth::{Guardian, Input, Staff, same_token};
use crate::config::Payments;
use crate::entity::{
    billing_checkout as checkout, billing_payment as payment, family, guardian, plan_tier, subscription,
};
use crate::error::{ApiError, ApiResult};
use crate::plans::{self, CURRENCY};
use crate::state::AppState;
use gateway::{
    Agreement, Gateway, GatewayError, Invoice, Payment, cents, reference, safe_checkout, valid_id,
};
pub use trial::{refund, send_charge_reminder};

pub const RECONCILE: &str = "reconcile_payment";
pub const RECEIPT: &str = "payment_receipt";
pub const ORDER_NOTICE: &str = "paid_order_notice";
pub const REMINDER: &str = "paid_month_reminder";
pub const CHARGE_REMINDER: &str = "card_trial_reminder";
/// A checkout whose approved payments each give one month of a plan: the
/// monthly renewal (`plan`), or a month paid at once (`month`).
fn gives_months(kind: &str) -> bool {
    matches!(kind, "plan" | "month")
}
/// What a device order keeps of its buyer, in the order the team's notice lists it.
const BUYER_FIELDS: [&str; 13] = [
    "nombres",
    "apellidos",
    "email",
    "telefono",
    "direccion",
    "distrito",
    "provincia",
    "departamento",
    "referencia",
    "comprobante",
    "tipoDocumento",
    "documento",
    "razonSocial",
];

/// An identity document a receipt may name: the store's code for it, SUNAT's
/// code in its catalogue 06, its name, the receipt it goes on, the fewest and
/// the most characters, and whether letters are allowed. The lengths are
/// SUNAT's for a receipt's buyer: DNI numeric 8 fixed, RUC numeric 11 fixed,
/// carné de extranjería and pasaporte alphanumeric up to 12, variable
/// (cpe.sunat.gob.pe, Programa de Envío de Información, tipo de documento de
/// identidad del cliente). SUNAT gives no fewest for the variable ones.
struct Document {
    code: &'static str,
    sunat: &'static str,
    name: &'static str,
    receipt: &'static str,
    fewest: usize,
    most: usize,
    letters: bool,
}
const DOCUMENTS: [Document; 4] = [
    Document { code: "DNI", sunat: "1", name: "DNI", receipt: "boleta", fewest: 8, most: 8, letters: false },
    Document {
        code: "CE",
        sunat: "4",
        name: "Carné de extranjería",
        receipt: "boleta",
        fewest: 1,
        most: 12,
        letters: true,
    },
    Document {
        code: "PASAPORTE",
        sunat: "7",
        name: "Pasaporte",
        receipt: "boleta",
        fewest: 1,
        most: 12,
        letters: true,
    },
    Document {
        code: "RUC",
        sunat: "6",
        name: "RUC",
        receipt: "factura",
        fewest: 11,
        most: 11,
        letters: false,
    },
];
/// The buyer's document type. A store from before the choice sends none:
/// then a boleta's document is a DNI and a factura's a RUC, as they always were.
fn document(buyer: &Value) -> Option<&'static Document> {
    let code = match &buyer["tipoDocumento"] {
        Value::Null => match buyer["comprobante"].as_str() {
            Some("boleta") => "DNI",
            Some("factura") => "RUC",
            _ => return None,
        },
        value => value.as_str()?,
    };
    DOCUMENTS.iter().find(|document| document.code == code)
}
/// Whether the buyer's document type fits the receipt and its number fits the type.
fn valid_document(buyer: &Value) -> bool {
    let number = buyer["documento"].as_str().unwrap_or_default();
    document(buyer).is_some_and(|document| {
        buyer["comprobante"].as_str() == Some(document.receipt)
            && (document.fewest..=document.most).contains(&number.len())
            && number.bytes().all(|b| b.is_ascii_digit() || (document.letters && b.is_ascii_alphabetic()))
    })
}

pub(crate) fn available(state: &AppState) -> bool {
    configured(state).is_ok()
}

fn configured(state: &AppState) -> ApiResult<(&Payments, &dyn Gateway)> {
    match (&state.config.payments, &state.payments) {
        (Some(settings), Some(gateway)) => Ok((settings, gateway.as_ref())),
        _ => Err(ApiError::Unavailable("payments are not configured")),
    }
}
/// The family sees one message; the log keeps which failure it was (a refusal
/// and its status, a timeout, or an answer that did not parse), never a payer's
/// detail.
fn provider(error: gateway::GatewayError) -> ApiError {
    tracing::warn!(error = %error, "payment provider call failed");
    ApiError::Unavailable("payment provider unavailable; please try again")
}
fn order_id(value: &str) -> Option<Uuid> {
    value.strip_prefix("aule:")?.parse().ok()
}
fn language(value: &str) -> &str {
    if value == "en" { "en" } else { "es" }
}
fn check_agreement(settings: &Payments, row: &checkout::Model, value: &Agreement) -> ApiResult<()> {
    if row.kind != "plan"
        || !valid_id(&value.id)
        || value.external_reference != reference(row.id)
        || value.collector_id != settings.collector_id
        || cents(value.auto_recurring.transaction_amount) != Some(row.amount_cents)
        || value.auto_recurring.currency_id != row.currency
        || value.auto_recurring.frequency != 1
        || value.auto_recurring.frequency_type != "months"
        || !["pending", "authorized", "paused", "cancelled"].contains(&value.status.as_str())
        || !trial::agreed(row, value)
        || row.provider_id.as_ref().is_some_and(|id| id != &value.id)
    {
        return Err(ApiError::Unavailable("subscription verification failed"));
    }
    Ok(())
}
async fn save_agreement(
    state: &AppState,
    row: checkout::Model,
    value: Agreement,
) -> ApiResult<checkout::Model> {
    let (settings, _) = configured(state)?;
    check_agreement(settings, &row, &value)?;
    let txn = state.db.begin().await?;
    let row = checkout::Entity::find_by_id(row.id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .ok_or(ApiError::NotFound("checkout"))?;
    if row.cancelled_at.is_some() && value.status != "cancelled" {
        return Ok(row);
    }
    let first_cancel = row.cancelled_at.is_none();
    let began = if value.status == "authorized" { trial::begin(&txn, &row, &value).await? } else { None };
    let mut model = row.into_active_model();
    if began.is_some() {
        model.activated_at = Set(began);
    }
    model.provider_id = Set(Some(value.id));
    model.status = Set(value.status.clone());
    model.checkout_url = Set(value.init_point.filter(|url| safe_checkout(url)));
    model.updated_at = Set(crate::when::now());
    model.checked_at = Set(Some(crate::when::now()));
    if value.status == "cancelled" {
        // The first time the provider says so is when it was cancelled. A later check keeps that
        // date: moved to each check's time, the 90 days `schedule` keeps checking a cancelled plan
        // never ran out, and it was asked about every 15 minutes for ever.
        if first_cancel {
            model.cancelled_at = Set(Some(crate::when::now()));
        }
        model.active_family_id = Set(None);
    }
    let updated = model.update(&txn).await?;
    txn.commit().await?;
    Ok(updated)
}
fn public_checkout(row: &checkout::Model) -> Value {
    json!({ "id": row.id, "kind": row.kind, "tier_id": row.tier_id, "status": row.status, "amount_cents": row.amount_cents, "currency": row.currency, "trial_days": row.trial_days,
        "checkout_url": if row.status == "pending" { row.checkout_url.as_deref() } else { None }, "cancelled_at": crate::when::json(row.cancelled_at) })
}

pub async fn mine(guardian: Guardian, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let adult =
        guardian::Entity::find_by_id(guardian.id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    let devices = checkout::Entity::find()
        .filter(checkout::Column::Kind.eq("device"))
        .filter(sea_orm::sea_query::Expr::cust_with_values(
            "lower(buyer->>'email') = $1",
            [adult.email.to_lowercase()],
        ))
        .filter(checkout::Column::Status.eq("approved"))
        .order_by_desc(checkout::Column::CreatedAt)
        .limit(20)
        .all(&state.db)
        .await?;
    let rows = checkout::Entity::find()
        .filter(checkout::Column::FamilyId.eq(guardian.family_id))
        .filter(checkout::Column::Kind.is_in(["plan", "month"]))
        .order_by_desc(checkout::Column::CreatedAt)
        .limit(10)
        .all(&state.db)
        .await?;
    let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let renewal = rows.iter().find(|row| row.kind == "plan");
    let payments = if ids.is_empty() {
        vec![]
    } else {
        payment::Entity::find()
            .filter(payment::Column::CheckoutId.is_in(ids))
            .order_by_desc(payment::Column::UpdatedAt)
            .limit(20)
            .all(&state.db)
            .await?
    };
    // What can be bought: the first tier is the price the page has always shown.
    let tiers = plans::buyable_tiers(&state.db).await?;
    let waitlist = plans::waiting(&state, guardian.family_id).await?;
    let trial_days = plans::card_trial_left(&state, guardian.family_id).await?;
    let (refund_until, refund_pending) = trial::money_back(&state.db, guardian.family_id).await?;
    Ok(Json(
        json!({ "available": available(&state), "free_access": state.config.free_access, "waitlist": waitlist, "trial_days": trial_days,
        "refund_until": crate::when::json(refund_until), "refund_pending": refund_pending,
        "price_cents": tiers.first().map(|tier| tier.price_cents), "currency": CURRENCY, "tiers": tiers.iter().map(plans::tier_json).collect::<Vec<_>>(),
        "included_until": crate::when::json(included_until(&state, guardian.family_id).await?), "paid_until": crate::when::json(paid_until(&state, guardian.family_id).await?), "subscription": renewal.map(public_checkout), "devices": devices.iter().map(|o| json!({"id":o.id,"included_months":o.included_months,"activated_at":crate::when::json(o.activated_at)})).collect::<Vec<_>>(), "payments": payments.iter().map(|p| json!({ "id": p.id, "status": p.status, "amount_cents": p.amount_cents, "currency": p.currency, "approved_at": crate::when::json(p.approved_at) })).collect::<Vec<_>>() }),
    ))
}

#[derive(Deserialize)]
pub struct Subscribe {
    pub accept_recurring: bool,
    #[serde(default)]
    pub language: String,
    /// The tier bought (`plans::tier_to_buy`): needed only while more than
    /// one is on sale.
    #[serde(default)]
    pub tier_id: Option<String>,
    /// The free days before the first charge, as the page showed them
    /// (`trial::days_for`).
    #[serde(default)]
    pub trial_days: Option<i32>,
}
/// A checkout nobody finished: no card was left and nothing was paid.
fn unfinished(row: &checkout::Model) -> bool {
    matches!(row.status.as_str(), "creating" | "pending")
}
/// The tier bought (`plans::tier_to_buy`). Someone on the team may also buy one
/// that has a price and is not on sale, to try a real payment.
async fn tier_for(state: &AppState, guardian: &Guardian, asked: Option<&str>) -> ApiResult<plans::Tier> {
    if let Some(id) = asked
        && plans::on_team(state, guardian.id).await?
        && let Some(tier) = plan_tier::Entity::find_by_id(id)
            .filter(plan_tier::Column::PriceCents.gt(0))
            .one(&state.db)
            .await?
    {
        return Ok(tier);
    }
    plans::tier_to_buy(&state.db, asked).await
}
/// The family's renewal that is not cancelled, whether it was paid for or not.
async fn current_renewal(db: &impl ConnectionTrait, family_id: Uuid) -> ApiResult<Option<checkout::Model>> {
    Ok(checkout::Entity::find()
        .filter(checkout::Column::FamilyId.eq(family_id))
        .filter(checkout::Column::Kind.eq("plan"))
        .filter(checkout::Column::CancelledAt.is_null())
        .order_by_desc(checkout::Column::CreatedAt)
        .one(db)
        .await?)
}
pub async fn subscribe(
    guardian: Guardian,
    State(state): State<AppState>,
    Input(body): Input<Subscribe>,
) -> ApiResult<Json<Value>> {
    let (_, gateway) = configured(&state)?;
    if !body.accept_recurring {
        return Err(ApiError::bad_request("monthly renewal must be accepted"));
    }
    // The closed beta comes before free access, as for sessions.
    if plans::waiting(&state, guardian.family_id).await? {
        return Err(ApiError::Forbidden("beta_pending"));
    }
    if state.config.free_access {
        return Err(ApiError::Conflict("free access is currently enabled"));
    }
    let tier = tier_for(&state, &guardian, body.tier_id.as_deref()).await?;
    let _billing_lock = family_lock(&state, guardian.family_id).await?;
    if included_until(&state, guardian.family_id).await?.is_some() {
        return Err(ApiError::Conflict("included tutoring months are still active"));
    }
    // One already authorized is answered as it is. Anything else is bought
    // with the free days offered now: one left open with others is ended first,
    // since its page at the provider would not charge what this one says.
    let started = current_renewal(&state.db, guardian.family_id).await?;
    let trial_days = match &started {
        Some(row) if !unfinished(row) => row.trial_days,
        _ => trial::days_for(&state, &guardian, body.trial_days).await?,
    };
    if let Some(row) = started
        && row.trial_days != trial_days
        && row.tier_id.as_deref().unwrap_or(plans::DEFAULT_TIER) == tier.id
    {
        trial::end_unfinished(&state, row).await?;
    }
    let adult =
        guardian::Entity::find_by_id(guardian.id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    // One in-flight checkout per family, even across platform processes.
    let txn = state.db.begin().await?;
    family::Entity::find_by_id(guardian.family_id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .ok_or(ApiError::Unauthorized)?;
    let (row, fresh) = if let Some(row) = current_renewal(&txn, guardian.family_id).await? {
        // One plan at a time: another tier is bought once this one is cancelled.
        if row.tier_id.as_deref().unwrap_or(plans::DEFAULT_TIER) != tier.id {
            return Err(ApiError::Conflict("a plan of another tier is in progress; cancel it first"));
        }
        // Not ended because the provider does not have it yet.
        if unfinished(&row) && row.trial_days != trial_days {
            return Err(ApiError::Unavailable("checkout is being confirmed; try again shortly"));
        }
        (row, false)
    } else {
        let now = crate::when::now();
        let mut consent = json!({ "email": adult.email, "recurring_consent": true, "accepted_at": crate::when::json(now), "monthly_cents": tier.price_cents, "tier_id": tier.id });
        if trial_days.is_some() {
            consent["trial_days"] = json!(trial_days);
        }
        let row = checkout::ActiveModel {
            id: Set(Uuid::new_v4()),
            family_id: Set(Some(guardian.family_id)),
            active_family_id: Set(Some(guardian.family_id)),
            kind: Set("plan".into()),
            included_months: Set(0),
            activated_at: Set(None),
            amount_cents: Set(i64::from(tier.price_cents)),
            quantity: Set(1),
            currency: Set(CURRENCY.into()),
            language: Set(language(&body.language).into()),
            buyer: Set(consent),
            status: Set("creating".into()),
            provider_id: Set(None),
            checkout_url: Set(None),
            created_at: Set(now),
            updated_at: Set(now),
            checked_at: Set(None),
            cancelled_at: Set(None),
            // What the tier gives now is what this checkout buys every month.
            tier_id: Set(Some(tier.id.clone())),
            tier_name: Set(Some(tier.name.clone())),
            minutes_per_month: Set(tier.minutes_per_month),
            sessions_per_week: Set(tier.sessions_per_week),
            trial_days: Set(trial_days),
        };
        (row.insert(&txn).await?, true)
    };
    txn.commit().await?;
    if !fresh && row.provider_id.is_some() {
        return Ok(Json(public_checkout(&row)));
    }
    // A timeout may mean the provider created it. Never issue a second create
    // for this reference: recover it through search, or leave it for support.
    let value = if fresh {
        match gateway.create_agreement(row.id, &adult.email, row.amount_cents, row.trial_days).await {
            // Refused, it was not made, and searching for it would find nothing
            // for ever: closed, the family can try again or pay another way.
            // After a timeout or a failure of the provider's it may be there.
            Err(refused @ GatewayError::Rejected(400..=499)) if row.trial_days.is_some() => {
                trial::close(&state, row).await?;
                return Err(provider(refused));
            }
            made => made.map_err(provider)?,
        }
    } else {
        gateway
            .find_agreement(row.id)
            .await
            .map_err(provider)?
            .ok_or(ApiError::Unavailable("checkout is being confirmed; try again shortly"))?
    };
    let row = trial::keep_agreement(&state, row, value).await?;
    if row.trial_days.is_some() && row.cancelled_at.is_some() {
        return Err(ApiError::Unavailable("the free days were not confirmed; nothing was charged"));
    }
    Ok(Json(public_checkout(&row)))
}

#[derive(Deserialize)]
pub struct Month {
    pub accept_month: bool,
    #[serde(default)]
    pub language: String,
    /// The tier bought, as for `Subscribe`.
    #[serde(default)]
    pub tier_id: Option<String>,
    /// The days the family may take its money back in, as the page showed them
    /// (`trial::days_for`).
    #[serde(default)]
    pub trial_days: Option<i32>,
}
/// One month of a plan paid at once through Checkout Pro: with Yape, a card or
/// cash, without a Mercado Pago account. Nothing renews it; the family is
/// reminded before it ends (`schedule`). Each approved payment adds a month
/// after the time already paid for, as a renewal's does.
pub async fn month(
    guardian: Guardian,
    State(state): State<AppState>,
    Input(body): Input<Month>,
) -> ApiResult<Json<Value>> {
    let (_, gateway) = configured(&state)?;
    if !body.accept_month {
        return Err(ApiError::bad_request("the month's price must be accepted"));
    }
    if plans::waiting(&state, guardian.family_id).await? {
        return Err(ApiError::Forbidden("beta_pending"));
    }
    if state.config.free_access {
        return Err(ApiError::Conflict("free access is currently enabled"));
    }
    let tier = tier_for(&state, &guardian, body.tier_id.as_deref()).await?;
    let _billing_lock = family_lock(&state, guardian.family_id).await?;
    if included_until(&state, guardian.family_id).await?.is_some() {
        return Err(ApiError::Conflict("included tutoring months are still active"));
    }
    let trial_days = trial::days_for(&state, &guardian, body.trial_days).await?;
    // Paying the month instead of leaving the card: a renewal left open with
    // free days would still take a card later, and the family would have both.
    trial::end_unfinished_of(&state, guardian.family_id, crate::when::now()).await?;
    // A renewal that may still charge would pay the same month twice.
    if renews(&state.db, guardian.family_id).await? {
        return Err(ApiError::Conflict("monthly renewal is authorized; cancel it to pay a month at a time"));
    }
    let adult =
        guardian::Entity::find_by_id(guardian.id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    let now = crate::when::now();
    // A month still to be paid, at this tier and price and with these days, is
    // the one asked for again: one checkout, and one preference, however often
    // the page asks.
    let open = checkout::Entity::find()
        .filter(checkout::Column::FamilyId.eq(guardian.family_id))
        .filter(checkout::Column::Kind.eq("month"))
        .filter(checkout::Column::Status.is_in(["creating", "pending"]))
        .filter(checkout::Column::TierId.eq(tier.id.clone()))
        .filter(checkout::Column::AmountCents.eq(i64::from(tier.price_cents)))
        .filter(checkout::Column::TrialDays.eq(trial_days))
        .order_by_desc(checkout::Column::CreatedAt)
        .one(&state.db)
        .await?;
    if let Some(row) = open {
        if row.provider_id.is_some() {
            return Ok(Json(public_checkout(&row)));
        }
        // A timeout may mean the provider made it: as for a device order, the
        // preference is found by its reference, never created a second time.
        let hosted = gateway
            .find_order(row.id)
            .await
            .map_err(provider)?
            .ok_or(ApiError::Unavailable("checkout is being confirmed; try again shortly"))?;
        let mut update = row.into_active_model();
        update.provider_id = Set(Some(hosted.id));
        update.checkout_url = Set(Some(hosted.url));
        update.status = Set("pending".into());
        update.updated_at = Set(crate::when::now());
        return Ok(Json(public_checkout(&update.update(&state.db).await?)));
    }
    let mut consent = json!({ "email": adult.email, "month_consent": true, "accepted_at": crate::when::json(now), "monthly_cents": tier.price_cents, "tier_id": tier.id });
    if trial_days.is_some() {
        consent["trial_days"] = json!(trial_days);
    }
    // The columns left out are nullable with no default: they start empty.
    let row = checkout::ActiveModel {
        id: Set(Uuid::new_v4()),
        family_id: Set(Some(guardian.family_id)),
        kind: Set("month".into()),
        included_months: Set(0),
        amount_cents: Set(i64::from(tier.price_cents)),
        quantity: Set(1),
        currency: Set(CURRENCY.into()),
        language: Set(language(&body.language).into()),
        buyer: Set(consent),
        status: Set("creating".into()),
        created_at: Set(now),
        updated_at: Set(now),
        tier_id: Set(Some(tier.id.clone())),
        tier_name: Set(Some(tier.name.clone())),
        minutes_per_month: Set(tier.minutes_per_month),
        sessions_per_week: Set(tier.sessions_per_week),
        trial_days: Set(trial_days),
        ..Default::default()
    }
    .insert(&state.db)
    .await?;
    // The payment's title is in Spanish, as all the provider is told.
    let name = plans::name_in(&tier.name, "es");
    let hosted =
        gateway.create_month(row.id, &adult.email, name, row.amount_cents).await.map_err(provider)?;
    let mut update = row.into_active_model();
    update.provider_id = Set(Some(hosted.id));
    update.checkout_url = Set(Some(hosted.url));
    update.status = Set("pending".into());
    update.updated_at = Set(crate::when::now());
    Ok(Json(public_checkout(&update.update(&state.db).await?)))
}

pub async fn cancel_family(state: &AppState, family_id: Uuid) -> ApiResult<()> {
    let rows = checkout::Entity::find()
        .filter(checkout::Column::FamilyId.eq(family_id))
        .filter(checkout::Column::Kind.eq("plan"))
        .filter(checkout::Column::CancelledAt.is_null())
        .all(&state.db)
        .await?;
    if rows.is_empty() {
        return Ok(());
    }
    let (_, gateway) = configured(state)?;
    for row in rows {
        let row = if row.provider_id.is_none() {
            let found =
                gateway.find_agreement(row.id).await.map_err(provider)?.ok_or(ApiError::Unavailable(
                    "the pending checkout must be reconciled before cancelling",
                ))?;
            trial::keep_agreement(state, row, found).await?
        } else {
            row
        };
        if row.cancelled_at.is_none() {
            end_renewal(state, row).await?;
        }
    }
    // Access rows are left alone: cancelling renewal keeps the month paid for.
    Ok(())
}
/// Cancels a renewal at the provider and keeps that it did.
async fn end_renewal(state: &AppState, row: checkout::Model) -> ApiResult<()> {
    let (_, gateway) = configured(state)?;
    let id = row.provider_id.as_deref().ok_or(ApiError::Unavailable("subscription has no provider id"))?;
    let cancelled = gateway.cancel(id).await.map_err(provider)?;
    if cancelled.status != "cancelled" {
        return Err(ApiError::Unavailable("cancellation was not confirmed"));
    }
    save_agreement(state, row, cancelled).await?;
    Ok(())
}
pub async fn cancel(guardian: Guardian, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let _billing_lock = family_lock(&state, guardian.family_id).await?;
    cancel_family(&state, guardian.family_id).await?;
    mine(guardian, State(state)).await
}
pub async fn refresh(guardian: Guardian, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let mut rows = Vec::new();
    // The newest of each, so months paid at once do not hide the renewal.
    for kind in ["plan", "month"] {
        rows.extend(
            checkout::Entity::find()
                .filter(checkout::Column::FamilyId.eq(guardian.family_id))
                .filter(checkout::Column::Kind.eq(kind))
                .order_by_desc(checkout::Column::CreatedAt)
                .limit(2)
                .all(&state.db)
                .await?,
        );
    }
    for row in rows {
        if row.checked_at.is_none_or(|t| t < crate::when::now() - Duration::seconds(30)) {
            state.db.execute_raw(Statement::from_sql_and_values(DbBackend::Postgres,
                "with marked as (update billing_checkouts set checked_at = now() where id = $1 and (checked_at is null or checked_at < now() - interval '30 seconds') returning id) insert into jobs (kind,payload) select 'reconcile_payment', jsonb_build_object('type','checkout','id',id::text) from marked", [row.id.into()])).await?;
        }
    }
    mine(guardian, State(state)).await
}

/// Signatures identify the resource. Its actual amount and state are read
/// from the provider; nothing in the webhook's untrusted body grants access.
pub fn valid_signature(secret: &str, signature: &str, request_id: &str, data_id: &str, now: i64) -> bool {
    if secret.is_empty() || request_id.is_empty() || request_id.len() > 200 || !valid_id(data_id) {
        return false;
    }
    let parts: HashMap<_, _> = signature.split(',').filter_map(|v| v.trim().split_once('=')).collect();
    let Some(ts) = parts.get("ts") else {
        return false;
    };
    let Some(v1) = parts.get("v1").and_then(|v| hex::decode(v).ok()) else {
        return false;
    };
    let Some(timestamp) = ts.parse::<i64>().ok().filter(|t| *t > 0) else {
        return false;
    };
    let seconds = if timestamp > 10_000_000_000 { timestamp / 1000 } else { timestamp };
    if now.abs_diff(seconds) > 300 {
        return false;
    }
    let manifest = format!("id:{};request-id:{request_id};ts:{ts};", data_id.to_ascii_lowercase());
    let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(secret.as_bytes()) else {
        return false;
    };
    mac.update(manifest.as_bytes());
    mac.verify_slice(&v1).is_ok()
}
#[derive(Deserialize)]
pub struct Webhook {
    #[serde(rename = "type")]
    pub kind: String,
    pub data: WebhookData,
}
#[derive(Deserialize)]
pub struct WebhookData {
    pub id: Value,
}
pub async fn webhook(
    State(state): State<AppState>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    Input(body): Input<Webhook>,
) -> ApiResult<StatusCode> {
    let (settings, _) = configured(&state)?;
    let id = query.get("data.id").ok_or(ApiError::Unauthorized)?;
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or_default();
    if !valid_signature(
        &settings.webhook_secret,
        header("x-signature"),
        header("x-request-id"),
        id,
        crate::when::now().unix_timestamp(),
    ) {
        return Err(ApiError::Unauthorized);
    }
    let body_id =
        body.data.id.as_str().map(str::to_string).or_else(|| body.data.id.as_u64().map(|v| v.to_string()));
    if body_id.as_deref() != Some(id) {
        return Err(ApiError::bad_request("resource identifiers do not match"));
    }
    if ["payment", "subscription_preapproval", "subscription_authorized_payment"]
        .contains(&body.kind.as_str())
    {
        crate::jobs::enqueue(&state.db, RECONCILE, &json!({ "type": body.kind, "id": id })).await?;
    }
    Ok(StatusCode::OK)
}

/// Keeps a payment and what it gives, or gives it back if it is owed: charged
/// after a renewal with free days was cancelled, or asked for in time.
pub async fn apply_payment(state: &AppState, row: &checkout::Model, value: Payment) -> ApiResult<()> {
    let id = value.id.to_string();
    let paid_at = value.date_approved.filter(|_| value.status == "approved");
    if record_payment(state, row, value).await? {
        tracing::warn!(checkout = %row.id, payment = %id, "a payment is owed back: asking for its refund");
        return trial::give_back(state, row, &id).await;
    }
    // The month may have been paid from a page opened before the renewal.
    if row.kind == "month"
        && let (Some(family_id), Some(paid_at)) = (row.family_id, paid_at)
    {
        trial::end_unfinished_of(state, family_id, paid_at).await?;
    }
    Ok(())
}
/// A valid receipt gives one calendar month. Replaying it gives no more time.
/// Says whether the payment is owed back: it is kept as the provider has it,
/// and gives nothing it had not given.
async fn record_payment(state: &AppState, row: &checkout::Model, value: Payment) -> ApiResult<bool> {
    let (settings, _) = configured(state)?;
    if value.collector_id != settings.collector_id
        || value.live_mode != settings.live_mode
        || cents(value.transaction_amount) != Some(row.amount_cents)
        || value.currency_id != row.currency
        || value.external_reference.as_deref().is_some_and(|r| r != reference(row.id))
    {
        return Err(ApiError::Unavailable("payment verification failed"));
    }
    let approved = value.status == "approved"
        && cents(value.transaction_amount_refunded).is_some_and(|n| n < row.amount_cents);
    let revoked = ["refunded", "charged_back", "cancelled"].contains(&value.status.as_str())
        || cents(value.transaction_amount_refunded) == Some(row.amount_cents);
    let now = crate::when::now();
    let approved_at = if approved {
        let start = value.date_approved.ok_or(ApiError::Unavailable("payment approval date missing"))?;
        if start > now + Duration::minutes(5) {
            return Err(ApiError::Unavailable("payment approval date is in the future"));
        }
        Some(start)
    } else {
        None
    };
    let txn = state.db.begin().await?;
    let held = checkout::Entity::find_by_id(row.id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .ok_or(ApiError::NotFound("checkout"))?;
    // The provider does not say in writing that a renewal cancelled during its
    // free days charges nothing. Aule says it to the family, so it makes it so.
    // A month's `cancelled_at` is when the family asked for its money
    // (`trial::refund`): all that was paid for it is owed, whenever it was.
    let owed = held.trial_days.is_some()
        && approved_at
            .zip(held.cancelled_at)
            .is_some_and(|(charged, cancelled)| held.kind == "month" || charged > cancelled);
    let old = payment::Entity::find_by_id(value.id.to_string()).one(&txn).await?;
    if old.as_ref().is_some_and(|p| p.checkout_id != row.id) {
        return Err(ApiError::Conflict("payment belongs to another checkout"));
    }
    // A provider's refund is terminal here, so an older in-flight approval
    // cannot resurrect the entitlement after a newer refund has been applied.
    if old.as_ref().is_some_and(|p| ["refunded", "charged_back", "cancelled"].contains(&p.status.as_str())) {
        return Ok(false);
    }
    if old.as_ref().is_some_and(|p| p.status == "approved") && !approved && !revoked {
        return Ok(false);
    }
    let access_id = old
        .as_ref()
        .and_then(|p| p.access_id)
        .or_else(|| (approved && !owed && gives_months(&row.kind)).then(Uuid::new_v4));
    if gives_months(&row.kind)
        && let (Some(id), Some(family_id), Some(approved_at)) = (access_id, row.family_id, approved_at)
        && subscription::Entity::find_by_id(id).one(&txn).await?.is_none()
    {
        // A month already paid is not paid twice: one that runs then, or
        // waits its turn (another tier's, cancelled to change tier, or this
        // checkout's own paid early), comes first, and this one begins
        // where the last of them ends. So do a renewal's free days.
        let start = subscription::Entity::find()
            .filter(subscription::Column::FamilyId.eq(family_id))
            .filter(subscription::Column::Plan.is_in(["paid", plans::CARD_TRIAL]))
            .filter(subscription::Column::EndsAt.gt(approved_at))
            .order_by_desc(subscription::Column::EndsAt)
            .one(&txn)
            .await?
            .map_or(approved_at, |paid| paid.ends_at);
        let end = crate::when::add_months(start, 1).ok_or(ApiError::Unavailable("invalid billing period"))?;
        subscription::Entity::insert(subscription::ActiveModel {
            id: Set(id),
            family_id: Set(family_id),
            plan: Set("paid".into()),
            starts_at: Set(start),
            ends_at: Set(end),
            payment_token: Set(None),
            // A month paid at once renews nothing.
            provider_subscription: Set(if row.kind == "plan" { row.provider_id.clone() } else { None }),
            cancelled_at: Set(None),
            granted_by: Set(None),
            note: Set(None),
            created_at: Set(now),
            // Every month of a checkout gives what it was bought with.
            ..plans::Terms::of_checkout(row).subscription()
        })
        .exec(&txn)
        .await?;
        // A family that paid is never left waiting for the beta.
        plans::accept_with_plan(&txn, family_id, None, now).await?;
    }
    if revoked && let Some(id) = access_id {
        subscription::Entity::delete_by_id(id).exec(&txn).await?;
    }
    let status = if revoked && value.status == "approved" { "refunded".to_string() } else { value.status };
    let changed = old.as_ref().is_none_or(|p| p.status != status);
    let model = payment::ActiveModel {
        id: Set(value.id.to_string()),
        checkout_id: Set(row.id),
        access_id: Set(access_id),
        status: Set(status.clone()),
        amount_cents: Set(row.amount_cents),
        currency: Set(row.currency.clone()),
        // Kept if the provider no longer says it: of a payment given back it is
        // what tells that the family had its free days (`plans::card_trial_left`).
        approved_at: Set(value.date_approved.or(old.as_ref().and_then(|p| p.approved_at))),
        updated_at: Set(now),
        notified_status: Set(old.as_ref().and_then(|p| p.notified_status.clone())),
        merchant_notified_status: Set(old.as_ref().and_then(|p| p.merchant_notified_status.clone())),
    };
    if old.is_some() {
        model.update(&txn).await?;
    } else {
        model.insert(&txn).await?;
    }
    if row.kind != "plan" {
        // One successful payment wins over a later rejected retry.
        let has_approved = payment::Entity::find()
            .filter(payment::Column::CheckoutId.eq(row.id))
            .filter(payment::Column::Status.eq("approved"))
            .one(&txn)
            .await?
            .is_some();
        let mut update = row.clone().into_active_model();
        update.status = Set(if has_approved { "approved".into() } else { status.clone() });
        update.updated_at = Set(now);
        update.update(&txn).await?;
    }
    // Of one owed back the family is told once it is given.
    if changed && !owed && ["approved", "rejected", "refunded", "charged_back"].contains(&status.as_str()) {
        crate::jobs::enqueue(&txn, RECEIPT, &json!({ "payment_id": value.id.to_string() })).await?;
        if row.kind == "device" {
            crate::jobs::enqueue(&txn, ORDER_NOTICE, &json!({ "payment_id": value.id.to_string() })).await?;
        }
    }
    txn.commit().await?;
    Ok(owed)
}

/// What the provider says now of a renewal, kept; none if it does not have it.
async fn read_renewal(state: &AppState, row: checkout::Model) -> ApiResult<Option<checkout::Model>> {
    let (_, gateway) = configured(state)?;
    if let Some(id) = &row.provider_id {
        let value = gateway.agreement(id).await.map_err(provider)?;
        return save_agreement(state, row, value).await.map(Some);
    }
    match gateway.find_agreement(row.id).await.map_err(provider)? {
        Some(value) => trial::keep_agreement(state, row, value).await.map(Some),
        None => Ok(None),
    }
}
async fn apply_invoice(state: &AppState, row: &checkout::Model, invoice: Invoice) -> ApiResult<()> {
    let (_, gateway) = configured(state)?;
    if row.provider_id.as_ref() != Some(&invoice.preapproval_id) {
        return Err(ApiError::Unavailable("invoice verification failed"));
    }
    if let Some(payment) = invoice.payment {
        let value = gateway.payment(&payment.id.to_string()).await.map_err(provider)?;
        apply_payment(state, row, value).await?;
    }
    Ok(())
}
/// Goes through every payment of a checkout and then says the first error: one
/// that cannot be kept, such as a card's own check for another amount, must
/// not hide the charge that comes after it.
pub async fn reconcile_checkout(state: &AppState, id: Uuid) -> ApiResult<()> {
    let Some(mut row) = checkout::Entity::find_by_id(id).one(&state.db).await? else {
        return Ok(());
    };
    let (_, gateway) = configured(state)?;
    let mut done = Ok(());
    if row.kind == "plan" {
        let Some(read) = read_renewal(state, row).await? else { return Ok(()) };
        row = read;
        let id = row.provider_id.as_deref().ok_or(ApiError::Unavailable("subscription has no id"))?;
        for invoice in gateway.invoices(id).await.map_err(provider)? {
            done = done.and(apply_invoice(state, &row, invoice).await);
        }
    } else {
        for value in gateway.order_payments(row.id).await.map_err(provider)? {
            done = done.and(if value.external_reference.as_deref() == Some(reference(row.id).as_str()) {
                apply_payment(state, &row, value).await
            } else {
                Err(ApiError::Unavailable("order reference mismatch"))
            });
        }
    }
    let mut update = checkout::ActiveModel { id: Set(row.id), ..Default::default() };
    update.checked_at = Set(Some(crate::when::now()));
    update.update(&state.db).await?;
    done
}
pub async fn reconcile(state: &AppState, payload: &Value) -> ApiResult<()> {
    let (_, gateway) = configured(state)?;
    let kind = payload["type"].as_str().ok_or(ApiError::bad_request("missing event type"))?;
    let id = payload["id"].as_str().ok_or(ApiError::bad_request("missing event id"))?;
    match kind {
        "checkout" => {
            reconcile_checkout(state, id.parse().map_err(|_| ApiError::bad_request("invalid checkout id"))?)
                .await
        }
        "subscription_preapproval" => {
            let value = gateway.agreement(id).await.map_err(provider)?;
            let Some(key) = order_id(&value.external_reference) else {
                return Ok(());
            };
            let Some(row) = checkout::Entity::find_by_id(key).one(&state.db).await? else {
                return Ok(());
            };
            save_agreement(state, row, value).await?;
            reconcile_checkout(state, key).await
        }
        "subscription_authorized_payment" => {
            let invoice = gateway.invoice(id).await.map_err(provider)?;
            let row = checkout::Entity::find()
                .filter(checkout::Column::ProviderId.eq(&invoice.preapproval_id))
                .one(&state.db)
                .await?;
            match row {
                Some(row) => apply_invoice(state, &row, invoice).await,
                None => Ok(()),
            }
        }
        "payment" => {
            let value = gateway.payment(id).await.map_err(provider)?;
            let key = value.external_reference.as_deref().and_then(order_id);
            if let Some(key) = key
                && let Some(row) = checkout::Entity::find_by_id(key).one(&state.db).await?
            {
                apply_payment(state, &row, value).await?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

/// Rotating oldest-first checks recover lost webhooks without flooding the API.
pub async fn schedule(state: &AppState) -> ApiResult<()> {
    if configured(state).is_err() {
        return Ok(());
    }
    state.db.execute_raw(Statement::from_string(DbBackend::Postgres,
        "with due as (select id from billing_checkouts where (checked_at is null or checked_at < now() - interval '15 minutes') and (kind = 'plan' or created_at > now() - interval '90 days') and (cancelled_at is null or cancelled_at > now() - interval '90 days') order by checked_at nulls first, created_at limit 20 for update skip locked), marked as (update billing_checkouts set checked_at = now() from due where billing_checkouts.id = due.id returning billing_checkouts.id) insert into jobs (kind, payload) select 'reconcile_payment', jsonb_build_object('type', 'checkout', 'id', id::text) from marked".to_string())).await?;
    // A month paid at once is told before it ends: five days before (1), the
    // day before (2) and the day it ends (3). Each step is marked as it is
    // queued, so it is sent once. A family's last paid month is the one told
    // of: one paid after it, a longer plan or a renewal leaves nothing to tell.
    state.db.execute_raw(Statement::from_string(DbBackend::Postgres,
        "with latest as (select distinct on (s.family_id) s.id, s.family_id, s.ends_at, c.kind from subscriptions s join billing_payments p on p.access_id = s.id and p.status = 'approved' join billing_checkouts c on c.id = p.checkout_id where s.plan = 'paid' order by s.family_id, s.ends_at desc), due as (select id, case when ends_at <= now() then 3 when ends_at <= now() + interval '1 day' then 2 else 1 end as step from latest where kind = 'month' and ends_at > now() - interval '1 day' and ends_at <= now() + interval '5 days' and not exists (select 1 from billing_checkouts r where r.family_id = latest.family_id and r.kind = 'plan' and r.status = 'authorized' and r.cancelled_at is null) and not exists (select 1 from subscriptions g where g.family_id = latest.family_id and g.ends_at > latest.ends_at)), marked as (update subscriptions set reminded = due.step from due where subscriptions.id = due.id and coalesce(subscriptions.reminded, 0) < due.step returning subscriptions.id, due.step) insert into jobs (kind, payload) select 'paid_month_reminder', jsonb_build_object('subscription_id', id::text, 'step', step) from marked".to_string())).await?;
    // The first charge after free days is told two days before, once, while the
    // renewal still stands.
    state.db.execute_raw(Statement::from_string(DbBackend::Postgres,
        "with due as (select s.id from subscriptions s join billing_checkouts c on c.provider_id = s.provider_subscription and c.kind = 'plan' where s.plan = 'card_trial' and s.reminded is null and s.ends_at > now() and s.ends_at <= now() + interval '2 days' and c.status = 'authorized' and c.cancelled_at is null), marked as (update subscriptions set reminded = 1 from due where subscriptions.id = due.id and subscriptions.reminded is null returning subscriptions.id) insert into jobs (kind, payload) select 'card_trial_reminder', jsonb_build_object('subscription_id', id::text) from marked".to_string())).await?;
    Ok(())
}

/// The day it is then where the families live.
fn local_day(state: &AppState, at: OffsetDateTime) -> Date {
    let local =
        UtcOffset::from_whole_seconds(state.config.timezone_offset_minutes * 60).unwrap_or(UtcOffset::UTC);
    at.to_offset(local).date()
}

/// "14 de diciembre", "14 December".
fn day_words(language: &str, day: Date) -> String {
    const MESES: [&str; 12] = [
        "enero",
        "febrero",
        "marzo",
        "abril",
        "mayo",
        "junio",
        "julio",
        "agosto",
        "septiembre",
        "octubre",
        "noviembre",
        "diciembre",
    ];
    let month = usize::from(u8::from(day.month())) - 1;
    if language == "en" {
        format!("{} {}", day.day(), day.month())
    } else {
        format!("{} de {}", day.day(), MESES[month])
    }
}

/// The subject and body of a reminder of a month paid at once, by its step.
fn reminder_text(language: &str, step: i64, ends: Date, link: &str) -> (String, String) {
    let day = day_words(language, ends);
    match (language, step) {
        ("en", 3) => (
            "Aule · Your month of tutoring has ended".into(),
            format!(
                "Your month of Aule tutoring ended on {day}, and sessions are paused. To come back, pay for a month from your account, with Yape, a card or cash:\n\n{link}"
            ),
        ),
        ("en", _) => (
            format!("Aule · Your month of tutoring ends on {day}"),
            format!(
                "Your month of Aule tutoring ends on {day}.{} To carry on without a break, pay for the next month from your account, with Yape, a card or cash:\n\n{link}\n\nNothing is charged by itself: if you do not pay, sessions stop when the month ends.",
                if step == 2 { " This is the last reminder before it ends." } else { "" }
            ),
        ),
        (_, 3) => (
            "Aule · Tu mes de tutoría terminó".into(),
            format!(
                "Tu mes de tutoría de Aule terminó el {day} y las sesiones están detenidas. Para volver, paga un mes desde tu cuenta, con Yape, tarjeta o efectivo:\n\n{link}"
            ),
        ),
        _ => (
            format!("Aule · Tu mes de tutoría termina el {day}"),
            format!(
                "Tu mes de tutoría de Aule termina el {day}.{} Para seguir sin pausa, paga el siguiente mes desde tu cuenta, con Yape, tarjeta o efectivo:\n\n{link}\n\nNo se cobra nada por tu cuenta: si no pagas, las sesiones se detienen cuando termine el mes.",
                if step == 2 { " Es el último aviso antes de que termine." } else { "" }
            ),
        ),
    }
}

/// Tells the buyer of a month paid at once that it is about to end, or has
/// ended, with the way back to pay the next one. Queued once per step by
/// `schedule`; a month paid or a renewal authorized since leaves it unsent.
pub async fn send_reminder(state: &AppState, payload: &Value) -> ApiResult<()> {
    let (settings, _) = configured(state)?;
    let id: Uuid = payload["subscription_id"]
        .as_str()
        .and_then(|id| id.parse().ok())
        .ok_or(ApiError::bad_request("missing subscription id"))?;
    let step = payload["step"].as_i64().ok_or(ApiError::bad_request("missing reminder step"))?;
    let Some(month) = subscription::Entity::find_by_id(id).one(&state.db).await? else {
        return Ok(());
    };
    let later = subscription::Entity::find()
        .filter(subscription::Column::FamilyId.eq(month.family_id))
        .filter(subscription::Column::EndsAt.gt(month.ends_at))
        .one(&state.db)
        .await?;
    if later.is_some() || renews(&state.db, month.family_id).await? {
        return Ok(());
    }
    let Some(paid) = payment::Entity::find().filter(payment::Column::AccessId.eq(id)).one(&state.db).await?
    else {
        return Ok(());
    };
    let Some(order) = checkout::Entity::find_by_id(paid.checkout_id).one(&state.db).await? else {
        return Ok(());
    };
    // Erased with the family's account: there is nobody to write to.
    let Some(email) = order.buyer["email"].as_str() else {
        return Ok(());
    };
    let mailer = state.mailer.as_ref().ok_or(ApiError::Unavailable("reminder email is unavailable"))?;
    let (subject, body) = reminder_text(
        &order.language,
        step,
        local_day(state, month.ends_at),
        &format!("{}/", settings.public_url),
    );
    mailer.send(email, &subject, &body).await.map_err(|_| ApiError::Unavailable("reminder email failed"))
}

pub async fn send_receipt(state: &AppState, id: &str) -> ApiResult<()> {
    let txn = state.db.begin().await?;
    let Some(row) = payment::Entity::find_by_id(id.to_string()).lock_exclusive().one(&txn).await? else {
        return Ok(());
    };
    if row.notified_status.as_deref() == Some(&row.status) {
        return Ok(());
    }
    let Some(order) = checkout::Entity::find_by_id(row.checkout_id).one(&state.db).await? else {
        return Ok(());
    };
    let Some(email) = order.buyer["email"].as_str() else {
        return Ok(());
    };
    let Some(mailer) = &state.mailer else {
        return Err(ApiError::Unavailable("payment receipt email is unavailable"));
    };
    let en = order.language == "en";
    let state_text = match row.status.as_str() {
        "approved" => {
            if en {
                "Payment confirmed"
            } else {
                "Pago confirmado"
            }
        }
        "rejected" => {
            if en {
                "Payment declined"
            } else {
                "Pago rechazado"
            }
        }
        "refunded" => {
            if en {
                "Payment refunded"
            } else {
                "Pago reembolsado"
            }
        }
        _ => {
            if en {
                "Payment updated"
            } else {
                "Pago actualizado"
            }
        }
    };
    // A month paid at once has no renewal to cancel: it is told it ends.
    let account = match (order.kind == "month", en) {
        (false, true) => "You can review your payments and cancel monthly renewal in your Aule account.",
        (false, false) => {
            "Puedes revisar tus pagos y cancelar la renovación mensual desde tu cuenta de Aule."
        }
        (true, true) => {
            "This month does not renew by itself: we will write to you before it ends. You can review your payments in your Aule account."
        }
        (true, false) => {
            "Este mes no se renueva solo: te escribiremos antes de que termine. Puedes revisar tus pagos desde tu cuenta de Aule."
        }
    };
    let body = if en {
        format!(
            "{state_text}.\n\nAmount: S/ {:.2}.\nReference: {}.\n\n{account}",
            row.amount_cents as f64 / 100.0,
            order.id
        )
    } else {
        format!(
            "{state_text}.\n\nImporte: S/ {:.2}.\nReferencia: {}.\n\n{account}",
            row.amount_cents as f64 / 100.0,
            order.id
        )
    };
    let body = if order.kind == "device" && row.status == "approved" {
        format!(
            "{state_text}.\n\nS/ {:.2} · {}\n\n{}\n\n{}",
            row.amount_cents as f64 / 100.0,
            order.id,
            if en {
                "It is a pre-order of the first batch and there is no delivery date yet: we will write to you with the date as soon as the first batch passes its bench tests. Delivery included in Lima Metropolitana and Callao. You can cancel at any time before delivery and we refund everything you paid, through the same means of payment. Includes three months of tutoring per device. Sign in with this email to activate them; no automatic renewal is started."
            } else {
                "Es una preventa del primer lote y todavía no hay fecha de entrega: te escribiremos con la fecha en cuanto el primer lote supere sus pruebas en banco. Envío incluido a Lima Metropolitana y Callao. Puedes cancelar en cualquier momento antes de la entrega y te devolvemos todo lo que pagaste, por el mismo medio de pago. Incluye tres meses de tutoría por dispositivo. Entra con este correo para activarlos; no se inicia una renovación automática."
            },
            state.config.payments.as_ref().map(|p| p.public_url.as_str()).unwrap_or_default()
        )
    } else {
        let link = state.config.payments.as_ref().map(|p| trial::account_link(&p.public_url));
        trial::receipt_text(&order, &row.status, &link.unwrap_or_default()).unwrap_or(body)
    };
    mailer
        .send(email, &format!("Aule · {state_text}"), &body)
        .await
        .map_err(|_| ApiError::Unavailable("payment receipt email failed"))?;
    let status = row.status.clone();
    let mut update = row.into_active_model();
    update.notified_status = Set(Some(status));
    update.update(&txn).await?;
    txn.commit().await?;
    Ok(())
}

fn store_authorized(settings: &Payments, headers: &HeaderMap) -> ApiResult<()> {
    let token = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or_default();
    if !same_token(token, &settings.store_token) {
        return Err(ApiError::Unauthorized);
    }
    Ok(())
}
/// Whether a request is the store's: its own token, which the payments'
/// settings hold. For what the store sends that is not a payment.
pub(crate) fn from_the_store(state: &AppState, headers: &HeaderMap) -> ApiResult<()> {
    let settings =
        state.config.payments.as_ref().ok_or(ApiError::Unavailable("the store is not configured"))?;
    store_authorized(settings, headers)
}
/// What the store shows: the device's offer, and with it the plans a family
/// can buy (`plans::buyable_tiers`: active, with a price, in the team's
/// order; a tier the team only grants, at no cost, is not one), the trial as
/// the team set it (`family_limits`; null sessions are no cap on them, and
/// null card days no card asked for) and whether the beta is closed.
pub async fn catalog(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    let (settings, _) = configured(&state)?;
    store_authorized(settings, &headers)?;
    let on_sale: Vec<Value> = plans::buyable_tiers(&state.db)
        .await?
        .iter()
        .map(|tier| {
            json!({
                "id": tier.id,
                "name": tier.name,
                "price_cents": tier.price_cents,
                "currency": tier.currency,
                "sessions_per_week": tier.sessions_per_week,
                "minutes_per_month": tier.minutes_per_month,
            })
        })
        .collect();
    let limits = crate::family_limits::read(&state.db).await?;
    Ok(Json(json!({
        "available": settings.device_price_cents.is_some(),
        "price_cents": settings.device_price_cents,
        "shipping_cents": settings.shipping_cents,
        "currency": CURRENCY,
        "delivery": settings.delivery,
        "included_months": 3,
        "coverage": ["Lima Metropolitana", "Callao"],
        "plans": on_sale,
        "trial": {
            "sessions": limits.trial_sessions,
            "days": limits.trial_days,
            "card_days": limits.card_trial().map(|card| card.days),
        },
        "closed_beta": state.config.closed_beta,
    })))
}
#[derive(Deserialize)]
pub struct DeviceOrder {
    pub id: Uuid,
    pub quantity: i32,
    pub quoted_total_cents: i64,
    pub accept_terms: bool,
    /// Which Terms were accepted: their date, as the store publishes it. An
    /// older store sends none.
    #[serde(default)]
    pub terms_version: Option<String>,
    pub buyer: Value,
    #[serde(default)]
    pub language: String,
}
/// The Terms' version as it is kept: a date, like `2026-11-30`.
fn terms_version(value: Option<&str>) -> ApiResult<Option<time::Date>> {
    let Some(value) = value else { return Ok(None) };
    let shaped = value.len() == 10
        && value
            .bytes()
            .enumerate()
            .all(|(at, byte)| if [4, 7].contains(&at) { byte == b'-' } else { byte.is_ascii_digit() });
    if shaped && let Some(date) = aule_core::fecha::leer(value) {
        return Ok(Some(date));
    }
    Err(ApiError::bad_request("terms_version must be a date, like 2026-11-30"))
}
fn buyer_email(buyer: &Value) -> ApiResult<String> {
    for (key, min, max) in [
        ("nombres", 2, 120),
        ("apellidos", 2, 120),
        ("email", 5, 254),
        ("telefono", 6, 30),
        ("direccion", 4, 300),
        ("distrito", 2, 100),
        ("provincia", 2, 100),
        ("departamento", 2, 100),
        ("documento", 1, 12),
        ("comprobante", 6, 7),
    ] {
        let value = buyer[key].as_str().unwrap_or_default();
        if value.trim().len() < min || value.len() > max {
            return Err(ApiError::bad_request("invalid order details"));
        }
    }
    for key in ["razonSocial", "referencia"] {
        if buyer[key].as_str().is_some_and(|v| v.len() > 500) {
            return Err(ApiError::bad_request("order details too long"));
        }
    }
    let email = crate::signin::normalized_email(buyer["email"].as_str().unwrap_or_default())?;
    if buyer["comprobante"] == "factura" && buyer["razonSocial"].as_str().unwrap_or_default().trim().len() < 2
    {
        return Err(ApiError::bad_request("company name is required"));
    }
    let place = |name: &str| buyer[name].as_str().unwrap_or_default().trim().to_lowercase();
    if !matches!(
        (place("departamento").as_str(), place("provincia").as_str()),
        ("lima", "lima") | ("callao", "callao")
    ) {
        return Err(ApiError::bad_request("delivery is available only in Lima Metropolitana and Callao"));
    }
    if !valid_document(buyer) {
        return Err(ApiError::bad_request("invalid document"));
    }
    Ok(email)
}
pub async fn device_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Input(body): Input<DeviceOrder>,
) -> ApiResult<Json<Value>> {
    let (settings, gateway) = configured(&state)?;
    store_authorized(settings, &headers)?;
    let unit = settings.device_price_cents.ok_or(ApiError::Unavailable("device sales are not open"))?;
    if !(1..=10).contains(&body.quantity) {
        return Err(ApiError::bad_request("quantity must be between 1 and 10"));
    }
    let total = unit * i64::from(body.quantity) + settings.shipping_cents;
    if !body.accept_terms {
        return Err(ApiError::bad_request("purchase terms must be accepted"));
    }
    if body.quoted_total_cents != total {
        return Err(ApiError::Conflict("the price changed; reload checkout before paying"));
    }
    let terms = terms_version(body.terms_version.as_deref())?;
    let email = buyer_email(&body.buyer)?;
    let mut buyer = json!({});
    for key in BUYER_FIELDS {
        if let Some(value) = body.buyer[key].as_str() {
            buyer[key] = json!(value.trim());
        }
    }
    buyer["email"] = json!(email);
    buyer["offer"] = json!({"unit_cents":unit,"shipping_cents":settings.shipping_cents,"included_months_per_device":3,"delivery":settings.delivery,"coverage":["Lima Metropolitana","Callao"],"terms_accepted":true});
    // The Terms promise the buyer a record of the version they accepted. Left
    // out when the store sends none, so an order from before reads as it did.
    if let Some(terms) = terms {
        buyer["offer"]["terms_version"] = json!(aule_core::fecha::texto(terms));
    }
    let _order_lock = family_lock(&state, body.id).await?;
    if let Some(row) = checkout::Entity::find_by_id(body.id).one(&state.db).await? {
        if row.buyer != buyer || row.quantity != body.quantity || row.kind != "device" {
            return Err(ApiError::Conflict("checkout key already used"));
        }
        if row.provider_id.is_some() {
            return Ok(Json(public_checkout(&row)));
        }
        let hosted = gateway
            .find_order(row.id)
            .await
            .map_err(provider)?
            .ok_or(ApiError::Unavailable("checkout is being confirmed; try again shortly"))?;
        let mut update = row.into_active_model();
        update.provider_id = Set(Some(hosted.id));
        update.checkout_url = Set(Some(hosted.url));
        update.status = Set("pending".into());
        return Ok(Json(public_checkout(&update.update(&state.db).await?)));
    }
    let now = crate::when::now();
    // The columns left out are nullable with no default: they start empty.
    let mut row = checkout::ActiveModel {
        id: Set(body.id),
        kind: Set("device".into()),
        included_months: Set(3 * body.quantity),
        amount_cents: Set(unit * i64::from(body.quantity) + settings.shipping_cents),
        quantity: Set(body.quantity),
        currency: Set(CURRENCY.into()),
        language: Set(language(&body.language).into()),
        buyer: Set(buyer),
        status: Set("creating".into()),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    }
    .insert(&state.db)
    .await?;
    let hosted = gateway
        .create_order(row.id, &email, row.quantity, unit, settings.shipping_cents)
        .await
        .map_err(provider)?;
    let mut update = row.into_active_model();
    update.provider_id = Set(Some(hosted.id));
    update.checkout_url = Set(Some(hosted.url));
    update.status = Set("pending".into());
    row = update.update(&state.db).await?;
    Ok(Json(public_checkout(&row)))
}
#[derive(Deserialize)]
pub struct OrderQuery {
    pub id: Uuid,
}
pub async fn order_status(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<OrderQuery>,
) -> ApiResult<Json<Value>> {
    let (settings, _) = configured(&state)?;
    store_authorized(settings, &headers)?;
    let row = checkout::Entity::find_by_id(query.id)
        .filter(checkout::Column::Kind.eq("device"))
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("order"))?;
    Ok(Json(
        json!({ "id": row.id, "status": row.status, "amount_cents": row.amount_cents, "currency": row.currency, "quantity": row.quantity, "delivery": row.buyer["offer"]["delivery"], "included_months": row.included_months, "coverage": row.buyer["offer"]["coverage"] }),
    ))
}
pub async fn orders(_: Staff, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let rows = checkout::Entity::find()
        .filter(checkout::Column::Kind.eq("device"))
        .order_by_desc(checkout::Column::CreatedAt)
        .limit(100)
        .all(&state.db)
        .await?;
    Ok(Json(
        json!({ "orders": rows.iter().map(|row| json!({ "id": row.id, "created_at": crate::when::json(row.created_at), "status": row.status, "quantity": row.quantity, "amount_cents": row.amount_cents, "currency": row.currency, "buyer": row.buyer })).collect::<Vec<_>>() }),
    ))
}

/// Serializes purchase, cancellation and erasure for an account across processes.
/// The separate transaction keeps the lock while durable checkout writes commit.
pub async fn family_lock(state: &AppState, id: Uuid) -> ApiResult<sea_orm::DatabaseTransaction> {
    let txn = state.db.begin().await?;
    txn.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "select pg_advisory_xact_lock(hashtextextended($1, 91826))",
        [id.to_string().into()],
    ))
    .await?;
    Ok(txn)
}

#[derive(Deserialize)]
pub struct Redeem {
    pub order_id: Uuid,
    pub cancel_renewal: bool,
}
/// The verified buyer activates the included months. Never enrolls them in renewal.
pub async fn redeem(
    guardian: Guardian,
    State(state): State<AppState>,
    Input(body): Input<Redeem>,
) -> ApiResult<Json<Value>> {
    if state.config.free_access {
        return Err(ApiError::Conflict("included months stay reserved while free access is enabled"));
    }
    if !body.cancel_renewal {
        return Err(ApiError::bad_request("confirm that existing monthly renewal will stop"));
    }
    let _billing_lock = family_lock(&state, guardian.family_id).await?;
    let adult =
        guardian::Entity::find_by_id(guardian.id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    let row = checkout::Entity::find_by_id(body.order_id)
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("order"))?;
    if row.kind != "device"
        || row.buyer["email"].as_str().is_none_or(|v| !v.eq_ignore_ascii_case(&adult.email))
        || row.family_id.is_some_and(|id| id != guardian.family_id)
    {
        return Err(ApiError::NotFound("order"));
    }
    if row.activated_at.is_some() {
        return mine(guardian, State(state.clone())).await;
    }
    if row.status != "approved" {
        return Err(ApiError::Conflict("the device payment must be confirmed first"));
    }
    cancel_family(&state, guardian.family_id).await?;
    let txn = state.db.begin().await?;
    let row = checkout::Entity::find_by_id(body.order_id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .ok_or(ApiError::NotFound("order"))?;
    if row.activated_at.is_none() {
        let receipt = payment::Entity::find()
            .filter(payment::Column::CheckoutId.eq(row.id))
            .filter(payment::Column::Status.eq("approved"))
            .order_by_asc(payment::Column::ApprovedAt)
            .one(&txn)
            .await?
            .ok_or(ApiError::Conflict("the device payment must be confirmed first"))?;
        let now = crate::when::now();
        // Keep any time already paid for. Included months begin after it.
        let existing = subscription::Entity::find()
            .filter(subscription::Column::FamilyId.eq(guardian.family_id))
            .filter(subscription::Column::EndsAt.gt(now))
            .order_by_desc(subscription::Column::EndsAt)
            .one(&txn)
            .await?;
        let start = existing.map_or(now, |s| s.ends_at);
        let end = crate::when::add_months(start, row.included_months as u32)
            .ok_or(ApiError::bad_request("invalid included period"))?;
        let id = Uuid::new_v4();
        // The months of a device are the monthly plan, as it is now.
        let terms = match plan_tier::Entity::find_by_id(plans::DEFAULT_TIER).one(&txn).await? {
            Some(tier) => plans::Terms::of_tier(&tier),
            None => plans::Terms::before_tiers(),
        };
        subscription::Entity::insert(subscription::ActiveModel {
            id: Set(id),
            family_id: Set(guardian.family_id),
            plan: Set("paid".into()),
            starts_at: Set(start),
            ends_at: Set(end),
            payment_token: Set(None),
            provider_subscription: Set(None),
            cancelled_at: Set(None),
            granted_by: Set(None),
            note: Set(Some("Months included with device purchase".into())),
            created_at: Set(now),
            ..terms.subscription()
        })
        .exec(&txn)
        .await?;
        let mut paid = receipt.into_active_model();
        paid.access_id = Set(Some(id));
        paid.update(&txn).await?;
        let mut order = row.into_active_model();
        order.family_id = Set(Some(guardian.family_id));
        order.activated_at = Set(Some(now));
        order.update(&txn).await?;
        // Months the family bought are months it can use: a closed beta lets it in.
        plans::accept_with_plan(&txn, guardian.family_id, None, now).await?;
    }
    txn.commit().await?;
    mine(guardian, State(state.clone())).await
}

/// Whether a monthly renewal the family authorized may still charge it.
pub(crate) async fn renews(db: &impl ConnectionTrait, family_id: Uuid) -> ApiResult<bool> {
    Ok(checkout::Entity::find()
        .filter(checkout::Column::FamilyId.eq(family_id))
        .filter(checkout::Column::Kind.eq("plan"))
        .filter(checkout::Column::Status.eq("authorized"))
        .filter(checkout::Column::CancelledAt.is_null())
        .one(db)
        .await?
        .is_some())
}
/// The end of the last month the family paid for, while one runs or waits its turn.
async fn paid_until(state: &AppState, family_id: Uuid) -> ApiResult<Option<OffsetDateTime>> {
    Ok(subscription::Entity::find()
        .filter(subscription::Column::FamilyId.eq(family_id))
        .filter(subscription::Column::Plan.eq("paid"))
        .filter(subscription::Column::EndsAt.gt(crate::when::now()))
        .order_by_desc(subscription::Column::EndsAt)
        .one(&state.db)
        .await?
        .map(|paid| paid.ends_at))
}

async fn included_until(state: &AppState, family_id: Uuid) -> ApiResult<Option<OffsetDateTime>> {
    let row = state.db.query_one_raw(Statement::from_sql_and_values(DbBackend::Postgres,
        "select max(s.ends_at) as until from subscriptions s join billing_payments p on p.access_id = s.id join billing_checkouts c on c.id = p.checkout_id where s.family_id = $1 and c.kind = 'device' and p.status = 'approved' and s.ends_at > now()", [family_id.into()])).await?;
    Ok(row.map(|row| row.try_get("", "until")).transpose()?.flatten())
}

pub async fn send_order_notice(state: &AppState, id: &str) -> ApiResult<()> {
    let (settings, _) = configured(state)?;
    let mailer = state.mailer.as_ref().ok_or(ApiError::Unavailable("order email is unavailable"))?;
    let txn = state.db.begin().await?;
    let Some(paid) = payment::Entity::find_by_id(id.to_string()).lock_exclusive().one(&txn).await? else {
        return Ok(());
    };
    if paid.merchant_notified_status.as_deref() == Some(&paid.status) {
        return Ok(());
    }
    let order =
        checkout::Entity::find_by_id(paid.checkout_id).one(&txn).await?.ok_or(ApiError::NotFound("order"))?;
    let mut body = format!(
        "Order: {}\nPayment: {}\nStatus: {}\nUnits: {}\nTotal: S/ {:.2}\nDelivery: {}\n",
        order.id,
        paid.id,
        paid.status,
        order.quantity,
        order.amount_cents as f64 / 100.0,
        order.buyer["offer"]["delivery"].as_str().unwrap_or_default()
    );
    for key in BUYER_FIELDS {
        if let Some(value) = order.buyer[key].as_str() {
            body.push_str(&format!("{key}: {value}\n"));
        }
    }
    // What the receipt's form asks for, named as SUNAT names it.
    if let Some(document) = document(&order.buyer) {
        body.push_str(&format!(
            "Receipt document: {} (SUNAT catalogue 06, code {}) {}\n",
            document.name,
            document.sunat,
            order.buyer["documento"].as_str().unwrap_or_default()
        ));
    }
    body.push_str("\nConfirm approval in the team panel before dispatch. Issue the requested tax receipt through the company's invoicing process.\n");
    mailer
        .send(&settings.orders_email, &format!("Aule · order {} · {}", order.id, paid.status), &body)
        .await
        .map_err(|_| ApiError::Unavailable("order email failed"))?;
    let status = paid.status.clone();
    let mut updated = paid.into_active_model();
    updated.merchant_notified_status = Set(Some(status));
    updated.update(&txn).await?;
    txn.commit().await?;
    Ok(())
}
