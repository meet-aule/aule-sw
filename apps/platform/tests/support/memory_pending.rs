//! Synthetic regression cases for erasure during a lesson or review (#4, #308, #660).
use super::*;
use aule_platform::memory;
use tokio::sync::Notify;

const DETAIL: &str = "Plays the marimba.";

#[derive(Copy, Clone, PartialEq, Eq)]
enum Timing {
    Starting,
    Advising,
    WaitingForPickup,
    Review,
}

struct Paused {
    inner: Arc<ScriptedLlm>,
    where_to_pause: Timing,
    received: Notify,
    release: Notify,
}

#[async_trait]
impl Llm for Paused {
    async fn answer(&self, req: LlmRequest<'_>) -> Result<Value, LlmError> {
        let asked: Value = serde_json::from_str(req.user).unwrap();
        match (self.where_to_pause, req.answer) {
            (Timing::Review, "session_brief") if asked["memories"].to_string().contains(DETAIL) => {
                let mut plan = self.inner.answer(req).await?;
                plan["remember"] = json!([DETAIL]);
                return Ok(plan);
            }
            (Timing::Review, "session_review") if asked["plan"].to_string().contains(DETAIL) => {}
            (Timing::Starting, "session_brief")
            | (Timing::Advising | Timing::WaitingForPickup, "guidance") => {
                assert!(asked["memories"].to_string().contains(DETAIL));
            }
            _ => return self.inner.answer(req).await,
        }
        self.received.notify_one();
        self.release.notified().await;
        let mut response = self.inner.answer(req).await?;
        match self.where_to_pause {
            Timing::Starting => response["remember"] = json!([DETAIL]),
            Timing::Review => {
                response["next_step"] = json!(DETAIL);
                response["memories"] = json!([{"kind":"preference","content":DETAIL}]);
            }
            _ => response["text"] = json!(DETAIL),
        }
        Ok(response)
    }
}

async fn check_pending(pool: PgPool, timing: Timing) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    let model = Arc::new(Paused {
        inner: app.llm.clone(),
        where_to_pause: timing,
        received: Notify::new(),
        release: Notify::new(),
    });
    app.state.llm = Some(model.clone());
    app.router = http::router(app.state.clone());
    let (guardian, child) = family_ready(&app, "synthetic@example.org").await;
    app.consent(&child, "memory", true).await;
    let id = child.parse().unwrap();
    let preference = NewMemory { kind: "preference".into(), content: DETAIL.into() };
    assert_eq!(
        memory::remember(&app.state.db, app.state.embedder.as_deref(), id, None, &[preference])
            .await
            .unwrap(),
        1
    );
    let body = json!({"child_id":child,"audience":"child","engine":false});
    let (s, session) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(s, StatusCode::CREATED);
    let token = agent_token(&app, &session);
    let agent = Some(token.as_str());
    if timing != Timing::Starting {
        let (s, start) = app.call(Method::GET, "/v1/agent/session", agent, None).await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(start.to_string().contains(DETAIL), timing == Timing::Review);
        let body = json!({"turns":[{"seq":0,"role":"child","content":"I have a question."}]});
        let (s, first) = app.call(Method::POST, "/v1/agent/session/turns", agent, Some(body)).await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(first["guidance"], json!([]));
    }
    let work = if timing == Timing::Review {
        eventually("the supervisor finished", || async { app.state.watching.lock().unwrap().is_empty() })
            .await;
        let (status, _) = app.call(Method::POST, "/v1/agent/session/end", agent, Some(json!({}))).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        let state = app.state.clone();
        Some(tokio::spawn(async move { jobs::work_once(&state).await.unwrap() }))
    } else {
        None
    };
    tokio::time::timeout(std::time::Duration::from_secs(10), model.received.notified()).await.unwrap();
    if let Some(work) = work {
        // Keep consent. The old result must not resurrect a single deletion.
        let record = memory::latest(&app.state.db, id, 1).await.unwrap().remove(0);
        let path = format!("/v1/children/{child}/memories/{}", record.id);
        let (s, _) = app.call(Method::DELETE, &path, Some(&guardian), None).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
        model.release.notify_one();
        assert!(work.await.unwrap());
        assert_eq!(app.count("select count(*) from session_reviews").await, 0);
        assert_eq!(app.count("select count(*) from memories").await, 0);
        let retry = sqlx::query(
            "update jobs set run_at=now() where kind='review_session' and attempts=1 and done_at is null",
        )
        .execute(&app.state.pool)
        .await
        .unwrap();
        assert_eq!(retry.rows_affected(), 1);
        tokio::time::timeout(std::time::Duration::from_secs(10), jobs::work_once(&app.state))
            .await
            .unwrap()
            .unwrap();
        let reviews = app.llm.reviewed.lock().unwrap().clone();
        assert_eq!(reviews.len(), 2);
        assert!(reviews[0].contains(DETAIL));
        assert!(!reviews[1].contains(DETAIL));
        assert_eq!(app.count("select count(*) from session_reviews where next_step is not null").await, 1);
        let kept = memory::latest(&app.state.db, id, 10).await.unwrap();
        assert!(!kept.is_empty() && kept.iter().all(|m| m.content != DETAIL));
        return;
    }
    if timing == Timing::WaitingForPickup {
        model.release.notify_one();
        eventually("response ready but not yet picked up", || async {
            app.count("select count(*) from session_guidance").await == 1
        })
        .await;
    }
    let path = format!("/v1/children/{child}/consents");
    let no = json!({"purpose":"memory","granted":false,"policy_version":POLICY,"source":"test"});
    let (s, _) = app.call(Method::POST, &path, Some(&guardian), Some(no)).await;
    assert_eq!(s, StatusCode::CREATED);
    assert!(memory::latest(&app.state.db, id, 1).await.unwrap().is_empty());
    if timing != Timing::WaitingForPickup {
        model.release.notify_one();
    }
    if timing == Timing::Starting {
        let (s, start) = app.call(Method::GET, "/v1/agent/session", agent, None).await;
        assert_eq!(s, StatusCode::OK);
        assert!(!start.to_string().contains(DETAIL), "a late plan returned a revoked fact");
    } else {
        eventually("the supervisor finished", || async { app.state.watching.lock().unwrap().is_empty() })
            .await;
        let (s, received) =
            app.call(Method::POST, "/v1/agent/session/turns", agent, Some(json!({"turns":[]}))).await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(received["memory_revision"], 1);
        assert!(received["plan"].is_string() && !received["plan"].to_string().contains(DETAIL));
        assert!(
            !received["guidance"].to_string().contains(DETAIL),
            "a pending suggestion returned a revoked fact"
        );
    }
}

#[sqlx::test(migrations = false)]
async fn do_not_deliver_a_plan_that_was_in_flight_when_consent_was_revoked(pool: PgPool) {
    check_pending(pool, Timing::Starting).await;
}
#[sqlx::test(migrations = false)]
async fn do_not_deliver_advice_still_being_written_when_consent_was_revoked(pool: PgPool) {
    check_pending(pool, Timing::Advising).await;
}
#[sqlx::test(migrations = false)]
async fn do_not_deliver_advice_awaiting_pickup_when_consent_was_revoked(pool: PgPool) {
    check_pending(pool, Timing::WaitingForPickup).await;
}

#[sqlx::test(migrations = false)]
async fn a_review_in_flight_retries_from_the_remaining_evidence(pool: PgPool) {
    check_pending(pool, Timing::Review).await;
}
