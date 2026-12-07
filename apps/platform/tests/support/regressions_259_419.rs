//! Regression tests for fix pull requests, run with the harness in `api.rs`.

use super::*;

// Regression: #285, an exercise's answer that is something else lets the student change topic.
// Regression: #403, a skill found already known asks before it moves to the next topic, and waits.
// Regression: #419, each next question of the diagnosis is posed with pose_exercise first.
#[sqlx::test(migrations = false)]
async fn the_diagnosis_poses_each_question_and_asks_before_the_next_topic(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    app.admin(
        Method::PUT,
        "/v1/skills",
        Some(json!({ "skills": [{ "id": "multiplication.two-digit", "subject": "math", "name": "Multiplying" }] })),
    )
    .await;
    let (_session, token) = app.session(&child).await;
    let agent = Some(token.as_str());
    let pose = |expression: &'static str| {
        app.call(
            Method::POST,
            "/v1/agent/session/exercises",
            agent,
            Some(
                json!({ "expression": expression, "skill_id": "multiplication.two-digit", "brought": false }),
            ),
        )
    };
    let answer = |said: &'static str| {
        app.call(Method::POST, "/v1/agent/session/answers", agent, Some(json!({ "said": said })))
    };

    let (status, first) = pose("3 x 4").await;
    assert_eq!(status, StatusCode::CREATED, "{first}");
    assert_eq!(first["probe"].as_bool(), Some(true), "{first}");
    // Another calculation is no answer, and a new topic asked for is followed.
    let (_, aside) = answer("siete por ocho es 54").await;
    assert_eq!(aside["next"].as_str(), Some("ask_again"), "{aside}");
    let said = aside["say"].as_str().unwrap();
    assert!(said.contains("If they ask to study a different topic, follow it"), "{aside}");
    // Right: the next, harder question is registered before it is asked.
    let (_, probed) = answer("12").await;
    assert_eq!(probed["next"].as_str(), Some("probe"), "{probed}");
    let said = probed["say"].as_str().unwrap();
    assert!(said.contains("call pose_exercise before asking it"), "{probed}");
    // Right again: they know it, and the tutor asks before moving on, then waits.
    pose("5 x 6").await;
    let (_, known) = answer("30").await;
    assert_eq!((known["stage"].as_str(), known["next"].as_str()), (Some("done"), Some("move_on")), "{known}");
    let say = known["say"].as_str().unwrap();
    assert!(say.contains("ask if they want") && say.ends_with("and wait."), "{known}");
    assert!(!say.contains("move to the next skill"), "{known}");
}
