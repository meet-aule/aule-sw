//! Synthetic regression cases for memory (#4), erasure (#308) and teaching (#482, #660).
use super::*;
use aule_platform::memory;

const FACT: &str = "Their pet is called Cirrus.";

fn pet() -> NewMemory {
    NewMemory { kind: "fact".into(), content: FACT.into() }
}

/// Include the synthetic observation in the session plan only when it actually
/// came from the planner's memory input. Nothing in the child's turns names it.
struct Planner {
    inner: Arc<ScriptedLlm>,
    guidance: Arc<Mutex<Vec<Value>>>,
}

#[async_trait]
impl Llm for Planner {
    async fn answer(&self, req: LlmRequest<'_>) -> Result<Value, LlmError> {
        let kind = req.answer.to_string();
        let input: Value = serde_json::from_str(req.user).unwrap();
        if kind == "guidance" {
            self.guidance.lock().unwrap().push(input.clone());
        }
        let mut out = self.inner.answer(req).await?;
        if kind == "session_brief" {
            let copied: Vec<_> = input["memories"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|row| row["content"] == FACT)
                .map(|row| row["content"].clone())
                .collect();
            out["remember"] = json!(copied);
        }
        Ok(out)
    }
}

async fn check_erasure(pool: PgPool, individual: bool, guided: bool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    let guidance = Arc::new(Mutex::new(Vec::new()));
    app.state.llm = Some(Arc::new(Planner { inner: app.llm.clone(), guidance: guidance.clone() }));
    app.router = http::router(app.state.clone());
    let (guardian, child) = family_ready(&app, "synthetic@example.org").await;
    app.consent(&child, "memory", true).await;
    let id = child.parse().unwrap();
    let db = &app.state.db;
    memory::remember(db, app.state.embedder.as_deref(), id, None, &[pet()]).await.unwrap();
    let record = memory::latest(db, id, 1).await.unwrap().remove(0);
    let other = NewMemory { kind: "preference".into(), content: "Likes maps.".into() };
    memory::remember(db, app.state.embedder.as_deref(), id, None, &[other]).await.unwrap();
    let mut body = json!({"child_id":child,"audience":"child","engine":guided});
    if guided {
        body["objective"] = fractions("homework");
    }
    let (s, session) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(s, StatusCode::CREATED);
    assert_eq!(session["engine"], guided);
    let token = agent_token(&app, &session);
    let agent = Some(token.as_str());
    let (s, initial) = app.call(Method::GET, "/v1/agent/session", agent, None).await;
    assert_eq!(s, StatusCode::OK);
    assert!(initial["instructions"].as_str().unwrap().contains(FACT));
    assert!(!initial["instructions_without_plan"].as_str().unwrap().contains(FACT));

    if individual {
        let path = format!("/v1/children/{child}/memories/{}", record.id);
        let (s, _) = app.call(Method::DELETE, &path, Some(&guardian), None).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
    } else {
        let path = format!("/v1/children/{child}/consents");
        let no = json!({"purpose":"memory","granted":false,"policy_version":POLICY,"source":"test"});
        let (s, _) = app.call(Method::POST, &path, Some(&guardian), Some(no)).await;
        assert_eq!(s, StatusCode::CREATED);
    }
    assert_eq!(memory::latest(db, id, 2).await.unwrap().len(), usize::from(individual));
    let mut copies = Vec::new();
    let (s, rejoin) = app.call(Method::GET, "/v1/agent/session", agent, None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(rejoin["memory_revision"], 1);
    if rejoin["instructions"].to_string().contains(FACT) {
        copies.push("rejoin");
    }
    if rejoin["brief"].to_string().contains(FACT) {
        copies.push("brief");
    }
    if !guided {
        let turns = json!({"turns":[{"seq":0,"role":"child","content":"Can we add?"}]});
        let (s, _) = app.call(Method::POST, "/v1/agent/session/turns", agent, Some(turns)).await;
        assert_eq!(s, StatusCode::OK);
        eventually("the supervisor received the turn", || async {
            !guidance.lock().unwrap().is_empty() && app.state.watching.lock().unwrap().is_empty()
        })
        .await;
        let watched = guidance.lock().unwrap()[0].clone();
        if individual {
            assert_eq!(watched["memories"].as_array().unwrap().len(), 1);
            assert_eq!(watched["memories"][0], "Likes maps.");
        } else {
            assert_eq!(watched["memories"], json!([]));
        }
        if watched["plan"].to_string().contains(FACT) {
            copies.push("supervisor");
        }
        let (s, _) = app.call(Method::POST, "/v1/agent/session/end", agent, Some(json!({}))).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
        assert!(jobs::work_once(&app.state).await.unwrap());
        let review: Value = serde_json::from_str(&app.llm.reviewed.lock().unwrap()[0]).unwrap();
        if review["plan"].to_string().contains(FACT) {
            copies.push("review");
        }
    }
    assert!(copies.is_empty(), "the deleted observation reached {copies:?}");
}

#[sqlx::test(migrations = false)]
async fn revoking_memory_removes_facts_from_the_current_plan(pool: PgPool) {
    check_erasure(pool, false, false).await;
}

#[sqlx::test(migrations = false)]
async fn forgetting_one_fact_removes_it_from_the_current_plan(pool: PgPool) {
    check_erasure(pool, true, false).await;
}

#[sqlx::test(migrations = false)]
async fn rejoining_guided_math_respects_revocation(pool: PgPool) {
    check_erasure(pool, false, true).await;
}

#[sqlx::test(migrations = false)]
async fn recall_does_not_go_blank_when_the_embedder_recovers(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "memory", true).await;
    let id = child.parse().unwrap();
    let db = &app.state.db;
    // The same fallback storage path as the worker after an embedding failure.
    assert_eq!(memory::remember(db, None, id, None, &[pet()]).await.unwrap(), 1);
    let question = "What is my pet called?";
    assert_eq!(memory::recall(db, None, id, question, 3).await.unwrap().len(), 1);
    let found = memory::recall(db, app.state.embedder.as_deref(), id, question, 3).await.unwrap();
    assert!(found.iter().any(|row| row.content == FACT), "model recovery hid the sole saved fact");
}

