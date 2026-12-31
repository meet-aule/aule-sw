//! The days a family chose for a student's classes: who saves, reads and signs
//! them, and the mail on the day. The families are invented and every mail
//! stays in the test's outbox. The clock is passed in: Lima is five hours
//! behind UTC, so a class at 17:00 is at 22:00, and 30 November 2026 is a Monday.

use super::*;
use aule_platform::{class_days, notices, push, when};

/// An app that writes mail with links, and a family with one student, Mateo:
/// the app, their guardian's token and the student's id.
async fn setup(pool: PgPool) -> (App, String, String) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    Arc::make_mut(&mut app.state.config).mail = Some(aule_platform::config::Mail {
        smtp_url: "smtp://localhost:1025".into(),
        from: "Aule <admin@example.org>".into(),
        public_url: "https://example.org/session".into(),
    });
    app.router = http::router(app.state.clone());
    let (guardian, child) = family_ready(&app, "ana@example.org").await;
    app.mail.sent.lock().unwrap().clear();
    (app, guardian, child)
}

/// A second student of the family.
async fn sibling(app: &App, guardian: &str, nickname: &str) -> String {
    let (_, me) = app.call(Method::GET, "/v1/me", Some(guardian), None).await;
    let path = format!("/v1/families/{}/children", me["family_id"].as_str().unwrap());
    let (status, child) =
        app.admin(Method::POST, &path, Some(json!({ "nickname": nickname, "grade": "P4" }))).await;
    assert_eq!(status, StatusCode::CREATED, "{child}");
    child["id"].as_str().unwrap().to_string()
}

async fn choose(app: &App, guardian: &str, child: &str, body: Value) -> (StatusCode, Value) {
    app.call(Method::PUT, &format!("/v1/children/{child}/class_plan"), Some(guardian), Some(body)).await
}

/// Monday, Wednesday and Friday in Lima, at `time`, saved the Sunday before:
/// the route takes the hour of the test, which is after the classes in it.
async fn three_days_at(app: &App, guardian: &str, child: &str, time: &str) {
    let body = json!({ "days": [1, 3, 5], "time": time, "utc_offset_minutes": -300 });
    let (status, plan) = choose(app, guardian, child, body).await;
    assert_eq!(status, StatusCode::OK, "{plan}");
    sqlx::query("update class_plans set saved_at = '2026-11-29T12:00:00Z' where child_id = $1::uuid")
        .bind(child)
        .execute(&app.state.pool)
        .await
        .unwrap();
}

/// The student's plan as the family's list and the student's profile both say it.
async fn read(app: &App, guardian: &str, child: &str) -> Value {
    let (_, profile) = app.call(Method::GET, &format!("/v1/children/{child}"), Some(guardian), None).await;
    let (_, me) = app.call(Method::GET, "/v1/me", Some(guardian), None).await;
    let listed = me["children"].as_array().unwrap().iter().find(|listed| listed["id"] == child).unwrap();
    for student in [&profile["child"], listed] {
        assert!(student.as_object().unwrap().contains_key("class_plan"), "{student}");
    }
    assert_eq!(profile["child"]["class_plan"], listed["class_plan"]);
    listed["class_plan"].clone()
}

/// A session of the student's own of twelve minutes, with so many turns of theirs.
async fn class_at(app: &App, child: &str, at: &str, turns: i32) -> String {
    sqlx::query_scalar(
        "insert into sessions (id, child_id, audience, room, language, status, agent_token_hash,
                               created_at, started_at, ended_at, child_turns)
         values (gen_random_uuid(), $1::uuid, 'child', gen_random_uuid()::text, 'es', 'ended',
                 gen_random_uuid()::text, $2, $2, $2 + interval '12 minutes', $3)
         returning id::text",
    )
    .bind(child)
    .bind(when::parse(at).unwrap())
    .bind(turns)
    .fetch_one(&app.state.pool)
    .await
    .unwrap()
}

