//! The trial that asks for a card (`family_limits::CardTrial`): what is free
//! without one, and what the team's setting does.

use super::first_hour::{link_device, press_device};
use super::first_session::{finish, first_status, measure, setup, start};
use super::*;

const LIMITS: &str = "/v1/admin/settings/family-limits";

/// What is run by hand on a server before its team asks for a card (README,
/// "Changing the schema"): the check on a subscription's plan is a frozen
/// migration's, and the entities cannot widen it.
pub(super) const ADMIT_CARD_TRIALS: &str = "alter table subscriptions
    drop constraint subscriptions_plan_check,
    add constraint subscriptions_plan_check check (plan in ('paid', 'granted', 'card_trial'))";

/// The team asks for a card with so many free days, on a database that takes
/// them, or stops asking.
async fn ask_for_a_card(app: &App, days: Option<i32>) {
    if days.is_some() {
        run(app, ADMIT_CARD_TRIALS).await;
    }
    let limits =
        json!({ "trial_sessions": 4, "trial_days": 30, "sessions_per_day": null, "card_trial_days": days });
    let saved = app.admin(Method::PUT, LIMITS, Some(limits.clone())).await;
    assert_eq!(saved, (StatusCode::OK, limits));
}

/// The same, asked for since so long ago.
pub(super) async fn asked_for_a_card(app: &App, days: i32, ago: &str) {
    ask_for_a_card(app, Some(days)).await;
    sqlx::query("update family_limit_settings set card_trial_since = now() - $1::interval")
        .bind(ago)
        .execute(&app.state.pool)
        .await
        .unwrap();
}

/// A plan of the family of `email`, from and until so long from now. An
/// agreement of the provider's renews it, unless the team granted it.
pub(super) async fn planned(app: &App, email: &str, plan: &str, from: &str, until: &str) {
    sqlx::query(
        "insert into subscriptions (id, family_id, plan, starts_at, ends_at, provider_subscription)
         select gen_random_uuid(), family_id, $2, now() + $3::interval, now() + $4::interval,
                case when $2 <> 'granted' then 'agreement-1' end
         from guardians where email = $1",
    )
    .bind(email)
    .bind(plan)
    .bind(from)
    .bind(until)
    .execute(&app.state.pool)
    .await
    .unwrap();
}

/// The renewal the family authorized, which may charge it.
async fn renewing(app: &App, email: &str) {
    sqlx::query(
        "insert into billing_checkouts (id, family_id, active_family_id, kind, amount_cents, quantity,
            included_months, currency, language, buyer, status, provider_id, created_at, updated_at)
         select gen_random_uuid(), family_id, family_id, 'plan', 100, 1, 0, 'PEN', 'es', '{}', 'authorized',
            'agreement-1', now(), now()
         from guardians where email = $1",
    )
    .bind(email)
    .execute(&app.state.pool)
    .await
    .unwrap();
}

async fn run(app: &App, sql: &'static str) {
    sqlx::raw_sql(sql).execute(&app.state.pool).await.unwrap();
}

async fn standing(app: &App, guardian: &str) -> Value {
    let (status, plan) = app.call(Method::GET, "/v1/me/plan", Some(guardian), None).await;
    assert_eq!(status, StatusCode::OK, "{plan}");
    plan
}

/// The plan's name and what the card trial adds to it: whether a diagnosis is
/// free, the free days a card would have, and whether its card is charged.
async fn told(app: &App, guardian: &str) -> Value {
    let plan = standing(app, guardian).await;
    json!([plan["plan"], plan["free_diagnosis"], plan["card_trial_days"], plan["renews"]])
}

/// The family opens a session for its child, asking for `more` than that.
pub(super) async fn open(app: &App, guardian: &str, child: &str, more: Value) -> (StatusCode, Value) {
    let mut body = json!({ "child_id": child, "audience": "child" });
    body.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    app.call(Method::POST, "/v1/sessions", Some(guardian), Some(body)).await
}

/// A lesson: something of the family's own to work on.
fn lesson() -> Value {
    json!({ "objective": { "kind": "homework", "subject": "matematica", "topic": "Fracciones" }, "engine": true })
}

