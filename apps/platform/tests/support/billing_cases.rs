use super::*;
use aule_platform::billing::{self, gateway::*};
use aule_platform::config::Payments;
use aule_platform::entity::{billing_checkout as checkout, billing_payment as payment, subscription};
use sea_orm::ActiveValue::Set;
use sea_orm::{ActiveModelTrait, EntityTrait, IntoActiveModel, PaginatorTrait};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use uuid::Uuid;

#[path = "trial_notices.rs"]
mod trial_notices;

#[derive(Default)]
struct Provider {
    agreements: Mutex<HashMap<Uuid, Agreement>>,
    orders: Mutex<HashMap<Uuid, Hosted>>,
    payments: Mutex<HashMap<u64, Payment>>,
    creates: AtomicUsize,
    lose_create: AtomicBool,
    cancel_down: AtomicBool,
    /// It makes agreements without the free days it is asked for.
    forgets_free_days: AtomicBool,
    /// It refuses to make an agreement, with this status.
    refuses_create: Mutex<Option<u16>>,
    /// It takes its time to give a payment back.
    refund_waits: AtomicBool,
    /// It has no balance to give one back from.
    refund_down: AtomicBool,
    refunds: AtomicUsize,
}
impl Provider {
    /// The payments of a checkout, in the order they were made.
    fn payments_of(&self, id: Uuid) -> Vec<Payment> {
        let mut paid: Vec<Payment> = self.payments.lock().unwrap().values().cloned().collect();
        paid.retain(|payment| payment.external_reference == Some(reference(id)));
        paid.sort_by_key(|payment| payment.id);
        paid
    }
    fn pay(&self, payment: Payment) {
        self.payments.lock().unwrap().insert(payment.id, payment);
    }
    fn gave_back(&self, id: u64) {
        let mut payments = self.payments.lock().unwrap();
        let payment = payments.get_mut(&id).unwrap();
        payment.status = "refunded".into();
        payment.transaction_amount_refunded = payment.transaction_amount;
    }
}
fn unknown() -> GatewayError {
    GatewayError::Invalid("unknown".into())
}
fn agreement(id: Uuid, amount_cents: i64) -> Agreement {
    Agreement {
        id: id.simple().to_string(),
        external_reference: reference(id),
        collector_id: 7,
        status: "pending".into(),
        auto_recurring: Recurring {
            frequency: 1,
            frequency_type: "months".into(),
            transaction_amount: amount_cents as f64 / 100.0,
            currency_id: "PEN".into(),
            free_trial: None,
        },
        next_payment_date: None,
        init_point: Some("https://www.mercadopago.com.pe/subscriptions/checkout".into()),
    }
}
#[async_trait]
impl Gateway for Provider {
    async fn create_agreement(
        &self,
        id: Uuid,
        _: &str,
        amount_cents: i64,
        trial_days: Option<i32>,
    ) -> Result<Agreement> {
        if let Some(status) = *self.refuses_create.lock().unwrap() {
            return Err(GatewayError::Rejected(status));
        }
        self.creates.fetch_add(1, Ordering::SeqCst);
        let mut row = agreement(id, amount_cents);
        if !self.forgets_free_days.load(Ordering::SeqCst) {
            row.auto_recurring.free_trial =
                trial_days.map(|days| FreeTrial { frequency: days, frequency_type: "days".into() });
        }
        self.agreements.lock().unwrap().insert(id, row.clone());
        if self.lose_create.load(Ordering::SeqCst) {
            return Err(GatewayError::Unavailable);
        }
        Ok(row)
    }
    async fn find_agreement(&self, id: Uuid) -> Result<Option<Agreement>> {
        Ok(self.agreements.lock().unwrap().get(&id).cloned())
    }
    async fn agreement(&self, id: &str) -> Result<Agreement> {
        self.agreements.lock().unwrap().values().find(|a| a.id == id).cloned().ok_or_else(unknown)
    }
    async fn cancel(&self, id: &str) -> Result<Agreement> {
        if self.cancel_down.load(Ordering::SeqCst) {
            return Err(GatewayError::Unavailable);
        }
        let mut rows = self.agreements.lock().unwrap();
        let row = rows.values_mut().find(|a| a.id == id).ok_or_else(unknown)?;
        row.status = "cancelled".into();
        Ok(row.clone())
    }
    async fn payment(&self, id: &str) -> Result<Payment> {
        self.payments.lock().unwrap().get(&id.parse().map_err(|_| unknown())?).cloned().ok_or_else(unknown)
    }
    async fn refund(&self, id: &str) -> Result<()> {
        self.refunds.fetch_add(1, Ordering::SeqCst);
        if self.refund_down.load(Ordering::SeqCst) {
            return Err(GatewayError::Rejected(400));
        }
        if !self.refund_waits.load(Ordering::SeqCst) {
            self.gave_back(id.parse().map_err(|_| unknown())?);
        }
        Ok(())
    }
    async fn invoice(&self, _: &str) -> Result<Invoice> {
        Err(unknown())
    }
    async fn invoices(&self, id: &str) -> Result<Vec<Invoice>> {
        let order = Uuid::parse_str(id).map_err(|_| unknown())?;
        Ok(self
            .payments_of(order)
            .iter()
            .map(|p| Invoice { preapproval_id: id.into(), payment: Some(InvoicePayment { id: p.id }) })
            .collect())
    }
    async fn create_order(&self, id: Uuid, _: &str, _: i32, _: i64, _: i64) -> Result<Hosted> {
        self.creates.fetch_add(1, Ordering::SeqCst);
        let row = Hosted {
            id: id.simple().to_string(),
            url: "https://sandbox.mercadopago.com.pe/checkout/v1/redirect".into(),
        };
        self.orders.lock().unwrap().insert(id, row.clone());
        if self.lose_create.load(Ordering::SeqCst) {
            return Err(GatewayError::Unavailable);
        }
        Ok(row)
    }
    async fn create_month(&self, id: Uuid, _: &str, tier: &str, _: i64) -> Result<Hosted> {
        assert_ne!(tier, "Monthly plan", "the payment's title is in Spanish");
        self.creates.fetch_add(1, Ordering::SeqCst);
        let row = Hosted {
            id: id.simple().to_string(),
            url: "https://sandbox.mercadopago.com.pe/checkout/v1/redirect".into(),
        };
        self.orders.lock().unwrap().insert(id, row.clone());
        if self.lose_create.load(Ordering::SeqCst) {
            return Err(GatewayError::Unavailable);
        }
        Ok(row)
    }
    async fn find_order(&self, id: Uuid) -> Result<Option<Hosted>> {
        Ok(self.orders.lock().unwrap().get(&id).cloned())
    }
    async fn order_payments(&self, id: Uuid) -> Result<Vec<Payment>> {
        Ok(self.payments_of(id))
    }
}
fn configured(pool: PgPool) -> (App, Arc<Provider>) {
    let mut app = app(pool);
    Arc::make_mut(&mut app.state.config).payments = Some(Payments {
        access_token: "test-only-token".into(),
        webhook_secret: "test-only-signature".into(),
        collector_id: 7,
        live_mode: false,
        public_url: "https://page.example.org".into(),
        store_url: "https://store.example.org".into(),
        store_token: "test-store-token-at-least-32-characters".into(),
        device_price_cents: Some(10000),
        shipping_cents: 0,
        delivery: "Pre-order of the first batch, no delivery date yet; Lima Metropolitana and Callao".into(),
        orders_email: "orders@example.org".into(),
    });
    let provider = Arc::new(Provider::default());
    app.state.payments = Some(provider.clone());
    app.router = http::router(app.state.clone());
    (app, provider)
}
async fn subscribe(app: &App, token: &str) -> checkout::Model {
    let (status, value) = app
        .call(
            Method::POST,
            "/v1/me/billing/subscribe",
            Some(token),
            Some(json!({"accept_recurring":true,"language":"es"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{value}");
    checkout::Entity::find_by_id(value["id"].as_str().unwrap().parse::<Uuid>().unwrap())
        .one(&app.state.db)
        .await
        .unwrap()
        .unwrap()
}
fn approved(row: &checkout::Model, id: u64) -> Payment {
    Payment {
        id,
        collector_id: 7,
        live_mode: false,
        status: "approved".into(),
        external_reference: Some(reference(row.id)),
        transaction_amount: row.amount_cents as f64 / 100.0,
        transaction_amount_refunded: 0.0,
        currency_id: "PEN".into(),
        date_approved: Some(aule_platform::when::now()),
    }
}
#[sqlx::test(migrations = false)]
async fn billing_receipts_are_verified_once_and_refunds_cannot_be_replayed(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = subscribe(&app, &token).await;
    let paid = approved(&row, 100);
    for bad in [
        Payment { collector_id: 8, ..paid.clone() },
        Payment { live_mode: true, ..paid.clone() },
        Payment { currency_id: "USD".into(), ..paid.clone() },
        Payment { transaction_amount: 58.0, ..paid.clone() },
        Payment { external_reference: Some(reference(Uuid::new_v4())), ..paid.clone() },
    ] {
        assert!(billing::apply_payment(&app.state, &row, bad).await.is_err());
    }
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 0);
    let (a, b) = tokio::join!(
        billing::apply_payment(&app.state, &row, paid.clone()),
        billing::apply_payment(&app.state, &row, paid.clone())
    );
    a.unwrap();
    b.unwrap();
    let periods = subscription::Entity::find().all(&app.state.db).await.unwrap();
    assert_eq!(periods.len(), 1);
    // PostgreSQL stores microseconds; Linux's clock can supply nanoseconds.
    assert_eq!(
        aule_platform::when::micros(periods[0].ends_at),
        aule_platform::when::micros(aule_platform::when::add_months(paid.date_approved.unwrap(), 1).unwrap())
    );
    billing::apply_payment(&app.state, &row, Payment { status: "pending".into(), ..paid.clone() })
        .await
        .unwrap();
    assert_eq!(
        payment::Entity::find_by_id("100").one(&app.state.db).await.unwrap().unwrap().status,
        "approved"
    );
    billing::apply_payment(
        &app.state,
        &row,
        Payment { status: "refunded".into(), transaction_amount_refunded: 59.0, ..paid.clone() },
    )
    .await
    .unwrap();
    billing::apply_payment(&app.state, &row, paid).await.unwrap();
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 0);
    assert_eq!(
        payment::Entity::find_by_id("100").one(&app.state.db).await.unwrap().unwrap().status,
        "refunded"
    );
}
#[sqlx::test(migrations = false)]
async fn billing_recovers_ambiguous_creation_and_cancellation_keeps_paid_time(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    provider.lose_create.store(true, Ordering::SeqCst);
    let body = Some(json!({"accept_recurring":true}));
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/subscribe", Some(&token), body).await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    let row = subscribe(&app, &token).await;
    assert_eq!(provider.creates.load(Ordering::SeqCst), 1);
    billing::apply_payment(&app.state, &row, approved(&row, 101)).await.unwrap();
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/cancel", Some(&token), Some(json!({}))).await.0,
        StatusCode::OK
    );
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 1);
    let state = checkout::Entity::find_by_id(row.id).one(&app.state.db).await.unwrap().unwrap();
    assert!(state.cancelled_at.is_some());
}
#[sqlx::test(migrations = false)]
async fn a_cancelled_plan_keeps_the_day_it_was_cancelled_when_checked_again(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = subscribe(&app, &token).await;
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/cancel", Some(&token), Some(json!({}))).await.0,
        StatusCode::OK
    );
    let first = checkout::Entity::find_by_id(row.id).one(&app.state.db).await.unwrap().unwrap();
    assert!(first.cancelled_at.is_some());
    // The schedule checks a cancelled plan for 90 days after it was cancelled: a check that moved the
    // date to its own time kept a cancelled plan asked about every 15 minutes, with no end.
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    let again = checkout::Entity::find_by_id(row.id).one(&app.state.db).await.unwrap().unwrap();
    assert_eq!(again.status, "cancelled");
    assert_eq!(again.cancelled_at, first.cancelled_at);
}
#[sqlx::test(migrations = false)]
async fn billing_refuses_account_erasure_until_remote_renewal_has_stopped(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = subscribe(&app, &token).await;
    provider.cancel_down.store(true, Ordering::SeqCst);
    let erase = Some(json!({"confirm_email":"buyer@example.org"}));
    assert_eq!(
        app.call(Method::DELETE, "/v1/me", Some(&token), erase.clone()).await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    provider.cancel_down.store(false, Ordering::SeqCst);
    assert_eq!(app.call(Method::DELETE, "/v1/me", Some(&token), erase).await.0, StatusCode::NO_CONTENT);
    let saved = checkout::Entity::find_by_id(row.id).one(&app.state.db).await.unwrap().unwrap();
    assert!(saved.family_id.is_none());
    assert_eq!(saved.buyer, json!({}));
    assert!(saved.cancelled_at.is_some());
}
fn order(id: Uuid) -> Value {
    json!({"id":id,"quantity":1,"quoted_total_cents":10000,"accept_terms":true,"language":"es","buyer":{"nombres":"Test","apellidos":"Buyer","email":"buyer@example.org","telefono":"999999999","direccion":"Test street 123","distrito":"San Miguel","provincia":"Lima","departamento":"Lima","comprobante":"boleta","documento":"12345678"}})
}
const STORE: &str = "test-store-token-at-least-32-characters";
#[sqlx::test(migrations = false)]
async fn the_store_catalog_adds_the_plans_on_sale_the_trial_and_the_beta(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (mut app, _) = configured(pool);
    let catalog = async |app: &App| {
        let (status, catalog) = app.call(Method::GET, "/v1/store/catalog", Some(STORE), None).await;
        assert_eq!(status, StatusCode::OK, "{catalog}");
        catalog
    };
    let guardian = app.sign_in("buyer@example.org", "Buyer").await;
    assert_eq!(app.call(Method::GET, "/v1/store/catalog", None, None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(
        app.call(Method::GET, "/v1/store/catalog", Some(&guardian), None).await.0,
        StatusCode::UNAUTHORIZED
    );

    // Every field the store read before, as it was, and the new ones beside them.
    assert_eq!(
        catalog(&app).await,
        json!({
            "available": true, "price_cents": 10000, "shipping_cents": 0, "currency": "PEN",
            "delivery": "Pre-order of the first batch, no delivery date yet; Lima Metropolitana and Callao",
            "included_months": 3, "coverage": ["Lima Metropolitana", "Callao"],
            "plans": [{ "id": "paid", "name": "Monthly plan", "price_cents": 5900, "currency": "PEN",
                        "sessions_per_week": 3, "minutes_per_month": null }],
            "trial": { "sessions": 4, "days": 30, "card_days": null },
            "closed_beta": false,
        })
    );

    // The plans on sale, by position and then id: not one the team only
    // grants at no cost, nor one retired.
    for (id, tier) in [
        (
            "beta",
            json!({ "name": "Beta cerrada", "price_cents": 500, "sessions_per_week": 3, "position": 0 }),
        ),
        (
            "hours",
            json!({ "name": "Ten hours", "price_cents": 2900, "minutes_per_month": 600, "position": 1 }),
        ),
        ("gift", json!({ "name": "Gift", "price_cents": 0, "sessions_per_week": 3 })),
        ("old", json!({ "name": "Old", "price_cents": 4900, "active": false })),
    ] {
        assert_eq!(
            app.admin(Method::PUT, &format!("/v1/admin/tiers/{id}"), Some(tier)).await.0,
            StatusCode::OK
        );
    }
    Arc::make_mut(&mut app.state.config).closed_beta = true;
    app.router = http::router(app.state.clone());
    let catalog = catalog(&app).await;
    assert_eq!(
        catalog["plans"],
        json!([
            { "id": "beta", "name": "Beta cerrada", "price_cents": 500, "currency": "PEN",
              "sessions_per_week": 3, "minutes_per_month": null },
            { "id": "paid", "name": "Monthly plan", "price_cents": 5900, "currency": "PEN",
              "sessions_per_week": 3, "minutes_per_month": null },
            { "id": "hours", "name": "Ten hours", "price_cents": 2900, "currency": "PEN",
              "sessions_per_week": null, "minutes_per_month": 600 },
        ])
    );
    assert_eq!((&catalog["closed_beta"], &catalog["price_cents"]), (&json!(true), &json!(10000)));

    // The trial is the team's to change, and no cap on its sessions is null.
    set_limits(&app, None, 7, Some(3)).await;
    let (_, catalog) = app.call(Method::GET, "/v1/store/catalog", Some(STORE), None).await;
    assert_eq!(catalog["trial"], json!({ "sessions": null, "days": 7, "card_days": null }));

    // The beta's tier made free is no longer on sale.
    let free = json!({ "price_cents": 0 });
    assert_eq!(app.admin(Method::PUT, "/v1/admin/tiers/beta", Some(free)).await.0, StatusCode::OK);
    let (_, catalog) = app.call(Method::GET, "/v1/store/catalog", Some(STORE), None).await;
    let ids: Vec<&str> =
        catalog["plans"].as_array().unwrap().iter().map(|plan| plan["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["paid", "hours"]);
}
#[sqlx::test(migrations = false)]
async fn billing_device_price_coverage_free_reservation_and_redemption_are_enforced(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (mut app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let stranger = app.sign_in("stranger@example.org", "Other").await;
    let id = Uuid::new_v4();
    let mut body = order(id);
    body["amount_cents"] = json!(1);
    let mut wrong_price = order(Uuid::new_v4());
    wrong_price["quoted_total_cents"] = json!(1);
    assert_eq!(
        app.call(Method::POST, "/v1/store/orders", Some(STORE), Some(wrong_price)).await.0,
        StatusCode::CONFLICT
    );
    let mut far = order(Uuid::new_v4());
    far["buyer"]["provincia"] = json!("Huaral");
    assert_eq!(
        app.call(Method::POST, "/v1/store/orders", Some(STORE), Some(far)).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        app.call(Method::POST, "/v1/store/orders", Some(&token), Some(body.clone())).await.0,
        StatusCode::UNAUTHORIZED
    );
    let (a, b) = tokio::join!(
        app.call(Method::POST, "/v1/store/orders", Some(STORE), Some(body.clone())),
        app.call(Method::POST, "/v1/store/orders", Some(STORE), Some(body))
    );
    assert_eq!(a.0, StatusCode::OK, "{}", a.1);
    assert_eq!(b.0, StatusCode::OK, "{}", b.1);
    assert_eq!(provider.creates.load(Ordering::SeqCst), 1);
    let row = checkout::Entity::find_by_id(id).one(&app.state.db).await.unwrap().unwrap();
    assert_eq!(row.amount_cents, 10000);
    let redeem = Some(json!({"order_id":id,"cancel_renewal":true}));
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/redeem", Some(&token), redeem.clone()).await.0,
        StatusCode::CONFLICT
    );
    billing::apply_payment(&app.state, &row, approved(&row, 102)).await.unwrap();
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/redeem", Some(&stranger), redeem.clone()).await.0,
        StatusCode::NOT_FOUND
    );
    Arc::make_mut(&mut app.state.config).free_access = true;
    app.router = http::router(app.state.clone());
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/redeem", Some(&token), redeem.clone()).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 0);
    Arc::make_mut(&mut app.state.config).free_access = false;
    app.router = http::router(app.state.clone());
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/redeem", Some(&token), redeem.clone()).await.0,
        StatusCode::OK
    );
    assert_eq!(app.call(Method::POST, "/v1/me/billing/redeem", Some(&token), redeem).await.0, StatusCode::OK);
    let periods = subscription::Entity::find().all(&app.state.db).await.unwrap();
    assert_eq!(periods.len(), 1);
    assert_eq!(periods[0].ends_at, aule_platform::when::add_months(periods[0].starts_at, 3).unwrap());
    let paid = approved(&row, 102);
    billing::apply_payment(
        &app.state,
        &row,
        Payment { status: "refunded".into(), transaction_amount_refunded: 100.0, ..paid },
    )
    .await
    .unwrap();
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 0);
}
#[sqlx::test(migrations = false)]
async fn a_device_order_keeps_the_version_of_the_terms_that_were_accepted(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let place = |body: Value| app.call(Method::POST, "/v1/store/orders", Some(STORE), Some(body));
    let kept = async |id: Uuid| checkout::Entity::find_by_id(id).one(&app.state.db).await.unwrap();

    // An older store sends no version: its order is taken, and reads as before.
    let before = Uuid::new_v4();
    assert_eq!(place(order(before)).await.0, StatusCode::OK);
    let offer = kept(before).await.unwrap().buyer["offer"].clone();
    assert_eq!(offer["terms_accepted"], true);
    assert!(offer.get("terms_version").is_none(), "{offer}");

    // What is not a date is refused, and no order is made of it.
    for odd in [
        json!("v2"),
        json!("2026-11-31"),
        json!("2026-1-5"),
        json!("20261130"),
        json!(" 2026-11-30"),
        json!("2026-11-30T00:00:00Z"),
        json!(20261130),
        json!(""),
    ] {
        let id = Uuid::new_v4();
        let mut body = order(id);
        body["terms_version"] = odd.clone();
        assert_eq!(place(body).await.0, StatusCode::BAD_REQUEST, "{odd}");
        assert!(kept(id).await.is_none(), "{odd}");
    }

    // The Terms' date is kept with the offer the buyer accepted.
    let id = Uuid::new_v4();
    let mut body = order(id);
    body["terms_version"] = json!("2026-11-30");
    let (status, placed) = place(body.clone()).await;
    assert_eq!(status, StatusCode::OK, "{placed}");
    assert_eq!(kept(id).await.unwrap().buyer["offer"]["terms_version"], "2026-11-30");
    // Sent again it is the same order; with other Terms, the key is taken.
    assert_eq!(place(body.clone()).await, (StatusCode::OK, placed));
    body["terms_version"] = json!("2026-12-01");
    assert_eq!(place(body).await.0, StatusCode::CONFLICT);
}
#[sqlx::test(migrations = false)]
async fn a_device_order_takes_each_document_a_receipt_may_name(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let place = |body: Value| app.call(Method::POST, "/v1/store/orders", Some(STORE), Some(body));
    let kept = async |id: Uuid| checkout::Entity::find_by_id(id).one(&app.state.db).await.unwrap();
    let with = |receipt: &str, kind: Option<&str>, number: &str| {
        let id = Uuid::new_v4();
        let mut body = order(id);
        body["buyer"]["comprobante"] = json!(receipt);
        body["buyer"]["documento"] = json!(number);
        if receipt == "factura" {
            body["buyer"]["razonSocial"] = json!("Test Company S.A.C.");
        }
        if let Some(kind) = kind {
            body["buyer"]["tipoDocumento"] = json!(kind);
        }
        (id, body)
    };

    // Each type with a number of its shape is taken, and its type is kept.
    for (receipt, kind, number) in [
        ("boleta", "DNI", "12345678"),
        ("boleta", "CE", "001234567"),
        ("boleta", "CE", "A1"),
        ("boleta", "PASAPORTE", "AB1234567"),
        ("boleta", "PASAPORTE", "123456789012"),
        ("factura", "RUC", "20123456789"),
    ] {
        let (id, body) = with(receipt, Some(kind), number);
        let (status, value) = place(body).await;
        assert_eq!(status, StatusCode::OK, "{kind} {number}: {value}");
        let buyer = kept(id).await.unwrap().buyer;
        assert_eq!(
            (buyer["tipoDocumento"].as_str(), buyer["documento"].as_str()),
            (Some(kind), Some(number))
        );
    }

    // A store from before the choice sends no type: today's rule, and nothing added.
    for (receipt, number, taken) in [
        ("boleta", "12345678", true),
        ("factura", "20123456789", true),
        ("boleta", "AB123456", false),
        ("boleta", "20123456789", false),
        ("factura", "12345678", false),
    ] {
        let (id, body) = with(receipt, None, number);
        assert_eq!(place(body).await.0 == StatusCode::OK, taken, "{receipt} {number}");
        if taken {
            assert!(kept(id).await.unwrap().buyer.get("tipoDocumento").is_none());
        }
    }

    // A number that does not fit its type, or a type that does not fit the receipt, is refused.
    for (receipt, kind, number) in [
        ("boleta", "DNI", "1234567"),
        ("boleta", "DNI", "123456789"),
        ("boleta", "DNI", "1234567A"),
        ("boleta", "CE", "1234567890123"),
        ("boleta", "CE", "00-123456"),
        ("boleta", "PASAPORTE", "AB 123456"),
        ("boleta", "PASAPORTE", "ÁB123456"),
        ("boleta", "PASAPORTE", ""),
        ("boleta", "RUC", "20123456789"),
        ("factura", "RUC", "2012345678"),
        ("factura", "RUC", "2012345678A"),
        ("factura", "DNI", "12345678"),
        ("factura", "CE", "001234567"),
        ("boleta", "dni", "12345678"),
        ("boleta", "OTRO", "12345678"),
    ] {
        let (id, body) = with(receipt, Some(kind), number);
        assert_eq!(place(body).await.0, StatusCode::BAD_REQUEST, "{receipt} {kind} {number}");
        assert!(kept(id).await.is_none());
    }
    let (_, mut body) = with("boleta", None, "12345678");
    body["buyer"]["tipoDocumento"] = json!(1);
    assert_eq!(place(body).await.0, StatusCode::BAD_REQUEST);

    // The team's notice names the document as the receipt's form asks for it.
    let (id, body) = with("boleta", Some("PASAPORTE"), "AB1234567");
    assert_eq!(place(body).await.0, StatusCode::OK);
    let row = kept(id).await.unwrap();
    billing::apply_payment(&app.state, &row, approved(&row, 105)).await.unwrap();
    while jobs::work_once(&app.state).await.unwrap() {}
    let notice = app.mail.sent.lock().unwrap().iter().find(|(to, ..)| to == "orders@example.org").cloned();
    let (_, _, text) = notice.expect("the team is told of the paid order");
    assert!(text.contains("tipoDocumento: PASAPORTE\ndocumento: AB1234567\n"), "{text}");
    assert!(text.contains("Receipt document: Pasaporte (SUNAT catalogue 06, code 7) AB1234567\n"), "{text}");
}
fn sheet() -> Value {
    json!({"tipoDocumento":"DNI","numeroDocumento":"12345678","nombres":"Test","apellidos":"Buyer","email":"buyer@example.org","telefono":"999999999","direccion":"Test street 123","departamento":"Lima","tipoReclamo":"reclamo","producto":"Aule","monto":"S/ 100","descripcion":"The device did not arrive within the time promised.","pedido":"","menorEdad":false,"tutorNombres":"","tutorApellidos":"","tutorDocumento":""})
}
fn complaint(id: Uuid) -> Value {
    json!({"id":id,"language":"es","sheet":sheet()})
}
#[sqlx::test(migrations = false)]
async fn the_complaints_book_keeps_each_sheet_under_the_next_number_of_its_year(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let file = |token: &'static str, body: Value| {
        app.call(Method::POST, "/v1/store/complaints", Some(token), Some(body))
    };
    // The year where the company is, as the platform's settings have it.
    let year = (aule_platform::when::now() + time::Duration::minutes(-300)).year();

    // Only the store files a sheet, with its own token.
    assert_eq!(file(ADMIN, complaint(Uuid::new_v4())).await.0, StatusCode::UNAUTHORIZED);
    let unsigned = app.call(Method::POST, "/v1/store/complaints", None, Some(complaint(Uuid::new_v4())));
    assert_eq!(unsigned.await.0, StatusCode::UNAUTHORIZED);
    // A sheet that is not the form's is refused by the name of its field, and never kept.
    let mut short = complaint(Uuid::new_v4());
    short["sheet"]["descripcion"] = json!("corto");
    let (status, refused) = file(STORE, short).await;
    assert_eq!(
        (status, refused["error"]["message"].as_str()),
        (StatusCode::BAD_REQUEST, Some("sheet.descripcion is missing or not valid"))
    );
    assert_eq!(app.count("select count(*) from complaints").await, 0);

    // The year's first sheet, and its retry: one sheet, one number.
    let first = Uuid::new_v4();
    let (status, kept) = file(STORE, complaint(first)).await;
    assert_eq!(status, StatusCode::CREATED, "{kept}");
    assert_eq!(kept["number"], format!("LR-{year}-000001"));
    assert_eq!(kept["id"], first.to_string());
    assert_eq!(file(STORE, complaint(first)).await, (StatusCode::OK, kept.clone()));
    // The same key with another sheet is refused: a kept sheet is not replaced.
    let mut other = complaint(first);
    other["sheet"]["descripcion"] = json!("Something else than the first one said.");
    assert_eq!(file(STORE, other).await.0, StatusCode::CONFLICT);
    assert_eq!(app.count("select count(*) from complaints").await, 1);

    // Sheets filed at once take the next numbers, each its own.
    let filed = tokio::join!(
        file(STORE, complaint(Uuid::new_v4())),
        file(STORE, complaint(Uuid::new_v4())),
        file(STORE, complaint(Uuid::new_v4()))
    );
    let mut numbers = Vec::new();
    for (status, body) in [filed.0, filed.1, filed.2] {
        assert_eq!(status, StatusCode::CREATED, "{body}");
        numbers.push(body["number"].as_str().unwrap().to_string());
    }
    numbers.sort();
    assert_eq!(
        numbers,
        [format!("LR-{year}-000002"), format!("LR-{year}-000003"), format!("LR-{year}-000004")]
    );

    // What is kept is the form's fields, the language and the moment.
    let (fields, language): (Value, String) =
        sqlx::query_as("select sheet, language from complaints where id = $1")
            .bind(first)
            .fetch_one(&app.state.pool)
            .await
            .unwrap();
    assert_eq!((fields, language.as_str()), (sheet(), "es"));
    // A new year starts at one again.
    sqlx::raw_sql(
        "update complaints set year = year - 1,
                               number = 'LR-' || (year - 1)::text || '-' || lpad(seq::text, 6, '0');
         update complaint_years set year = year - 1;",
    )
    .execute(&app.state.pool)
    .await
    .unwrap();
    let (_, new_year) = file(STORE, complaint(Uuid::new_v4())).await;
    assert_eq!(new_year["number"], format!("LR-{year}-000001"));
}
// Regression: #570, a sheet deleted from the book had its number given again:
// the next one was counted from the sheets left.
#[sqlx::test(migrations = false)]
async fn a_complaint_number_once_given_is_never_given_again(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let file = async |id: Uuid| {
        let (status, kept) =
            app.call(Method::POST, "/v1/store/complaints", Some(STORE), Some(complaint(id))).await;
        assert_eq!(status, StatusCode::CREATED, "{kept}");
        kept["number"].as_str().unwrap().to_string()
    };
    let run = async |sql: &'static str| {
        sqlx::raw_sql(sql).execute(&app.state.pool).await.unwrap();
    };
    let year = (aule_platform::when::now() + time::Duration::minutes(-300)).year();
    let number = |seq: i32| format!("LR-{year}-{seq:06}");

    // The store showed and mailed the first number; its sheet is deleted.
    assert_eq!(file(Uuid::new_v4()).await, number(1));
    run("delete from complaints").await;
    assert_eq!(file(Uuid::new_v4()).await, number(2));

    // A sheet the team filed to try the form is marked, not deleted: it keeps
    // its number, and every new sheet is a customer's until marked.
    let tried = Uuid::new_v4();
    assert_eq!(file(tried).await, number(3));
    sqlx::query("update complaints set test = true where id = $1")
        .bind(tried)
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(file(Uuid::new_v4()).await, number(4));
    let book: Vec<(String, bool)> = sqlx::query_as("select number, test from complaints order by seq")
        .fetch_all(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(book, [(number(2), false), (number(3), true), (number(4), false)]);

    // Numbers given before the count existed are set by hand, with the
    // statement in BILLING.md: the count goes on after the highest, and a
    // lower one moves nothing.
    for given in [41, 7] {
        sqlx::query(
            "insert into complaint_years (year, last_seq) values ($1, $2)
             on conflict (year) do update
                 set last_seq = greatest(complaint_years.last_seq, excluded.last_seq)",
        )
        .bind(year)
        .bind(given)
        .execute(&app.state.pool)
        .await
        .unwrap();
    }
    assert_eq!(file(Uuid::new_v4()).await, number(42));

    // The count is never behind a sheet the year kept: not in a database
    // from before it, nor when it was set lower by hand.
    run("delete from complaint_years").await;
    assert_eq!(file(Uuid::new_v4()).await, number(43));
    run("update complaint_years set last_seq = 1").await;
    assert_eq!(file(Uuid::new_v4()).await, number(44));
}
#[sqlx::test(migrations = false)]
async fn billing_reconciliation_finds_a_payment_without_a_webhook(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = subscribe(&app, &token).await;
    provider.payments.lock().unwrap().insert(103, approved(&row, 103));
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 1);
}
#[test]
fn billing_signatures_and_checkout_hosts_fail_closed() {
    use hmac::{Hmac, KeyInit, Mac};
    use sha2::Sha256;
    let mut mac = Hmac::<Sha256>::new_from_slice(b"test-only").unwrap();
    mac.update(b"id:abc123;request-id:event-1;ts:1700000000;");
    let signature = format!("ts=1700000000,v1={}", hex::encode(mac.finalize().into_bytes()));
    assert!(billing::valid_signature("test-only", &signature, "event-1", "ABC123", 1700000000));
    for (request, id, now) in
        [("event-2", "ABC123", 1700000000), ("event-1", "999", 1700000000), ("event-1", "ABC123", 1700000301)]
    {
        assert!(!billing::valid_signature("test-only", &signature, request, id, now));
    }
    for url in [
        "http://www.mercadopago.com.pe/",
        "https://www.mercadopago.com.pe.evil.test/",
        "https://attacker@www.mercadopago.com.pe/",
    ] {
        assert!(!safe_checkout(url));
    }
}

