//! Synthetic cases for the memory store from #4 and daily maintenance from #291.
use super::*;
use aule_platform::memory;
use std::time::Duration;
use tokio::sync::Notify;

struct BadBatch;

#[async_trait]
impl Embedder for BadBatch {
    async fn embed(&self, _: &[String]) -> Result<Vec<Vec<f32>>, MemoryError> {
        Ok(Vec::new())
    }
}

fn observation(text: &str) -> NewMemory {
    NewMemory { kind: "fact".into(), content: text.into() }
}

async fn one_pending(pool: PgPool) -> (App, String, uuid::Uuid) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    app.consent(&child, "memory", true).await;
    let id = child.parse().unwrap();
    let db = &app.state.db;
    assert_eq!(memory::remember(db, None, id, None, &[observation("Plays chess.")]).await.unwrap(), 1);
    let key = memory::latest(db, id, 1).await.unwrap()[0].id;
    (app, child, key)
}

#[sqlx::test(migrations = false)]
async fn maintenance_repairs_even_a_single_observation_after_a_failed_retry(pool: PgPool) {
    let (mut app, child, key) = one_pending(pool).await;
    let id = child.parse().unwrap();
    let initial = memory::latest(&app.state.db, id, 1).await.unwrap().remove(0);
    app.state.embedder = None;
    jobs::housekeeping(&app.state).await.unwrap();
    assert!(!jobs::work_once(&app.state).await.unwrap());
    app.state.embedder = Some(Arc::new(BadBatch));
    for _ in 0..2 {
        jobs::housekeeping(&app.state).await.unwrap();
    }
    assert_eq!(app.count("select count(*) from jobs").await, 1);
    assert!(jobs::work_once(&app.state).await.unwrap());
    assert_eq!(
        app.count("select count(*) from jobs where attempts=1 and done_at is null and run_at>now()").await,
        1
    );
    assert_eq!(
        app.count(
            "select count(*) from jobs where payload::text ilike '%chess%' or last_error ilike '%chess%'"
        )
        .await,
        0
    );
    assert_eq!(app.count("select count(*) from memories where embedding is null").await, 1);
    app.state.embedder = Some(Arc::new(WordEmbedder));
    jobs::housekeeping(&app.state).await.unwrap();
    assert!(!jobs::work_once(&app.state).await.unwrap());
    sqlx::query("update jobs set run_at=now()").execute(&app.state.pool).await.unwrap();
    assert!(jobs::work_once(&app.state).await.unwrap());
    assert_eq!(app.count("select count(*) from memories where embedding is not null").await, 1);
    let found =
        memory::recall(&app.state.db, app.state.embedder.as_deref(), id, "Plays what?", 3).await.unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].id, key);
    assert_eq!(found[0].created_at, initial.created_at);
    jobs::housekeeping(&app.state).await.unwrap();
    assert!(!jobs::work_once(&app.state).await.unwrap());
}

#[sqlx::test(migrations = false)]
async fn late_repairs_cannot_restore_a_deleted_fact_or_overwrite_another_child(pool: PgPool) {
    let (mut app, child, key) = one_pending(pool).await;
    let id = child.parse().unwrap();
    let (_, sibling) = family_ready(&app, "another@example.org").await;
    app.consent(&sibling, "memory", true).await;
    let started = Arc::new(Notify::new());
    let release = Arc::new(Notify::new());
    app.state.embedder =
        Some(Arc::new(BlockedEmbedder { started: started.clone(), release: release.clone() }));
    jobs::housekeeping(&app.state).await.unwrap();
    let state = app.state.clone();
    let work = tokio::spawn(async move { jobs::work_once(&state).await.unwrap() });
    tokio::time::timeout(Duration::from_secs(5), started.notified()).await.unwrap();
    let db = &app.state.db;
    assert!(
        tokio::time::timeout(Duration::from_secs(3), memory::forget(db, id, key)).await.unwrap().unwrap()
    );
    // A new observation, even with identical text, has a different identity.
    for who in [id, sibling.parse().unwrap()] {
        memory::remember(db, None, who, None, &[observation("Plays chess.")]).await.unwrap();
    }
    release.notify_one();
    assert!(work.await.unwrap());
    assert_eq!(app.count("select count(*) from memories where embedding is null").await, 2);
    assert_ne!(memory::latest(db, id, 1).await.unwrap()[0].id, key);
    assert_eq!(app.count("select count(*) from memories").await, 2);
}