async fn tell(app: &App, at: &str) {
    notices::tell_class_days(&app.state, when::parse(at).unwrap()).await.unwrap();
}

/// Two workers at the same minute.
async fn both_tell(app: &App, at: &str) {
    let now = when::parse(at).unwrap();
    tokio::try_join!(notices::tell_class_days(&app.state, now), notices::tell_class_days(&app.state, now))
        .unwrap();
}

/// The subject and the text of each mail to this address.
fn mailed_to(app: &App, email: &str) -> Vec<(String, String)> {
    let sent = app.mail.sent.lock().unwrap();
    sent.iter()
        .filter(|(to, _, _)| to == email)
        .map(|(_, subject, text)| (subject.clone(), text.clone()))
        .collect()
}

fn mails(app: &App) -> usize {
    app.mail.sent.lock().unwrap().len()
}

async fn run(app: &App, sql: &'static str) {
    sqlx::raw_sql(sql).execute(&app.state.pool).await.unwrap();
}

#[sqlx::test(migrations = false)]
async fn a_family_saves_reads_and_removes_a_students_days(pool: PgPool) {
    let (app, ana, child) = setup(pool).await;
    assert_eq!(read(&app, &ana, &child).await, Value::Null);

    // In any order and repeated, they are kept in order and once.
    let body = json!({ "days": [5, 1, 3, 1], "time": "17:00", "utc_offset_minutes": -300 });
    let saved = choose(&app, &ana, &child, body).await;
    let plan = json!({ "days": [1, 3, 5], "time": "17:00", "studied": [], "signed_on": null });
    assert_eq!(saved, (StatusCode::OK, plan.clone()));
    assert_eq!(read(&app, &ana, &child).await, plan);

    // What is not a plan is refused and changes nothing.
    for body in [
        json!({}),
        json!({ "days": [1] }),
        json!({ "days": [1], "time": "17:00" }),
        json!({ "days": [1], "utc_offset_minutes": -300 }),
        json!({ "days": [0], "time": "17:00", "utc_offset_minutes": -300 }),
        json!({ "days": [8], "time": "17:00", "utc_offset_minutes": -300 }),
        json!({ "days": ["lunes"], "time": "17:00", "utc_offset_minutes": -300 }),
        json!({ "days": [1], "time": "04:59", "utc_offset_minutes": -300 }),
        json!({ "days": [1], "time": "22:01", "utc_offset_minutes": -300 }),
        json!({ "days": [1], "time": "5 p. m.", "utc_offset_minutes": -300 }),
        json!({ "days": [1], "time": "17:00", "utc_offset_minutes": 900 }),
        json!({ "days": [1], "time": "17:00", "utc_offset_minutes": -300, "note": "x" }),
        json!({ "days": [], "note": "x" }),
    ] {
        let (status, refused) = choose(&app, &ana, &child, body.clone()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}: {refused}");
    }
    assert_eq!(read(&app, &ana, &child).await, plan);

    // Another family's student is not there, whatever is asked of them.
    let (other, _) = family_ready(&app, "other@example.org").await;
    let signature = format!("/v1/children/{child}/class_plan/signature");
    for body in [json!({ "days": [2], "time": "08:00", "utc_offset_minutes": 0 }), json!({ "days": [] })] {
        assert_eq!(choose(&app, &other, &child, body).await.0, StatusCode::NOT_FOUND);
    }
    assert_eq!(app.call(Method::PUT, &signature, Some(&other), None).await.0, StatusCode::NOT_FOUND);
    // Nor is it the operator's to choose, or anyone's without signing in.
    assert_eq!(choose(&app, ADMIN, &child, json!({ "days": [] })).await.0, StatusCode::FORBIDDEN);
    let path = format!("/v1/children/{child}/class_plan");
    let nobody = app.call(Method::PUT, &path, None, Some(json!({ "days": [] }))).await;
    assert_eq!(nobody.0, StatusCode::UNAUTHORIZED);
    assert_eq!(read(&app, &ana, &child).await, plan);

    // No days is no plan, there or not.
    for _ in 0..2 {
        assert_eq!(choose(&app, &ana, &child, json!({ "days": [] })).await, (StatusCode::OK, Value::Null));
        assert_eq!(read(&app, &ana, &child).await, Value::Null);
    }

    // It goes with the student.
    three_days_at(&app, &ana, &child, "17:00").await;
    assert_eq!(app.count("select count(*) from class_plans").await, 1);
    let gone = app.call(Method::DELETE, &format!("/v1/children/{child}"), Some(&ana), None).await;
    assert_eq!(gone.0, StatusCode::NO_CONTENT);
    assert_eq!(app.count("select count(*) from class_plans").await, 0);
}