/// Why the session was refused.
pub(super) fn refusal((status, answer): (StatusCode, Value)) -> String {
    assert_eq!(
        (status, &answer["error"]["code"]),
        (StatusCode::PAYMENT_REQUIRED, &json!("plan_limit")),
        "{answer}"
    );
    answer["error"]["message"].as_str().unwrap().to_string()
}

/// The family opens its child's guided meeting, and the tutor comes to it.
async fn meet<'a>(app: &'a App, guardian: &str, child: &str, more: Value) -> Pupil<'a> {
    let (status, session) = open(app, guardian, child, more).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    assert_eq!(app.dispatched(&session)["first_session"], true, "the meeting and not a lesson: {session}");
    let token = agent_token(app, &session);
    let (status, opening) = app.call(Method::GET, "/v1/agent/session?homework=1", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK, "{opening}");
    let session = session["session_id"].as_str().unwrap().to_string();
    Pupil { app, session, token, contract: visual_contract() }
}

/// The trial the team reads on the family's page.
async fn trial_on_the_page(app: &App, email: &str) -> Value {
    let family: String = sqlx::query_scalar("select family_id::text from guardians where email = $1")
        .bind(email)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    let (status, page) = app.admin(Method::GET, &format!("/v1/admin/families/{family}"), None).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    page["trial"].clone()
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
        // No time for the mail two days before the charge.
        (json!(1), json!({})),
        (json!(2), json!({})),
        (json!(31), json!({})),
        (json!(7), json!({ "card_trial_since": "2026-01-01T00:00:00Z" })),
    ] {
        let mut limits = json!({ "trial_sessions": 4, "trial_days": 30, "sessions_per_day": null, "card_trial_days": days });
        limits.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        let (status, answer) = app.admin(Method::PUT, LIMITS, Some(limits.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{limits}: {answer}");
        if extra == json!({}) {
            assert_eq!(answer["error"]["message"], "card_trial_days must be from 3 to 30");
        }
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
/// the statement is run by hand, a card's free days cannot be written, so the
/// team cannot ask for a card.
#[sqlx::test(migrations = false)]
async fn no_card_is_asked_for_until_the_check_is_widened_by_hand(pool: PgPool) {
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
    let limits = |trial_days: i32, card: Option<i32>| json!({ "trial_sessions": 4, "trial_days": trial_days, "sessions_per_day": null, "card_trial_days": card });
    // Everything else is saved on a database nobody touched, as today's console does.
    let saved = app.admin(Method::PUT, LIMITS, Some(limits(20, None))).await;
    assert_eq!(saved, (StatusCode::OK, limits(20, None)));
    let (status, answer) = app.admin(Method::PUT, LIMITS, Some(limits(10, Some(7)))).await;
    assert_eq!(status, StatusCode::CONFLICT, "{answer}");
    assert!(answer["error"]["message"].as_str().unwrap().contains("\"Changing the schema\""), "{answer}");
    assert_eq!(app.admin(Method::GET, LIMITS, None).await.1, limits(20, None), "nothing of it is saved");

    run(&app, ADMIT_CARD_TRIALS).await;
    let saved = app.admin(Method::PUT, LIMITS, Some(limits(10, Some(7)))).await;
    assert_eq!(saved, (StatusCode::OK, limits(10, Some(7))));
    begin().await.unwrap();
    let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(&ana), None).await;
    assert_eq!(plan["plan"], "card_trial", "{plan}");
    // The platform starts on the widened check, and leaves it so.
    aule_platform::migrate(&app.state.pool).await.unwrap();
    begin().await.unwrap();
}

#[sqlx::test(migrations = false)]
async fn while_the_team_asks_for_no_card_every_plan_is_as_it_was(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let email = "ana@example.org";
    let (ana, child) = family_ready(&app, email).await;
    assert_eq!(told(&app, &ana).await, json!(["trial", false, null, false]));
    assert_eq!(standing(&app, &ana).await["left"], 4);
    for ago in ["4 days", "3 days", "2 days", "1 day"] {
        app.past_session(&child, ago, 12).await;
    }
    assert_eq!(refusal(open(&app, &ana, &child, lesson()).await), "trial_used");
    assert_eq!(told(&app, &ana).await, json!(["trial", false, null, false]));
    assert_eq!(trial_on_the_page(&app, email).await["used"], 4);

    planned(&app, email, "paid", "-20 days", "10 days").await;
    renewing(&app, email).await;
    assert_eq!(told(&app, &ana).await, json!(["paid", false, null, true]));
    // A paid month ends when it ends, its renewal's charge arrived or not...
    run(&app, "update subscriptions set ends_at = now() - interval '1 hour'").await;
    assert_eq!(told(&app, &ana).await, json!(["trial", false, null, false]));
    // ...until the team asks for a card: from then on it waits a day for it.
    ask_for_a_card(&app, Some(7)).await;
    assert_eq!(told(&app, &ana).await, json!(["paid", false, null, true]));
    // Later than that it has not gone through, which is told only then too.
    run(&app, "update subscriptions set ends_at = now() - interval '2 days';
               update sessions set started_at = started_at - interval '40 days', ended_at = ended_at - interval '40 days'").await;
    assert_eq!(told(&app, &ana).await, json!(["none", true, null, true]));
    ask_for_a_card(&app, None).await;
    assert_eq!(told(&app, &ana).await, json!(["none", false, null, false]));

    run(&app, "delete from subscriptions").await;
    planned(&app, email, "granted", "-1 day", "10 days").await;
    assert_eq!(told(&app, &ana).await, json!(["granted", false, null, false]));
    run(&app, "delete from subscriptions").await;
    assert_eq!(told(&app, &ana).await, json!(["none", false, null, false]));
    // Nor is a child who never had a session let in by its diagnosis.
    let lucia = sibling(&app, &ana).await;
    assert!(diagnosis_left(&app, &lucia).await);
    assert_eq!(refusal(open(&app, &ana, &lucia, json!({})).await), "trial_over");
}

#[sqlx::test(migrations = false)]
async fn without_a_card_each_child_has_its_diagnosis_and_no_lesson(pool: PgPool) {
    let (app, mateo) = setup(pool, false).await;
    asked_for_a_card(&app, 7, "10 days").await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let diagnosis = json!(["diagnosis", true, 7, false]);
    assert_eq!(told(&app, &ana).await, diagnosis);
    let plan = standing(&app, &ana).await;
    assert_eq!((&plan["allowed"], &plan["left"], &plan["ends_at"]), (&json!(0), &json!(0), &Value::Null));
    assert_eq!(trial_on_the_page(&app, "ana@example.org").await, Value::Null);

    // Whatever else is asked for, it is the diagnosis: no lesson, no other language.
    let asked = || {
        let mut more = lesson();
        more["language"] = json!("en");
        more
    };
    let cut = meet(&app, &ana, &mateo, asked()).await;
    cut.says(json!({ "said": "First" })).await;
    finish(&cut).await;
    assert_eq!(first_status(&app, &mateo).await, "in_progress");
    // Cut, it goes on free, and the family is where it was.
    assert_eq!(told(&app, &ana).await, diagnosis);
    let whole = meet(&app, &ana, &mateo, asked()).await;
    whole.says(json!({ "said": "mica" })).await;
    assert_eq!(measure(&whole, "A").await, 16);
    finish(&whole).await;
    assert_eq!(
        app.count("select count(*) from sessions where objective is not null or language <> 'es'").await,
        0
    );

    // Finished, the child needs a card, whatever it is asked for.
    assert_eq!(first_status(&app, &mateo).await, "finished");
    for more in [json!({}), lesson(), asked(), json!({ "language": "en" })] {
        assert_eq!(refusal(open(&app, &ana, &mateo, more).await), "card_needed");
    }
    // Nor is a conversation asked for afterwards another free one.
    let path = format!("/v1/children/{mateo}/rapport");
    let (status, answer) = app.call(Method::POST, &path, Some(&ana), Some(json!({ "forget": false }))).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{answer}");
    assert_eq!(refusal(open(&app, &ana, &mateo, json!({})).await), "card_needed");
    assert_eq!(app.count("select count(*) from sessions").await, 2, "a refusal opens nothing");
    // Another child has its own.
    let lucia = sibling(&app, &ana).await;
    meet(&app, &ana, &lucia, lesson()).await;
    assert_eq!(told(&app, &ana).await, diagnosis);
}

/// Neither a conversation asked for again, nor erasing what was learned, nor
/// a room left open makes more of the free diagnosis than one.
#[sqlx::test(migrations = false)]
async fn the_free_diagnosis_cannot_be_made_into_other_free_sessions(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    asked_for_a_card(&app, 7, "10 days").await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let again = async |forget: bool| {
        let path = format!("/v1/children/{child}/rapport");
        let (status, answer) =
            app.call(Method::POST, &path, Some(&ana), Some(json!({ "forget": forget }))).await;
        assert_eq!(status, StatusCode::NO_CONTENT, "{answer}");
    };
    let conversations = "select count(*) from sessions
        where engine_start #>> '{first_session,rapport_request}' is not null";

    // A conversation is no diagnosis, so it would be free for ever: it waits.
    again(false).await;
    let first = meet(&app, &ana, &child, json!({})).await;
    first.says(json!({ "said": "First" })).await;
    finish(&first).await;
    finish(&meet(&app, &ana, &child, json!({})).await).await;
    assert_eq!((first_status(&app, &child).await, app.count(conversations).await), (json!("in_progress"), 0));
    planned(&app, "ana@example.org", "granted", "-1 hour", "1 day").await;
    finish(&meet(&app, &ana, &child, json!({})).await).await;
    assert_eq!(app.count(conversations).await, 1, "with a plan it comes");
    run(&app, "delete from subscriptions").await;

    // A room nobody closed is no way into a lesson beside the meeting.
    meet(&app, &ana, &child, json!({})).await;
    run(&app, "update sessions set created_at = now() - interval '5 hours' where status <> 'ended'").await;
    let before = app.count("select count(*) from sessions").await;
    assert_eq!(refusal(open(&app, &ana, &child, lesson()).await), "card_needed");
    assert_eq!(app.count("select count(*) from sessions").await, before);
    children_leave(&app).await;

    // Erased, the meetings start again, and the free one was had.
    run(&app, "update sessions set started_at = started_at - interval '20 minutes', reviewed_at = now()")
        .await;
    again(true).await;
    assert_eq!(first_status(&app, &child).await, "not_started");
    assert_eq!(refusal(open(&app, &ana, &child, json!({})).await), "card_needed");
}

#[sqlx::test(migrations = false)]
async fn a_child_with_no_guided_meeting_has_one_free_session(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    asked_for_a_card(&app, 7, "10 days").await;
    let (ana, child) = family_ready(&app, "ana@example.org").await;
    // One too short to count is given back.
    assert_eq!(open(&app, &ana, &child, json!({})).await.0, StatusCode::CREATED);
    children_learned(&app).await;
    assert_eq!(open(&app, &ana, &child, lesson()).await.0, StatusCode::CREATED);
    run(
        &app,
        "update sessions set status = 'ended', started_at = now() - interval '12 minutes', ended_at = now()
               where status <> 'ended'",
    )
    .await;
    assert_eq!(refusal(open(&app, &ana, &child, json!({})).await), "card_needed");
    assert_eq!(told(&app, &ana).await, json!(["diagnosis", true, 7, false]));
    let lucia = sibling(&app, &ana).await;
    assert_eq!(open(&app, &ana, &lucia, json!({})).await.0, StatusCode::CREATED);
}

#[sqlx::test(migrations = false)]
async fn a_cards_free_days_open_everything_until_they_end_and_come_once(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    asked_for_a_card(&app, 7, "10 days").await;
    let email = "ana@example.org";
    let (ana, child) = family_ready(&app, email).await;
    app.past_session(&child, "3 days", 12).await;
    assert_eq!(refusal(open(&app, &ana, &child, lesson()).await), "card_needed");
    let found = async |status: &str| {
        let (_, found) = app.admin(Method::GET, &format!("/v1/admin/families?status={status}"), None).await;
        found["families"].as_array().unwrap().len()
    };
    assert_eq!((found("diagnosis").await, found("card_trial").await), (1, 0));

    planned(&app, email, "card_trial", "-2 days", "5 days").await;
    renewing(&app, email).await;
    assert_eq!(told(&app, &ana).await, json!(["card_trial", false, null, true]));
    let ends = aule_platform::when::parse(standing(&app, &ana).await["ends_at"].as_str().unwrap()).unwrap();
    assert_eq!((ends - aule_platform::when::now()).whole_hours(), 5 * 24 - 1, "the day it is charged");
    assert_eq!(open(&app, &ana, &child, lesson()).await.0, StatusCode::CREATED);
    assert_eq!(app.count("select count(*) from sessions where objective is not null").await, 1);
    children_leave(&app).await;
    assert_eq!((found("diagnosis").await, found("card_trial").await), (0, 1));
    let team = app.sign_in("team@example.org", "Team").await;
    let asked = json!({ "status": "card_trial", "limit": 10 });
    let listed = super::team_mcp::tool(&app, &team, "families_list", asked).await;
    assert_eq!(listed["families"].as_array().unwrap().len(), 1, "{listed}");

    // Its charge may arrive a little late, and no later than a day.
    run(&app, "update subscriptions set ends_at = now() - interval '23 hours', starts_at = now() - interval '8 days'").await;
    assert_eq!(told(&app, &ana).await, json!(["card_trial", false, null, true]));
    assert_eq!(open(&app, &ana, &child, lesson()).await.0, StatusCode::CREATED);
    children_leave(&app).await;
    run(&app, "update subscriptions set ends_at = now() - interval '25 hours'").await;
    // After it the sessions stop, and the plan says that the card is to be charged yet.
    assert_eq!(told(&app, &ana).await, json!(["none", true, null, true]));
    assert_eq!(refusal(open(&app, &ana, &child, lesson()).await), "trial_over");
    ask_for_a_card(&app, None).await;
    assert_eq!(told(&app, &ana).await, json!(["none", false, null, true]));
    ask_for_a_card(&app, Some(7)).await;
    // Paused, it will not be charged.
    let over = json!(["none", true, null, false]);
    run(&app, "update billing_checkouts set status = 'paused'").await;
    assert_eq!(told(&app, &ana).await, over);
    run(&app, "update billing_checkouts set status = 'authorized'").await;
    // Another card authorized just now has not failed: its first charge is on its way.
    run(&app, "update billing_checkouts set provider_id = 'agreement-2'").await;
    assert_eq!(told(&app, &ana).await, over);
    run(&app, "update billing_checkouts set provider_id = 'agreement-1'").await;

    // Cancelled, nothing will arrive: the days left are used, and that is all.
    run(
        &app,
        "update billing_checkouts set cancelled_at = now(), active_family_id = null;
               update subscriptions set ends_at = now() + interval '1 day'",
    )
    .await;
    assert_eq!(told(&app, &ana).await, json!(["card_trial", false, null, false]));
    run(&app, "update subscriptions set ends_at = now() - interval '1 minute'").await;
    assert_eq!(told(&app, &ana).await, over);
    assert_eq!(refusal(open(&app, &ana, &child, lesson()).await), "trial_over");
    // A child who never had a diagnosis still has it.
    let lucia = sibling(&app, &ana).await;
    assert_eq!(open(&app, &ana, &lucia, json!({})).await.0, StatusCode::CREATED);
    children_leave(&app).await;

    // One trial a family, also once the team stops asking for a card, and if
    // it asks again: the one without a card never comes after it.
    assert_eq!(trial_on_the_page(&app, email).await, Value::Null);
    ask_for_a_card(&app, None).await;
    assert_eq!(told(&app, &ana).await, json!(["none", false, null, false]));
    assert_eq!(trial_on_the_page(&app, email).await, Value::Null);
    assert_eq!(refusal(open(&app, &ana, &lucia, json!({})).await), "trial_over");
    ask_for_a_card(&app, Some(7)).await;
    assert_eq!(told(&app, &ana).await, over);
}

#[sqlx::test(migrations = false)]
async fn a_trial_without_a_card_from_before_goes_on_to_its_end_and_gets_no_other(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let (ana, child) = family_ready(&app, "ana@example.org").await;
    app.past_session(&child, "3 days", 12).await;
    ask_for_a_card(&app, Some(7)).await;
    let (luis, _) = family_ready(&app, "luis@example.org").await;

    assert_eq!(told(&app, &ana).await, json!(["trial", false, null, false]));
    assert_eq!(standing(&app, &ana).await["left"], 3);
    assert_eq!(trial_on_the_page(&app, "ana@example.org").await["used"], 1);
    assert_eq!(open(&app, &ana, &child, lesson()).await.0, StatusCode::CREATED);
    children_leave(&app).await;
    // A family that had not begun one is asked for a card.
    assert_eq!(told(&app, &luis).await, json!(["diagnosis", true, 7, false]));

    run(
        &app,
        "update sessions set started_at = started_at - interval '40 days',
               ended_at = ended_at - interval '40 days' where started_at is not null",
    )
    .await;
    assert_eq!(told(&app, &ana).await, json!(["none", true, null, false]));
    assert_eq!(refusal(open(&app, &ana, &child, lesson()).await), "trial_over");
    let lucia = sibling(&app, &ana).await;
    assert_eq!(open(&app, &ana, &lucia, json!({})).await.0, StatusCode::CREATED, "its diagnosis is free");
}

#[sqlx::test(migrations = false)]
async fn a_cards_free_days_are_no_purchase_in_the_weekly_numbers(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    run(&app, ADMIT_CARD_TRIALS).await;
    let (_, child) = family_ready(&app, "ana@example.org").await;
    for ago in ["10 days", "9 days", "2 days", "1 day"] {
        app.past_session(&child, ago, 12).await;
    }
    // Two of the four sessions came in the free days, which began after the first week.
    planned(&app, "ana@example.org", "card_trial", "-60 hours", "5 days").await;
    let numbers = async || {
        let (_, report) = app.admin(Method::GET, "/v1/metrics/weekly", None).await;
        let week = &report["cohorts"][0];
        json!([week["trial_completed"], week["paying"], week["paid"]])
    };
    assert_eq!(numbers().await, json!([1, 0, 0]));
    // The same days granted by the team count as they always did.
    run(&app, "update subscriptions set plan = 'granted'").await;
    assert_eq!(numbers().await, json!([0, 1, 0]));
}

/// A device's session was never checked against the plan. While the team asks
/// for a card, it is for the families that would otherwise be asked for one.
#[sqlx::test(migrations = false)]
async fn a_device_asks_for_the_card_only_where_the_trial_with_one_applies(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let email = "ana@example.org";
    let (ana, child) = family_ready(&app, email).await;
    link_device(&app, &ana, &child).await;
    // Before this week, which a plan of its own may cap.
    for ago in ["14 days", "13 days", "12 days", "11 days"] {
        app.past_session(&child, ago, 12).await;
    }
    let opens = async |press: i64| {
        let (status, session) = press_device(&app, press).await;
        assert_eq!(status, StatusCode::CREATED, "{session}");
        children_leave(&app).await;
    };
    // Off, a device goes on as always, whatever is left of the trial.
    assert_eq!(refusal(open(&app, &ana, &child, json!({})).await), "trial_used");
    opens(1).await;
    // On, so does that of a family whose trial began before.
    ask_for_a_card(&app, Some(7)).await;
    assert_eq!(told(&app, &ana).await[0], "trial");
    opens(2).await;

    // One that is asked for a card is asked for it here too, and nothing is opened.
    asked_for_a_card(&app, 7, "20 days").await;
    let before = app.count("select count(*) from sessions").await;
    assert_eq!(refusal(press_device(&app, 3).await), "card_needed");
    assert_eq!(app.count("select count(*) from sessions").await, before);
    planned(&app, email, "card_trial", "-2 days", "5 days").await;
    opens(4).await;
    run(&app, "update subscriptions set ends_at = now() - interval '1 minute'").await;
    assert_eq!(refusal(press_device(&app, 5).await), "trial_over");
    // Off again, it is as it was.
    ask_for_a_card(&app, None).await;
    opens(6).await;
}

#[sqlx::test(migrations = false)]
async fn a_device_opens_the_free_diagnosis_and_no_lesson_after_it(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    asked_for_a_card(&app, 7, "10 days").await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    link_device(&app, &ana, &child).await;
    let (status, session) = press_device(&app, 1).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let dispatch = app.dispatched(&session);
    assert_eq!((&dispatch["first_session"], &dispatch["surface"]), (&json!(true), &json!("device")));
    children_leave(&app).await;

    let whole = meet(&app, &ana, &child, json!({})).await;
    for said in ["First", "mica"] {
        whole.says(json!({ "said": said })).await;
    }
    measure(&whole, "A").await;
    finish(&whole).await;
    assert_eq!(first_status(&app, &child).await, "finished");
    assert_eq!(refusal(press_device(&app, 2).await), "card_needed");
}