#[sqlx::test(migrations = false)]
async fn billing_webhook_commits_work_before_answer_and_worker_grants_once(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    use hmac::{Hmac, KeyInit, Mac};
    use sha2::Sha256;
    let (app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = subscribe(&app, &token).await;
    provider.payments.lock().unwrap().insert(104, approved(&row, 104));
    let ts = aule_platform::when::now().unix_timestamp();
    let mut mac = Hmac::<Sha256>::new_from_slice(b"test-only-signature").unwrap();
    mac.update(format!("id:104;request-id:event-1;ts:{ts};").as_bytes());
    let signature = format!("ts={ts},v1={}", hex::encode(mac.finalize().into_bytes()));
    for signed in [false, true, true] {
        let request = Request::builder()
            .method(Method::POST)
            .uri("/v1/payments/webhook?data.id=104")
            .header("Content-Type", "application/json")
            .header("x-request-id", "event-1")
            .header("x-signature", if signed { &signature } else { "bad" })
            .body(Body::from(json!({"type":"payment","data":{"id":104}}).to_string()))
            .unwrap();
        let response = app.router.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), if signed { StatusCode::OK } else { StatusCode::UNAUTHORIZED });
    }
    assert_eq!(app.count("select count(*) from jobs where kind = 'reconcile_payment'").await, 2);
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 0);
    while jobs::work_once(&app.state).await.unwrap() {}
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 1);
    let saved = payment::Entity::find_by_id("104").one(&app.state.db).await.unwrap().unwrap();
    assert_eq!(saved.notified_status.as_deref(), Some("approved"));
}

