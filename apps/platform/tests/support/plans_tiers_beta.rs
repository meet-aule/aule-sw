//! Plans as tiers the team sets, each with a cap on sessions in any seven
//! days, on minutes in any 30 or both, and the closed beta the team lets
//! families into one by one. The checkout of a tier is in `billing_cases`.

use super::*;

/// The app as it is with `AULE_CLOSED_BETA` and `AULE_FREE_ACCESS` set so.
fn set_access(app: &mut App, closed_beta: bool, free_access: bool) {
    let config = Arc::make_mut(&mut app.state.config);
    config.closed_beta = closed_beta;
    config.free_access = free_access;
    app.router = http::router(app.state.clone());
}

/// The family of the guardian signed in with `token`.
async fn family_of(app: &App, token: &str) -> String {
    let (_, me) = app.call(Method::GET, "/v1/me", Some(token), None).await;
    me["family_id"].as_str().unwrap().to_string()
}

/// A child's session, started by their guardian.
async fn start(app: &App, token: &str, child: &str) -> (StatusCode, Value) {
    let body = json!({ "child_id": child, "audience": "child" });
    app.call(Method::POST, "/v1/sessions", Some(token), Some(body)).await
}

async fn plan(app: &App, token: &str) -> Value {
    let (status, plan) = app.call(Method::GET, "/v1/me/plan", Some(token), None).await;
    assert_eq!(status, StatusCode::OK, "{plan}");
    plan
}

/// The code and the reason of a refusal.
fn refused(answer: &Value) -> (Option<&str>, Option<&str>) {
    (answer["error"]["code"].as_str(), answer["error"]["message"].as_str())
}

/// The session's own length and planned length, as its row keeps them.
async fn lengths(app: &App, session: &Value) -> (i32, i32) {
    sqlx::query_as("select planned_minutes, limit_minutes from sessions where id = $1::uuid")
        .bind(session["session_id"].as_str().unwrap())
        .fetch_one(&app.state.pool)
        .await
        .unwrap()
}

