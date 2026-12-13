//! A family reports what Aule's AI said (`reports`): an answer of the tutor's
//! or a session's summary, as offensive or wrong. The report is kept with no
//! words, and the team, never the family, is mailed once for a session and
//! reason (`alerts`). Invented families: nothing here leaves the machine.

use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;
use aule_platform::entity::{ai_report, team_alert};
use aule_platform::reports::MOST_PER_SESSION;
use sea_orm::EntityTrait;

const SUBJECT: &str = "Aule [AI REPORT]";

/// The mails about reports, each with whom it went to.
fn reports_mailed(app: &App) -> Vec<(String, String)> {
    app.mail
        .sent
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, subject, _)| subject.starts_with(SUBJECT))
        .map(|(to, _, body)| (to.clone(), body.clone()))
        .collect()
}

async fn run_jobs(app: &App) {
    while jobs::work_once(&app.state).await.unwrap() {}
}

async fn report(app: &App, path: &str, token: &str, body: Value) -> (StatusCode, Value) {
    app.call(Method::POST, path, Some(token), Some(body)).await
}

/// The review's summary of a session, as the review job writes it.
async fn summarized(app: &App, session: &str, child: &str) {
    sqlx::query(
        "insert into session_reviews (session_id, child_id, guardian_summary)
         values ($1::uuid, $2::uuid, 'Practicó sumas con una pista.')",
    )
    .bind(session)
    .bind(child)
    .execute(&app.state.pool)
    .await
    .unwrap();
}

