//! The trial that asks for a card (`family_limits::CardTrial`): what is free
//! without one, and what the team's setting does.

use super::first_session::{finish, first_status, measure, setup, start};
use super::*;

const LIMITS: &str = "/v1/admin/settings/family-limits";

/// What is run by hand on a server before its team asks for a card (README,
/// "Changing the schema"): the check on a subscription's plan is a frozen
/// migration's, and the entities cannot widen it.
pub(super) const ADMIT_CARD_TRIALS: &str = "alter table subscriptions
    drop constraint subscriptions_plan_check,
    add constraint subscriptions_plan_check check (plan in ('paid', 'granted', 'card_trial'))";

/// The team asks for a card with so many free days, or stops asking.
async fn ask_for_a_card(app: &App, days: Option<i32>) {
    let limits =
        json!({ "trial_sessions": 4, "trial_days": 30, "sessions_per_day": null, "card_trial_days": days });
    let saved = app.admin(Method::PUT, LIMITS, Some(limits.clone())).await;
    assert_eq!(saved, (StatusCode::OK, limits));
}

/// Whether the child's page says its diagnosis is still to be finished.
async fn diagnosis_left(app: &App, child: &str) -> bool {
    let (status, page) = app.admin(Method::GET, &format!("/v1/children/{child}"), None).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    page["free_diagnosis"].as_bool().unwrap()
}

#[sqlx::test(migrations = false)]
async fn turning_the_card_trial_on_dates_it_once_and_turning_it_off_clears_the_date(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let since = async || -> Option<OffsetDateTime> {
        sqlx::query_scalar("select card_trial_since from family_limit_settings")
            .fetch_one(&app.state.pool)
            .await
            .unwrap()
    };
    ask_for_a_card(&app, None).await;
    assert_eq!(since().await, None);
    ask_for_a_card(&app, Some(7)).await;
    let first = since().await.expect("it is dated as it is turned on");
    // Other days are the same card trial: the trials from before it stay before it.
    ask_for_a_card(&app, Some(14)).await;
    assert_eq!(since().await, Some(first));
    ask_for_a_card(&app, None).await;
    assert_eq!(since().await, None);
    ask_for_a_card(&app, Some(7)).await;
    assert!(since().await.unwrap() > first, "turned on again, it is another one");

    for (days, extra) in [
        (json!(0), json!({})),
        (json!(31), json!({})),
        (json!(7), json!({ "card_trial_since": "2026-01-01T00:00:00Z" })),
    ] {
        let mut limits = json!({ "trial_sessions": 4, "trial_days": 30, "sessions_per_day": null, "card_trial_days": days });
        limits.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        let (status, answer) = app.admin(Method::PUT, LIMITS, Some(limits.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{limits}: {answer}");
    }
    let (_, saved) = app.admin(Method::GET, LIMITS, None).await;
    assert_eq!(saved["card_trial_days"], 7);
    assert!(saved.get("card_trial_since").is_none(), "its date is not the team's to see or send: {saved}");
}

#[sqlx::test(migrations = false)]
async fn a_childs_page_says_its_diagnosis_is_left_until_it_is_finished(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    assert_eq!(first_status(&app, &child).await, "not_started");
    assert!(diagnosis_left(&app, &child).await);

    // Cut after a question: the next room goes on with it.
    let (cut, _) = start(&app, &child).await;
    cut.says(json!({ "said": "First" })).await;
    finish(&cut).await;
    assert_eq!(first_status(&app, &child).await, "in_progress");
    assert!(diagnosis_left(&app, &child).await);

    let (whole, _) = start(&app, &child).await;
    whole.says(json!({ "said": "mica" })).await;
    assert_eq!(measure(&whole, "A").await, 16);
    finish(&whole).await;
    assert_eq!(first_status(&app, &child).await, "finished");
    assert!(!diagnosis_left(&app, &child).await);

    // Erasing what was learned starts the meetings again, and gives no second free one.
    sqlx::query("update sessions set started_at = started_at - interval '20 minutes'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let forget = Some(json!({ "forget": true }));
    let (status, answer) =
        app.call(Method::POST, &format!("/v1/children/{child}/rapport"), Some(&ana), forget).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{answer}");
    assert_eq!(first_status(&app, &child).await, "not_started");
    assert!(!diagnosis_left(&app, &child).await);
}

#[sqlx::test(migrations = false)]
async fn a_child_with_no_guided_meeting_has_its_first_session_that_counts_instead(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    assert_eq!(first_status(&app, &child).await, Value::Null);
    assert!(diagnosis_left(&app, &child).await);
    // A slip of the finger costs nothing.
    app.past_session(&child, "2 days", 1).await;
    assert!(diagnosis_left(&app, &child).await);
    app.past_session(&child, "1 day", 12).await;
    assert!(!diagnosis_left(&app, &child).await);
}

/// A frozen migration lets a subscription be `paid` or `granted` only: until
/// the statement is run by hand, a card's free days cannot be written.
#[sqlx::test(migrations = false)]
async fn a_card_trials_row_is_refused_until_the_check_is_widened_by_hand(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let (ana, _) = family_ready(&app, "ana@example.org").await;
    let begin = || {
        sqlx::query(
            "insert into subscriptions (id, family_id, plan, starts_at, ends_at)
             select gen_random_uuid(), family_id, 'card_trial', now(), now() + interval '7 days'
             from guardians where email = 'ana@example.org'",
        )
        .execute(&app.state.pool)
    };
    let refused = begin().await.unwrap_err();
    assert_eq!(
        refused.as_database_error().and_then(|error| error.constraint()),
        Some("subscriptions_plan_check")
    );

    sqlx::raw_sql(ADMIT_CARD_TRIALS).execute(&app.state.pool).await.unwrap();
    begin().await.unwrap();
    let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(&ana), None).await;
    assert_eq!(plan["plan"], "card_trial", "{plan}");
    // The platform starts on the widened check, and leaves it so.
    aule_platform::migrate(&app.state.pool).await.unwrap();
    begin().await.unwrap();
}
