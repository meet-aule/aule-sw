//! Regression tests for fix pull requests, run with the harness in `api.rs`.

use super::*;

// Regression: #107, the engine does not ask the student for a date the family left empty
#[sqlx::test(migrations = false)]
async fn an_engine_session_without_a_due_date_does_not_ask_the_student_for_one(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    let objective =
        json!({ "kind": "homework", "subject": "matematica", "topic": "Fracciones", "due": null });
    let (session, token) = engine_session(&app, &child, objective).await;
    assert_eq!(session["engine"], true, "{session}");

    let (status, start) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK, "{start}");
    let opening = said_in(&start["script"]);
    // The family left the date empty: that is its answer, so the plan is offered at once.
    assert!(!opening.contains("¿Para qué día"), "{opening}");
    assert!(opening.contains("Tarea de Fracciones") && opening.contains("¿Empezamos?"), "{opening}");
}
