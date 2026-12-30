//! A campaign family's first hour (`AULE_FIRST_HOUR_MINUTES`): the first
//! session a guardian starts while none of the family's sessions counts lasts
//! that long, planned and at most. Run with the harness in `api.rs`.

use super::*;

/// The app with a first hour of `minutes`, and the agent's ceiling as long, as
/// the platform's start requires (`Config::from_map`).
fn with_first_hour(pool: PgPool, minutes: Option<u32>) -> App {
    let mut app = app(pool);
    let config = Arc::make_mut(&mut app.state.config);
    config.first_hour_minutes = minutes;
    config.agent_max_minutes = minutes;
    app.router = http::router(app.state.clone());
    app
}

/// A guardian who signs up with Google from the link `source`, and a child of
/// theirs in `grade` who may talk with the tutor: the guardian's token, the
/// family's id and the child's.
async fn signed_up(app: &App, email: &str, source: Option<&str>, grade: &str) -> (String, String, String) {
    let body = json!({ "credential": format!("ok:{email}:Ana"), "source": source });
    let (status, account) = app.call(Method::POST, "/v1/auth/google", None, Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{account}");
    let token = account["token"].as_str().unwrap().to_string();
    let family = account["family_id"].as_str().unwrap().to_string();
    let body = json!({ "nickname": "Mateo", "grade": grade });
    let path = format!("/v1/families/{family}/children");
    let (status, child) = app.call(Method::POST, &path, Some(&token), Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{child}");
    let child = child["id"].as_str().unwrap().to_string();
    app.consent(&child, "voice", true).await;
    (token, family, child)
}

/// A session the guardian starts for their child on the web: the platform's answer.
async fn started(app: &App, token: &str, child: &str) -> Value {
    let (status, session) = start_child_session(app, token, child).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    session
}

/// How long the session's row plans it for and lets it last, and whether it is a first hour.
async fn kept(app: &App, session: &Value) -> (i32, i32, Option<bool>) {
    sqlx::query_as("select planned_minutes, limit_minutes, first_hour from sessions where id = $1::uuid")
        .bind(session["session_id"].as_str().unwrap())
        .fetch_one(&app.state.pool)
        .await
        .unwrap()
}

/// The session ran `minutes` from an hour ago, and ended for `reason`.
async fn ran(app: &App, session: &Value, minutes: i32, reason: &str) {
    sqlx::query(
        "update sessions set status = 'ended', end_reason = $3, started_at = now() - interval '1 hour',
                             ended_at = now() - interval '1 hour' + make_interval(mins => $2)
         where id = $1::uuid",
    )
    .bind(session["session_id"].as_str().unwrap())
    .bind(minutes)
    .bind(reason)
    .execute(&app.state.pool)
    .await
    .unwrap();
}

/// The session ended before its tutor started it.
async fn unstarted(app: &App, session: &Value) {
    sqlx::query(
        "update sessions set status = 'ended', end_reason = 'parent_ended', ended_at = now()
         where id = $1::uuid",
    )
    .bind(session["session_id"].as_str().unwrap())
    .execute(&app.state.pool)
    .await
    .unwrap();
}

const DEVICE_KEY: [u8; 32] = [9; 32];

/// The guardian links a device to the child.
pub(super) async fn link_device(app: &App, token: &str, child: &str) {
    let key = DEVICE_KEY;
    let devices =
        json!({ "devices": [{ "serial": "CAP-0301", "hmac_key": hex::encode(key), "model": "aule-v0.2" }] });
    assert_eq!(app.admin(Method::POST, "/v1/devices", Some(devices)).await.0, StatusCode::CREATED);
    let waiting = app.check_in("CAP-0301", "0.0.2").await;
    let challenge = waiting["activation"]["challenge"].as_str().unwrap().to_string();
    let activation = json!({
        "algorithm": "hmac-sha256",
        "serial_number": "CAP-0301",
        "challenge": challenge,
        "hmac": sign(&key, &challenge),
    });
    assert_eq!(app.call(Method::POST, "/ota/activate", None, Some(activation)).await.0, StatusCode::ACCEPTED);
    let code = waiting["activation"]["code"].as_str().unwrap();
    assert_eq!(claim(app, token, code, Some(child)).await.0, StatusCode::OK);
}

/// The linked device asks for a session: the platform's answer. A signed
/// second works once, so each `press` of a test is a later one.
pub(super) async fn press_device(app: &App, press: i64) -> (StatusCode, Value) {
    let at = aule_platform::when::now().unix_timestamp() + press;
    let request = json!({ "serial_number": "CAP-0301", "timestamp": at,
                          "hmac": sign(&DEVICE_KEY, &format!("session:CAP-0301:{at}")) });
    app.call(Method::POST, "/ota/session", None, Some(request)).await
}

/// The guardian links a device to the child, and the device starts a session:
/// the platform's answer.
async fn on_device(app: &App, token: &str, child: &str) -> Value {
    link_device(app, token, child).await;
    let (status, session) = press_device(app, 0).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    session
}

#[sqlx::test(migrations = false)]
async fn a_campaign_familys_first_session_is_its_hour_until_one_of_its_sessions_counts(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = with_first_hour(pool, Some(60));
    // The page can read the hour's minutes before anyone signs in.
    let (_, providers) = app.call(Method::GET, "/v1/auth/providers", None, None).await;
    assert_eq!(providers["first_hour"], 60, "{providers}");

    let (token, _, child) = signed_up(&app, "ana@example.org", Some("fb01"), "P4").await;
    let first = started(&app, &token, &child).await;
    assert_eq!(first["first_hour"], true, "{first}");
    // An hour, planned and at most, as the page's clock, the agent and the row have it.
    assert_eq!((&first["expiresInSeconds"], &first["optionalSeconds"]), (&json!(3600), &json!(0)));
    let dispatch = app.dispatched(&first);
    // A pupil keeps the primary pace, with the hour whole and no optional minutes.
    assert_eq!(dispatch["primary_pace"], json!({ "planned_minutes": 60, "limit_minutes": 60 }));
    assert_eq!(dispatch["limit_minutes"], 60);
    assert_eq!(kept(&app, &first).await, (60, 60, Some(true)));

    // A session that does not count leaves the family its hour: one that ended
    // within two minutes, one that failed on Aule's side, one never started.
    ran(&app, &first, 1, "parent_ended").await;
    let second = started(&app, &token, &child).await;
    assert_eq!(kept(&app, &second).await, (60, 60, Some(true)));
    ran(&app, &second, 30, "agent_lost").await;
    let third = started(&app, &token, &child).await;
    assert_eq!(kept(&app, &third).await, (60, 60, Some(true)));
    unstarted(&app, &third).await;
    let fourth = started(&app, &token, &child).await;
    assert_eq!(kept(&app, &fourth).await, (60, 60, Some(true)));

    // Once one counts, the next is as any other; the hour was the trial's first session.
    ran(&app, &fourth, 45, "budget_reached").await;
    let next = started(&app, &token, &child).await;
    assert_eq!(next["first_hour"], false, "{next}");
    let dispatch = app.dispatched(&next);
    assert_eq!(dispatch["primary_pace"], json!({ "planned_minutes": 20, "limit_minutes": 20 }));
    assert_eq!(kept(&app, &next).await, (20, 20, Some(false)));
    let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(&token), None).await;
    assert_eq!((plan["plan"].as_str(), plan["used"].as_i64()), (Some("trial"), Some(1)), "{plan}");

    // A secondary pupil's first hour has no primary pace: the agent is told its length alone.
    let (token, _, teen) = signed_up(&app, "beto@example.org", Some("wa07"), "S2").await;
    let first = started(&app, &token, &teen).await;
    assert_eq!((&first["first_hour"], &first["expiresInSeconds"]), (&json!(true), &json!(3600)));
    let dispatch = app.dispatched(&first);
    assert!(dispatch["primary_pace"].is_null());
    assert_eq!(dispatch["limit_minutes"], 60);
    assert_eq!(kept(&app, &first).await, (60, 60, Some(true)));
}

#[sqlx::test(migrations = false)]
async fn a_first_hour_is_a_guardians_session_on_the_web_after_the_teams_fixed_length(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = with_first_hour(pool, Some(60));

    // A family from a link that is not a campaign's, or from none, has no first hour.
    for (email, source) in [("beto@example.org", Some("colegio-2")), ("caro@example.org", None)] {
        let (token, _, child) = signed_up(&app, email, source, "P4").await;
        let session = started(&app, &token, &child).await;
        assert_eq!(session["first_hour"], false, "{email}");
        assert_eq!(kept(&app, &session).await, (20, 20, Some(false)), "{email}");
    }

    // A campaign's family: the team's own session with the child is not one,
    // nor is a session its device starts.
    let (token, family, child) = signed_up(&app, "ana@example.org", Some("fb01"), "P4").await;
    let body = json!({ "child_id": child, "audience": "child" });
    let (status, team_try) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{team_try}");
    assert_eq!(team_try["first_hour"], false);
    assert_eq!(kept(&app, &team_try).await, (20, 20, Some(false)));
    unstarted(&app, &team_try).await;
    let device = on_device(&app, &token, &child).await;
    assert_eq!(device["first_hour"], false);
    assert_eq!(app.dispatched(&device)["limit_minutes"], 20);
    assert_eq!(kept(&app, &device).await, (20, 20, Some(false)));
    unstarted(&app, &device).await;

    // The team's fixed length for the family comes first.
    let fixed = format!("/v1/admin/families/{family}/session-duration");
    assert_eq!(app.admin(Method::PUT, &fixed, Some(json!({ "minutes": 15 }))).await.0, StatusCode::OK);
    let session = started(&app, &token, &child).await;
    assert_eq!(session["first_hour"], false);
    assert_eq!(kept(&app, &session).await, (15, 15, Some(false)));
    unstarted(&app, &session).await;

    // None of those counted, so the family still has its hour.
    assert_eq!(app.admin(Method::DELETE, &fixed, None).await.0, StatusCode::OK);
    let session = started(&app, &token, &child).await;
    assert_eq!(session["first_hour"], true, "{session}");
    assert_eq!(kept(&app, &session).await, (60, 60, Some(true)));
}

#[sqlx::test(migrations = false)]
async fn without_the_setting_a_campaign_familys_first_session_is_as_any_other(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = with_first_hour(pool, None);
    let (_, providers) = app.call(Method::GET, "/v1/auth/providers", None, None).await;
    assert_eq!(providers.get("first_hour"), Some(&Value::Null), "{providers}");

    let (token, _, child) = signed_up(&app, "ana@example.org", Some("fb01"), "P4").await;
    let session = started(&app, &token, &child).await;
    assert_eq!(session["first_hour"], false, "{session}");
    assert_eq!(session["expiresInSeconds"], 20 * 60);
    let dispatch = app.dispatched(&session);
    assert_eq!(dispatch["primary_pace"], json!({ "planned_minutes": 20, "limit_minutes": 20 }));
    assert_eq!(kept(&app, &session).await, (20, 20, Some(false)));
}
