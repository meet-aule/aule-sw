//! A family reports what Aule's AI said (`reports`): an answer of the tutor's
//! or a session's summary, as offensive or wrong. The report is kept with no
//! words, and the team is mailed once for a session and reason (`alerts`).

use super::*;
use aule_platform::entity::{ai_report, team_alert};
use aule_platform::reports::MOST_PER_SESSION;
use sea_orm::EntityTrait;

/// The mails the team got about reports.
fn reports_mailed(app: &App) -> Vec<String> {
    app.mail
        .sent
        .lock()
        .unwrap()
        .iter()
        .filter(|(to, subject, _)| to == "team@example.org" && subject.starts_with("Aule [AI REPORT]"))
        .map(|(_, _, body)| body.clone())
        .collect()
}

async fn run_jobs(app: &App) {
    while jobs::work_once(&app.state).await.unwrap() {}
}

async fn report(app: &App, path: &str, token: &str, body: Value) -> (StatusCode, Value) {
    app.call(Method::POST, path, Some(token), Some(body)).await
}

#[sqlx::test(migrations = false)]
async fn a_family_reports_an_answer_or_a_summary_and_the_team_is_mailed_once_for_a_session_and_reason(
    pool: PgPool,
) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let session = app.past_session(&child, "1 hour", 10).await;
    let path = format!("/v1/sessions/{session}/reports");

    let (status, body) = report(
        &app,
        &path,
        &ana,
        json!({ "about": "answer", "reason": "offensive", "shown_seconds_ago": 30 }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert!(body["id"].as_str().is_some_and(|id| id.parse::<uuid::Uuid>().is_ok()), "{body}");
    // The same reason again is kept, and mails nobody again.
    assert_eq!(
        report(&app, &path, &ana, json!({ "about": "answer", "reason": "offensive" })).await.0,
        StatusCode::CREATED
    );
    // A summary is there to report once the review has written it.
    let summary = json!({ "about": "summary", "reason": "wrong" });
    assert_eq!(report(&app, &path, &ana, summary.clone()).await.0, StatusCode::NOT_FOUND);
    sqlx::query(
        "insert into session_reviews (session_id, child_id, guardian_summary)
         values ($1::uuid, $2::uuid, 'Practicó sumas con una pista.')",
    )
    .bind(&session)
    .bind(&child)
    .execute(&app.state.pool)
    .await
    .unwrap();
    assert_eq!(report(&app, &path, &ana, summary).await.0, StatusCode::CREATED);

    run_jobs(&app).await;
    let mails = reports_mailed(&app);
    assert_eq!(mails.len(), 2, "one for each reason: {mails:?}");
    let offensive = mails.iter().find(|mail| mail.contains("Reason: offensive")).expect("the offensive one");
    assert!(offensive.contains(&format!("Session: {session}")), "{offensive}");
    assert!(offensive.contains("What: an answer the tutor gave in the session, shown about"), "{offensive}");
    assert!(offensive.contains("Reports of this reason in this session: 2"), "{offensive}");
    assert!(offensive.contains("Family: Quispe"), "{offensive}");
    let wrong = mails.iter().find(|mail| mail.contains("Reason: wrong")).expect("the wrong one");
    assert!(wrong.contains("What: the summary the session's review wrote for the family"), "{wrong}");
    // A mail holds no words, the summary's included.
    assert!(mails.iter().all(|mail| !mail.contains("Practicó") && !mail.contains("Mateo")), "{mails:?}");

    let mut kept = ai_report::Entity::find().all(&app.state.db).await.unwrap();
    kept.sort_by_key(|row| row.created_at);
    assert_eq!(kept.len(), 3);
    assert!(kept.iter().all(|row| row.session_id.to_string() == session));
    assert!(kept[0].said_at.is_some() && kept[1].said_at.is_some() && kept[2].said_at.is_none());
    let mut told: Vec<(String, bool)> = team_alert::Entity::find()
        .all(&app.state.db)
        .await
        .unwrap()
        .into_iter()
        .map(|alert| (alert.topic, alert.mailed_at.is_some()))
        .collect();
    told.sort();
    assert_eq!(told, [("report_offensive".to_string(), true), ("report_wrong".to_string(), true)]);

    // Nothing more goes out for the reports already told.
    run_jobs(&app).await;
    assert_eq!(reports_mailed(&app).len(), 2);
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
        json!({ "about": "answer", "reason": "wrong", "shown_seconds_ago": -5 }),
        json!({ "about": "answer", "reason": "wrong", "shown_seconds_ago": 86_401 }),
    ] {
        assert_eq!(
            app.call(Method::POST, &path, Some(&ana), Some(bad.clone())).await.0,
            StatusCode::BAD_REQUEST,
            "{bad}"
        );
    }
    // Another family's session is not one this family can see; the operator reports nothing.
    let luis = app.sign_in("luis@example.org", "Luis").await;
    assert_eq!(app.call(Method::POST, &path, Some(&luis), Some(fine.clone())).await.0, StatusCode::NOT_FOUND);
    assert_eq!(app.admin(Method::POST, &path, Some(fine.clone())).await.0, StatusCode::FORBIDDEN);
    let unknown = format!("/v1/sessions/{}/reports", uuid::Uuid::new_v4());
    assert_eq!(
        app.call(Method::POST, &unknown, Some(&ana), Some(fine.clone())).await.0,
        StatusCode::NOT_FOUND
    );
    assert!(ai_report::Entity::find().all(&app.state.db).await.unwrap().is_empty());

    // A session keeps so many reports; one more is a page gone wrong.
    for _ in 0..MOST_PER_SESSION {
        assert_eq!(
            app.call(Method::POST, &path, Some(&ana), Some(fine.clone())).await.0,
            StatusCode::CREATED
        );
    }
    assert_eq!(app.call(Method::POST, &path, Some(&ana), Some(fine)).await.0, StatusCode::TOO_MANY_REQUESTS);
}