#[sqlx::test(migrations = false)]
async fn staff_can_fix_the_duration_of_one_familys_new_sessions(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    Arc::make_mut(&mut app.state.config).session_minutes = 60;
    app.router = http::router(app.state.clone());
    let (guardian, child) = family_ready(&app, "first@example.org").await;
    let (other, other_child) = family_ready(&app, "second@example.org").await;
    let family = family_of(&app, &guardian).await;
    let path = format!("/v1/admin/families/{family}/session-duration");
    let fixed = json!({"minutes": 45});
    let inherited = json!({"minutes": null});
    for method in [Method::GET, Method::PUT, Method::DELETE] {
        let body = (method == Method::PUT).then(|| fixed.clone());
        assert_eq!(app.call(method.clone(), &path, None, body.clone()).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(app.call(method, &path, Some(&guardian), body).await.0, StatusCode::FORBIDDEN);
    }
    for body in [json!({}), json!({"minutes": null}), json!({"minutes": 0}), json!({"minutes": 61})] {
        assert_eq!(app.admin(Method::PUT, &path, Some(body)).await.0, StatusCode::BAD_REQUEST);
    }
    assert_eq!(app.admin(Method::GET, &path, None).await, (StatusCode::OK, inherited.clone()));
    assert_eq!(app.admin(Method::PUT, &path, Some(fixed.clone())).await, (StatusCode::OK, fixed.clone()));
    assert_eq!(app.admin(Method::GET, &path, None).await, (StatusCode::OK, fixed));
    let trial = plan(&app, &guardian).await;
    assert_eq!(trial["plan"], "trial");
    assert_eq!(trial["left"], 4);

    let (status, room) = start_child_session(&app, &guardian, &child).await;
    assert_eq!(status, StatusCode::CREATED, "{room}");
    assert_eq!(lengths(&app, &room).await, (45, 45));
    assert_eq!(room["expiresInSeconds"], 2700);
    assert_eq!(room["optionalSeconds"], 0);
    assert_eq!(app.dispatched(&room)["primary_pace"], json!({"planned_minutes": 45, "limit_minutes": 45}));
    let (status, normal) = start_child_session(&app, &other, &other_child).await;
    assert_eq!(status, StatusCode::CREATED, "{normal}");
    assert_eq!(lengths(&app, &normal).await, (20, 30));

    // A sibling without a grade gets the same fixed time and the usual non-primary tutoring flow.
    let sibling = sibling(&app, &guardian).await;
    sqlx::query("update children set grade = null where id = $1::uuid")
        .bind(&sibling)
        .execute(&app.state.pool)
        .await
        .unwrap();
    let (status, ungraded) = start_child_session(&app, &guardian, &sibling).await;
    assert_eq!(status, StatusCode::CREATED, "{ungraded}");
    assert_eq!(app.dispatched(&ungraded)["limit_minutes"], 45);
    assert!(app.dispatched(&ungraded)["primary_pace"].is_null());

    assert_eq!(app.admin(Method::DELETE, &path, None).await, (StatusCode::OK, inherited));
    assert_eq!(lengths(&app, &room).await, (45, 45));
    children_leave(&app).await;
    let (status, restored) = start_child_session(&app, &guardian, &child).await;
    assert_eq!(status, StatusCode::CREATED, "{restored}");
    assert_eq!(lengths(&app, &restored).await, (20, 30));
}

// The weekly quota from #156 must respect the same exclusions as the minute cap in #443.
#[sqlx::test(migrations = false)]
async fn weekly_quota_only_charges_the_familys_valid_sessions(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let (parent, child) = family_ready(&app, "weekly@example.org").await;
    let family = family_of(&app, &parent).await;
    let grant = format!("/v1/admin/families/{family}/grant");
    assert_eq!(app.admin(Method::POST, &grant, Some(json!({"days": 30}))).await.0, StatusCode::CREATED);
    for (audience, reason) in [
        ("operator", None),
        ("child", Some("agent_lost")),
        ("child", Some("provider_error")),
        ("child", Some("error")),
    ] {
        let session = app.past_session(&child, "1 day", 12).await;
        sqlx::query("update sessions set audience = $2, end_reason = $3 where id = $1::uuid")
            .bind(session)
            .bind(audience)
            .bind(reason)
            .execute(&app.state.pool)
            .await
            .unwrap();
    }
    app.past_session(&child, "8 days", 20).await;
    app.past_session(&child, "5 hours", 1).await;
    app.past_session(&child, "4 hours", 2).await;
    app.past_session(&child, "3 hours", 15).await;
    let standing = plan(&app, &parent).await;
    assert_eq!((&standing["used"], &standing["left"]), (&json!(2), &json!(1)));
    let (status, room) = start(&app, &parent, &child).await;
    assert_eq!(status, StatusCode::CREATED, "{room}");
    ran(&app, "1 hour", 15, None).await;
    assert_eq!(plan(&app, &parent).await["left"], 0);
    let (status, answer) = start(&app, &parent, &child).await;
    assert_eq!((status, refused(&answer).1), (StatusCode::PAYMENT_REQUIRED, Some("week_used")));
}

#[sqlx::test(migrations = false)]
async fn with_the_defaults_the_one_tier_is_the_old_plan_and_nothing_changes(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    Arc::make_mut(&mut app.state.config).session_minutes = 30;
    app.router = http::router(app.state.clone());
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let team = app.sign_in("team@example.org", "Team").await;

    // The tier the migration made is the plan there was: S/59, three sessions a week, no cap on hours.
    let (status, tiers) = app.call(Method::GET, "/v1/admin/tiers", Some(&team), None).await;
    assert_eq!(status, StatusCode::OK, "{tiers}");
    assert_eq!(
        tiers["tiers"],
        json!([{ "id": "paid", "name": "Monthly plan", "price_cents": 5900, "currency": "PEN",
                 "minutes_per_month": null, "sessions_per_week": 3, "active": true, "position": 0 }])
    );

    // A new family is on the trial and is shown the price it always was.
    let standing = plan(&app, &ana).await;
    assert_eq!((standing["plan"].as_str(), standing["left"].as_i64()), (Some("trial"), Some(4)));
    assert_eq!(standing["price"], json!({ "amount_cents": 5900, "currency": "PEN", "sessions_per_week": 3 }));
    assert_eq!(standing["tier"]["id"], "paid");
    assert_eq!(
        (
            &standing["minutes_used"],
            &standing["minutes_allowed"],
            &standing["minutes_left"],
            &standing["waitlist"]
        ),
        (&json!(0), &Value::Null, &Value::Null, &json!(false))
    );

    // It signed up while the beta is open, so it is in it; and while the beta
    // is open, a family that is not plays all the same.
    let family = family_of(&app, &ana).await;
    let (_, page) = app.call(Method::GET, &format!("/v1/admin/families/{family}"), Some(&team), None).await;
    assert!(page["beta_accepted_at"].is_string(), "{page}");
    sqlx::query("update families set beta_accepted_at = null").execute(&app.state.pool).await.unwrap();
    let (status, session) = start(&app, &ana, &child).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    // The session is as long as before tiers: no cap, no clipping.
    assert_eq!(
        app.dispatched(&session)["primary_pace"],
        json!({ "planned_minutes": 20, "limit_minutes": 30 })
    );
    assert_eq!(
        (session["expiresInSeconds"].as_i64(), session["optionalSeconds"].as_i64()),
        (Some(1800), Some(600))
    );
    assert_eq!(lengths(&app, &session).await, (20, 30));

    // A grant names no tier and gets the old plan: three sessions a week, any minutes.
    let grant = format!("/v1/admin/families/{family}/grant");
    let (status, granted) = app.call(Method::POST, &grant, Some(&team), Some(json!({ "days": 30 }))).await;
    assert_eq!(status, StatusCode::CREATED, "{granted}");
    assert_eq!(
        (granted["plan"].as_str(), granted["allowed"].as_i64(), granted["tier"]["id"].as_str()),
        (Some("granted"), Some(3), Some("paid"))
    );
    assert_eq!(granted["minutes_allowed"], Value::Null);
    assert_eq!(app.count("select count(*) from subscriptions where tier_id = 'paid'").await, 1);
    // A grant lets the family into the beta too.
    let (_, page) = app.call(Method::GET, &format!("/v1/admin/families/{family}"), Some(&team), None).await;
    assert!(page["beta_accepted_at"].is_string(), "{page}");
}

#[sqlx::test(migrations = false)]
async fn a_closed_beta_keeps_a_family_out_until_the_team_accepts_it(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    // Closed, and access free: the closed beta comes first.
    set_access(&mut app, true, true);
    // Signed out, the page learns it, and offers no free session.
    let (_, providers) = app.call(Method::GET, "/v1/auth/providers", None, None).await;
    assert_eq!(providers["closed_beta"], true, "{providers}");
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let team = app.sign_in("team@example.org", "Team").await;
    let family = family_of(&app, &ana).await;

    let standing = plan(&app, &ana).await;
    assert_eq!(
        (standing["plan"].as_str(), standing["waitlist"].as_bool(), standing["left"].as_i64()),
        (Some("waitlist"), Some(true), Some(0))
    );
    // What the family would pay is still said; nothing has started its trial.
    assert_eq!(standing["price"]["amount_cents"], 5900);
    assert_eq!(standing["ends_at"], Value::Null);
    let (status, answer) = start(&app, &ana, &child).await;
    assert_eq!(
        (status, refused(&answer)),
        (StatusCode::PAYMENT_REQUIRED, (Some("plan_limit"), Some("beta_pending")))
    );
    assert_eq!(app.count("select count(*) from sessions").await, 0);

    // The team's own family never waits, and the team sees who does.
    let own = plan(&app, &team).await;
    assert_eq!(own["plan"], "team");
    // The price is said for every plan, as before tiers.
    assert_eq!(own["price"], json!({ "amount_cents": 5900, "currency": "PEN", "sessions_per_week": 3 }));
    let (status, waiting) =
        app.call(Method::GET, "/v1/admin/families?status=waitlist", Some(&team), None).await;
    assert_eq!(status, StatusCode::OK, "{waiting}");
    let rows = waiting["families"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{waiting}");
    assert_eq!((rows[0]["id"].as_str(), &rows[0]["beta_accepted_at"]), (Some(family.as_str()), &Value::Null));

    // Only the team lets a family in; a family that is not there is not found.
    let beta = format!("/v1/admin/families/{family}/beta");
    assert_eq!(app.call(Method::POST, &beta, Some(&ana), None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(app.call(Method::DELETE, &beta, Some(&ana), None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(app.call(Method::POST, &beta, None, None).await.0, StatusCode::UNAUTHORIZED);
    let nobody = format!("/v1/admin/families/{}/beta", uuid::Uuid::now_v7());
    assert_eq!(app.call(Method::POST, &nobody, Some(&team), None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(app.call(Method::DELETE, &nobody, Some(&team), None).await.0, StatusCode::NOT_FOUND);

    let (status, accepted) = app.call(Method::POST, &beta, Some(&team), None).await;
    assert_eq!(status, StatusCode::OK, "{accepted}");
    let at = accepted["beta_accepted_at"].as_str().unwrap().to_string();
    assert_eq!(
        (accepted["family_id"].as_str(), accepted["standing"]["plan"].as_str()),
        (Some(family.as_str()), Some("free"))
    );
    assert_eq!(
        app.count("select count(*) from families where beta_accepted_by = 'team@example.org'").await,
        1
    );
    // Accepting again keeps when it first was.
    let (_, again) = app.call(Method::POST, &beta, Some(&team), None).await;
    assert_eq!(again["beta_accepted_at"].as_str(), Some(at.as_str()));

    // In the beta, the family is where its plans put it: free now, the trial without free access.
    set_access(&mut app, true, false);
    assert_eq!(plan(&app, &ana).await["plan"], "trial");
    let (status, session) = start(&app, &ana, &child).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let end = format!("/v1/sessions/{}/end", session["session_id"].as_str().unwrap());
    assert_eq!(app.call(Method::POST, &end, Some(&ana), None).await.0, StatusCode::NO_CONTENT);

    // Taken back, it waits again.
    let (status, removed) = app.call(Method::DELETE, &beta, Some(&team), None).await;
    assert_eq!((status, &removed["beta_accepted_at"]), (StatusCode::OK, &Value::Null));
    assert_eq!(removed["standing"]["plan"], "waitlist");
    let (status, answer) = start(&app, &ana, &child).await;
    assert_eq!((status, refused(&answer).1), (StatusCode::PAYMENT_REQUIRED, Some("beta_pending")));

    // With the beta open again nobody waits, accepted or not.
    set_access(&mut app, false, false);
    assert_eq!(plan(&app, &ana).await["plan"], "trial");
    assert_eq!(
        app.call(Method::GET, "/v1/admin/families?status=waitlist", Some(&team), None).await.1["families"],
        json!([])
    );
}

#[sqlx::test(migrations = false)]
async fn a_family_that_signs_up_while_the_beta_is_closed_waits_and_one_from_before_does_not(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    let before = app.sign_in("rosa@example.org", "Rosa").await;
    set_access(&mut app, true, false);
    let after = app.sign_in("luis@example.org", "Luis").await;
    assert_eq!(plan(&app, &before).await["plan"], "trial");
    assert_eq!(plan(&app, &after).await["plan"], "waitlist");
}

#[sqlx::test(migrations = false)]
async fn a_tier_with_hours_clips_each_session_to_what_is_left_and_refuses_once_they_are_used(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    Arc::make_mut(&mut app.state.config).session_minutes = 30;
    app.router = http::router(app.state.clone());
    let mateo = app.child().await;
    app.consent(&mateo, "voice", true).await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let team = app.sign_in("team@example.org", "Team").await;
    let family = family_of(&app, &ana).await;
    // A sister in secondary school: no primary pace, the service's own length.
    let (status, lucia) = app
        .admin(
            Method::POST,
            &format!("/v1/families/{family}/children"),
            Some(json!({ "nickname": "Lucía", "grade": "S2" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{lucia}");
    let lucia = lucia["id"].as_str().unwrap().to_string();
    app.consent(&lucia, "voice", true).await;

    // Two hours a month, with no cap on sessions a week, granted to the family.
    let two_hours =
        json!({ "name": "Two hours", "price_cents": 2900, "minutes_per_month": 120, "position": 1 });
    let (status, tier) =
        app.call(Method::PUT, "/v1/admin/tiers/two-hours", Some(&team), Some(two_hours)).await;
    assert_eq!(status, StatusCode::OK, "{tier}");
    assert_eq!(
        (tier["minutes_per_month"].as_i64(), &tier["sessions_per_week"], tier["active"].as_bool()),
        (Some(120), &Value::Null, Some(true))
    );
    let grant = format!("/v1/admin/families/{family}/grant");
    let body = json!({ "days": 30, "tier_id": "two-hours" });
    let (status, granted) = app.call(Method::POST, &grant, Some(&team), Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{granted}");
    assert_eq!(
        (granted["tier"]["id"].as_str(), granted["minutes_allowed"].as_i64()),
        (Some("two-hours"), Some(120))
    );
    assert_eq!((&granted["allowed"], &granted["left"]), (&Value::Null, &Value::Null));
    assert_eq!(granted["price"]["amount_cents"], 2900);
    // Granted ten days ago: what the family used since counts against it.
    sqlx::query("update subscriptions set starts_at = now() - interval '10 days'")
        .execute(&app.state.pool)
        .await
        .unwrap();

    // An hour and three quarters used this month. A session counts as long as
    // it ran, past its own length too; one the housekeeping closed hours later
    // only as long as a tutor may run (30 minutes here) and its room's grace;
    // one that failed on Aule's side not at all; one from 40 days ago is
    // another month's.
    let set = async |session: &str, sql: &'static str| {
        sqlx::query(sql).bind(session.to_string()).execute(&app.state.pool).await.unwrap();
    };
    let overran = app.past_session(&mateo, "3 days", 70).await;
    set(&overran, "update sessions set planned_minutes = 65, limit_minutes = 65 where id = $1::uuid").await;
    let stuck = app.past_session(&mateo, "4 days", 600).await;
    set(
        &stuck,
        "update sessions set planned_minutes = 20, limit_minutes = 20, end_reason = 'device_offline'
         where id = $1::uuid",
    )
    .await;
    for sql in [
        "update sessions set end_reason = 'agent_lost' where id = $1::uuid",
        "update sessions set end_reason = 'provider_error' where id = $1::uuid",
        "update sessions set end_reason = 'error' where id = $1::uuid",
    ] {
        let failed = app.past_session(&mateo, "2 days", 30).await;
        set(&failed, sql).await;
    }
    app.past_session(&mateo, "40 days", 20).await;
    let standing = plan(&app, &ana).await;
    assert_eq!((standing["minutes_used"].as_i64(), standing["minutes_left"].as_i64()), (Some(105), Some(15)));

    // Mateo's session gets the fifteen minutes left: the optional ones go first, then the planned ones.
    let (status, first) = start(&app, &ana, &mateo).await;
    assert_eq!(status, StatusCode::CREATED, "{first}");
    assert_eq!(app.dispatched(&first)["primary_pace"], json!({ "planned_minutes": 15, "limit_minutes": 15 }));
    assert_eq!((first["expiresInSeconds"].as_i64(), first["optionalSeconds"].as_i64()), (Some(900), Some(0)));
    assert_eq!(lengths(&app, &first).await, (15, 15));

    // While it is open it may still take them all: Lucía has none to start with.
    let (status, answer) = start(&app, &ana, &lucia).await;
    assert_eq!(
        (status, refused(&answer)),
        (StatusCode::PAYMENT_REQUIRED, (Some("plan_limit"), Some("month_hours_used")))
    );

    // It ran nine minutes: six are left, and Lucía's session is six minutes long.
    sqlx::query(
        "update sessions set status = 'ended', started_at = now() - interval '9 minutes', ended_at = now()
         where id = $1::uuid",
    )
    .bind(first["session_id"].as_str().unwrap())
    .execute(&app.state.pool)
    .await
    .unwrap();
    assert_eq!(plan(&app, &ana).await["minutes_left"], 6);
    // A longer family preference cannot extend a room past the plan's remaining minutes.
    let duration = format!("/v1/admin/families/{family}/session-duration");
    assert_eq!(app.admin(Method::PUT, &duration, Some(json!({"minutes": 25}))).await.0, StatusCode::OK);
    let (status, second) = start(&app, &ana, &lucia).await;
    assert_eq!(status, StatusCode::CREATED, "{second}");
    assert!(app.dispatched(&second)["primary_pace"].is_null());
    // The tutor is told the cut length too, and ends there (#444).
    assert_eq!(app.dispatched(&second)["limit_minutes"], 6);
    assert_eq!(second["expiresInSeconds"], 360);
    assert_eq!(lengths(&app, &second).await, (6, 6));

    // Used to its end, the month refuses another session and says why.
    sqlx::query(
        "update sessions set status = 'ended', started_at = now() - interval '6 minutes', ended_at = now()
         where id = $1::uuid",
    )
    .bind(second["session_id"].as_str().unwrap())
    .execute(&app.state.pool)
    .await
    .unwrap();
    let standing = plan(&app, &ana).await;
    assert_eq!((standing["minutes_used"].as_i64(), standing["minutes_left"].as_i64()), (Some(120), Some(0)));
    let (status, answer) = start(&app, &ana, &mateo).await;
    assert_eq!((status, refused(&answer).1), (StatusCode::PAYMENT_REQUIRED, Some("month_hours_used")));

    // The team's own sessions with a child's profile are not held, nor
    // counted against the family once they have run.
    let (status, own) = app
        .admin(Method::POST, "/v1/sessions", Some(json!({ "child_id": mateo, "audience": "operator" })))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{own}");
    set(
        own["session_id"].as_str().unwrap(),
        "update sessions set status = 'ended', started_at = now() - interval '10 minutes', ended_at = now()
         where id = $1::uuid",
    )
    .await;
    assert_eq!(plan(&app, &ana).await["minutes_used"], 120);
}

#[sqlx::test(migrations = false)]
async fn only_the_team_sets_tiers_and_a_tier_is_checked_and_retired_not_deleted(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let team = app.sign_in("team@example.org", "Team").await;
    let family = family_of(&app, &ana).await;
    let tier = json!({ "name": "Basic", "price_cents": 2900, "sessions_per_week": 2 });

    // A family's token, or none, reaches no tier.
    assert_eq!(app.call(Method::GET, "/v1/admin/tiers", Some(&ana), None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        app.call(Method::PUT, "/v1/admin/tiers/basic", Some(&ana), Some(tier.clone())).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(app.call(Method::GET, "/v1/admin/tiers", None, None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(app.count("select count(*) from plan_tiers").await, 1);

    // What a tier may not be.
    let with = |field: &str, value: Value| {
        let mut body = tier.clone();
        body[field] = value;
        body
    };
    for (id, body) in [
        ("Basic", tier.clone()),
        ("2basic", tier.clone()),
        ("ba sic", tier.clone()),
        ("basic", with("name", json!(""))),
        ("basic", with("name", json!("x".repeat(61)))),
        ("basic", with("name", json!("two\nlines"))),
        ("basic", with("price_cents", json!(-1))),
        ("basic", with("price_cents", json!(1_000_001))),
        ("basic", with("currency", json!("USD"))),
        ("basic", with("minutes_per_month", json!(0))),
        ("basic", with("minutes_per_month", json!(43_201))),
        ("basic", with("sessions_per_week", json!(0))),
        ("basic", with("position", json!(-1))),
    ] {
        let path = format!("/v1/admin/tiers/{}", id.replace(' ', "%20"));
        let (status, answer) = app.call(Method::PUT, &path, Some(&team), Some(body.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{id} {body}: {answer}");
    }
    assert_eq!(app.count("select count(*) from plan_tiers").await, 1);

    // Made, changed whole, and listed by position.
    let (status, made) =
        app.call(Method::PUT, "/v1/admin/tiers/basic", Some(&team), Some(tier.clone())).await;
    assert_eq!(status, StatusCode::OK, "{made}");
    assert_eq!(
        made,
        json!({ "id": "basic", "name": "Basic", "price_cents": 2900, "currency": "PEN", "minutes_per_month": null,
                "sessions_per_week": 2, "active": true, "position": 0 })
    );
    let changed = json!({ "name": " Básico ", "price_cents": 3500, "minutes_per_month": 300,
                          "sessions_per_week": null, "position": 5 });
    let (status, made) = app.call(Method::PUT, "/v1/admin/tiers/basic", Some(&team), Some(changed)).await;
    assert_eq!(status, StatusCode::OK, "{made}");
    assert_eq!(
        (
            made["name"].as_str(),
            made["price_cents"].as_i64(),
            made["minutes_per_month"].as_i64(),
            &made["sessions_per_week"]
        ),
        (Some("Básico"), Some(3500), Some(300), &Value::Null)
    );
    let (_, listed) = app.call(Method::GET, "/v1/admin/tiers", Some(&team), None).await;
    let ids: Vec<&str> =
        listed["tiers"].as_array().unwrap().iter().map(|t| t["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["paid", "basic"]);

    // Granted, then retired: the plan granted keeps it, and it is granted no more.
    let grant = format!("/v1/admin/families/{family}/grant");
    let (status, granted) =
        app.call(Method::POST, &grant, Some(&team), Some(json!({ "days": 10, "tier_id": "basic" }))).await;
    assert_eq!((status, granted["tier"]["id"].as_str()), (StatusCode::CREATED, Some("basic")));
    // A field left out stays as it was: changing the cap resets nothing else.
    let fewer = json!({ "minutes_per_month": 60 });
    let (status, edited) = app.call(Method::PUT, "/v1/admin/tiers/basic", Some(&team), Some(fewer)).await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(
        (edited["name"].as_str(), edited["price_cents"].as_i64(), edited["minutes_per_month"].as_i64()),
        (Some("Básico"), Some(3500), Some(60))
    );
    assert_eq!((edited["position"].as_i64(), edited["active"].as_bool()), (Some(5), Some(true)));
    // ...and the family granted it keeps what it was given: 300 minutes, at its price then.
    let kept = plan(&app, &ana).await;
    assert_eq!(
        (
            kept["tier"]["id"].as_str(),
            kept["minutes_allowed"].as_i64(),
            kept["price"]["amount_cents"].as_i64()
        ),
        (Some("basic"), Some(300), Some(3500))
    );
    // A new tier says at least its name and its price.
    for partial in [json!({ "name": "Half" }), json!({ "price_cents": 100 })] {
        let (status, answer) =
            app.call(Method::PUT, "/v1/admin/tiers/half", Some(&team), Some(partial)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    }
    let retired = json!({ "active": false });
    assert_eq!(
        app.call(Method::PUT, "/v1/admin/tiers/basic", Some(&team), Some(retired)).await.0,
        StatusCode::OK
    );
    assert_eq!(plan(&app, &ana).await["tier"]["id"], "basic");
    for tier_id in ["basic", "nope"] {
        let body = json!({ "days": 10, "tier_id": tier_id });
        assert_eq!(app.call(Method::POST, &grant, Some(&team), Some(body)).await.0, StatusCode::BAD_REQUEST);
    }
    assert_eq!(app.count("select count(*) from plan_tiers").await, 2);

    // With the default tier retired, a grant says which tier it gives.
    let retired = json!({ "active": false });
    assert_eq!(
        app.call(Method::PUT, "/v1/admin/tiers/paid", Some(&team), Some(retired)).await.0,
        StatusCode::OK
    );
    let (status, answer) = app.call(Method::POST, &grant, Some(&team), Some(json!({ "days": 10 }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(answer["error"]["message"].as_str().unwrap().contains("tier_id is needed"), "{answer}");
}

#[sqlx::test(migrations = false)]
async fn a_device_of_its_own_lets_a_family_in_whatever_the_beta_and_free_access_say(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    // Closed, with free access on, as the store's offer runs now.
    set_access(&mut app, true, true);
    let key = [9u8; 32];
    let devices =
        json!({ "devices": [{ "serial": "CAP-0101", "hmac_key": hex::encode(key), "model": "aule-v0.2" }] });
    assert_eq!(app.admin(Method::POST, "/v1/devices", Some(devices)).await.0, StatusCode::CREATED);
    let waiting = app.check_in("CAP-0101", "0.0.2").await;
    let challenge = waiting["activation"]["challenge"].as_str().unwrap().to_string();
    let activation = json!({
        "algorithm": "hmac-sha256",
        "serial_number": "CAP-0101",
        "challenge": challenge,
        "hmac": sign(&key, &challenge),
    });
    assert_eq!(app.call(Method::POST, "/ota/activate", None, Some(activation)).await.0, StatusCode::ACCEPTED);
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let child = app.child_of(&family_of(&app, &ana).await).await;
    app.consent(&child, "voice", true).await;
    assert_eq!(plan(&app, &ana).await["plan"], "waitlist");

    // Linking the device lets the family in: free access applies, and the device starts sessions.
    let code = waiting["activation"]["code"].as_str().unwrap();
    assert_eq!(claim(&app, &ana, code, Some(&child)).await.0, StatusCode::OK);
    let standing = plan(&app, &ana).await;
    assert_eq!(
        (standing["plan"].as_str(), standing["price"]["amount_cents"].as_i64()),
        (Some("free"), Some(5900))
    );
    let now = aule_platform::when::now().unix_timestamp();
    let request = json!({ "serial_number": "CAP-0101", "timestamp": now,
                          "hmac": sign(&key, &format!("session:CAP-0101:{now}")) });
    let (status, session) = app.call(Method::POST, "/ota/session", None, Some(request)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
}

/// Every session not started yet becomes one that ran: started `ago`,
/// `minutes` long, after `also` changed it.
async fn ran(app: &App, ago: &str, minutes: i32, also: Option<&'static str>) {
    if let Some(also) = also {
        sqlx::query(also).execute(&app.state.pool).await.unwrap();
    }
    sqlx::query(
        "update sessions set status = 'ended', started_at = now() - $1::interval,
                             ended_at = now() - $1::interval + make_interval(mins => $2)
         where started_at is null",
    )
    .bind(ago)
    .bind(minutes)
    .execute(&app.state.pool)
    .await
    .unwrap();
}

#[sqlx::test(migrations = false)]
async fn closed_beta_trial_is_four_child_sessions_within_30_days_of_acceptance(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    set_access(&mut app, true, false);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let team = app.sign_in("team@example.org", "Team").await;
    let page = format!("/v1/admin/families/{}", family_of(&app, &ana).await);

    // Waiting, the family has no trial clock.
    let standing = plan(&app, &ana).await;
    assert_eq!((standing["plan"].as_str(), &standing["ends_at"]), (Some("waitlist"), &Value::Null));
    let (_, waiting) = app.call(Method::GET, &page, Some(&team), None).await;
    assert_eq!(waiting["trial"]["started_at"], Value::Null, "{waiting}");

    // Accepted, its 30 days start then, before any session.
    let (status, accepted) = app.call(Method::POST, &format!("{page}/beta"), Some(&team), None).await;
    assert_eq!(status, StatusCode::OK, "{accepted}");
    let at = aule_platform::when::parse(accepted["beta_accepted_at"].as_str().unwrap()).unwrap();
    let standing = plan(&app, &ana).await;
    assert_eq!(
        (standing["plan"].as_str(), standing["used"].as_i64(), standing["left"].as_i64()),
        (Some("trial"), Some(0), Some(4))
    );
    assert_eq!((standing["allowed"].as_i64(), standing["period"].as_str()), (Some(4), Some("trial")));
    let ends = aule_platform::when::parse(standing["ends_at"].as_str().unwrap()).unwrap();
    assert_eq!(ends - at, time::Duration::days(30));

    // Ten days on, the team's own try with the child's profile, a slip, and
    // sessions that failed on Aule's side are not the family's trial.
    sqlx::query("update families set beta_accepted_at = now() - interval '10 days'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    for (minutes, also) in [
        (20, Some("update sessions set audience = 'operator' where started_at is null")),
        (1, None),
        (20, Some("update sessions set end_reason = 'agent_lost' where started_at is null")),
        (20, Some("update sessions set end_reason = 'provider_error' where started_at is null")),
        (20, Some("update sessions set end_reason = 'error' where started_at is null")),
    ] {
        let (status, session) = start(&app, &ana, &child).await;
        assert_eq!(status, StatusCode::CREATED, "{session}");
        ran(&app, "5 days", minutes, also).await;
    }
    assert_eq!(plan(&app, &ana).await["used"], 0);

    // Four that count, on four days, and the fifth is refused while the 30 days run.
    for (n, ago) in ["4 days", "3 days", "2 days", "1 day"].into_iter().enumerate() {
        let (status, session) = start(&app, &ana, &child).await;
        assert_eq!(status, StatusCode::CREATED, "{session}");
        ran(&app, ago, 20, None).await;
        assert_eq!(plan(&app, &ana).await["used"], n + 1);
    }
    let standing = plan(&app, &ana).await;
    assert_eq!((standing["plan"].as_str(), standing["left"].as_i64()), (Some("trial"), Some(0)));
    let (status, answer) = start(&app, &ana, &child).await;
    assert_eq!(
        (status, refused(&answer)),
        (StatusCode::PAYMENT_REQUIRED, (Some("plan_limit"), Some("trial_used")))
    );
    let (_, family) = app.call(Method::GET, &page, Some(&team), None).await;
    assert_eq!((&family["trial"]["used"], &family["trial"]["sessions"]), (&json!(4), &json!(4)));

    // Once 30 days have passed since the acceptance, the trial is over, used or not.
    sqlx::query("update families set beta_accepted_at = now() - interval '31 days'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(plan(&app, &ana).await["plan"], "none");
    let (status, answer) = start(&app, &ana, &child).await;
    assert_eq!((status, refused(&answer).1), (StatusCode::PAYMENT_REQUIRED, Some("trial_over")));
}

#[sqlx::test(migrations = false)]
async fn a_family_accepted_with_a_free_grant_has_its_whole_trial_once_the_grant_ends(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    set_access(&mut app, true, false);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let family = family_of(&app, &ana).await;

    // The closed beta's own tier, at no cost: the team grants it, nobody buys it.
    let beta = json!({ "name": "Beta cerrada", "price_cents": 0, "sessions_per_week": 3, "position": 0 });
    assert_eq!(app.admin(Method::PUT, "/v1/admin/tiers/beta", Some(beta)).await.0, StatusCode::OK);
    let grant = json!({ "days": 30, "tier_id": "beta" });
    let (status, granted) =
        app.admin(Method::POST, &format!("/v1/admin/families/{family}/grant"), Some(grant)).await;
    assert_eq!(status, StatusCode::CREATED, "{granted}");
    let standing = plan(&app, &ana).await;
    assert_eq!(
        (standing["plan"].as_str(), standing["waitlist"].as_bool(), standing["allowed"].as_i64()),
        (Some("granted"), Some(false), Some(3))
    );
    assert_eq!(
        standing["tier"],
        json!({ "id": "beta", "name": "Beta cerrada", "price_cents": 0, "currency": "PEN",
                "minutes_per_month": null, "sessions_per_week": 3 })
    );
    assert_eq!(standing["price"]["amount_cents"], 0);
    // It is never on sale.
    let (status, offer) = app.call(Method::GET, "/v1/me/billing", Some(&ana), None).await;
    assert_eq!(status, StatusCode::OK, "{offer}");
    let on_sale: Vec<&str> =
        offer["tiers"].as_array().unwrap().iter().map(|tier| tier["id"].as_str().unwrap()).collect();
    assert_eq!(on_sale, ["paid"]);

    // A session on the grant is the grant's.
    assert_eq!(start(&app, &ana, &child).await.0, StatusCode::CREATED);
    ran(&app, "1 hour", 20, None).await;
    assert_eq!(plan(&app, &ana).await["left"], 2);

    // As the families let in when the beta began: accepted, granted 30 days a
    // day later, and the grant over now. The trial is whole: the day before
    // the grant is all it has used, and the session on the grant is not its.
    for sql in [
        "update families set beta_accepted_at = now() - interval '31 days'",
        "update subscriptions set starts_at = now() - interval '30 days',
                                  ends_at = now() - interval '1 minute'",
    ] {
        sqlx::query(sql).execute(&app.state.pool).await.unwrap();
    }
    let now = aule_platform::when::now();
    let standing = plan(&app, &ana).await;
    assert_eq!(
        (standing["plan"].as_str(), standing["used"].as_i64(), standing["left"].as_i64()),
        (Some("trial"), Some(0), Some(4))
    );
    let ends = aule_platform::when::parse(standing["ends_at"].as_str().unwrap()).unwrap();
    let expected = now - time::Duration::minutes(1) + time::Duration::days(29);
    assert!((ends - expected).abs() < time::Duration::seconds(30), "{ends} is not {expected}");

    // A session now is the trial's.
    assert_eq!(start(&app, &ana, &child).await.0, StatusCode::CREATED);
    ran(&app, "10 seconds", 20, None).await;
    assert_eq!(plan(&app, &ana).await["left"], 3);
}