#[sqlx::test(migrations = false)]
async fn a_checkout_charges_the_tier_chosen_and_its_months_keep_that_tier_and_price(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let plan = async || app.call(Method::GET, "/v1/me/plan", Some(&token), None).await.1;
    let (_, me) = app.call(Method::GET, "/v1/me", Some(&token), None).await;
    let family = me["family_id"].as_str().unwrap().to_string();
    let child = app.child_of(&family).await;
    app.consent(&child, "voice", true).await;
    // Fifty minutes of its trial, before it buys anything.
    app.past_session(&child, "2 days", 25).await;
    app.past_session(&child, "1 days", 25).await;
    assert_eq!(plan().await["minutes_used"], 50);
    let offer = async || app.call(Method::GET, "/v1/me/billing", Some(&token), None).await.1;
    let buy = |tier: Value| {
        let body = json!({ "accept_recurring": true, "tier_id": tier });
        app.call(Method::POST, "/v1/me/billing/subscribe", Some(&token), Some(body))
    };
    let tier_ids = |offer: &Value| -> Vec<String> {
        offer["tiers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tier| tier["id"].as_str().unwrap().to_string())
            .collect()
    };

    // With the one tier the migration made, there is nothing to choose: the price there was.
    let before = offer().await;
    assert_eq!((before["price_cents"].as_i64(), before["waitlist"].as_bool()), (Some(5900), Some(false)));
    assert_eq!(tier_ids(&before), ["paid"]);

    // A second tier on sale, one the team only grants, and one retired.
    for (id, body) in [
        (
            "hours",
            json!({ "name": "Ten hours", "price_cents": 2900, "minutes_per_month": 600, "position": 1 }),
        ),
        ("gift", json!({ "name": "Gift", "price_cents": 0, "minutes_per_month": 60, "position": 2 })),
        ("old", json!({ "name": "Old", "price_cents": 4900, "active": false })),
    ] {
        let (status, answer) = app.admin(Method::PUT, &format!("/v1/admin/tiers/{id}"), Some(body)).await;
        assert_eq!(status, StatusCode::OK, "{answer}");
    }
    let listed = offer().await;
    assert_eq!(tier_ids(&listed), ["paid", "hours"], "only what can be bought, in order");
    assert_eq!(listed["price_cents"], 5900);

    // With two on sale the family says which; a tier not on sale is not bought.
    let (status, answer) = buy(Value::Null).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    assert!(answer["error"]["message"].as_str().unwrap().contains("tier_id"), "{answer}");
    for tier in ["gift", "old", "nope"] {
        assert_eq!(buy(json!(tier)).await.0, StatusCode::BAD_REQUEST, "{tier}");
    }
    assert_eq!(provider.creates.load(Ordering::SeqCst), 0);
    assert_eq!(checkout::Entity::find().count(&app.state.db).await.unwrap(), 0);

    // The checkout keeps the tier and charges its price, and the provider is asked for that price.
    let (status, answer) = buy(json!("hours")).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!((answer["tier_id"].as_str(), answer["amount_cents"].as_i64()), (Some("hours"), Some(2900)));
    let row = checkout::Entity::find_by_id(answer["id"].as_str().unwrap().parse::<Uuid>().unwrap())
        .one(&app.state.db)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        (row.tier_id.as_deref(), row.amount_cents, row.buyer["monthly_cents"].as_i64()),
        (Some("hours"), 2900, Some(2900))
    );
    assert_eq!(provider.agreements.lock().unwrap()[&row.id].auto_recurring.transaction_amount, 29.0);
    // One plan at a time: another tier waits until this one is cancelled.
    assert_eq!(buy(json!("paid")).await.0, StatusCode::CONFLICT);

    // Paid: the family has the tier it bought, its price and its hours, all of
    // them: what its trial used is not counted against the plan.
    billing::apply_payment(&app.state, &row, approved(&row, 300)).await.unwrap();
    let paid = plan().await;
    assert_eq!(
        (paid["plan"].as_str(), paid["tier"]["id"].as_str(), paid["minutes_allowed"].as_i64()),
        (Some("paid"), Some("hours"), Some(600))
    );
    assert_eq!((paid["price"]["amount_cents"].as_i64(), &paid["allowed"]), (Some(2900), &Value::Null));
    assert_eq!((paid["minutes_used"].as_i64(), paid["minutes_left"].as_i64()), (Some(0), Some(600)));
    let (status, session) = app
        .call(
            Method::POST,
            "/v1/sessions",
            Some(&token),
            Some(json!({ "child_id": child, "audience": "child" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");

    // The team raises the price: the month the checkout renews is still charged what it was bought for.
    let raised = json!({ "name": "Ten hours", "price_cents": 3900, "minutes_per_month": 600, "position": 1 });
    assert_eq!(app.admin(Method::PUT, "/v1/admin/tiers/hours", Some(raised)).await.0, StatusCode::OK);
    assert!(
        billing::apply_payment(&app.state, &row, Payment { transaction_amount: 39.0, ..approved(&row, 301) })
            .await
            .is_err()
    );
    billing::apply_payment(&app.state, &row, approved(&row, 302)).await.unwrap();
    let months = subscription::Entity::find().all(&app.state.db).await.unwrap();
    assert_eq!(months.len(), 2);
    assert!(
        months.iter().all(|month| (month.tier_id.as_deref(), month.price_cents, month.minutes_per_month)
            == (Some("hours"), Some(2900), Some(600))),
        "{months:?}"
    );
    // The family is shown what it pays, not what the tier costs now.
    assert_eq!(plan().await["price"]["amount_cents"], 2900);

    // A longer grant of another tier does not hide what the family paid for.
    let grant = format!("/v1/admin/families/{family}/grant");
    assert_eq!(app.admin(Method::POST, &grant, Some(json!({ "days": 300 }))).await.0, StatusCode::CREATED);
    let both = plan().await;
    assert_eq!((both["plan"].as_str(), both["tier"]["id"].as_str()), (Some("paid"), Some("hours")));
}
#[sqlx::test(migrations = false)]
async fn a_family_waiting_for_the_beta_cannot_pay_until_the_team_accepts_it(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (mut app, provider) = configured(pool);
    Arc::make_mut(&mut app.state.config).closed_beta = true;
    app.router = http::router(app.state.clone());
    let token = app.sign_in("buyer@example.org", "Buyer").await;

    let body = Some(json!({ "accept_recurring": true }));
    let (status, answer) = app.call(Method::POST, "/v1/me/billing/subscribe", Some(&token), body).await;
    assert_eq!((status, answer["error"]["message"].as_str()), (StatusCode::FORBIDDEN, Some("beta_pending")));
    assert_eq!(provider.creates.load(Ordering::SeqCst), 0);
    assert_eq!(checkout::Entity::find().count(&app.state.db).await.unwrap(), 0);
    let (_, offer) = app.call(Method::GET, "/v1/me/billing", Some(&token), None).await;
    assert_eq!(offer["waitlist"], true);

    let (_, me) = app.call(Method::GET, "/v1/me", Some(&token), None).await;
    let beta = format!("/v1/admin/families/{}/beta", me["family_id"].as_str().unwrap());
    assert_eq!(app.admin(Method::POST, &beta, None).await.0, StatusCode::OK);
    let row = subscribe(&app, &token).await;
    assert_eq!((row.tier_id.as_deref(), row.amount_cents), (Some("paid"), 5900));

    // Paying, the family stays in the beta while its plan lasts.
    billing::apply_payment(&app.state, &row, approved(&row, 400)).await.unwrap();
    let (status, answer) = app.admin(Method::DELETE, &beta, None).await;
    assert_eq!(status, StatusCode::CONFLICT, "{answer}");
    let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(&token), None).await;
    assert_eq!(plan["plan"], "paid");
}
#[sqlx::test(migrations = false)]
async fn the_months_of_a_device_let_a_waiting_family_into_the_beta(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (mut app, _) = configured(pool);
    Arc::make_mut(&mut app.state.config).closed_beta = true;
    app.router = http::router(app.state.clone());
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(&token), None).await;
    assert_eq!(plan["plan"], "waitlist");

    let id = Uuid::new_v4();
    assert_eq!(
        app.call(Method::POST, "/v1/store/orders", Some(STORE), Some(order(id))).await.0,
        StatusCode::OK
    );
    let row = checkout::Entity::find_by_id(id).one(&app.state.db).await.unwrap().unwrap();
    billing::apply_payment(&app.state, &row, approved(&row, 500)).await.unwrap();
    let redeem = Some(json!({ "order_id": id, "cancel_renewal": true }));
    let (status, answer) = app.call(Method::POST, "/v1/me/billing/redeem", Some(&token), redeem).await;
    assert_eq!(status, StatusCode::OK, "{answer}");

    // The months bought are months it can use, of the monthly plan.
    let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(&token), None).await;
    assert_eq!((plan["plan"].as_str(), plan["waitlist"].as_bool()), (Some("paid"), Some(false)));
    assert_eq!((plan["tier"]["id"].as_str(), plan["allowed"].as_i64()), (Some("paid"), Some(3)));
    assert_eq!(app.count("select count(*) from families where beta_accepted_at is not null").await, 1);
}

#[sqlx::test(migrations = false)]
async fn changing_tier_pays_no_day_twice_and_a_paying_family_stays_in_the_beta(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let (_, me) = app.call(Method::GET, "/v1/me", Some(&token), None).await;
    let beta = format!("/v1/admin/families/{}/beta", me["family_id"].as_str().unwrap());
    let first = subscribe(&app, &token).await;
    billing::apply_payment(&app.state, &first, approved(&first, 600)).await.unwrap();

    // To change tier the family cancels and buys again: the new month waits for the one it paid.
    let cancel = app.call(Method::POST, "/v1/me/billing/cancel", Some(&token), Some(json!({}))).await;
    assert_eq!(cancel.0, StatusCode::OK, "{}", cancel.1);
    let hours = json!({ "name": "Ten hours", "price_cents": 2900, "minutes_per_month": 600, "position": 1 });
    assert_eq!(app.admin(Method::PUT, "/v1/admin/tiers/hours", Some(hours)).await.0, StatusCode::OK);
    let body = Some(json!({ "accept_recurring": true, "tier_id": "hours" }));
    let (status, answer) = app.call(Method::POST, "/v1/me/billing/subscribe", Some(&token), body).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let second = checkout::Entity::find_by_id(answer["id"].as_str().unwrap().parse::<Uuid>().unwrap())
        .one(&app.state.db)
        .await
        .unwrap()
        .unwrap();
    billing::apply_payment(&app.state, &second, approved(&second, 601)).await.unwrap();
    let mut months = subscription::Entity::find().all(&app.state.db).await.unwrap();
    months.sort_by_key(|month| month.starts_at);
    assert_eq!(months.len(), 2);
    assert_eq!((months[0].tier_id.as_deref(), months[1].tier_id.as_deref()), (Some("paid"), Some("hours")));
    assert_eq!(months[1].starts_at, months[0].ends_at, "the new tier begins where the paid month ends");
    let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(&token), None).await;
    assert_eq!(plan["tier"]["id"], "paid", "the month paid first runs first");

    // While it pays, the team cannot take the family out of the beta: a month running...
    assert_eq!(app.admin(Method::DELETE, &beta, None).await.0, StatusCode::CONFLICT);
    // ...or waiting its turn...
    sqlx::query(
        "update subscriptions set starts_at = now() + interval '1 day', ends_at = now() + interval '30 days'",
    )
    .execute(&app.state.pool)
    .await
    .unwrap();
    assert_eq!(app.admin(Method::DELETE, &beta, None).await.0, StatusCode::CONFLICT);
    // ...or a monthly renewal it authorized and has not cancelled.
    sqlx::query("delete from subscriptions").execute(&app.state.pool).await.unwrap();
    sqlx::query("update billing_checkouts set status = 'authorized' where id = $1")
        .bind(second.id)
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(app.admin(Method::DELETE, &beta, None).await.0, StatusCode::CONFLICT);
    sqlx::query("update billing_checkouts set cancelled_at = now(), active_family_id = null where id = $1")
        .bind(second.id)
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(app.admin(Method::DELETE, &beta, None).await.0, StatusCode::OK);
    assert_eq!(app.count("select count(*) from families where beta_accepted_at is null").await, 1);

    // A payment that comes in lets the family back in: who paid never waits.
    billing::apply_payment(&app.state, &second, approved(&second, 602)).await.unwrap();
    assert_eq!(app.count("select count(*) from families where beta_accepted_at is null").await, 0);
}
#[test]
fn billing_accepts_provider_decimal_strings_and_normalizes_cancellation() {
    let value = json!({"id":"abc123", "external_reference":"aule:test", "collector_id":7, "status":"canceled", "auto_recurring":{"frequency":1,"frequency_type":"months","transaction_amount":"59.00","currency_id":"PEN"}});
    let parsed: Agreement = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(parsed.status, "cancelled");
    assert_eq!(cents(parsed.auto_recurring.transaction_amount), Some(5900));
    for invalid in ["NaN", "Infinity", "59.001", "-1"] {
        let mut value = value.clone();
        value["auto_recurring"]["transaction_amount"] = json!(invalid);
        assert!(serde_json::from_value::<Agreement>(value).is_err());
    }
}