#[sqlx::test(migrations = false)]
async fn a_queued_repair_rechecks_permission_before_sending_any_text(pool: PgPool) {
    let (mut app, child, _) = one_pending(pool).await;
    jobs::housekeeping(&app.state).await.unwrap();
    app.consent(&child, "memory", false).await;
    app.state.embedder = Some(Arc::new(BadBatch));
    assert!(jobs::work_once(&app.state).await.unwrap());
    assert_eq!(
        app.count("select count(*) from jobs where done_at is not null and last_error is null").await,
        1
    );
    assert_eq!(app.count("select count(*) from memories").await, 0);
}

#[sqlx::test(migrations = false)]
async fn mixed_recall_returns_the_best_of_each_group_and_uses_recent_facts_for_gaps(pool: PgPool) {
    let (app, child, key) = one_pending(pool).await;
    let id = child.parse().unwrap();
    let db = &app.state.db;
    let emb = app.state.embedder.as_deref();
    let added = [observation("Reads comics."), observation("Reads stories."), observation("Draws maps.")];
    memory::remember(db, emb, id, None, &added).await.unwrap();
    jobs::housekeeping(&app.state).await.unwrap();
    assert!(jobs::work_once(&app.state).await.unwrap()); // daily grouping
    let found = memory::recall(db, emb, id, "Reads what?", 3).await.unwrap();
    assert_eq!(found.len(), 3);
    assert!(found[0].content.starts_with("Reads "));
    assert_eq!(found[1].content, "Draws maps.");
    assert_eq!(found[2].id, key);
    assert!(memory::recall(db, emb, id, "Reads what?", 0).await.unwrap().is_empty());
    let by_words = memory::recall(db, Some(&BadBatch), id, "Reads what?", 3).await.unwrap();
    assert!(by_words[0].content.starts_with("Reads "));
    let newest = memory::latest(db, id, 3).await.unwrap();
    let fallback = memory::recall(db, Some(&BadBatch), id, "Unknown", 3).await.unwrap();
    assert_eq!(
        newest.iter().map(|x| x.id).collect::<Vec<_>>(),
        fallback.iter().map(|x| x.id).collect::<Vec<_>>()
    );
}

