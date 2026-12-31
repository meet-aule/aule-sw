//! Hosted Mercado Pago checkout. The server never receives a card or its token.
use async_trait::async_trait;
use reqwest::{Client, Method};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::config::Payments;
use crate::plans::CURRENCY;

#[derive(Debug, thiserror::Error)]
pub enum GatewayError {
    #[error("payment provider unavailable")]
    Unavailable,
    #[error("payment provider rejected the request ({0})")]
    Rejected(u16),
    /// Which check its answer failed: names of ours and of its fields, never
    /// what came in them.
    #[error("payment provider returned an invalid response ({0})")]
    Invalid(String),
}
pub type Result<T> = std::result::Result<T, GatewayError>;

fn invalid(check: impl Into<String>) -> GatewayError {
    GatewayError::Invalid(check.into())
}

/// Reads `value`, which `path` answered. The error names the field that does
/// not fit; serde's own message would quote what came in it.
fn read<T: serde::de::DeserializeOwned>(path: &str, value: Value) -> Result<T> {
    serde_path_to_error::deserialize(value).map_err(|error| {
        let at = match error.path().to_string() {
            root if root == "." => path.to_string(),
            field => format!("{path}: {field}"),
        };
        let message = error.inner().to_string();
        invalid(match message.strip_prefix("missing field ") {
            Some(missing) => format!("{at} without {missing}"),
            None => at,
        })
    })
}

// Mercado Pago returns money as a JSON number or a decimal string, depending
// on the endpoint. Both are still checked as exact cents before granting access.
fn money<'de, D: serde::Deserializer<'de>>(deserializer: D) -> std::result::Result<f64, D::Error> {
    let value = Value::deserialize(deserializer)?;
    value
        .as_f64()
        .or_else(|| value.as_str().and_then(|v| v.parse().ok()))
        .filter(|n| cents(*n).is_some())
        .ok_or_else(|| serde::de::Error::custom("invalid money amount"))
}

fn status<'de, D: serde::Deserializer<'de>>(deserializer: D) -> std::result::Result<String, D::Error> {
    let value = String::deserialize(deserializer)?;
    Ok(if value == "canceled" { "cancelled".into() } else { value })
}

// Only a plan with free days needs these two. One that does not parse is read as
// not there, so it never keeps the agreements without them from being read.
fn free_trial<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> std::result::Result<Option<FreeTrial>, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(deserializer)?).ok())
}
fn instant<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> std::result::Result<Option<OffsetDateTime>, D::Error> {
    Ok(Value::deserialize(deserializer)?.as_str().and_then(crate::when::parse))
}