async fn pay_a_month(app: &App, token: &str) -> checkout::Model {
    let (status, value) = app
        .call(
            Method::POST,
            "/v1/me/billing/month",
            Some(token),
            Some(json!({"accept_month":true,"language":"es"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{value}");
    assert_eq!(value["checkout_url"], "https://sandbox.mercadopago.com.pe/checkout/v1/redirect");
    checkout::Entity::find_by_id(value["id"].as_str().unwrap().parse::<Uuid>().unwrap())
        .one(&app.state.db)
        .await
        .unwrap()
        .unwrap()
}
#[sqlx::test(migrations = false)]
async fn a_month_paid_at_once_adds_a_month_once_and_two_months_follow_each_other(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let refused = Some(json!({"accept_month":false}));
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/month", Some(&token), refused).await.0,
        StatusCode::BAD_REQUEST
    );
    let first = pay_a_month(&app, &token).await;
    assert_eq!((first.kind.as_str(), first.amount_cents, first.status.as_str()), ("month", 5900, "pending"));
    assert!(first.active_family_id.is_none());
    // Asked again before paying: the same checkout, not a second one.
    assert_eq!(pay_a_month(&app, &token).await.id, first.id);
    assert_eq!(provider.creates.load(Ordering::SeqCst), 1);

    let paid = approved(&first, 200);
    let (a, b) = tokio::join!(
        billing::apply_payment(&app.state, &first, paid.clone()),
        billing::apply_payment(&app.state, &first, paid.clone())
    );
    a.unwrap();
    b.unwrap();
    let months = subscription::Entity::find().all(&app.state.db).await.unwrap();
    assert_eq!(months.len(), 1);
    assert!(months[0].provider_subscription.is_none());
    assert_eq!(
        aule_platform::when::micros(months[0].ends_at),
        aule_platform::when::micros(aule_platform::when::add_months(paid.date_approved.unwrap(), 1).unwrap())
    );
    let first = checkout::Entity::find_by_id(first.id).one(&app.state.db).await.unwrap().unwrap();
    assert_eq!(first.status, "approved");

    // The next month begins where the first ends, not when it is paid.
    let second = pay_a_month(&app, &token).await;
    assert_ne!(second.id, first.id);
    billing::apply_payment(&app.state, &second, approved(&second, 201)).await.unwrap();
    let mut months = subscription::Entity::find().all(&app.state.db).await.unwrap();
    months.sort_by_key(|month| month.starts_at);
    assert_eq!(months.len(), 2);
    assert_eq!(months[1].starts_at, months[0].ends_at);
    let (_, billing) = app.call(Method::GET, "/v1/me/billing", Some(&token), None).await;
    assert_eq!(
        aule_platform::when::parse(billing["paid_until"].as_str().unwrap()).map(aule_platform::when::micros),
        Some(aule_platform::when::micros(months[1].ends_at))
    );
    assert!(billing["subscription"].is_null(), "{billing}");
    assert_eq!(billing["payments"].as_array().unwrap().len(), 2);
}
#[sqlx::test(migrations = false)]
async fn a_month_is_not_paid_at_once_while_a_renewal_may_charge(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let renewal = subscribe(&app, &token).await;
    let mut authorized = renewal.into_active_model();
    authorized.status = Set("authorized".into());
    authorized.update(&app.state.db).await.unwrap();
    let body = Some(json!({"accept_month":true}));
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/month", Some(&token), body.clone()).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/cancel", Some(&token), Some(json!({}))).await.0,
        StatusCode::OK
    );
    assert_eq!(app.call(Method::POST, "/v1/me/billing/month", Some(&token), body).await.0, StatusCode::OK);
}
#[sqlx::test(migrations = false)]
async fn a_month_paid_at_once_is_reminded_of_once_per_step_until_the_next_is_paid(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let first = pay_a_month(&app, &token).await;
    billing::apply_payment(&app.state, &first, approved(&first, 300)).await.unwrap();
    let month = subscription::Entity::find().one(&app.state.db).await.unwrap().unwrap();
    let ends_in = async |app: &App, left: time::Duration| {
        let row = subscription::Entity::find_by_id(month.id).one(&app.state.db).await.unwrap().unwrap();
        let mut update = row.into_active_model();
        // A month is a month long, wherever its end is put.
        let end = aule_platform::when::now() + left;
        update.starts_at = Set(end - time::Duration::days(30));
        update.ends_at = Set(end);
        update.update(&app.state.db).await.unwrap();
    };
    let reminders = async |app: &App| {
        billing::schedule(&app.state).await.unwrap();
        while jobs::work_once(&app.state).await.unwrap() {}
        app.mail
            .sent
            .lock()
            .unwrap()
            .iter()
            .filter(|(to, subject, _)| to == "buyer@example.org" && subject.contains("Tu mes de tutoría"))
            .count()
    };
    // A month far from its end is told nothing.
    assert_eq!(reminders(&app).await, 0);
    ends_in(&app, time::Duration::days(4)).await;
    assert_eq!(reminders(&app).await, 1);
    assert_eq!(reminders(&app).await, 1, "each step is sent once");
    ends_in(&app, time::Duration::hours(12)).await;
    assert_eq!(reminders(&app).await, 2);
    let (_, subject, body) = app.mail.sent.lock().unwrap().last().unwrap().clone();
    assert!(subject.starts_with("Aule · Tu mes de tutoría termina el"), "{subject}");
    assert!(body.contains("Es el último aviso") && body.contains("https://page.example.org/"), "{body}");
    // Paid again: the month told of is no longer the last, nothing more is sent.
    let next = pay_a_month(&app, &token).await;
    billing::apply_payment(&app.state, &next, approved(&next, 301)).await.unwrap();
    ends_in(&app, time::Duration::hours(-1)).await;
    assert_eq!(reminders(&app).await, 2);
    let last = subscription::Entity::find_by_id(month.id).one(&app.state.db).await.unwrap().unwrap();
    assert_eq!(last.reminded, Some(2));
}
#[sqlx::test(migrations = false)]
async fn a_month_that_ended_is_told_once_and_a_renewal_is_never_reminded(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let first = pay_a_month(&app, &token).await;
    billing::apply_payment(&app.state, &first, approved(&first, 400)).await.unwrap();
    let renewing = app.sign_in("renews@example.org", "Renews").await;
    let renewal = subscribe(&app, &renewing).await;
    billing::apply_payment(&app.state, &renewal, approved(&renewal, 401)).await.unwrap();
    // Both months end an hour ago.
    for row in subscription::Entity::find().all(&app.state.db).await.unwrap() {
        let mut update = row.into_active_model();
        let end = aule_platform::when::now() - time::Duration::hours(1);
        update.starts_at = Set(end - time::Duration::days(30));
        update.ends_at = Set(end);
        update.update(&app.state.db).await.unwrap();
    }
    for _ in 0..2 {
        billing::schedule(&app.state).await.unwrap();
        while jobs::work_once(&app.state).await.unwrap() {}
    }
    let told: Vec<(String, String)> = app
        .mail
        .sent
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, subject, _)| subject.contains("mes de tutoría"))
        .map(|(to, subject, _)| (to.clone(), subject.clone()))
        .collect();
    assert_eq!(told, [("buyer@example.org".to_string(), "Aule · Tu mes de tutoría terminó".to_string())]);
}
#[sqlx::test(migrations = false)]
async fn a_month_is_found_after_a_lost_creation_never_made_twice(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let body = Some(json!({"accept_month":true}));
    // The provider made it but the answer was lost: it is found, not made again.
    provider.lose_create.store(true, Ordering::SeqCst);
    assert_eq!(
        app.call(Method::POST, "/v1/me/billing/month", Some(&token), body).await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    provider.lose_create.store(false, Ordering::SeqCst);
    let month = pay_a_month(&app, &token).await;
    assert_eq!(month.status, "pending");
    assert_eq!(provider.creates.load(Ordering::SeqCst), 1);
    assert_eq!(checkout::Entity::find().count(&app.state.db).await.unwrap(), 1);
}
#[sqlx::test(migrations = false)]
async fn a_month_refunded_or_charged_back_loses_its_month_and_says_so(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let first = pay_a_month(&app, &token).await;
    billing::apply_payment(&app.state, &first, approved(&first, 500)).await.unwrap();
    let second = pay_a_month(&app, &token).await;
    billing::apply_payment(&app.state, &second, approved(&second, 501)).await.unwrap();
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 2);
    let refunded =
        Payment { status: "refunded".into(), transaction_amount_refunded: 59.0, ..approved(&first, 500) };
    billing::apply_payment(&app.state, &first, refunded).await.unwrap();
    let charged_back = Payment { status: "charged_back".into(), ..approved(&second, 501) };
    billing::apply_payment(&app.state, &second, charged_back).await.unwrap();
    // A stale approval cannot bring either back.
    billing::apply_payment(&app.state, &first, approved(&first, 500)).await.unwrap();
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 0);
    for (row, status) in [(first.id, "refunded"), (second.id, "charged_back")] {
        assert_eq!(
            checkout::Entity::find_by_id(row).one(&app.state.db).await.unwrap().unwrap().status,
            status
        );
    }
}
#[sqlx::test(migrations = false)]
async fn a_family_waiting_for_the_beta_cannot_pay_a_month_either(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (mut app, provider) = configured(pool);
    Arc::make_mut(&mut app.state.config).closed_beta = true;
    app.router = http::router(app.state.clone());
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let body = Some(json!({"accept_month":true}));
    let (status, answer) = app.call(Method::POST, "/v1/me/billing/month", Some(&token), body).await;
    assert_eq!((status, answer["error"]["message"].as_str()), (StatusCode::FORBIDDEN, Some("beta_pending")));
    assert_eq!(provider.creates.load(Ordering::SeqCst), 0);
    assert_eq!(checkout::Entity::find().count(&app.state.db).await.unwrap(), 0);
}

