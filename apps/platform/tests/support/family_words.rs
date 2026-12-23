//! What the family told Aule: who reads it, and what a session is told.

use super::*;

#[sqlx::test(migrations = false)]
async fn only_the_family_reads_what_it_told_and_the_tutor_is_told_it(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    let path = format!("/v1/children/{child}");
    let words = format!("{path}/family_words");
    let ana = app.sign_in("ana@example.org", "Ana").await;

    let (status, none) = app.call(Method::GET, &words, Some(&ana), None).await;
    assert_eq!((status, none), (StatusCode::OK, json!({ "about": null, "hopes": null, "care": null })));
    let (_, before) = app.admin(Method::GET, &path, None).await;
    assert_eq!(before["family_told"], false);

    let told = json!({ "about": " Es  curiosa ", "hopes": "", "care": "SECRETO-CUIDADO" });
    let (status, kept) = app.call(Method::PUT, &words, Some(&ana), Some(told)).await;
    assert_eq!(status, StatusCode::OK, "{kept}");
    assert_eq!(kept, json!({ "about": "Es curiosa", "hopes": null, "care": "SECRETO-CUIDADO" }));
    let (_, again) = app.call(Method::GET, &words, Some(&ana), None).await;
    assert_eq!(again, kept);

    // The team's own access does not reach it, and the profile only says that there is something.
    for method in [Method::GET, Method::PUT] {
        let body = (method == Method::PUT).then(|| json!({}));
        let (status, refused) = app.admin(method, &words, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{refused}");
    }
    let (_, profile) = app.admin(Method::GET, &path, None).await;
    assert_eq!(profile["family_told"], true);
    assert!(!profile.to_string().contains("SECRETO"), "{profile}");

    // The room's agent is told it; the person who opened the session is not.
    app.consent(&child, "voice", true).await;
    let body = json!({ "audience": "child", "child_id": child });
    let (status, session) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    assert!(!session.to_string().contains("SECRETO"), "{session}");
    let dispatch = app.dispatched(&session);
    assert_eq!(dispatch["family_care"], "SECRETO-CUIDADO");
    assert!(dispatch.get("family_hopes").is_none(), "{dispatch}");

    // Too long is refused and changes nothing; an empty answer removes it.
    let long = json!({ "care": "x".repeat(2001) });
    let (status, _) = app.call(Method::PUT, &words, Some(&ana), Some(long)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (_, same) = app.call(Method::GET, &words, Some(&ana), None).await;
    assert_eq!(same, kept);
    let (status, gone) = app.call(Method::PUT, &words, Some(&ana), Some(json!({}))).await;
    assert_eq!((status, gone), (StatusCode::OK, json!({ "about": null, "hopes": null, "care": null })));
}