#[sqlx::test(migrations = false)]
async fn a_signature_is_a_date_that_other_days_clear_and_another_hour_keeps(pool: PgPool) {
    let (app, ana, child) = setup(pool).await;
    let path = format!("/v1/children/{child}/class_plan/signature");
    let sign = |body: Option<Value>| app.call(Method::PUT, &path, Some(&ana), body);
    // There is nothing to sign yet.
    assert_eq!(sign(None).await.0, StatusCode::CONFLICT);

    three_days_at(&app, &ana, &child, "17:00").await;
    // Today in Lima, asked for before and after in case midnight falls between.
    let today = || when::rfc3339(when::now() - time::Duration::hours(5))[..10].to_string();
    let before = today();
    for body in [None, Some(json!({}))] {
        let (status, plan) = sign(body).await;
        assert_eq!(status, StatusCode::OK, "{plan}");
        assert_eq!((&plan["days"], &plan["time"]), (&json!([1, 3, 5]), &json!("17:00")));
        assert!([&before, &today()].iter().any(|day| plan["signed_on"] == **day), "{plan}");
    }
    let signed = read(&app, &ana, &child).await["signed_on"].clone();
    assert!(signed.is_string());

    // The drawing has no way in.
    assert_eq!(sign(Some(json!({ "strokes": [] }))).await.0, StatusCode::BAD_REQUEST);
    let drawing = json!({ "strokes": vec![[10, 20]; 100] });
    assert_eq!(sign(Some(drawing)).await.0, StatusCode::PAYLOAD_TOO_LARGE);

    // The same days, at another hour or in another order, are the ones signed.
    three_days_at(&app, &ana, &child, "18:30").await;
    assert_eq!(read(&app, &ana, &child).await["signed_on"], signed);
    let body = json!({ "days": [5, 3, 1], "time": "18:30", "utc_offset_minutes": -300 });
    assert_eq!(choose(&app, &ana, &child, body).await.1["signed_on"], signed);
    // Other days are a promise the student has not made.
    let body = json!({ "days": [1, 3], "time": "18:30", "utc_offset_minutes": -300 });
    assert_eq!(choose(&app, &ana, &child, body).await.1["signed_on"], Value::Null);
    three_days_at(&app, &ana, &child, "18:30").await;
    assert_eq!(read(&app, &ana, &child).await["signed_on"], Value::Null);
}