#[sqlx::test(migrations = false)]
async fn one_child_waiting_for_a_retry_does_not_block_others(pool: PgPool) {
    let (mut app, _, key) = one_pending(pool).await;
    let (_, child) = family_ready(&app, "another@example.org").await;
    app.consent(&child, "memory", true).await;
    let id = child.parse().unwrap();
    memory::remember(&app.state.db, None, id, None, &[observation("Paints mountains.")]).await.unwrap();
    app.state.embedder = Some(Arc::new(BadBatch));
    jobs::housekeeping(&app.state).await.unwrap();
    assert!(jobs::work_once(&app.state).await.unwrap());
    app.state.embedder = Some(Arc::new(WordEmbedder));
    let (first, second) = tokio::join!(jobs::housekeeping(&app.state), jobs::housekeeping(&app.state));
    first.unwrap();
    second.unwrap();
    assert_eq!(app.count("select count(*) from jobs where kind='repair_embeddings'").await, 2);
    assert!(jobs::work_once(&app.state).await.unwrap());
    assert!(!jobs::work_once(&app.state).await.unwrap());
    let pending: Vec<uuid::Uuid> = sqlx::query_scalar("select id from memories where embedding is null")
        .fetch_all(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(pending, [key]);
}

#[sqlx::test(migrations = false)]
async fn the_worker_limits_each_repair_and_drains_the_backlog(pool: PgPool) {
    let (app, child, _) = one_pending(pool).await;
    let id = child.parse().unwrap();
    let facts = (0..16).map(|i| observation(&format!("Synthetic observation {i}."))).collect::<Vec<_>>();
    memory::remember(&app.state.db, None, id, None, &facts).await.unwrap();
    for remaining in [9, 1, 0] {
        jobs::housekeeping(&app.state).await.unwrap();
        while jobs::work_once(&app.state).await.unwrap() {}
        assert_eq!(app.count("select count(*) from memories where embedding is null").await, remaining);
    }
    assert_eq!(app.count("select count(*) from jobs where kind='repair_embeddings'").await, 3);
    assert_eq!(app.count("select count(*) from memories").await, 17);
}

// Preferences from an interview (#482, #660) also describe pacing and
// support. Only the bank can decide which ones fit an exercise.
#[sqlx::test(migrations = false)]
async fn learning_preferences_do_not_displace_the_childs_last_recognised_hobby(pool: PgPool) {
    let (app, child, _) = one_pending(pool).await;
    let id = child.parse().unwrap();
    let db = &app.state.db;
    let bank = test_bank();
    let preference = |content: String| NewMemory { kind: "preference".into(), content };
    let hobby = "Le gusta el fútbol.";
    let matches = |text: &str| bank.interes_de(text).is_some();
    memory::remember(db, None, id, None, &[preference(hobby.into())]).await.unwrap();
    let key = memory::latest(db, id, 1).await.unwrap()[0].id;
    let later = (1..=20).map(|i| preference(format!("Prefers {i} short steps."))).collect::<Vec<_>>();
    memory::remember(db, None, id, None, &later).await.unwrap();
    assert_eq!(memory::first_preference(db, id, matches).await.unwrap().as_deref(), Some(hobby));
    assert!(memory::forget(db, id, key).await.unwrap());
    assert_eq!(memory::first_preference(db, id, matches).await.unwrap(), None);
}

#[sqlx::test(migrations = false)]
async fn older_matches_still_reach_the_tutor_during_a_partial_outage(pool: PgPool) {
    let (app, child, key) = one_pending(pool).await;
    let id = child.parse().unwrap();
    let db = &app.state.db;
    let emb = app.state.embedder.as_deref();
    let spanish = "Colecciona monedas.";
    memory::remember(db, None, id, None, &[observation(spanish)]).await.unwrap();
    let new = ["Reads comics.", "Draws trees.", "Likes music.", "Hikes on weekends."].map(observation);
    memory::remember(db, emb, id, None, &new).await.unwrap();
    for model in [None, Some(&BadBatch as &dyn Embedder)] {
        let words = memory::recall(db, model, id, "¿Dónde guardé mi moneda?", 3).await.unwrap();
        assert_eq!(words[0].content, spanish);
        let words = memory::recall(db, model, id, "Which chess set?", 3).await.unwrap();
        assert_eq!(words[0].id, key);
    }
    let mixed = memory::recall(db, emb, id, "Reads about chess", 3).await.unwrap();
    assert_eq!(mixed.len(), 3);
    assert_eq!(mixed[0].content, "Reads comics.");
    assert_eq!(mixed[1].id, key);
    let stronger = memory::recall(db, emb, id, "Reads about playing chess", 3).await.unwrap();
    assert_eq!(stronger[0].id, key);
    assert_eq!(stronger[1].content, "Reads comics.");
    assert_eq!(
        memory::recall(db, emb, id, "Reads about chess", 1).await.unwrap()[0].content,
        "Reads comics."
    );
    let blank = memory::recall(db, Some(&BadBatch), id, "  ", 2).await.unwrap();
    assert_eq!(blank[0].id, memory::latest(db, id, 1).await.unwrap()[0].id);
}

#[sqlx::test(migrations = false)]
async fn a_stalled_model_cannot_hold_the_supervisor_or_delay_an_unindexed_search(pool: PgPool) {
    let (app, child, key) = one_pending(pool).await;
    let id = child.parse().unwrap();
    let db = &app.state.db;
    let started = Arc::new(Notify::new());
    let blocked = BlockedEmbedder { started: started.clone(), release: Arc::new(Notify::new()) };
    let query = "How about chess?";
    let found = memory::recall(db, Some(&blocked), id, query, 3).await.unwrap();
    assert_eq!(found[0].id, key);
    assert!(tokio::time::timeout(Duration::from_millis(1), started.notified()).await.is_err());
    memory::remember(db, app.state.embedder.as_deref(), id, None, &[observation("Enjoys stories.")])
        .await
        .unwrap();
    let search = memory::recall(db, Some(&blocked), id, query, 3);
    let found = tokio::time::timeout(Duration::from_secs(6), search).await.unwrap().unwrap();
    tokio::time::timeout(Duration::from_secs(1), started.notified()).await.unwrap();
    assert_eq!(found[0].id, key);
}