#[sqlx::test(migrations = false)]
async fn repeating_a_fact_after_recovery_can_restore_its_missing_vector(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "memory", true).await;
    let id = child.parse().unwrap();
    let db = &app.state.db;
    assert_eq!(memory::remember(db, None, id, None, &[pet()]).await.unwrap(), 1);
    let key = memory::latest(db, id, 1).await.unwrap()[0].id;
    assert_eq!(memory::remember(db, app.state.embedder.as_deref(), id, None, &[pet()]).await.unwrap(), 0);
    let after = memory::latest(db, id, 10).await.unwrap();
    assert_eq!(after.len(), 1);
    assert_eq!(after[0].id, key);
    assert_eq!(app.count("select count(*) from memories where embedding is not null").await, 1);
}

/// A next step from a completed review (#254) can quote a deleted observation.
#[sqlx::test(migrations = false)]
async fn an_old_suggestion_cannot_reintroduce_a_forgotten_detail(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let (_, child) = family_ready(&app, "synthetic@example.org").await;
    app.consent(&child, "memory", true).await;
    let id = child.parse().unwrap();
    let db = &app.state.db;
    memory::remember(db, None, id, None, &[pet()]).await.unwrap();
    let key = memory::latest(db, id, 1).await.unwrap()[0].id;
    hold_session(&app, &child, &Value::Null).await;
    sqlx::query("update session_reviews set next_step=$1").bind(FACT).execute(&app.state.pool).await.unwrap();
    assert!(memory::forget(db, id, key).await.unwrap());
    let (_, token) = app.session(&child).await;
    let (s, _) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(briefs_asked(&app), 3);
    let input: Value = serde_json::from_str(&app.llm.planned.lock().unwrap().last().unwrap().1).unwrap();
    assert!(input["suggested_after_last_session"].is_null());
    assert!(!input.to_string().contains(FACT));
    assert_eq!(app.count("select count(*) from session_reviews where next_step is not null").await, 1);
}