/// The trial that asks for a card, as the team turns it on, or off with none,
/// on a database that takes its access.
async fn set_card_trial(app: &App, days: Option<i32>) {
    takes_card_trials(app).await;
    let limits =
        json!({ "trial_sessions": 4, "trial_days": 30, "sessions_per_day": null, "card_trial_days": days });
    let (status, saved) = app.admin(Method::PUT, "/v1/admin/settings/family-limits", Some(limits)).await;
    assert_eq!((status, &saved["card_trial_days"]), (StatusCode::OK, &json!(days)), "{saved}");
}
async fn takes_card_trials(app: &App) {
    sqlx::raw_sql(super::card_trial::ADMIT_CARD_TRIALS).execute(&app.state.pool).await.unwrap();
}
/// A renewal asked for by a page that showed these free days.
async fn subscribe_with(app: &App, token: &str, trial_days: Option<i32>) -> (StatusCode, Value) {
    let body = json!({ "accept_recurring": true, "language": "es", "trial_days": trial_days });
    app.call(Method::POST, "/v1/me/billing/subscribe", Some(token), Some(body)).await
}
async fn checkout_of(app: &App, answer: &Value) -> checkout::Model {
    let id: Uuid = answer["id"].as_str().unwrap().parse().unwrap();
    checkout::Entity::find_by_id(id).one(&app.state.db).await.unwrap().unwrap()
}
/// The family leaves its card with the provider, which says when it charges.
async fn authorize(
    app: &App,
    provider: &Provider,
    row: &checkout::Model,
    next: Option<time::OffsetDateTime>,
) {
    leaves_card(provider, row, next);
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
}
/// The same at the provider, before the platform learns of it.
fn leaves_card(provider: &Provider, row: &checkout::Model, next: Option<time::OffsetDateTime>) {
    let mut agreements = provider.agreements.lock().unwrap();
    let agreement = agreements.get_mut(&row.id).unwrap();
    agreement.status = "authorized".into();
    agreement.next_payment_date = next;
}
/// The platform's own next pass over the checkouts, once they are due again.
async fn next_pass(app: &App) {
    sqlx::query("update billing_checkouts set checked_at = now() - interval '16 minutes'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    billing::schedule(&app.state).await.unwrap();
    while jobs::work_once(&app.state).await.unwrap() {}
}

#[sqlx::test(migrations = false)]
async fn a_renewal_is_bought_only_with_the_free_days_offered_now(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let offered =
        async || app.call(Method::GET, "/v1/me/billing", Some(&token), None).await.1["trial_days"].clone();
    let free_days = |row: &checkout::Model| {
        provider.agreements.lock().unwrap()[&row.id].auto_recurring.free_trial.clone()
    };

    // While it is off nobody is offered any, and asking for them buys nothing.
    assert_eq!(offered().await, Value::Null);
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.0, StatusCode::CONFLICT);
    // On, the page must have shown the days there are.
    set_card_trial(&app, Some(7)).await;
    assert_eq!(offered().await, 7);
    for shown in [None, Some(0), Some(14)] {
        assert_eq!(subscribe_with(&app, &token, shown).await.0, StatusCode::CONFLICT, "{shown:?}");
    }
    assert_eq!(provider.creates.load(Ordering::SeqCst), 0);
    assert_eq!(checkout::Entity::find().count(&app.state.db).await.unwrap(), 0);

    // The provider is asked for them, and the checkout and the consent keep them.
    let (status, answer) = subscribe_with(&app, &token, Some(7)).await;
    assert_eq!((status, &answer["trial_days"]), (StatusCode::OK, &json!(7)), "{answer}");
    let seven = checkout_of(&app, &answer).await;
    assert_eq!((seven.trial_days, &seven.buyer["trial_days"]), (Some(7), &json!(7)));
    assert_eq!(free_days(&seven), Some(FreeTrial { frequency: 7, frequency_type: "days".into() }));
    // Asked again before the card is left: the same one.
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.1["id"], answer["id"]);
    assert_eq!(provider.creates.load(Ordering::SeqCst), 1);

    // The team changes them: the one left open is ended and another is made.
    set_card_trial(&app, Some(14)).await;
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.0, StatusCode::CONFLICT);
    let (status, answer) = subscribe_with(&app, &token, Some(14)).await;
    assert_eq!((status, &answer["trial_days"]), (StatusCode::OK, &json!(14)), "{answer}");
    assert_eq!(provider.agreements.lock().unwrap()[&seven.id].status, "cancelled");
    let seven = checkout::Entity::find_by_id(seven.id).one(&app.state.db).await.unwrap().unwrap();
    assert!(seven.cancelled_at.is_some() && seven.activated_at.is_none());

    // Off again, what is bought charges on the first day, and says so nowhere else.
    set_card_trial(&app, None).await;
    let (status, answer) = subscribe_with(&app, &token, None).await;
    assert_eq!((status, &answer["trial_days"]), (StatusCode::OK, &Value::Null), "{answer}");
    let plain = checkout_of(&app, &answer).await;
    assert_eq!((plain.trial_days, free_days(&plain)), (None, None));
    assert!(plain.buyer.get("trial_days").is_none(), "{}", plain.buyer);
    assert_eq!(provider.creates.load(Ordering::SeqCst), 3);
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 0);
}
#[sqlx::test(migrations = false)]
async fn the_free_days_begin_once_and_the_first_month_follows_them(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = checkout_of(&app, &subscribe_with(&app, &token, Some(7)).await.1).await;
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 0, "no card, no days");

    // However often the provider is asked, one access until the day it charges.
    let charges = aule_platform::when::now() + time::Duration::days(7) + time::Duration::hours(3);
    authorize(&app, &provider, &row, Some(charges)).await;
    let (a, b) = tokio::join!(
        billing::reconcile_checkout(&app.state, row.id),
        billing::reconcile_checkout(&app.state, row.id)
    );
    a.unwrap();
    b.unwrap();
    let periods = subscription::Entity::find().all(&app.state.db).await.unwrap();
    assert_eq!(periods.len(), 1, "{periods:?}");
    let free = &periods[0];
    assert_eq!(
        (free.plan.as_str(), free.tier_id.as_deref(), free.price_cents),
        ("card_trial", Some("paid"), Some(5900))
    );
    assert_eq!(aule_platform::when::micros(free.ends_at), aule_platform::when::micros(charges));
    let row = checkout::Entity::find_by_id(row.id).one(&app.state.db).await.unwrap().unwrap();
    assert_eq!(free.provider_subscription, row.provider_id);
    assert_eq!(row.activated_at, Some(free.starts_at));
    let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(&token), None).await;
    assert_eq!((&plan["plan"], &plan["renews"]), (&json!("card_trial"), &json!(true)), "{plan}");
    // They are had once: nothing more is offered, and the renewal says its own.
    let (_, mine) = app.call(Method::GET, "/v1/me/billing", Some(&token), None).await;
    assert_eq!((&mine["trial_days"], &mine["subscription"]["trial_days"]), (&Value::Null, &json!(7)));
    // Asked for again, the one authorized is answered.
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.1["id"], json!(row.id));

    // The first charge pays the month after them, not one on top.
    billing::apply_payment(&app.state, &row, approved(&row, 700)).await.unwrap();
    let month = subscription::Entity::find()
        .all(&app.state.db)
        .await
        .unwrap()
        .into_iter()
        .find(|period| period.plan == "paid")
        .unwrap();
    assert_eq!(month.starts_at, free.ends_at);
    assert_eq!(month.ends_at, aule_platform::when::add_months(free.ends_at, 1).unwrap());

    // A date that is not the one the family was told does not shorten its days.
    for (email, next) in [
        ("late@example.org", None),
        ("early@example.org", Some(aule_platform::when::now() + time::Duration::days(1))),
    ] {
        let token = app.sign_in(email, "Other").await;
        let row = checkout_of(&app, &subscribe_with(&app, &token, Some(7)).await.1).await;
        authorize(&app, &provider, &row, next).await;
        let row = checkout::Entity::find_by_id(row.id).one(&app.state.db).await.unwrap().unwrap();
        let free = subscription::Entity::find()
            .all(&app.state.db)
            .await
            .unwrap()
            .into_iter()
            .find(|period| period.provider_subscription == row.provider_id)
            .unwrap();
        assert_eq!(free.ends_at - free.starts_at, time::Duration::days(7), "{email}");
    }
}
#[sqlx::test(migrations = false)]
async fn an_agreement_without_its_free_days_is_ended_before_anybody_is_sent_to_it(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    provider.forgets_free_days.store(true, Ordering::SeqCst);
    let (status, answer) = subscribe_with(&app, &token, Some(7)).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{answer}");
    let row = checkout::Entity::find().one(&app.state.db).await.unwrap().unwrap();
    assert!(row.cancelled_at.is_some());
    assert_eq!(provider.agreements.lock().unwrap()[&row.id].status, "cancelled");

    // The next try starts clean. One whose answer was lost is found with its days.
    provider.forgets_free_days.store(false, Ordering::SeqCst);
    provider.lose_create.store(true, Ordering::SeqCst);
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.0, StatusCode::SERVICE_UNAVAILABLE);
    let (status, answer) = subscribe_with(&app, &token, Some(7)).await;
    assert_eq!((status, &answer["status"]), (StatusCode::OK, &json!("pending")), "{answer}");
    assert_eq!(provider.creates.load(Ordering::SeqCst), 2);

    // Shown and then changed at the provider, it is never taken as authorized.
    let row = checkout_of(&app, &answer).await;
    {
        let mut agreements = provider.agreements.lock().unwrap();
        let agreement = agreements.get_mut(&row.id).unwrap();
        agreement.auto_recurring.free_trial = None;
        agreement.status = "authorized".into();
    }
    assert!(billing::reconcile_checkout(&app.state, row.id).await.is_err());
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 0);
}
#[sqlx::test(migrations = false)]
async fn cancelled_during_its_free_days_a_renewal_keeps_them_and_what_it_charges_is_given_back(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = checkout_of(&app, &subscribe_with(&app, &token, Some(7)).await.1).await;
    authorize(&app, &provider, &row, None).await;
    let cancel = app.call(Method::POST, "/v1/me/billing/cancel", Some(&token), Some(json!({}))).await;
    assert_eq!(cancel.0, StatusCode::OK, "{}", cancel.1);
    let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(&token), None).await;
    assert_eq!((&plan["plan"], &plan["renews"]), (&json!("card_trial"), &json!(false)), "{plan}");

    // Charged anyway: kept as the provider has it, giving nothing, and asked back.
    let told = async |words: &str| {
        while jobs::work_once(&app.state).await.unwrap() {}
        app.mail.sent.lock().unwrap().iter().filter(|(_, subject, _)| subject.contains(words)).count()
    };
    let charge = async || payment::Entity::find_by_id("701").one(&app.state.db).await.unwrap().unwrap();
    provider.refund_waits.store(true, Ordering::SeqCst);
    provider.pay(approved(&row, 701));
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    let kept = charge().await;
    assert_eq!((kept.status.as_str(), kept.access_id), ("approved", None), "not given back until it is");
    assert_eq!(provider.refunds.load(Ordering::SeqCst), 1);
    assert_eq!((told("Pago confirmado").await, told("Pago reembolsado").await), (0, 0));

    // The reconciliation finds it given back, and asks for it no more.
    provider.gave_back(701);
    for _ in 0..2 {
        billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    }
    assert_eq!(charge().await.status, "refunded");
    assert_eq!(provider.refunds.load(Ordering::SeqCst), 1);
    assert_eq!((told("Pago confirmado").await, told("Pago reembolsado").await), (0, 1));
    // The free days are still the family's, and it has no others.
    let periods = subscription::Entity::find().all(&app.state.db).await.unwrap();
    assert_eq!(periods.iter().map(|period| period.plan.as_str()).collect::<Vec<_>>(), ["card_trial"]);
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.0, StatusCode::CONFLICT);
    assert_eq!(subscribe_with(&app, &token, None).await.0, StatusCode::OK);
}

