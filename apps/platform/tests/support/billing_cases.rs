use super::*;
use aule_platform::billing::{self, gateway::*};
use aule_platform::config::Payments;
use aule_platform::entity::{billing_checkout as checkout, billing_payment as payment, subscription};
use sea_orm::{EntityTrait, PaginatorTrait};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use uuid::Uuid;

#[derive(Default)]
struct Provider {
    agreements: Mutex<HashMap<Uuid, Agreement>>,
    orders: Mutex<HashMap<Uuid, Hosted>>,
    payments: Mutex<HashMap<u64, Payment>>,
    creates: AtomicUsize,
    lose_create: AtomicBool,
    cancel_down: AtomicBool,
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
        },
        init_point: Some("https://www.mercadopago.com.pe/subscriptions/checkout".into()),
    }
}
#[async_trait]
impl Gateway for Provider {
    async fn create_agreement(&self, id: Uuid, _: &str, amount_cents: i64) -> Result<Agreement> {
        self.creates.fetch_add(1, Ordering::SeqCst);
        let row = agreement(id, amount_cents);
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
        self.agreements.lock().unwrap().values().find(|a| a.id == id).cloned().ok_or(GatewayError::Invalid)
    }
    async fn cancel(&self, id: &str) -> Result<Agreement> {
        if self.cancel_down.load(Ordering::SeqCst) {
            return Err(GatewayError::Unavailable);
        }
        let mut rows = self.agreements.lock().unwrap();
        let row = rows.values_mut().find(|a| a.id == id).ok_or(GatewayError::Invalid)?;
        row.status = "cancelled".into();
        Ok(row.clone())
    }
    async fn payment(&self, id: &str) -> Result<Payment> {
        self.payments
            .lock()
            .unwrap()
            .get(&id.parse().map_err(|_| GatewayError::Invalid)?)
            .cloned()
            .ok_or(GatewayError::Invalid)
    }
    async fn invoice(&self, _: &str) -> Result<Invoice> {
        Err(GatewayError::Invalid)
    }
    async fn invoices(&self, id: &str) -> Result<Vec<Invoice>> {
        let order = Uuid::parse_str(id).map_err(|_| GatewayError::Invalid)?;
        Ok(self
            .payments
            .lock()
            .unwrap()
            .values()
            .filter(|p| p.external_reference == Some(reference(order)))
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
    async fn create_month(&self, id: Uuid, email: &str, amount_cents: i64) -> Result<Hosted> {
        self.create_order(id, email, 1, amount_cents, 0).await
    }
    async fn find_order(&self, id: Uuid) -> Result<Option<Hosted>> {
        Ok(self.orders.lock().unwrap().get(&id).cloned())
    }
    async fn order_payments(&self, id: Uuid) -> Result<Vec<Payment>> {
        Ok(self
            .payments
            .lock()
            .unwrap()
            .values()
            .filter(|p| p.external_reference == Some(reference(id)))
            .cloned()
            .collect())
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
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn billing_receipts_are_verified_once_and_refunds_cannot_be_replayed(pool: PgPool) {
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
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn billing_recovers_ambiguous_creation_and_cancellation_keeps_paid_time(pool: PgPool) {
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
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn billing_refuses_account_erasure_until_remote_renewal_has_stopped(pool: PgPool) {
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
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn the_store_catalog_adds_the_plans_on_sale_the_trial_and_the_beta(pool: PgPool) {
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
            "trial": { "sessions": 4, "days": 30 },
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

    // The beta's tier made free is no longer on sale.
    let free = json!({ "price_cents": 0 });
    assert_eq!(app.admin(Method::PUT, "/v1/admin/tiers/beta", Some(free)).await.0, StatusCode::OK);
    let (_, catalog) = app.call(Method::GET, "/v1/store/catalog", Some(STORE), None).await;
    let ids: Vec<&str> =
        catalog["plans"].as_array().unwrap().iter().map(|plan| plan["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["paid", "hours"]);
}
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn billing_device_price_coverage_free_reservation_and_redemption_are_enforced(pool: PgPool) {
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
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn a_device_order_keeps_the_version_of_the_terms_that_were_accepted(pool: PgPool) {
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
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn a_device_order_takes_each_document_a_receipt_may_name(pool: PgPool) {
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
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn the_complaints_book_keeps_each_sheet_under_the_next_number_of_its_year(pool: PgPool) {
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
    sqlx::query(
        "update complaints set year = year - 1,
                               number = 'LR-' || (year - 1)::text || '-' || lpad(seq::text, 6, '0')",
    )
    .execute(&app.state.pool)
    .await
    .unwrap();
    let (_, new_year) = file(STORE, complaint(Uuid::new_v4())).await;
    assert_eq!(new_year["number"], format!("LR-{year}-000001"));
}
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn billing_reconciliation_finds_a_payment_without_a_webhook(pool: PgPool) {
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

#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn billing_webhook_commits_work_before_answer_and_worker_grants_once(pool: PgPool) {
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

#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn a_checkout_charges_the_tier_chosen_and_its_months_keep_that_tier_and_price(pool: PgPool) {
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
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn a_family_waiting_for_the_beta_cannot_pay_until_the_team_accepts_it(pool: PgPool) {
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
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn the_months_of_a_device_let_a_waiting_family_into_the_beta(pool: PgPool) {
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

#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn changing_tier_pays_no_day_twice_and_a_paying_family_stays_in_the_beta(pool: PgPool) {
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
async fn pay_month(app: &App, token: &str) -> (StatusCode, Value) {
    app.call(Method::POST, "/v1/me/billing/month", Some(token), Some(json!({ "language": "es" }))).await
}
async fn kept(app: &App, answer: &Value) -> checkout::Model {
    checkout::Entity::find_by_id(answer["id"].as_str().unwrap().parse::<Uuid>().unwrap())
        .one(&app.state.db)
        .await
        .unwrap()
        .unwrap()
}
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn a_month_paid_once_waits_for_the_paid_month_renews_nothing_and_a_refund_takes_it_back(pool: PgPool) {
    let (app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let plan = subscribe(&app, &token).await;
    billing::apply_payment(&app.state, &plan, approved(&plan, 700)).await.unwrap();
    let creates = provider.creates.load(Ordering::SeqCst);

    // No renewal to accept and no subscription to cancel first; asked again
    // while unpaid, it is the same checkout and the same preference.
    let (status, first) = pay_month(&app, &token).await;
    assert_eq!(status, StatusCode::OK, "{first}");
    assert_eq!(
        (first["kind"].as_str(), first["status"].as_str(), first["amount_cents"].as_i64()),
        (Some("month"), Some("pending"), Some(5900))
    );
    let url = first["checkout_url"].as_str().expect("the page goes to the checkout").to_string();
    assert_eq!(pay_month(&app, &token).await, (StatusCode::OK, first.clone()));
    assert_eq!(provider.creates.load(Ordering::SeqCst), creates + 1);
    let (_, offer) = app.call(Method::GET, "/v1/me/billing", Some(&token), None).await;
    assert_eq!(
        (&offer["month"]["id"], offer["month"]["checkout_url"].as_str()),
        (&first["id"], Some(url.as_str()))
    );
    let month = kept(&app, &first).await;
    assert_eq!((month.tier_id.as_deref(), month.active_family_id), (Some("paid"), None));

    // Paid, it is a month of the tier that begins where the paid month ends.
    billing::apply_payment(&app.state, &month, approved(&month, 701)).await.unwrap();
    billing::apply_payment(&app.state, &month, approved(&month, 701)).await.unwrap();
    // Its receipt goes now, before the refund below sends the next.
    while jobs::work_once(&app.state).await.unwrap() {}
    let mut months = subscription::Entity::find().all(&app.state.db).await.unwrap();
    months.sort_by_key(|row| row.starts_at);
    assert_eq!(months.len(), 2);
    assert_eq!(months[1].starts_at, months[0].ends_at);
    assert_eq!(months[1].ends_at, aule_platform::when::add_months(months[1].starts_at, 1).unwrap());
    assert_eq!((months[1].tier_id.as_deref(), months[1].price_cents), (Some("paid"), Some(5900)));
    assert_eq!(kept(&app, &first).await.status, "approved");
    let (_, offer) = app.call(Method::GET, "/v1/me/billing", Some(&token), None).await;
    assert_eq!(offer["payments"].as_array().unwrap().len(), 2, "{offer}");
    assert_eq!(offer["month"]["checkout_url"], Value::Null);

    // Another month is another checkout.
    let (status, second) = pay_month(&app, &token).await;
    assert_eq!(status, StatusCode::OK, "{second}");
    assert_ne!(second["id"], first["id"]);

    // A refund takes back that month alone, and its checkout says so.
    let refunded =
        Payment { status: "refunded".into(), transaction_amount_refunded: 59.0, ..approved(&month, 701) };
    billing::apply_payment(&app.state, &month, refunded).await.unwrap();
    let left = subscription::Entity::find().all(&app.state.db).await.unwrap();
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].id, months[0].id);
    assert_eq!(kept(&app, &first).await.status, "refunded");

    // Each receipt says nothing renews.
    while jobs::work_once(&app.state).await.unwrap() {}
    let sent = app.mail.sent.lock().unwrap().clone();
    let receipts: Vec<&String> = sent
        .iter()
        .filter(|(to, _, text)| to == "buyer@example.org" && text.contains(&month.id.to_string()))
        .map(|(_, _, text)| text)
        .collect();
    assert_eq!(receipts.len(), 2, "approved and refunded: {sent:?}");
    assert!(receipts.iter().all(|text| text.contains("no se renueva")), "{receipts:?}");
}
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn a_month_is_found_after_a_lost_creation_and_its_payment_arrives_by_webhook(pool: PgPool) {
    use hmac::{Hmac, KeyInit, Mac};
    use sha2::Sha256;
    let (mut app, provider) = configured(pool);
    let token = app.sign_in("buyer@example.org", "Buyer").await;

    // Free access sells nothing.
    Arc::make_mut(&mut app.state.config).free_access = true;
    app.router = http::router(app.state.clone());
    assert_eq!(pay_month(&app, &token).await.0, StatusCode::CONFLICT);
    Arc::make_mut(&mut app.state.config).free_access = false;
    app.router = http::router(app.state.clone());

    // The provider made it but the answer was lost: it is found, not made again.
    provider.lose_create.store(true, Ordering::SeqCst);
    assert_eq!(pay_month(&app, &token).await.0, StatusCode::SERVICE_UNAVAILABLE);
    provider.lose_create.store(false, Ordering::SeqCst);
    let (status, answer) = pay_month(&app, &token).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(provider.creates.load(Ordering::SeqCst), 1);
    assert_eq!(checkout::Entity::find().count(&app.state.db).await.unwrap(), 1);
    let month = kept(&app, &answer).await;
    assert_eq!(month.status, "pending");

    // The provider's signed event is the payment; the worker grants the month once.
    provider.payments.lock().unwrap().insert(702, approved(&month, 702));
    let ts = aule_platform::when::now().unix_timestamp();
    let mut mac = Hmac::<Sha256>::new_from_slice(b"test-only-signature").unwrap();
    mac.update(format!("id:702;request-id:event-2;ts:{ts};").as_bytes());
    let signature = format!("ts={ts},v1={}", hex::encode(mac.finalize().into_bytes()));
    let request = Request::builder()
        .method(Method::POST)
        .uri("/v1/payments/webhook?data.id=702")
        .header("Content-Type", "application/json")
        .header("x-request-id", "event-2")
        .header("x-signature", &signature)
        .body(Body::from(json!({"type":"payment","data":{"id":702}}).to_string()))
        .unwrap();
    assert_eq!(app.router.clone().oneshot(request).await.unwrap().status(), StatusCode::OK);
    while jobs::work_once(&app.state).await.unwrap() {}
    billing::reconcile_checkout(&app.state, month.id).await.unwrap();
    let months = subscription::Entity::find().all(&app.state.db).await.unwrap();
    assert_eq!(months.len(), 1);
    assert_eq!(months[0].plan, "paid");
    assert_eq!(kept(&app, &answer).await.status, "approved");
    let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(&token), None).await;
    assert_eq!(plan["plan"], "paid");
}
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn a_family_waiting_for_the_beta_cannot_pay_a_month_either(pool: PgPool) {
    let (mut app, provider) = configured(pool);
    Arc::make_mut(&mut app.state.config).closed_beta = true;
    app.router = http::router(app.state.clone());
    let token = app.sign_in("buyer@example.org", "Buyer").await;
    let (status, answer) = pay_month(&app, &token).await;
    assert_eq!((status, answer["error"]["message"].as_str()), (StatusCode::FORBIDDEN, Some("beta_pending")));
    assert_eq!(provider.creates.load(Ordering::SeqCst), 0);
    assert_eq!(checkout::Entity::find().count(&app.state.db).await.unwrap(), 0);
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