/// The free time before an agreement's first charge.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct FreeTrial {
    pub frequency: i32,
    pub frequency_type: String,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Recurring {
    pub frequency: u32,
    pub frequency_type: String,
    #[serde(deserialize_with = "money")]
    pub transaction_amount: f64,
    pub currency_id: String,
    #[serde(default, deserialize_with = "free_trial")]
    pub free_trial: Option<FreeTrial>,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Agreement {
    pub id: String,
    pub external_reference: String,
    pub collector_id: u64,
    #[serde(deserialize_with = "status")]
    pub status: String,
    pub auto_recurring: Recurring,
    pub init_point: Option<String>,
    /// When it charges next, as the provider plans it.
    #[serde(default, deserialize_with = "instant")]
    pub next_payment_date: Option<OffsetDateTime>,
}
#[derive(Clone, Debug, Deserialize)]
pub struct Payment {
    pub id: u64,
    pub collector_id: u64,
    pub live_mode: bool,
    #[serde(deserialize_with = "status")]
    pub status: String,
    pub external_reference: Option<String>,
    #[serde(deserialize_with = "money")]
    pub transaction_amount: f64,
    #[serde(default, deserialize_with = "money")]
    pub transaction_amount_refunded: f64,
    pub currency_id: String,
    #[serde(default, with = "crate::when::rfc3339::option")]
    pub date_approved: Option<OffsetDateTime>,
}
#[derive(Clone, Debug, Deserialize)]
pub struct InvoicePayment {
    pub id: u64,
}
// An invoice not charged yet has no payment, or one with no id.
fn charged<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> std::result::Result<Option<InvoicePayment>, D::Error> {
    let value = Value::deserialize(deserializer)?;
    if value["id"].is_null() {
        return Ok(None);
    }
    serde_json::from_value(value).map(Some).map_err(serde::de::Error::custom)
}
#[derive(Clone, Debug, Deserialize)]
pub struct Invoice {
    pub preapproval_id: String,
    #[serde(default, deserialize_with = "charged")]
    pub payment: Option<InvoicePayment>,
}
#[derive(Clone, Debug)]
pub struct Hosted {
    pub id: String,
    pub url: String,
}

pub fn reference(id: Uuid) -> String {
    format!("aule:{id}")
}
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}
fn checked(path: &str, id: &str) -> Result<()> {
    if valid_id(id) { Ok(()) } else { Err(invalid(format!("{path}: id"))) }
}
pub fn cents(amount: f64) -> Option<i64> {
    let scaled = amount * 100.0;
    (scaled.is_finite()
        && (0.0..=1_000_000_000.0).contains(&scaled)
        && (scaled - scaled.round()).abs() < 0.00001)
        .then_some(scaled.round() as i64)
}
/// The idempotency key of giving a payment back: always the same for a payment,
/// so a try after a lost answer is the same refund and never a second one.
/// Shaped as the UUID v4 the provider asks for.
fn refund_key(payment: &str) -> Uuid {
    let mut key = [0; 16];
    key.copy_from_slice(&Sha256::digest(format!("aule:refund:{payment}"))[..16]);
    uuid::Builder::from_random_bytes(key).into_uuid()
}
/// Rows asked for per page of a search. The invoices of a subscription
/// answer 400 "Invalid value for limit" above 15 (tried against the live API
/// on 2026-12-07, when 100 left a subscription unreconciled); payments and
/// subscriptions take 100.
fn page_size(path: &str) -> usize {
    if path.starts_with("/authorized_payments/") { 12 } else { 100 }
}
pub fn safe_checkout(url: &str) -> bool {
    reqwest::Url::parse(url).ok().is_some_and(|u| {
        u.scheme() == "https"
            && u.username().is_empty()
            && u.password().is_none()
            && u.port().is_none()
            && matches!(u.host_str(), Some("www.mercadopago.com.pe" | "sandbox.mercadopago.com.pe"))
    })
}

#[async_trait]
pub trait Gateway: Send + Sync {
    /// A monthly agreement for `amount_cents`, the price the checkout recorded,
    /// whose first charge comes after `trial_days` free days, if any.
    async fn create_agreement(
        &self,
        id: Uuid,
        email: &str,
        amount_cents: i64,
        trial_days: Option<i32>,
    ) -> Result<Agreement>;
    /// The agreement made for a checkout, if the provider has it.
    async fn find_agreement(&self, id: Uuid) -> Result<Option<Agreement>>;
    async fn agreement(&self, id: &str) -> Result<Agreement>;
    async fn cancel(&self, id: &str) -> Result<Agreement>;
    async fn payment(&self, id: &str) -> Result<Payment>;
    /// Asks for all of a payment to be given back. The provider may take its
    /// time: only the payment, read again, says it was.
    async fn refund(&self, id: &str) -> Result<()>;
    async fn invoice(&self, id: &str) -> Result<Invoice>;
    async fn invoices(&self, id: &str) -> Result<Vec<Invoice>>;
    async fn create_order(
        &self,
        id: Uuid,
        email: &str,
        quantity: i32,
        unit_cents: i64,
        shipping_cents: i64,
    ) -> Result<Hosted>;
    /// One month of `tier` paid at once, for `amount_cents`: Checkout Pro, where
    /// the family may pay as a guest with Yape, a card or cash.
    async fn create_month(&self, id: Uuid, email: &str, tier: &str, amount_cents: i64) -> Result<Hosted>;
    async fn find_order(&self, id: Uuid) -> Result<Option<Hosted>>;
    async fn order_payments(&self, id: Uuid) -> Result<Vec<Payment>>;
}