async fn month_with(app: &App, token: &str, trial_days: Option<i32>) -> (StatusCode, Value) {
    let body = json!({ "accept_month": true, "language": "es", "trial_days": trial_days });
    app.call(Method::POST, "/v1/me/billing/month", Some(token), Some(body)).await
}
async fn ask_refund(app: &App, token: &str) -> (StatusCode, Value) {
    app.call(Method::POST, "/v1/me/billing/refund", Some(token), Some(json!({}))).await
}
async fn billing_of(app: &App, token: &str) -> Value {
    app.call(Method::GET, "/v1/me/billing", Some(token), None).await.1
}
/// The plans of the accesses there are, the ones a checkout's family has.
async fn accesses(app: &App, row: &checkout::Model) -> Vec<String> {
    let mut all = subscription::Entity::find().all(&app.state.db).await.unwrap();
    all.retain(|access| Some(access.family_id) == row.family_id);
    all.sort_by_key(|access| access.starts_at);
    all.into_iter().map(|access| access.plan).collect()
}
/// What was mailed to an address under a subject, once the work due is done.
async fn mailed(app: &App, to: &str, words: &str) -> Vec<String> {
    while jobs::work_once(&app.state).await.unwrap() {}
    let sent = app.mail.sent.lock().unwrap();
    let told = sent.iter().filter(|(address, subject, _)| address == to && subject.contains(words));
    told.map(|(_, _, body)| body.clone()).collect()
}

