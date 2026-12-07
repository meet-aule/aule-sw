//! Session zero (AUL-11, AUL-14): a child's first session is led, to learn
//! what they like and how school goes before their level, and what it learns
//! is what later sessions set their examples in. Run with the harness in `api.rs`.

use super::*;

const LED: &str = "This is the student's first session, session zero.";
const PLANNED_AS_FIRST: &str = "This is the student's first session:";
const OFFERED: &str = "No topic was chosen for today";

/// A child's session asked for nothing in particular, as the page asks for a
/// first one; returns its id and the agent's token once its plan is written.
async fn plain_session(app: &App, child: &str) -> (String, String) {
    let body = json!({ "child_id": child, "audience": "child" });
    let (status, session) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let id = session["session_id"].as_str().unwrap().to_string();
    let planned = || {
        sqlx::query_scalar::<_, i64>("select count(*) from session_briefs where session_id = $1::uuid")
            .bind(id.clone())
            .fetch_one(&app.state.pool)
    };
    eventually("the session has its plan", || async { planned().await.unwrap() == 1 }).await;
    (id, agent_token(app, &session))
}

/// What the supervisor read for the latest plan it was asked for, and its instructions.
fn last_plan(app: &App) -> (String, Value) {
    let (system, user) = app.llm.planned.lock().unwrap().last().cloned().expect("a plan was asked for");
    (system, serde_json::from_str(&user).unwrap())
}

/// Ends a session and runs what follows it: the review, and the plan ahead.
async fn finish(app: &App, token: &str) {
    let said = json!({ "turns": [
        { "seq": 0, "role": "tutor", "content": "¿Qué es lo que más te gusta hacer?" },
        { "seq": 1, "role": "child", "content": "Jugar fútbol. En el cole estamos con fracciones." }
    ]});
    app.call(Method::POST, "/v1/agent/session/turns", Some(token), Some(said)).await;
    eventually("guidance settled", || async { app.state.watching.lock().unwrap().is_empty() }).await;
    let ended = app.call(Method::POST, "/v1/agent/session/end", Some(token), Some(json!({}))).await;
    assert_eq!(ended.0, StatusCode::NO_CONTENT);
    while jobs::work_once(&app.state).await.unwrap() {}
}

#[sqlx::test(migrations = false)]
async fn a_first_session_is_led_and_later_plans_build_on_what_it_learned(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    app.consent(&child, "memory", true).await;

    // The first session: planned as a check of level, and led by the tutor,
    // with no topics offered to choose from.
    let (_, token) = plain_session(&app, &child).await;
    let (system, _) = last_plan(&app);
    assert!(system.contains(PLANNED_AS_FIRST), "{system}");
    let (status, start) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK, "{start}");
    assert_eq!(start["session_zero"], true);
    assert_eq!(start["session_number"], 0);
    let instructions = start["instructions"].as_str().unwrap();
    assert!(instructions.contains(LED), "{instructions}");
    assert!(instructions.contains("what they are learning in class"), "{instructions}");
    assert!(instructions.contains("Plan for this session"), "{instructions}");
    assert!(!instructions.contains(OFFERED), "{instructions}");
    // A plan finished after the tutor started is not offered as choices either.
    sqlx::query("update session_briefs set sent_at_start = false").execute(&app.state.pool).await.unwrap();
    let (_, late) =
        app.call(Method::POST, "/v1/agent/session/turns", Some(&token), Some(json!({ "turns": [] }))).await;
    let late = late["plan"].as_str().unwrap();
    assert!(late.contains("Plan for this session") && !late.contains(OFFERED), "{late}");

    // The review keeps what the child said they like, as a memory.
    finish(&app, &token).await;
    let liked = "select count(*) from memories where kind = 'preference'";
    assert_eq!(app.count(liked).await, 1);

    // Newer memories would push it out of the latest ones a plan reads.
    sqlx::query(
        "insert into memories (id, child_id, kind, content, created_at)
         select gen_random_uuid(), $1::uuid, 'struggle', 'Struggle number ' || n, now() + make_interval(secs => n)
         from generate_series(1, 10) n",
    )
    .bind(&child)
    .execute(&app.state.pool)
    .await
    .unwrap();

    // A later session is no session zero, and its plan still reads what the
    // child likes, to set its examples in it.
    let (_, token) = plain_session(&app, &child).await;
    let (system, read) = last_plan(&app);
    assert!(!system.contains(PLANNED_AS_FIRST), "{system}");
    assert!(system.contains("never in a generic setting"), "{system}");
    let memories = read["memories"].as_array().unwrap();
    assert!(
        memories
            .iter()
            .any(|memory| memory["kind"] == "preference" && memory["content"] == "Likes football examples."),
        "{read}"
    );
    let (_, start) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!(start["session_zero"], false);
    assert_eq!(start["session_number"], 1);
    let instructions = start["instructions"].as_str().unwrap();
    assert!(!instructions.contains(LED), "{instructions}");
    // Its plan, as the tutor gets it, carries what is remembered about the student.
    assert!(instructions.contains("About this student: Likes football."), "{instructions}");
}

#[sqlx::test(migrations = false)]
async fn without_consent_to_remember_session_zero_keeps_nothing_for_later(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    app.consent(&child, "memory", false).await;

    let (_, token) = plain_session(&app, &child).await;
    let (_, start) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!(start["session_zero"], true, "the session is led all the same");
    finish(&app, &token).await;
    assert_eq!(app.count("select count(*) from memories").await, 0, "nothing the child said is kept");

    let _ = plain_session(&app, &child).await;
    let (_, read) = last_plan(&app);
    assert_eq!(read["memories"], json!([]), "{read}");
}

#[sqlx::test(migrations = false)]
async fn a_first_session_asked_for_something_or_an_operators_is_no_session_zero(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;

    // The child's first session, for homework the family named: it is that.
    let objective = json!({ "kind": "homework", "subject": "ciencia", "topic": "las plantas", "due": null });
    let body = json!({ "child_id": child, "audience": "child", "objective": objective });
    let (status, session) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let token = agent_token(&app, &session);
    let (_, start) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!((&start["session_zero"], &start["session_number"]), (&json!(false), &json!(0)));
    assert!(!start["instructions"].as_str().unwrap().contains(LED));
    app.call(Method::POST, "/v1/agent/session/end", Some(&token), Some(json!({}))).await;

    // An operator trying the tutor with the child's profile is not led either.
    sqlx::query("update sessions set started_at = null").execute(&app.state.pool).await.unwrap();
    let (_, token) = app.session(&child).await;
    let (_, start) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!((&start["session_zero"], &start["session_number"]), (&json!(false), &json!(0)));
    assert!(!start["instructions"].as_str().unwrap().contains(LED));
}