pub struct MercadoPago {
    api: String,
    client: Client,
    settings: Payments,
}
impl MercadoPago {
    pub fn new(settings: Payments) -> Self {
        Self { api: "https://api.mercadopago.com".into(), client: Client::new(), settings }
    }
    async fn request(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
        key: Option<Uuid>,
        query: &[(&str, String)],
    ) -> Result<Value> {
        let mut url = reqwest::Url::parse(&format!("{}{path}", self.api)).map_err(|_| invalid("the path"))?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        let mut request = self
            .client
            .request(method, url)
            .bearer_auth(&self.settings.access_token)
            .timeout(std::time::Duration::from_secs(8));
        if let Some(body) = body {
            request = request.json(&body);
        }
        if let Some(key) = key {
            request = request.header("X-Idempotency-Key", key.to_string());
        }
        let response = request.send().await.map_err(|_| GatewayError::Unavailable)?;
        if !response.status().is_success() {
            return Err(GatewayError::Rejected(response.status().as_u16()));
        }
        response
            .json()
            .await
            .map_err(|error| if error.is_decode() { invalid("not JSON") } else { GatewayError::Unavailable })
    }
    /// A Checkout Pro preference for `items`, returning to `back` whatever the outcome.
    async fn preference(&self, id: Uuid, email: &str, items: Vec<Value>, back: &str) -> Result<Hosted> {
        let body = json!({ "items": items, "payer": { "email": email }, "external_reference": reference(id), "back_urls": { "success": back, "pending": back, "failure": back }, "auto_return": "approved", "notification_url": format!("{}/api/payments/webhook", self.settings.public_url), "statement_descriptor": "AULE" });
        let value = self.request(Method::POST, "/checkout/preferences", Some(body), Some(id), &[]).await?;
        let key = if self.settings.live_mode { "init_point" } else { "sandbox_init_point" };
        let field = |name: &str| invalid(format!("/checkout/preferences: {name}"));
        let id = value["id"].as_str().filter(|id| valid_id(id)).ok_or_else(|| field("id"))?.to_string();
        let url = value[key].as_str().filter(|url| safe_checkout(url)).ok_or_else(|| field(key))?.to_string();
        Ok(Hosted { id, url })
    }
    async fn resource<T: serde::de::DeserializeOwned>(&self, base: &str, id: &str) -> Result<T> {
        checked(base, id)?;
        read(base, self.request(Method::GET, &format!("{base}/{id}"), None, None, &[]).await?)
    }
    async fn search<T: serde::de::DeserializeOwned>(
        &self,
        path: &str,
        filter: (&str, String),
    ) -> Result<Vec<T>> {
        let mut result = Vec::new();
        let size = page_size(path);
        // A bounded page loop avoids a provider error tying up the worker forever.
        for _ in 0..100 {
            let value = self
                .request(
                    Method::GET,
                    path,
                    None,
                    None,
                    &[
                        (filter.0, filter.1.clone()),
                        ("limit", size.to_string()),
                        ("offset", result.len().to_string()),
                    ],
                )
                .await?;
            let rows =
                value.get("results").cloned().ok_or_else(|| invalid(format!("{path} without results")))?;
            let rows: Vec<T> = read(path, rows)?;
            let length = rows.len();
            result.extend(rows);
            // A page can come shorter than asked for with more behind it.
            let total = value["paging"]["total"].as_u64().unwrap_or_default();
            if length == 0 || (length < size && result.len() as u64 >= total) {
                return Ok(result);
            }
        }
        Err(invalid(format!("{path}: more than 100 pages")))
    }
}

