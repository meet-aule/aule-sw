//! Regression tests for fix pull requests, run with the harness in `api.rs`.

use super::*;

/// Holds an operator's session for `objective` until its plan is written:
/// returns the plan as stored and the instructions the tutor got, then ends it
/// so the child can start another.
async fn planned_session(app: &App, child: &str, objective: Value) -> (Value, String) {
    let body = json!({ "child_id": child, "audience": "operator", "objective": objective });
    let (status, session) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let id = session["session_id"].as_str().unwrap().to_string();
    let brief = || {
        sqlx::query_scalar::<_, Value>("select brief from session_briefs where session_id = $1::uuid")
            .bind(id.clone())
            .fetch_optional(&app.state.pool)
    };
    eventually("the session has its plan", || async { brief().await.unwrap().is_some() }).await;
    let plan = brief().await.unwrap().unwrap();
    let token = agent_token(app, &session);
    let (status, start) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK, "{start}");
    let instructions = start["instructions"].as_str().unwrap().to_string();
    let ended = app.call(Method::POST, "/v1/agent/session/end", Some(&token), Some(json!({}))).await;
    assert_eq!(ended.0, StatusCode::NO_CONTENT);
    (plan, instructions)
}

// Regression: #237, a session for a subject the catalog lacks is planned for its objective
#[sqlx::test(migrations = false)]
async fn a_subject_the_catalog_lacks_is_planned_without_the_learner_models_skills(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    let skills = json!({ "skills": [
        { "id": "fractions.add", "subject": "math", "name": "Suma de fracciones", "grade": "P4" }
    ] });
    assert_eq!(app.admin(Method::PUT, "/v1/skills", Some(skills)).await.0, StatusCode::OK);

    // In mathematics the learner model offers its ready skill, and the plan
    // that picks it keeps where it came from.
    let maths = json!({ "kind": "homework", "subject": "matematica", "topic": "leyes", "due": null });
    let (plan, _) = planned_session(&app, &child, maths).await;
    assert!(plan["recommendations"].get("fractions.add").is_some(), "{plan}");

    // Personal Social has no skill in the catalog: «leyes» is planned for on
    // its own, and no skill of mathematics is offered for it.
    let laws = json!({ "kind": "homework", "subject": "personal_social", "topic": "leyes", "due": null });
    let (plan, _) = planned_session(&app, &child, laws).await;
    assert!(plan.get("recommendations").is_none(), "{plan}");
}

// Regression: #399, the plan's topics are offered when the student asked for help choosing
#[sqlx::test(migrations = false)]
async fn with_no_topic_chosen_the_tutor_is_told_to_offer_the_plans_topics(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    let offer = "No topic was chosen for today";

    // «Aprender algo nuevo» with a subject and no topic.
    let open = json!({ "kind": "explore", "subject": "matematica" });
    let (_, instructions) = planned_session(&app, &child, open).await;
    assert!(instructions.contains("Plan for this session"), "{instructions}");
    assert!(instructions.contains(offer), "{instructions}");

    // A topic the family wrote is started, not offered.
    let (_, instructions) = planned_session(&app, &child, fractions("homework")).await;
    assert!(instructions.contains("Plan for this session"), "{instructions}");
    assert!(!instructions.contains(offer), "{instructions}");
}

// Regression: #512, with homework and no topic the plan's skills were offered as the student's homework
#[sqlx::test(migrations = false)]
async fn with_schoolwork_and_no_topic_the_tutor_asks_what_the_student_brought(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    let (ask, offer) = ("ask what they brought", "No topic was chosen for today");

    // Homework or an exam, its topic left empty: what they brought comes first.
    for kind in ["homework", "exam_prep", "exam_review"] {
        let unnamed = json!({ "kind": kind, "subject": "matematica", "topic": "", "due": null });
        let (_, instructions) = planned_session(&app, &child, unnamed).await;
        assert!(instructions.contains("Plan for this session"), "{kind}: {instructions}");
        assert!(instructions.contains(ask) && !instructions.contains(offer), "{kind}: {instructions}");
    }

    // Something to explore with no topic is still offered, and a topic is started.
    let open = json!({ "kind": "explore", "subject": "matematica" });
    let (_, instructions) = planned_session(&app, &child, open).await;
    assert!(instructions.contains(offer) && !instructions.contains(ask), "{instructions}");
    let (_, instructions) = planned_session(&app, &child, fractions("homework")).await;
    assert!(!instructions.contains(ask) && !instructions.contains(offer), "{instructions}");
}

// Regression: #392, the device receipt says pre-order with no delivery date, not delivery within 30 days
#[sqlx::test(migrations = false)]
async fn a_device_receipt_says_pre_order_and_promises_no_delivery_date(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    for (payment, language) in [("9001", "es"), ("9002", "en")] {
        let order: uuid::Uuid = sqlx::query_scalar(
            r#"insert into billing_checkouts (id, kind, amount_cents, quantity, included_months, currency,
                                              language, buyer, status, created_at, updated_at)
               values (gen_random_uuid(), 'device', 10000, 1, 3, 'PEN', $1,
                       '{"email": "buyer@example.org"}', 'paid', now(), now())
               returning id"#,
        )
        .bind(language)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
        sqlx::query(
            "insert into billing_payments (id, checkout_id, status, amount_cents, currency,
                                           approved_at, updated_at)
             values ($1, $2, 'approved', 10000, 'PEN', now(), now())",
        )
        .bind(payment)
        .bind(order)
        .execute(&app.state.pool)
        .await
        .unwrap();
        aule_platform::billing::send_receipt(&app.state, payment).await.unwrap();
    }

    let sent = app.mail.sent.lock().unwrap().clone();
    let receipts: Vec<String> =
        sent.into_iter().filter(|(to, ..)| to == "buyer@example.org").map(|(_, _, body)| body).collect();
    assert_eq!(receipts.len(), 2, "{receipts:?}");
    let (es, en) = (&receipts[0], &receipts[1]);
    assert!(es.contains("preventa") && es.contains("todavía no hay fecha de entrega"), "{es}");
    assert!(!es.contains("30 días"), "{es}");
    assert!(en.contains("pre-order") && en.contains("no delivery date yet"), "{en}");
    assert!(!en.contains("30 days"), "{en}");
}