#[sqlx::test(migrations = false)]
async fn the_week_shows_the_days_the_student_took_part_in_a_class(pool: PgPool) {
    let (app, ana, child) = setup(pool).await;
    three_days_at(&app, &ana, &child, "17:00").await;
    let id = child.parse().unwrap();
    // Wednesday at 18:00 in Lima, unless it says another.
    let studied = async |now: &str| {
        let plans = class_days::plans(&app.state.db, &[id], when::parse(now).unwrap()).await.unwrap();
        plans[&id].studied.clone()
    };
    let wednesday = "2026-12-02T23:00:00Z";

    class_at(&app, &child, "2026-11-30T04:50:00Z", 5).await; // Sunday, 23:50
    assert_eq!(studied(wednesday).await, [""; 0]);
    assert_eq!(studied("2026-11-30T04:55:00Z").await, ["2026-11-29"], "that week's, on Sunday");
    class_at(&app, &child, "2026-11-30T05:10:00Z", 1).await; // Monday, 00:10
    assert_eq!(studied(wednesday).await, ["2026-11-30"]);

    // On Tuesday the student never spoke, and a member of the team did.
    class_at(&app, &child, "2026-12-01T20:00:00Z", 0).await;
    let team = class_at(&app, &child, "2026-12-01T21:00:00Z", 8).await;
    sqlx::query("update sessions set audience = 'operator' where id = $1::uuid")
        .bind(team)
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(studied(wednesday).await, ["2026-11-30"]);
    // An exam started and not handed in is not a class either. Once it is, at
    // 23:30, it is Tuesday's, though Wednesday in UTC.
    run(
        &app,
        "insert into exams (id, child_id, grade, form, questions, answers, started_at)
         select gen_random_uuid(), id, 'P4', 'A', '[]', '{}', '2026-12-02T03:30:00Z' from children",
    )
    .await;
    assert_eq!(studied(wednesday).await, ["2026-11-30"]);
    run(&app, "update exams set finished_at = '2026-12-02T04:30:00Z'").await;
    assert_eq!(studied(wednesday).await, ["2026-11-30", "2026-12-01"]);

    // The class going on now counts from the student's first words.
    let open = class_at(&app, &child, "2026-12-02T22:50:00Z", 0).await;
    let turn = "insert into session_turns (session_id, seq, role, content) values ($1::uuid, $2, $3, 'Hola')";
    sqlx::query(
        "update sessions set status = 'active', ended_at = null, child_turns = null where id = $1::uuid",
    )
    .bind(&open)
    .execute(&app.state.pool)
    .await
    .unwrap();
    for (seq, role, days) in [(0, "tutor", 2), (1, "child", 3)] {
        sqlx::query(turn).bind(&open).bind(seq).bind(role).execute(&app.state.pool).await.unwrap();
        assert_eq!(studied(wednesday).await.len(), days, "{role}");
    }
    // On Monday the week starts again.
    assert_eq!(studied("2026-12-07T05:00:00Z").await, [""; 0]);
}

#[sqlx::test(migrations = false)]
async fn a_family_is_reminded_once_half_an_hour_before_the_class(pool: PgPool) {
    let (app, ana, child) = setup(pool).await;
    // Alex reads English and takes only the reminders. Kim takes the notices and no reminders.
    run(
        &app,
        "insert into guardians (id, family_id, email, name, language, notices_by_email)
         select gen_random_uuid(), id, 'alex@example.org', 'Alex Smith', 'en', false from families;
         insert into guardians (id, family_id, email, name, class_reminders)
         select gen_random_uuid(), id, 'kim@example.org', 'Kim', false from families;",
    )
    .await;
    three_days_at(&app, &ana, &child, "17:00").await;

    tell(&app, "2026-11-30T21:29:59Z").await;
    assert_eq!(mails(&app), 0, "a second too soon");
    both_tell(&app, "2026-11-30T21:30:00Z").await;
    for minute in ["21:31", "21:59", "22:00", "22:30"] {
        tell(&app, &format!("2026-11-30T{minute}:00Z")).await;
    }
    tell(&app, "2026-12-01T21:45:00Z").await;
    assert_eq!(mails(&app), 2, "one for each guardian who takes them, on Monday alone");

    let days = format!("https://example.org/session/?page=days&student={child}");
    let (subject, text) = &mailed_to(&app, "ana@example.org")[0];
    assert_eq!(subject, "Hoy toca clase con Mateo");
    let expected = format!(
        "Hola, Tutor:\n\nEs a las 5:00 p. m.\n\nAule: https://example.org/session/\n\
         Cambiar los días: {days}\n\
         No recordarme las clases: https://example.org/session/unsubscribe?token="
    );
    assert!(text.starts_with(&expected) && text.ends_with("&for=classes"), "{text}");
    let (subject, text) = &mailed_to(&app, "alex@example.org")[0];
    assert_eq!(subject, "Mateo has class today");
    let expected = format!(
        "Hi Alex,\n\nIt is at 5:00 p.m.\n\nAule: https://example.org/session/\n\
         Change the days: {days}\n\
         Stop class reminders: https://example.org/session/unsubscribe?token="
    );
    assert!(text.starts_with(&expected) && text.ends_with("&for=classes"), "{text}");
    // It is a mail alone.
    assert_eq!(app.count("select count(*) from notices").await, 0);
    assert!(app.phones.pushed.lock().unwrap().is_empty());

    // Wednesday's is another class. Its worker was down until five: nothing is made up for.
    tell(&app, "2026-12-02T22:00:00Z").await;
    assert_eq!(mails(&app), 2);
    // Friday's is told of once, though the family moves it to later that day.
    tell(&app, "2026-12-04T21:40:00Z").await;
    assert_eq!(mails(&app), 4);
    three_days_at(&app, &ana, &child, "19:00").await;
    tell(&app, "2026-12-04T23:40:00Z").await;
    assert_eq!(mails(&app), 4);
}