#[async_trait]
impl Gateway for MercadoPago {
    async fn create_agreement(
        &self,
        id: Uuid,
        email: &str,
        amount_cents: i64,
        trial_days: Option<i32>,
    ) -> Result<Agreement> {
        let mut body = json!({ "reason": "Aule — tutoría mensual", "external_reference": reference(id), "payer_email": email,
            "auto_recurring": { "frequency": 1, "frequency_type": "months", "transaction_amount": amount_cents as f64 / 100.0, "currency_id": CURRENCY },
            "back_url": format!("{}/?billing=return", self.settings.public_url), "status": "pending" });
        if let Some(days) = trial_days {
            body["auto_recurring"]["free_trial"] = json!({ "frequency": days, "frequency_type": "days" });
        }
        read("/preapproval", self.request(Method::POST, "/preapproval", Some(body), Some(id), &[]).await?)
    }
    async fn find_agreement(&self, id: Uuid) -> Result<Option<Agreement>> {
        // The provider ignores this filter (seen on the live API on 2026-12-30:
        // a made-up reference answered every agreement of the account). Ours is
        // the one that says so. A search may also leave fields out, so it is
        // read whole.
        let path = "/preapproval/search";
        let ours = reference(id);
        let mut rows: Vec<Value> = self.search(path, ("external_reference", ours.clone())).await?;
        rows.retain(|row| row["external_reference"] == ours.as_str());
        match rows.as_slice() {
            [] => Ok(None),
            [row] => {
                let id = row["id"].as_str().ok_or_else(|| invalid(format!("{path}: id")))?;
                self.agreement(id).await.map(Some)
            }
            _ => Err(invalid(format!("{path}: more than one with the reference"))),
        }
    }
    async fn agreement(&self, id: &str) -> Result<Agreement> {
        self.resource("/preapproval", id).await
    }
    async fn cancel(&self, id: &str) -> Result<Agreement> {
        checked("/preapproval", id)?;
        let path = format!("/preapproval/{id}");
        let value = self.request(Method::PUT, &path, Some(json!({"status":"canceled"})), None, &[]).await;
        let value = match value {
            Err(GatewayError::Rejected(400)) => {
                self.request(Method::PUT, &path, Some(json!({"status":"cancelled"})), None, &[]).await?
            }
            other => other?,
        };
        read("/preapproval", value)
    }
    async fn payment(&self, id: &str) -> Result<Payment> {
        let payment: Payment = self.resource("/v1/payments", id).await?;
        if payment.id.to_string() != id {
            return Err(invalid("/v1/payments: another id"));
        }
        Ok(payment)
    }
    async fn refund(&self, id: &str) -> Result<()> {
        checked("/v1/payments", id)?;
        // Without an amount it is all of it.
        let path = format!("/v1/payments/{id}/refunds");
        self.request(Method::POST, &path, Some(json!({})), Some(refund_key(id)), &[]).await?;
        Ok(())
    }
    async fn invoice(&self, id: &str) -> Result<Invoice> {
        self.resource("/authorized_payments", id).await
    }
    async fn invoices(&self, id: &str) -> Result<Vec<Invoice>> {
        checked("/preapproval", id)?;
        self.search("/authorized_payments/search", ("preapproval_id", id.to_string())).await
    }
    async fn create_order(
        &self,
        id: Uuid,
        email: &str,
        quantity: i32,
        unit_cents: i64,
        shipping_cents: i64,
    ) -> Result<Hosted> {
        let mut items = vec![
            json!({ "id": "aule-device", "title": "Dispositivo Aule", "quantity": quantity, "currency_id": CURRENCY, "unit_price": unit_cents as f64 / 100.0 }),
        ];
        if shipping_cents > 0 {
            items.push(json!({ "id": "delivery", "title": "Envío", "quantity": 1, "currency_id": CURRENCY, "unit_price": shipping_cents as f64 / 100.0 }));
        }
        let back = format!("{}/order/pending?order={id}", self.settings.store_url);
        self.preference(id, email, items, &back).await
    }
    async fn create_month(&self, id: Uuid, email: &str, tier: &str, amount_cents: i64) -> Result<Hosted> {
        let items = vec![
            json!({ "id": "aule-month", "title": format!("Aule — {tier} · 1 mes"), "quantity": 1, "currency_id": CURRENCY, "unit_price": amount_cents as f64 / 100.0 }),
        ];
        let back = format!("{}/?billing=return", self.settings.public_url);
        self.preference(id, email, items, &back).await
    }
    async fn find_order(&self, id: Uuid) -> Result<Option<Hosted>> {
        let field = |name: &str| invalid(format!("/checkout/preferences: {name}"));
        let value = self
            .request(
                Method::GET,
                "/checkout/preferences/search",
                None,
                None,
                &[("external_reference", reference(id)), ("limit", "2".into())],
            )
            .await?;
        let rows = value["elements"].as_array().ok_or_else(|| field("elements"))?;
        if rows.is_empty() {
            return Ok(None);
        }
        if rows.len() != 1 {
            return Err(field("more than one with the reference"));
        }
        let key = rows[0]["id"].as_str().ok_or_else(|| field("id"))?;
        let pref: Value = self.resource("/checkout/preferences", key).await?;
        if pref["external_reference"] != reference(id)
            || pref["collector_id"].as_u64() != Some(self.settings.collector_id)
        {
            return Err(field("external_reference or collector_id"));
        }
        let link = if self.settings.live_mode { "init_point" } else { "sandbox_init_point" };
        let url =
            pref[link].as_str().filter(|url| safe_checkout(url)).ok_or_else(|| field(link))?.to_string();
        Ok(Some(Hosted { id: key.into(), url }))
    }
    async fn order_payments(&self, id: Uuid) -> Result<Vec<Payment>> {
        self.search("/v1/payments/search", ("external_reference", reference(id))).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invoice_searches_ask_for_a_page_the_provider_accepts() {
        assert_eq!(page_size("/authorized_payments/search"), 12);
        assert_eq!(page_size("/v1/payments/search"), 100);
        assert_eq!(page_size("/preapproval/search"), 100);
    }

    #[test]
    fn a_payment_is_given_back_under_one_key_of_its_own() {
        assert_eq!(refund_key("100"), refund_key("100"));
        assert_ne!(refund_key("100"), refund_key("101"));
        assert_eq!(refund_key("100").get_version_num(), 4);
    }

    #[test]
    fn an_invoice_not_charged_yet_does_not_keep_the_others_from_being_read() {
        let read = |payment: Value| {
            serde_json::from_value::<Invoice>(json!({ "preapproval_id": "abc123", "payment": payment }))
                .map(|invoice| invoice.payment.map(|payment| payment.id))
                .ok()
        };
        for none in [Value::Null, json!({}), json!({ "id": null, "status": "pending" })] {
            assert_eq!(read(none), Some(None));
        }
        assert_eq!(read(json!({ "id": 100, "status": "approved" })), Some(Some(100)));
        assert_eq!(read(json!({ "id": "odd" })), None, "a payment that cannot be read is not passed over");
        let bare: Invoice = serde_json::from_value(json!({ "preapproval_id": "abc123" })).unwrap();
        assert!(bare.payment.is_none());
    }

    /// The provider at a local address: a search answers all of `rows`, two at
    /// a time, whatever it is asked for.
    async fn answering(rows: Vec<Value>) -> MercadoPago {
        use axum::extract::{Path, Query};
        let found = rows.clone();
        let search = move |Query(asked): Query<std::collections::HashMap<String, String>>| async move {
            let page: Vec<&Value> = rows.iter().skip(asked["offset"].parse().unwrap()).take(2).collect();
            axum::Json(json!({ "paging": { "total": rows.len() }, "results": page }))
        };
        let one = move |Path(id): Path<String>| async move {
            let mut row = found.into_iter().find(|row| row["id"] == id.as_str()).unwrap();
            row["collector_id"] = json!(7);
            axum::Json(row)
        };
        let routes = axum::Router::new()
            .route("/preapproval/search", axum::routing::get(search))
            .route("/preapproval/{id}", axum::routing::get(one));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, routes).await.unwrap() });
        let settings = Payments {
            access_token: "test-only-token".into(),
            webhook_secret: "test-only-signature".into(),
            collector_id: 7,
            live_mode: false,
            public_url: "https://page.example.org".into(),
            store_url: "https://store.example.org".into(),
            store_token: "test-store-token-at-least-32-characters".into(),
            device_price_cents: None,
            shipping_cents: 0,
            delivery: String::new(),
            orders_email: "orders@example.org".into(),
        };
        MercadoPago { api, ..MercadoPago::new(settings) }
    }

    #[tokio::test]
    async fn a_checkout_s_agreement_is_told_from_the_others_a_search_answers() {
        let row = |id: &str, reference: Value| {
            json!({ "id": id, "external_reference": reference, "status": "pending",
                    "auto_recurring": { "frequency": 1, "frequency_type": "months", "transaction_amount": 59,
                                        "currency_id": "PEN" } })
        };
        let ours = Uuid::new_v4();
        let others =
            vec![row("a", json!(reference(Uuid::new_v4()))), row("b", Value::Null), row("c", json!(12))];
        assert!(answering(others.clone()).await.find_agreement(ours).await.unwrap().is_none());

        let mut rows = others;
        rows.push(row("ours", json!(reference(ours))));
        let found = answering(rows.clone()).await.find_agreement(ours).await.unwrap().unwrap();
        assert_eq!((found.id.as_str(), found.collector_id), ("ours", 7));

        rows.push(row("again", json!(reference(ours))));
        let error = answering(rows).await.find_agreement(ours).await.unwrap_err();
        assert!(error.to_string().ends_with("(/preapproval/search: more than one with the reference)"));
    }

    #[test]
    fn an_answer_that_does_not_fit_is_told_by_its_field_and_not_by_what_came_in_it() {
        let good = json!({ "id": "abc123", "external_reference": "aule:test", "collector_id": 7, "status": "pending",
            "auto_recurring": { "frequency": 1, "frequency_type": "months", "transaction_amount": 59,
                                "currency_id": "PEN" } });
        let said = |value: Value| match read::<Agreement>("/preapproval", value) {
            Err(GatewayError::Invalid(check)) => check,
            other => panic!("{other:?}"),
        };
        for (pointer, field) in [
            ("/collector_id", "/preapproval: collector_id"),
            ("/auto_recurring/currency_id", "/preapproval: auto_recurring.currency_id"),
            ("/auto_recurring/transaction_amount", "/preapproval: auto_recurring.transaction_amount"),
        ] {
            let mut odd = good.clone();
            *odd.pointer_mut(pointer).unwrap() = json!(["buyer@example.org"]);
            assert_eq!(said(odd), field);
        }
        let mut short = good.clone();
        short["auto_recurring"].as_object_mut().unwrap().remove("currency_id");
        assert_eq!(said(short), "/preapproval: auto_recurring without `currency_id`");
        let mut short = good;
        short.as_object_mut().unwrap().remove("collector_id");
        assert_eq!(said(short), "/preapproval without `collector_id`");
        assert_eq!(said(json!("buyer@example.org")), "/preapproval");
    }

    #[test]
    fn an_agreement_says_its_free_days_and_is_read_without_them() {
        let read = |free_trial: Value, next: Value| {
            let agreement: Agreement = serde_json::from_value(json!({
                "id": "abc123", "external_reference": "aule:test", "collector_id": 7, "status": "pending",
                "auto_recurring": { "frequency": 1, "frequency_type": "months", "transaction_amount": 59,
                                    "currency_id": "PEN", "free_trial": free_trial },
                "next_payment_date": next,
            }))
            .unwrap();
            (agreement.auto_recurring.free_trial, agreement.next_payment_date)
        };
        let (free, next) =
            read(json!({ "frequency": 7, "frequency_type": "days" }), json!("2027-01-06T10:00:00.000-04:00"));
        assert_eq!(free, Some(FreeTrial { frequency: 7, frequency_type: "days".into() }));
        assert_eq!(next, crate::when::parse("2027-01-06T14:00:00Z"));
        for odd in [Value::Null, json!({}), json!("7 days")] {
            assert_eq!(read(odd.clone(), odd), (None, None));
        }
    }
}