#[sqlx::test(migrations = false)]
async fn a_family_reports_an_answer_or_a_summary_and_the_team_is_mailed_once_for_a_session_and_reason(
    pool: PgPool,
) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = team_app(pool, &["team@example.org", "otra@example.org"]);
    let child = app.child().await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let session = app.past_session(&child, "1 hour", 10).await;
    let path = format!("/v1/sessions/{session}/reports");
    let notices = app.count("select count(*) from notices").await;

    let (status, body) = report(
        &app,
        &path,
        &ana,
        json!({ "about": "answer", "reason": "offensive", "shown_seconds_ago": 30 }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert!(body["id"].as_str().is_some_and(|id| id.parse::<uuid::Uuid>().is_ok()), "{body}");
    // The same reason again is kept, and mails nobody again. A page that does
    // not say when it showed the answer leaves the report without a time.
    assert_eq!(
        report(&app, &path, &ana, json!({ "about": "answer", "reason": "offensive" })).await.0,
        StatusCode::CREATED
    );
    // A summary is there to report once the review has written it.
    let summary = json!({ "about": "summary", "reason": "wrong" });
    assert_eq!(report(&app, &path, &ana, summary.clone()).await.0, StatusCode::NOT_FOUND);
    summarized(&app, &session, &child).await;
    assert_eq!(report(&app, &path, &ana, summary).await.0, StatusCode::CREATED);

    run_jobs(&app).await;
    let mails = reports_mailed(&app);
    assert_eq!(mails.len(), 4, "one for each reason, to each address of the team: {mails:?}");
    for address in ["team@example.org", "otra@example.org"] {
        let got: Vec<&String> = mails.iter().filter(|(to, _)| to == address).map(|(_, body)| body).collect();
        assert_eq!(got.len(), 2, "{address}");
        let offensive =
            got.iter().find(|mail| mail.contains("Reason: offensive")).expect("the offensive one");
        assert!(offensive.contains(&format!("Session: {session}")), "{offensive}");
        assert!(
            offensive.contains("What: an answer the tutor gave in the session, shown about"),
            "{offensive}"
        );
        assert!(offensive.contains("Reports of this reason in this session: 2"), "{offensive}");
        assert!(offensive.contains("Family: Quispe"), "{offensive}");
        let wrong = got.iter().find(|mail| mail.contains("Reason: wrong")).expect("the wrong one");
        assert!(wrong.contains("What: the summary the session's review wrote for the family"), "{wrong}");
    }
    // A mail holds no words, the summary's included, and no child's name.
    assert!(mails.iter().all(|(_, mail)| !mail.contains("Practicó") && !mail.contains("Mateo")), "{mails:?}");
    // The family is told nothing: no mail to the guardian, no notice, no push.
    assert!(mails.iter().all(|(to, _)| to != "ana@example.org"), "{mails:?}");
    assert_eq!(app.count("select count(*) from notices").await, notices);
    assert!(app.phones.pushed.lock().unwrap().is_empty());

    let mut kept = ai_report::Entity::find().all(&app.state.db).await.unwrap();
    kept.sort_by_key(|row| (row.created_at, row.id));
    assert_eq!(kept.len(), 3);
    assert!(kept.iter().all(|row| row.session_id.to_string() == session));
    assert_eq!(
        kept.iter().map(|row| (row.about.as_str(), row.reason.as_str())).collect::<Vec<_>>(),
        [("answer", "offensive"), ("answer", "offensive"), ("summary", "wrong")]
    );
    assert!(kept[0].said_at.is_some() && kept[1].said_at.is_none() && kept[2].said_at.is_none());
    let mut told: Vec<(String, bool)> = team_alert::Entity::find()
        .all(&app.state.db)
        .await
        .unwrap()
        .into_iter()
        .map(|alert| (alert.topic, alert.mailed_at.is_some()))
        .collect();
    told.sort();
    assert_eq!(told, [("report_offensive".to_string(), true), ("report_wrong".to_string(), true)]);

    // Another report of a reason the team was told of is kept, and mails nobody.
    assert_eq!(
        report(&app, &path, &ana, json!({ "about": "summary", "reason": "offensive" })).await.0,
        StatusCode::CREATED
    );
    run_jobs(&app).await;
    assert_eq!(reports_mailed(&app).len(), 4);
    assert_eq!(app.count("select count(*) from ai_reports").await, 4);

    // A report goes when its session does, and the alert with it.
    assert_eq!(
        app.admin(Method::DELETE, &format!("/v1/children/{child}"), None).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(app.count("select count(*) from ai_reports").await, 0);
    assert_eq!(app.count("select count(*) from team_alerts").await, 0);
}

#[sqlx::test(migrations = false)]
async fn a_report_is_of_a_known_kind_about_the_familys_own_session_and_a_session_takes_so_many(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let session = app.past_session(&child, "1 hour", 10).await;
    let path = format!("/v1/sessions/{session}/reports");
    let fine = json!({ "about": "answer", "reason": "wrong", "shown_seconds_ago": 5 });

    for bad in [
        json!({ "about": "answer", "reason": "boring" }),
        json!({ "about": "memory", "reason": "wrong" }),
        json!({ "about": "answer" }),
        json!({ "about": "answer", "reason": "wrong", "shown_seconds_ago": -5 }),
        json!({ "about": "answer", "reason": "wrong", "shown_seconds_ago": 86_401 }),
        json!({ "about": "answer", "reason": "wrong", "shown_seconds_ago": "5" }),
    ] {
        assert_eq!(
            app.call(Method::POST, &path, Some(&ana), Some(bad.clone())).await.0,
            StatusCode::BAD_REQUEST,
            "{bad}"
        );
    }
    // Only a guardian of the session's child reports it. Another family's
    // session is not one this family can see; nobody signed in is nobody; and
    // the operator's token, which reads every family, reports for none.
    let luis = app.sign_in("luis@example.org", "Luis").await;
    assert_eq!(app.call(Method::POST, &path, Some(&luis), Some(fine.clone())).await.0, StatusCode::NOT_FOUND);
    assert_eq!(app.call(Method::POST, &path, None, Some(fine.clone())).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(app.admin(Method::POST, &path, Some(fine.clone())).await.0, StatusCode::FORBIDDEN);
    let unknown = format!("/v1/sessions/{}/reports", uuid::Uuid::new_v4());
    assert_eq!(
        app.call(Method::POST, &unknown, Some(&ana), Some(fine.clone())).await.0,
        StatusCode::NOT_FOUND
    );
    // A session with no child, as the team's own tests of the tutor are, is no family's.
    let operators: String = sqlx::query_scalar(
        "insert into sessions (id, audience, room, language, status, agent_token_hash, created_at)
         values (gen_random_uuid(), 'operator', gen_random_uuid()::text, 'es', 'ended',
                 gen_random_uuid()::text, now())
         returning id::text",
    )
    .fetch_one(&app.state.pool)
    .await
    .unwrap();
    let nobodys = format!("/v1/sessions/{operators}/reports");
    assert_eq!(
        app.call(Method::POST, &nobodys, Some(&ana), Some(fine.clone())).await.0,
        StatusCode::NOT_FOUND
    );
    assert!(ai_report::Entity::find().all(&app.state.db).await.unwrap().is_empty());
    assert_eq!(app.count("select count(*) from jobs where kind = 'ai_reported'").await, 0);

    // A session keeps so many reports; one more is a page gone wrong.
    for _ in 0..MOST_PER_SESSION {
        assert_eq!(
            app.call(Method::POST, &path, Some(&ana), Some(fine.clone())).await.0,
            StatusCode::CREATED
        );
    }
    assert_eq!(app.call(Method::POST, &path, Some(&ana), Some(fine)).await.0, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(app.count("select count(*) from ai_reports").await, MOST_PER_SESSION as i64);
    // Each session has its own count: another of the family's still takes one.
    let other = app.past_session(&child, "2 hours", 10).await;
    let (status, _) = report(
        &app,
        &format!("/v1/sessions/{other}/reports"),
        &ana,
        json!({ "about": "answer", "reason": "offensive" }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
}

#[sqlx::test(migrations = false)]
async fn a_report_keeps_no_words_whatever_the_page_sent(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let session = app.past_session(&child, "1 hour", 10).await;
    summarized(&app, &session, &child).await;
    let path = format!("/v1/sessions/{session}/reports");

    // Words a page added to a report, under any name, are not read.
    let said = "Una frase inventada que nadie guarda";
    for about in ["answer", "summary"] {
        let body =
            json!({ "about": about, "reason": "offensive", "text": said, "comment": said, "words": [said] });
        assert_eq!(report(&app, &path, &ana, body).await.0, StatusCode::CREATED, "{about}");
    }
    run_jobs(&app).await;

    // The table has a place for which session, what, why and when, and for nothing else.
    let columns: Vec<String> = sqlx::query_scalar(
        "select column_name::text from information_schema.columns
         where table_name = 'ai_reports' order by column_name",
    )
    .fetch_all(&app.state.pool)
    .await
    .unwrap();
    assert_eq!(columns, ["about", "created_at", "id", "reason", "said_at", "session_id"]);
    // Its two texts are words of the platform's own lists.
    assert_eq!(
        app.count(
            "select count(*) from ai_reports where about in ('answer', 'summary') and reason = 'offensive'"
        )
        .await,
        2
    );
    // The job that mails the team carries the report's id alone.
    let payloads: Vec<Value> = sqlx::query_scalar("select payload from jobs where kind = 'ai_reported'")
        .fetch_all(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(payloads.len(), 2);
    for payload in &payloads {
        let keys: Vec<&str> = payload.as_object().expect("an object").keys().map(String::as_str).collect();
        assert_eq!(keys, ["report_id"], "{payload}");
    }
    // Neither what the page added nor the summary's own words reach a mail.
    let mails = reports_mailed(&app);
    assert_eq!(mails.len(), 1);
    assert!(
        mails.iter().all(|(_, mail)| !mail.contains("inventada") && !mail.contains("Practicó")),
        "{mails:?}"
    );
}

#[sqlx::test(migrations = false)]
async fn a_report_whose_mail_could_not_be_sent_is_mailed_later_and_only_once(pool: PgPool) {
    struct Down(AtomicUsize);

    #[async_trait]
    impl Mailer for Down {
        async fn send(&self, _: &str, _: &str, _: &str) -> Result<(), MailError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Err(MailError("connection refused".into()))
        }
    }

    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    let child = app.child().await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let session = app.past_session(&child, "1 hour", 10).await;
    let path = format!("/v1/sessions/{session}/reports");
    let wrong = json!({ "about": "answer", "reason": "wrong", "shown_seconds_ago": 12 });

    // The mail server is down: the report is kept all the same, and its job waits.
    let working = app.state.mailer.clone();
    let down = Arc::new(Down(AtomicUsize::new(0)));
    app.state.mailer = Some(down.clone());
    assert_eq!(report(&app, &path, &ana, wrong.clone()).await.0, StatusCode::CREATED);
    run_jobs(&app).await;
    assert_eq!(down.0.load(Ordering::SeqCst), 1);
    assert_eq!(app.count("select count(*) from ai_reports").await, 1);
    assert_eq!(app.count("select count(*) from team_alerts where mailed_at is null").await, 1);
    assert_eq!(
        app.count("select count(*) from jobs where kind = 'ai_reported' and done_at is null").await,
        1
    );

    // It is back: the same job, due again, mails the team, and the alert says so.
    app.state.mailer = working;
    sqlx::query("update jobs set run_at = now() where kind = 'ai_reported'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    run_jobs(&app).await;
    assert_eq!(reports_mailed(&app).len(), 1);
    assert_eq!(app.count("select count(*) from team_alerts where mailed_at is not null").await, 1);
    assert_eq!(
        app.count("select count(*) from jobs where kind = 'ai_reported' and done_at is null").await,
        0
    );

    // Told once: the same reason again in that session mails nobody.
    assert_eq!(report(&app, &path, &ana, wrong).await.0, StatusCode::CREATED);
    run_jobs(&app).await;
    assert_eq!(reports_mailed(&app).len(), 1);
}