#[sqlx::test(migrations = false)]
async fn a_browser_is_woken_for_the_class_by_a_switch_of_its_own(pool: PgPool) {
    let (app, ana, child) = setup(pool).await;
    three_days_at(&app, &ana, &child, "17:00").await;
    let (_, me) = app.call(Method::GET, "/v1/me", Some(&ana), None).await;
    assert_eq!(me["web_push_key"], "synthetic-public-key");
    let laptop = "https://web.push.apple.com/synthetic-laptop";
    let tablet = "https://fcm.googleapis.com/fcm/send/synthetic-tablet";
    for address in [laptop, tablet] {
        assert_eq!(register(&app, address, &ana, "web").await, StatusCode::NO_CONTENT);
    }
    assert_eq!(
        register(&app, "synthetic-phone-token-0123456789", &ana, "android").await,
        StatusCode::NO_CONTENT
    );
    // Only a browser's push service is called.
    assert_eq!(register(&app, "https://example.org/synthetic", &ana, "web").await, StatusCode::BAD_REQUEST);
    // The mail's switch is the mail's.
    app.call(Method::PUT, "/v1/me", Some(&ana), Some(json!({ "class_reminders": false }))).await;
    // The tablet took the permission back.
    app.phones.gone.lock().unwrap().insert(tablet.into());

    both_tell(&app, "2026-11-30T21:40:00Z").await;
    tell(&app, "2026-11-30T21:41:00Z").await;
    assert_eq!(mails(&app), 0);
    let woken = app.phones.pushed.lock().unwrap().clone();
    // Once, and for no longer than until the class.
    assert_eq!(woken, [(laptop.to_string(), "browser: woken".to_string(), json!({ "seconds": 1200 }))]);
    assert_eq!(app.count("select count(*) from push_tokens where platform = 'web'").await, 1);

    // What is announced on the phones is not sent to a browser.
    assert_eq!(forget(&app, "synthetic-phone-token-0123456789", &ana).await, StatusCode::NO_CONTENT);
    let family = me["family_id"].as_str().unwrap().parse().unwrap();
    let phones = app.phones.as_ref();
    let reached =
        push::announce(&app.state.db, phones, family, uuid::Uuid::now_v7(), "session_summary").await;
    assert!(!reached.unwrap());
    assert_eq!(app.count("select count(*) from push_tokens").await, 1);

    // Turned off, the browser is let be.
    assert_eq!(forget(&app, laptop, &ana).await, StatusCode::NO_CONTENT);
    tell(&app, "2026-12-02T21:30:00Z").await;
    assert_eq!(app.phones.pushed.lock().unwrap().len(), 1);
}