#[sqlx::test(migrations = false)]
async fn a_cards_own_check_gives_nothing_and_does_not_hide_the_first_charge(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = checkout_of(&app, &subscribe_with(&app, &token, Some(7)).await.1).await;
    authorize(&app, &provider, &row, None).await;

    // The provider tries the card for another amount, before the real charge.
    provider.pay(Payment { transaction_amount: 1.0, ..approved(&row, 710) });
    provider.pay(approved(&row, 711));
    for _ in 0..2 {
        assert!(billing::reconcile_checkout(&app.state, row.id).await.is_err(), "it is still said");
    }
    assert_eq!(accesses(&app, &row).await, ["card_trial", "paid"]);
    assert!(payment::Entity::find_by_id("710").one(&app.state.db).await.unwrap().is_none());
    let charged = payment::Entity::find_by_id("711").one(&app.state.db).await.unwrap().unwrap();
    assert_eq!((charged.status.as_str(), charged.access_id.is_some()), ("approved", true));
}
#[sqlx::test(migrations = false)]
async fn a_creation_the_provider_refuses_leaves_the_family_free_to_try_again(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let only = async || checkout::Entity::find().one(&app.state.db).await.unwrap().unwrap();

    // It failed: the agreement may be there, so another is never made.
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    *provider.refuses_create.lock().unwrap() = Some(500);
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.0, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!((only().await.status.as_str(), only().await.cancelled_at), ("creating", None));
    *provider.refuses_create.lock().unwrap() = None;
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.0, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(provider.creates.load(Ordering::SeqCst), 0);
    checkout::Entity::delete_many().exec(&app.state.db).await.unwrap();

    // It refused: nothing was made, and the next try starts clean.
    *provider.refuses_create.lock().unwrap() = Some(400);
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.0, StatusCode::SERVICE_UNAVAILABLE);
    let refused = only().await;
    assert!(refused.cancelled_at.is_some() && refused.active_family_id.is_none(), "{refused:?}");
    *provider.refuses_create.lock().unwrap() = None;
    let (status, answer) = subscribe_with(&app, &token, Some(7)).await;
    assert_eq!((status, &answer["status"]), (StatusCode::OK, &json!("pending")), "{answer}");
    assert_ne!(answer["id"], json!(refused.id));

    // It goes on being looked for, and not being there is no failure.
    billing::reconcile_checkout(&app.state, refused.id).await.unwrap();
    // What a search answers of another family's is not touched.
    let other = agreement(Uuid::new_v4(), refused.amount_cents);
    provider.agreements.lock().unwrap().insert(refused.id, other);
    assert!(billing::reconcile_checkout(&app.state, refused.id).await.is_err());
    assert_eq!(provider.agreements.lock().unwrap()[&refused.id].status, "pending");
    // There after all, and charged: it is ended and the money given back.
    let mut made = agreement(refused.id, refused.amount_cents);
    made.auto_recurring.free_trial = Some(FreeTrial { frequency: 7, frequency_type: "days".into() });
    provider.agreements.lock().unwrap().insert(refused.id, made);
    leaves_card(&provider, &refused, None);
    provider.pay(approved(&refused, 720));
    billing::reconcile_checkout(&app.state, refused.id).await.unwrap();
    assert_eq!(provider.agreements.lock().unwrap()[&refused.id].status, "cancelled");
    let charged = payment::Entity::find_by_id("720").one(&app.state.db).await.unwrap().unwrap();
    assert_eq!((charged.status.as_str(), charged.access_id), ("refunded", None));
    assert_eq!(subscription::Entity::find().count(&app.state.db).await.unwrap(), 0);
}
#[sqlx::test(migrations = false)]
async fn a_month_is_given_back_in_its_days_and_only_once(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    // Bought while it is off, a month has no days to give it back in.
    let old = app.sign_in("before@example.org", "Before").await;
    let before = pay_a_month(&app, &old).await;
    provider.pay(approved(&before, 719));
    billing::reconcile_checkout(&app.state, before.id).await.unwrap();
    set_card_trial(&app, Some(7)).await;
    assert_eq!(billing_of(&app, &old).await["refund_until"], Value::Null);
    assert_eq!(ask_refund(&app, &old).await.0, StatusCode::CONFLICT);

    // The page must have shown the days, and the checkout and the consent keep them.
    assert_eq!(month_with(&app, &token, None).await.0, StatusCode::CONFLICT);
    let (status, answer) = month_with(&app, &token, Some(7)).await;
    assert_eq!((status, &answer["trial_days"]), (StatusCode::OK, &json!(7)), "{answer}");
    let row = checkout_of(&app, &answer).await;
    assert_eq!((row.trial_days, &row.buyer["trial_days"]), (Some(7), &json!(7)));
    assert_eq!(
        month_with(&app, &token, Some(7)).await.1["id"],
        answer["id"],
        "the same one, still to be paid"
    );
    assert_eq!(ask_refund(&app, &token).await.0, StatusCode::CONFLICT, "nothing was paid");

    let paid = approved(&row, 720);
    let until = paid.date_approved.unwrap() + time::Duration::days(7);
    provider.pay(paid);
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    let mine = billing_of(&app, &token).await;
    assert_eq!(
        aule_platform::when::parse(mine["refund_until"].as_str().unwrap()).map(aule_platform::when::micros),
        Some(aule_platform::when::micros(until))
    );
    assert_eq!((&mine["refund_pending"], &mine["trial_days"]), (&json!(false), &Value::Null));
    assert_eq!(accesses(&app, &row).await, ["paid"]);

    // Given back whole, the month goes with it. Asked again, there is nothing.
    let (status, answer) = ask_refund(&app, &token).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!((&answer["refund_until"], &answer["refund_pending"]), (&Value::Null, &json!(false)));
    assert_eq!(answer["payments"][0]["status"], "refunded");
    assert!(accesses(&app, &row).await.is_empty());
    assert_eq!(ask_refund(&app, &token).await.0, StatusCode::CONFLICT);
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    assert_eq!(provider.refunds.load(Ordering::SeqCst), 1);
    let told = mailed(&app, "buyer@example.org", "Pago reembolsado").await;
    assert_eq!(told.len(), 1);
    assert!(told[0].contains("S/ 59.00") && told[0].contains("ya no está activo"), "{}", told[0]);
    assert!(!told[0].contains("antes de que termine"), "{}", told[0]);
    // Its money back, the family had its free days: it is not offered others.
    assert_eq!(billing_of(&app, &token).await["trial_days"], Value::Null);
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.0, StatusCode::CONFLICT);
    assert_eq!(month_with(&app, &token, Some(7)).await.0, StatusCode::CONFLICT);

    // Its days over, the month stays and so does the money.
    let late = app.sign_in("late@example.org", "Late").await;
    let row = checkout_of(&app, &month_with(&app, &late, Some(7)).await.1).await;
    let long_ago = aule_platform::when::now() - time::Duration::days(8);
    provider.pay(Payment { date_approved: Some(long_ago), ..approved(&row, 721) });
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    assert_eq!(billing_of(&app, &late).await["refund_until"], Value::Null);
    assert_eq!(ask_refund(&app, &late).await.0, StatusCode::CONFLICT);
    assert_eq!(accesses(&app, &row).await, ["paid"]);
    assert_eq!(provider.refunds.load(Ordering::SeqCst), 1);
}
#[sqlx::test(migrations = false)]
async fn a_refund_asked_for_in_time_is_honoured_although_the_provider_fails(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = checkout_of(&app, &month_with(&app, &token, Some(7)).await.1).await;
    provider.pay(approved(&row, 730));
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    let asked_at =
        async || checkout::Entity::find_by_id(row.id).one(&app.state.db).await.unwrap().unwrap().cancelled_at;

    // No balance to give it back from: the family is told it is on its way.
    provider.refund_down.store(true, Ordering::SeqCst);
    for _ in 0..2 {
        let (status, answer) = ask_refund(&app, &token).await;
        assert_eq!(status, StatusCode::OK, "{answer}");
        assert_eq!((&answer["refund_pending"], &answer["refund_until"]), (&json!(true), &Value::Null));
    }
    let first = asked_at().await;
    assert!(first.is_some());

    // Its days pass, and the provider goes on failing: it is still owed.
    provider.payments.lock().unwrap().get_mut(&730).unwrap().date_approved =
        Some(aule_platform::when::now() - time::Duration::days(8));
    assert!(billing::reconcile_checkout(&app.state, row.id).await.is_err());
    assert_eq!(ask_refund(&app, &token).await.1["refund_pending"], true);

    // It takes it, and has not given it back yet: still not said to be.
    // It is the platform's own schedule that asks, with nobody's page open.
    provider.refund_down.store(false, Ordering::SeqCst);
    provider.refund_waits.store(true, Ordering::SeqCst);
    let tries = provider.refunds.load(Ordering::SeqCst);
    next_pass(&app).await;
    assert!(mailed(&app, "buyer@example.org", "Pago reembolsado").await.is_empty());
    assert_eq!(provider.refunds.load(Ordering::SeqCst), tries + 1);
    assert_eq!(billing_of(&app, &token).await["refund_pending"], true);

    provider.gave_back(730);
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    let mine = billing_of(&app, &token).await;
    assert_eq!(
        (&mine["refund_pending"], &mine["payments"][0]["status"]),
        (&json!(false), &json!("refunded"))
    );
    assert!(accesses(&app, &row).await.is_empty());
    assert_eq!(asked_at().await, first, "when it was asked for does not move");
    assert_eq!(mailed(&app, "buyer@example.org", "Pago reembolsado").await.len(), 1);
}
#[sqlx::test(migrations = false)]
async fn a_family_that_pays_a_month_is_left_with_no_card_to_leave(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let now_in = async |row: &checkout::Model| {
        checkout::Entity::find_by_id(row.id).one(&app.state.db).await.unwrap().unwrap()
    };
    let at_provider = |row: &checkout::Model| provider.agreements.lock().unwrap()[&row.id].status.clone();

    // The renewal it opened and did not finish is ended before the month is
    // handed over; if it cannot be, no month is either.
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let open = checkout_of(&app, &subscribe_with(&app, &token, Some(7)).await.1).await;
    provider.cancel_down.store(true, Ordering::SeqCst);
    assert_eq!(month_with(&app, &token, Some(7)).await.0, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(checkout::Entity::find().count(&app.state.db).await.unwrap(), 1);
    provider.cancel_down.store(false, Ordering::SeqCst);
    assert_eq!(month_with(&app, &token, Some(7)).await.0, StatusCode::OK);
    assert_eq!(at_provider(&open), "cancelled");
    assert!(now_in(&open).await.cancelled_at.is_some());

    // One it finished a moment ago is its renewal, although no notice came yet.
    let token = app.sign_in("quick@example.org", "Quick").await;
    let left = checkout_of(&app, &subscribe_with(&app, &token, Some(7)).await.1).await;
    provider.agreements.lock().unwrap().get_mut(&left.id).unwrap().status = "authorized".into();
    assert_eq!(month_with(&app, &token, Some(7)).await.0, StatusCode::CONFLICT);
    assert_eq!(
        (at_provider(&left).as_str(), now_in(&left).await.status.as_str()),
        ("authorized", "authorized")
    );
    assert_eq!(accesses(&app, &left).await, ["card_trial"]);

    // The month's page was opened first, and is paid with the renewal open.
    let token = app.sign_in("back@example.org", "Back").await;
    let month = checkout_of(&app, &month_with(&app, &token, Some(7)).await.1).await;
    let open = checkout_of(&app, &subscribe_with(&app, &token, Some(7)).await.1).await;
    provider.pay(approved(&month, 740));
    billing::reconcile_checkout(&app.state, month.id).await.unwrap();
    assert_eq!(at_provider(&open), "cancelled");
    assert!(now_in(&open).await.cancelled_at.is_some());
    assert_eq!(accesses(&app, &month).await, ["paid"]);

    // While it is off nothing of this changes: both may be open, as before.
    set_card_trial(&app, None).await;
    let token = app.sign_in("plain@example.org", "Plain").await;
    let open = checkout_of(&app, &subscribe_with(&app, &token, None).await.1).await;
    assert_eq!(month_with(&app, &token, None).await.0, StatusCode::OK);
    assert_eq!(at_provider(&open), "pending");
}
#[sqlx::test(migrations = false)]
async fn the_first_charge_is_told_once_two_days_before_unless_it_was_cancelled(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let ends_in = async |row: &checkout::Model, left: time::Duration| {
        let mut all = subscription::Entity::find().all(&app.state.db).await.unwrap();
        all.retain(|access| Some(access.family_id) == row.family_id);
        let mut update = all.remove(0).into_active_model();
        update.starts_at = Set(aule_platform::when::now() - time::Duration::days(5));
        update.ends_at = Set(aule_platform::when::now() + left);
        update.update(&app.state.db).await.unwrap();
    };
    let start = async |email: &str, language: &str| {
        let token = app.sign_in(email, "Buyer").await;
        let body = json!({ "accept_recurring": true, "language": language, "trial_days": 7 });
        let answer = app.call(Method::POST, "/v1/me/billing/subscribe", Some(&token), Some(body)).await.1;
        let row = checkout_of(&app, &answer).await;
        authorize(&app, &provider, &row, None).await;
        (token, row)
    };
    let cancel = async |token: &str| {
        let answer = app.call(Method::POST, "/v1/me/billing/cancel", Some(token), Some(json!({}))).await;
        assert_eq!(answer.0, StatusCode::OK, "{}", answer.1);
    };

    let (_, row) = start("buyer@example.org", "es").await;
    billing::schedule(&app.state).await.unwrap();
    assert!(mailed(&app, "buyer@example.org", "primer cobro").await.is_empty(), "it is far");
    ends_in(&row, time::Duration::hours(47)).await;
    for _ in 0..2 {
        billing::schedule(&app.state).await.unwrap();
        let told = mailed(&app, "buyer@example.org", "Tu primer cobro es el").await;
        assert_eq!(told.len(), 1);
        assert_eq!(told[0].matches("S/ 59.00").count(), 2, "{}", told[0]);
        assert!(told[0].contains("cada mes") && told[0].contains("no pagas nada"), "{}", told[0]);
        assert!(told[0].ends_with("https://page.example.org/?page=billing"), "{}", told[0]);
    }

    let (_, row) = start("english@example.org", "en").await;
    ends_in(&row, time::Duration::hours(30)).await;
    billing::schedule(&app.state).await.unwrap();
    let told = mailed(&app, "english@example.org", "Your first charge is on").await;
    assert_eq!(told.len(), 1);
    assert!(told[0].contains("S/ 59.00 every month"), "{}", told[0]);

    // Cancelled before it is due, or after it was queued: nobody is told.
    let (token, row) = start("early@example.org", "es").await;
    ends_in(&row, time::Duration::hours(30)).await;
    cancel(&token).await;
    billing::schedule(&app.state).await.unwrap();
    let (token, row) = start("queued@example.org", "es").await;
    ends_in(&row, time::Duration::hours(30)).await;
    billing::schedule(&app.state).await.unwrap();
    assert_eq!(
        app.count("select count(*) from jobs where kind = 'card_trial_reminder' and done_at is null").await,
        1
    );
    cancel(&token).await;
    for email in ["early@example.org", "queued@example.org"] {
        assert!(mailed(&app, email, "primer cobro").await.is_empty(), "{email}");
    }
}
#[sqlx::test(migrations = false)]
async fn a_charge_that_fails_gives_no_month_and_says_how_to_pay(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = checkout_of(&app, &subscribe_with(&app, &token, Some(7)).await.1).await;
    authorize(&app, &provider, &row, None).await;
    let failed = Payment { status: "rejected".into(), date_approved: None, ..approved(&row, 750) };
    provider.pay(failed.clone());
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    assert_eq!(accesses(&app, &row).await, ["card_trial"]);
    let told = mailed(&app, "buyer@example.org", "Pago rechazado").await;
    assert_eq!(told.len(), 1);
    for words in [
        "No pudimos cobrar tu plan de Aule: S/ 59.00",
        "las sesiones se detienen hasta que se complete el pago",
        "Mercado Pago puede volver a intentarlo",
        "https://page.example.org/?page=billing",
    ] {
        assert!(told[0].contains(words), "{words}: {}", told[0]);
    }

    // Tried again and paid, the month comes after the free days.
    provider.pay(approved(&row, 750));
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    assert_eq!(accesses(&app, &row).await, ["card_trial", "paid"]);
}
#[sqlx::test(migrations = false)]
async fn only_the_team_tries_free_days_and_tiers_nobody_is_offered(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    for (id, tier) in [
        ("trying", json!({ "name": "Trying", "price_cents": 500, "active": false })),
        ("gift", json!({ "name": "Gift", "price_cents": 0 })),
    ] {
        let saved = app.admin(Method::PUT, &format!("/v1/admin/tiers/{id}"), Some(tier)).await;
        assert_eq!(saved.0, StatusCode::OK, "{}", saved.1);
    }
    let buy = |token: &str, what: &str, tier: &str, days: Option<i32>| {
        let accept = if what == "month" { "accept_month" } else { "accept_recurring" };
        let body = json!({ accept: true, "tier_id": tier, "trial_days": days });
        let (path, token) = (format!("/v1/me/billing/{what}"), token.to_string());
        let app = &app;
        async move { app.call(Method::POST, &path, Some(&token), Some(body)).await }
    };

    let family = app.sign_in("buyer@example.org", "Buyer").await;
    for what in ["subscribe", "month"] {
        assert_eq!(buy(&family, what, "trying", None).await.0, StatusCode::BAD_REQUEST, "{what}");
        assert_eq!(buy(&family, what, "paid", Some(3)).await.0, StatusCode::CONFLICT, "{what}");
    }
    let team = app.sign_in("team@example.org", "Team").await;
    // Not before the database can keep the days: the card would be charged without them.
    assert_eq!(buy(&team, "subscribe", "trying", Some(1)).await.0, StatusCode::CONFLICT);
    assert!(provider.agreements.lock().unwrap().is_empty());
    takes_card_trials(&app).await;
    for (tier, days, refused) in [
        ("trying", Some(0), StatusCode::CONFLICT),
        ("trying", Some(31), StatusCode::CONFLICT),
        ("gift", Some(3), StatusCode::BAD_REQUEST),
    ] {
        assert_eq!(buy(&team, "subscribe", tier, days).await.0, refused, "{tier} {days:?}");
    }
    assert_eq!(checkout::Entity::find().count(&app.state.db).await.unwrap(), 0);

    // With the trial off, a card of the team's; and again, as often as needed.
    for days in [1, 30] {
        let (status, answer) = buy(&team, "subscribe", "trying", Some(days)).await;
        assert_eq!(status, StatusCode::OK, "{answer}");
        assert_eq!((&answer["amount_cents"], &answer["trial_days"]), (&json!(500), &json!(days)));
        let row = checkout_of(&app, &answer).await;
        authorize(&app, &provider, &row, None).await;
        assert_eq!(accesses(&app, &row).await.last().map(String::as_str), Some("card_trial"));
        let cancel = app.call(Method::POST, "/v1/me/billing/cancel", Some(&team), Some(json!({}))).await;
        assert_eq!(cancel.0, StatusCode::OK, "{}", cancel.1);
    }
    let (status, answer) = buy(&team, "month", "trying", Some(2)).await;
    assert_eq!((status, &answer["trial_days"]), (StatusCode::OK, &json!(2)), "{answer}");
}
#[sqlx::test(migrations = false)]
async fn the_store_is_told_the_days_a_card_has_before_it_is_charged(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, _) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let (_, catalog) = app.call(Method::GET, "/v1/store/catalog", Some(STORE), None).await;
    assert_eq!(catalog["trial"], json!({ "sessions": 4, "days": 30, "card_days": 7 }));
}
#[sqlx::test(migrations = false)]
async fn free_days_the_database_refused_are_written_on_the_next_pass_and_once(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = checkout_of(&app, &subscribe_with(&app, &token, Some(7)).await.1).await;
    let kept = async || checkout::Entity::find_by_id(row.id).one(&app.state.db).await.unwrap().unwrap();

    // The check as migration 0019 left it: the card is left, and the row refused.
    sqlx::raw_sql(
        "alter table subscriptions drop constraint subscriptions_plan_check,
             add constraint subscriptions_plan_check check (plan in ('paid', 'granted'))",
    )
    .execute(&app.state.pool)
    .await
    .unwrap();
    leaves_card(&provider, &row, None);
    assert!(billing::reconcile_checkout(&app.state, row.id).await.is_err());
    next_pass(&app).await;
    assert_eq!((kept().await.status.as_str(), kept().await.activated_at), ("pending", None), "not done");
    assert!(accesses(&app, &row).await.is_empty());

    takes_card_trials(&app).await;
    for _ in 0..2 {
        next_pass(&app).await;
        assert_eq!(accesses(&app, &row).await, ["card_trial"]);
    }
    assert_eq!(kept().await.status, "authorized");
    assert!(kept().await.activated_at.is_some());
}
#[sqlx::test(migrations = false)]
async fn a_card_learned_of_late_is_charged_the_day_the_provider_says(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let now = aule_platform::when::now();
    let ends = async |email: &str, bought: time::Duration, next: time::OffsetDateTime| {
        let token = app.sign_in(email, "Buyer").await;
        let row = checkout_of(&app, &subscribe_with(&app, &token, Some(7)).await.1).await;
        let mut update = row.into_active_model();
        update.created_at = Set(now - bought);
        let row = update.update(&app.state.db).await.unwrap();
        authorize(&app, &provider, &row, Some(next)).await;
        let mut all = subscription::Entity::find().all(&app.state.db).await.unwrap();
        all.retain(|access| Some(access.family_id) == row.family_id);
        assert_eq!(all.len(), 1);
        all.remove(0).ends_at
    };

    // It left its card six days ago, and nobody told the platform until now.
    let charged = now + time::Duration::hours(26);
    let late = ends("late@example.org", time::Duration::days(6), charged).await;
    assert_eq!(aule_platform::when::micros(late), aule_platform::when::micros(charged));
    billing::schedule(&app.state).await.unwrap();
    let local = time::UtcOffset::from_whole_seconds(app.state.config.timezone_offset_minutes * 60).unwrap();
    let day = format!("Tu primer cobro es el {} de", charged.to_offset(local).day());
    assert_eq!(mailed(&app, "late@example.org", &day).await.len(), 1);

    // Sooner than its days allow, or a month on, it is not the day it was told.
    for (email, bought, next) in [
        ("sooner@example.org", 3, now + time::Duration::days(2)),
        ("month@example.org", 6, now + time::Duration::days(31)),
    ] {
        let kept = ends(email, time::Duration::days(bought), next).await;
        assert!(
            (kept - (now + time::Duration::days(7))).abs() < time::Duration::minutes(5),
            "{email}: {kept}"
        );
    }
}
#[sqlx::test(migrations = false)]
async fn a_payment_given_back_without_its_date_gives_no_second_trial(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let (app, provider) = configured(pool);
    set_card_trial(&app, Some(7)).await;
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let row = checkout_of(&app, &month_with(&app, &token, Some(7)).await.1).await;
    provider.pay(approved(&row, 760));
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    let kept = async || payment::Entity::find_by_id("760").one(&app.state.db).await.unwrap().unwrap();
    let paid_at = kept().await.approved_at;
    assert!(paid_at.is_some());

    provider.gave_back(760);
    provider.payments.lock().unwrap().get_mut(&760).unwrap().date_approved = None;
    billing::reconcile_checkout(&app.state, row.id).await.unwrap();
    assert_eq!((kept().await.status.as_str(), kept().await.approved_at), ("refunded", paid_at));
    assert!(accesses(&app, &row).await.is_empty());
    assert_eq!(billing_of(&app, &token).await["trial_days"], Value::Null);
    assert_eq!(subscribe_with(&app, &token, Some(7)).await.0, StatusCode::CONFLICT);
}