#[sqlx::test(migrations = false)]
async fn a_class_already_had_or_that_could_not_start_is_not_reminded(pool: PgPool) {
    let (app, ana, child) = setup(pool).await;
    three_days_at(&app, &ana, &child, "17:00").await;
    // The student had Monday's class at noon, and Tuesday's says nothing of Wednesday's.
    class_at(&app, &child, "2026-11-30T17:00:00Z", 6).await;
    tell(&app, "2026-11-30T21:30:00Z").await;
    assert_eq!(mails(&app), 0);
    class_at(&app, &child, "2026-12-01T17:00:00Z", 6).await;
    tell(&app, "2026-12-02T21:30:00Z").await;
    assert_eq!(mails(&app), 1);

    // The trial's four sessions are used: on Friday no class could start.
    for at in ["2026-12-03T17:00:00Z", "2026-12-03T18:00:00Z"] {
        class_at(&app, &child, at, 6).await;
    }
    tell(&app, "2026-12-04T21:30:00Z").await;
    assert_eq!(mails(&app), 1);
    // It was not taken for sent: with a plan, a minute later, it goes.
    run(
        &app,
        "insert into subscriptions (id, family_id, plan, tier_id, starts_at, ends_at)
         select gen_random_uuid(), id, 'granted', 'paid', '2026-12-04T21:30:30Z', '2027-12-04T00:00:00Z'
         from families",
    )
    .await;
    tell(&app, "2026-12-04T21:31:00Z").await;
    assert_eq!(mails(&app), 2);
}

#[sqlx::test(migrations = false)]
async fn students_with_class_at_one_hour_go_in_one_mail(pool: PgPool) {
    let (app, ana, mateo) = setup(pool).await;
    let ines = sibling(&app, &ana, "Inés").await;
    for child in [&ines, &mateo] {
        three_days_at(&app, &ana, child, "17:00").await;
    }
    let (other, theirs) = family_ready(&app, "other@example.org").await;
    three_days_at(&app, &other, &theirs, "17:00").await;
    app.mail.sent.lock().unwrap().clear();

    both_tell(&app, "2026-11-30T21:30:00Z").await;
    assert_eq!(mails(&app), 2, "one for each family");
    let (subject, text) = &mailed_to(&app, "ana@example.org")[0];
    assert_eq!(subject, "Hoy toca clase con Mateo e Inés");
    // The days are one student's: with two, the link opens the family's home.
    assert!(text.contains("\nCambiar los días: https://example.org/session/\n"), "{text}");
    assert_eq!(mailed_to(&app, "other@example.org")[0].0, "Hoy toca clase con Mateo");

    // Only who still has the class ahead is named.
    class_at(&app, &mateo, "2026-12-02T17:00:00Z", 6).await;
    tell(&app, "2026-12-02T21:30:00Z").await;
    assert_eq!(mailed_to(&app, "ana@example.org")[1].0, "Hoy toca clase con Inés");
    // At two hours they are two mails.
    three_days_at(&app, &ana, &ines, "17:15").await;
    tell(&app, "2026-12-04T21:50:00Z").await;
    let subjects: Vec<_> =
        mailed_to(&app, "ana@example.org").into_iter().skip(2).map(|mail| mail.0).collect();
    assert_eq!(subjects, ["Hoy toca clase con Mateo", "Hoy toca clase con Inés"]);
}

#[sqlx::test(migrations = false)]
async fn reminders_stop_after_three_without_a_class_until_there_is_one_or_the_plan_is_saved(pool: PgPool) {
    let (app, ana, child) = setup(pool).await;
    three_days_at(&app, &ana, &child, "17:00").await;
    let reminded = async |day: u8| {
        let before = mails(&app);
        tell(&app, &format!("2026-12-{day:02}T21:30:00Z")).await;
        mails(&app) - before
    };
    for (day, expected) in [(2, 1), (4, 1), (7, 1), (9, 0), (11, 0)] {
        assert_eq!(reminded(day).await, expected, "{day} December");
    }
    // A class on Saturday, though not a day of theirs.
    class_at(&app, &child, "2026-12-12T15:00:00Z", 6).await;
    for (day, expected) in [(14, 1), (16, 1), (18, 1), (21, 0)] {
        assert_eq!(reminded(day).await, expected, "{day} December");
    }
    three_days_at(&app, &ana, &child, "17:00").await;
    assert_eq!(reminded(23).await, 1);
    // A class after it answers it: the next is the first in a row again.
    class_at(&app, &child, "2026-12-23T22:05:00Z", 6).await;
    for (day, expected) in [(25, 1), (28, 1), (30, 1)] {
        assert_eq!(reminded(day).await, expected, "{day} December");
    }
    tell(&app, "2027-01-01T21:30:00Z").await;
    assert_eq!(app.count("select unanswered::bigint from class_plans").await, 3);
}

#[sqlx::test(migrations = false)]
async fn the_way_out_of_the_reminders_is_theirs_and_that_of_every_notice_takes_them_too(pool: PgPool) {
    let (app, ana, child) = setup(pool).await;
    three_days_at(&app, &ana, &child, "17:00").await;
    let settings = async || {
        let me = app.call(Method::GET, "/v1/me", Some(&ana), None).await.1;
        (me["guardian"]["notices_by_email"].clone(), me["guardian"]["class_reminders"].clone())
    };
    let set = |body: Value| app.call(Method::PUT, "/v1/me", Some(&ana), Some(body));
    let way_out = |token: String| {
        app.call(Method::POST, "/v1/notices/unsubscribe", None, Some(json!({ "token": token })))
    };
    assert_eq!(settings().await, (json!(true), json!(true)), "both on until turned off");

    tell(&app, "2026-11-30T21:30:00Z").await;
    let text = mailed_to(&app, "ana@example.org")[0].1.clone();
    let token = text.split("/unsubscribe?token=").nth(1).unwrap().strip_suffix("&for=classes").unwrap();
    for _ in 0..2 {
        assert_eq!(way_out(token.to_string()).await.0, StatusCode::NO_CONTENT);
        assert_eq!(settings().await, (json!(true), json!(false)));
    }
    tell(&app, "2026-12-02T21:30:00Z").await;
    assert_eq!(mails(&app), 1, "no more of them");

    // In their account each has its own switch, and no other moves with it.
    assert_eq!(set(json!({ "class_reminders": true })).await.0, StatusCode::NO_CONTENT);
    assert_eq!(settings().await, (json!(true), json!(true)));
    assert_eq!(set(json!({ "notices_by_email": false })).await.0, StatusCode::NO_CONTENT);
    assert_eq!(settings().await, (json!(false), json!(true)));
    tell(&app, "2026-12-04T21:30:00Z").await;
    assert_eq!(mails(&app), 2, "the reminder does not need the notices");

    // The way out of every notice says no more of them by email: no reminders either.
    let me = app.call(Method::GET, "/v1/me", Some(&ana), None).await.1;
    let id = me["guardian"]["id"].as_str().unwrap().parse().unwrap();
    let now = when::now().unix_timestamp();
    let notices = aule_platform::unsubscribe::token(ADMIN, EmailNotices, id, "es", now);
    assert_eq!(way_out(notices).await.0, StatusCode::NO_CONTENT);
    assert_eq!(settings().await, (json!(false), json!(false)));
    tell(&app, "2026-12-07T21:30:00Z").await;
    assert_eq!(mails(&app), 2);
    // Who wants them back turns them on, and it is not too late for that day's.
    assert_eq!(set(json!({ "class_reminders": true })).await.0, StatusCode::NO_CONTENT);
    assert_eq!(settings().await, (json!(false), json!(true)));
    tell(&app, "2026-12-07T21:31:00Z").await;
    assert_eq!(mails(&app), 3);
}
