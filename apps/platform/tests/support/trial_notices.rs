//! Synthetic families. The test inbox, gateway and supervisor never contact a service.

use super::*;
use aule_platform::{learning, notices, sessions};

async fn setup(pool: PgPool) -> (App, String) {
    aule_platform::migrate(&pool).await.unwrap();
    let (mut app, _) = configured(pool);
    Arc::make_mut(&mut app.state.config).mail = Some(aule_platform::config::Mail {
        smtp_url: "smtp://localhost:1025".into(),
        from: "Aule <admin@example.org>".into(),
        public_url: "https://example.org/session".into(),
    });
    app.router = http::router(app.state.clone());
    let (_, child) = family_ready(&app, "family@example.org").await;
    app.mail.sent.lock().unwrap().clear();
    (app, child)
}

async fn another_guardian(app: &App) {
    sqlx::query(
        "insert into guardians (id, family_id, email, name, language)
         select gen_random_uuid(), id, 'other@example.org', 'Alex Smith', 'en' from families",
    )
    .execute(&app.state.pool)
    .await
    .unwrap();
}

async fn review(app: &App, session: &str) {
    review_saying(app, session, "Dos").await;
}

/// Reviews a session in which the child said `words`.
async fn review_saying(app: &App, session: &str, words: &str) {
    sqlx::query(
        "insert into session_turns (session_id, seq, role, content) values ($1::uuid, 0, 'child', $2)",
    )
    .bind(session)
    .bind(words)
    .execute(&app.state.pool)
    .await
    .unwrap();
    sessions::review_session(&app.state, session.parse().unwrap()).await.unwrap();
}

/// Answers the tutor checked in a session, a minute apart from its start.
async fn answered(app: &App, session: &str, skill: &str, results: &[bool]) {
    for (minute, correct) in results.iter().enumerate() {
        sqlx::query(
            "insert into attempts (id, child_id, session_id, skill_id, correct, source, at)
             select gen_random_uuid(), child_id, id, $2, $3, 'tutor', started_at + make_interval(mins => $4)
             from sessions where id = $1::uuid",
        )
        .bind(session)
        .bind(skill)
        .bind(*correct)
        .bind(minute as i32 + 1)
        .execute(&app.state.pool)
        .await
        .unwrap();
    }
}

fn fractions() -> Vec<learning::Skill> {
    ["Mitades", "Tercios", "Cuartos", "Quintos"]
        .into_iter()
        .enumerate()
        .map(|(index, name)| learning::Skill {
            id: format!("example.{index}"),
            name: name.into(),
            subject: "matematica".into(),
            grade: Some("P4".into()),
            description: None,
            prerequisites: vec![],
        })
        .collect()
}

async fn unsubscribe(app: &App, text: &str) {
    let token = text.split("/unsubscribe?token=").nth(1).unwrap();
    let (status, _) =
        app.call(Method::POST, "/v1/notices/unsubscribe", None, Some(json!({"token": token}))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[sqlx::test(migrations = false)]
async fn the_first_summary_uses_the_guardians_language_and_what_the_student_found_hardest(pool: PgPool) {
    let (app, child) = setup(pool).await;
    another_guardian(&app).await;
    sqlx::query("update children set language = 'en'").execute(&app.state.pool).await.unwrap();
    let mut catalog = fractions();
    // The skill the review reads in the conversation, apart from the tutor's checks.
    catalog.push(learning::Skill {
        id: "fractions.add".into(),
        name: "Suma de fracciones".into(),
        ..catalog[0].clone()
    });
    learning::upsert_skills(&app.state.db, &catalog).await.unwrap();

    let first = app.past_session(&child, "3 days", 12).await;
    // Halves mostly right, quarters mostly wrong, thirds only right; fifths never tried.
    answered(&app, &first, "example.0", &[true, false, true, true]).await;
    answered(&app, &first, "example.1", &[true, true]).await;
    answered(&app, &first, "example.2", &[false, false, true, false]).await;
    review_saying(&app, &first, "Me equivoqué").await;
    assert_eq!(
        app.count("select count(*) from attempts where source = 'review' and not correct").await,
        2,
        "the review read two wrong answers on adding fractions"
    );
    let input: Value = serde_json::from_str(&app.llm.reviewed.lock().unwrap()[0]).unwrap();
    assert_eq!(input["family_language"], "es");
    assert_eq!(input["student"]["language"], "en");
    app.deliver_events().await;
    let mail = app.mail.sent.lock().unwrap().clone();
    assert_eq!(mail.len(), 2);
    let (_, subject, spanish) = mail.iter().find(|(to, _, _)| to == "family@example.org").unwrap();
    assert_eq!(subject, "La sesión de Mateo");
    assert!(spanish.starts_with("Hola, Tutor:\n\n"));
    // The weakest of what the student got wrong first. Thirds, two right
    // answers and not mastered yet, are nothing to reinforce; nor is a skill
    // never tried, so there is no catalog filler; nor what the review read
    // from the conversation, which is not a checked answer.
    assert!(
        spanish.contains("\n\nPara reforzar\n• Cuartos\n• Mitades\n\nTe quedan 3 sesiones gratis."),
        "{spanish}"
    );
    assert!(!spanish.contains("Tercios") && !spanish.contains("Quintos"), "{spanish}");
    assert!(!spanish.contains("Suma de fracciones") && !spanish.contains("Cuando resuelva"), "{spanish}");
    // Named as the catalog names them, never by id.
    assert!((0..4).all(|index| !spanish.contains(&format!("example.{index}"))), "{spanish}");
    let (_, subject, english) = mail.iter().find(|(to, _, _)| to == "other@example.org").unwrap();
    assert_eq!(subject, "Mateo's session");
    assert!(english.starts_with("Hi Alex,\n\n"));
    assert!(english.contains("You have 3 free sessions left."));
    assert!(!english.contains("Para reforzar") && !english.contains("Mitades"));
    assert_eq!(
        app.count("select count(*) from notices where body like '%Para reforzar%' or body like '%gratis%'")
            .await,
        0
    );

    unsubscribe(&app, english).await;
    let next = app.past_session(&child, "2 days", 12).await;
    review(&app, &next).await;
    app.deliver_events().await;
    let sent = app.mail.sent.lock().unwrap().clone();
    assert_eq!(sent.len(), 3);
    assert_eq!(sent[2].0, "family@example.org");
    assert!(!sent[2].2.contains("Para reforzar") && !sent[2].2.contains("gratis"));

    // The same opt-out applies to the offer, even on its first delivery.
    for ago in ["1 day", "5 hours"] {
        app.past_session(&child, ago, 12).await;
    }
    notices::tell_trials_over(&app.state).await.unwrap();
    let sent = app.mail.sent.lock().unwrap();
    assert_eq!(sent.len(), 4);
    assert_eq!(sent[3].0, "family@example.org");
    assert!(sent[3].2.contains("?billing=return"));
}

#[sqlx::test(migrations = false)]
async fn the_first_summary_made_carries_the_balance_whichever_session_it_tells_of(pool: PgPool) {
    let (app, child) = setup(pool).await;
    another_guardian(&app).await;
    let family: String =
        sqlx::query_scalar("select id::text from families").fetch_one(&app.state.pool).await.unwrap();
    let sibling = app.child_of(&family).await;
    app.past_session(&sibling, "3 hours", 12).await;
    let first = app.past_session(&child, "2 hours", 12).await;
    let second = app.past_session(&child, "1 hour", 12).await;
    review(&app, &second).await;
    review(&app, &first).await;
    app.deliver_events().await;
    let sent = app.mail.sent.lock().unwrap().clone();
    assert_eq!(sent.len(), 4);
    let to = |guardian: &str| -> Vec<String> {
        sent.iter().filter(|(to, _, _)| to == guardian).map(|(_, _, text)| text.clone()).collect()
    };
    let (spanish, english) = (to("family@example.org"), to("other@example.org"));
    // The family hears of the balance in the first summary it gets, and once.
    // Nothing is answered yet, so that summary says what to reinforce will come.
    assert!(
        spanish[0].contains(
            "\n\nCuando resuelva retos con Aule, te enviaremos los temas que conviene reforzar.\n\nTe queda 1 sesión gratis."
        ),
        "{}",
        spanish[0]
    );
    assert!(!spanish[1].contains("gratis") && !tells_what_to_reinforce(&spanish[1]), "{}", spanish[1]);
    // In English there are no topics to promise.
    assert!(
        english[0].contains("You have 1 free session left.") && !tells_what_to_reinforce(&english[0]),
        "{}",
        english[0]
    );
    assert!(!english[1].contains("free session"), "{}", english[1]);
}

/// The summaries mailed so far, each one's text.
fn mailed(app: &App) -> Vec<String> {
    app.mail.sent.lock().unwrap().iter().map(|(_, _, text)| text.clone()).collect()
}

/// Whether a summary says anything on what to reinforce.
fn tells_what_to_reinforce(text: &str) -> bool {
    ["Para reforzar", "no encontramos temas", "conviene reforzar"].iter().any(|line| text.contains(line))
}

// Regression: what to reinforce went with the student's first summary, even
// one of a session with no challenge in it, such as the getting-to-know-you
// session. The family was then told of a skill the child had never got wrong,
// or of nothing, and the list never came once the child had answered.
#[sqlx::test(migrations = false)]
async fn what_to_reinforce_waits_for_a_summary_with_answers_and_comes_once(pool: PgPool) {
    let (app, child) = setup(pool).await;
    learning::upsert_skills(&app.state.db, &fractions()).await.unwrap();
    let silent = app.past_session(&child, "3 days", 12).await;
    sessions::review_session(&app.state, silent.parse().unwrap()).await.unwrap();
    app.deliver_events().await;
    assert!(mailed(&app).is_empty(), "a silent session is summarised to no one");

    // Getting to know each other: the child talks and answers nothing.
    let chat = app.past_session(&child, "2 days", 12).await;
    review(&app, &chat).await;
    app.deliver_events().await;
    let answers = app.past_session(&child, "1 day", 12).await;
    answered(&app, &answers, "example.1", &[false, false, false, true]).await;
    review(&app, &answers).await;
    app.deliver_events().await;
    let later = app.past_session(&child, "2 hours", 12).await;
    answered(&app, &later, "example.2", &[false, false, false]).await;
    review(&app, &later).await;
    app.deliver_events().await;

    let sent = mailed(&app);
    assert_eq!(sent.len(), 3);
    // The balance goes with the first summary, with word that what to
    // reinforce will come. The silent session counts against the trial: two
    // of four are used.
    assert!(
        sent[0].contains(
            "\n\nCuando resuelva retos con Aule, te enviaremos los temas que conviene reforzar.\n\nTe quedan 2 sesiones gratis."
        ),
        "{}",
        sent[0]
    );
    assert!(!sent[0].contains("Para reforzar"), "{}", sent[0]);
    // What to reinforce waits for the first summary with answers.
    assert!(sent[1].contains("\n\nPara reforzar\n• Tercios\n"), "{}", sent[1]);
    assert!(!sent[1].contains("gratis") && !sent[1].contains("Cuartos"), "{}", sent[1]);
    assert!(!sent[1].contains("Cuando resuelva"), "{}", sent[1]);
    // And comes once: later misses are not mailed as a new list.
    assert!(!tells_what_to_reinforce(&sent[2]) && !sent[2].contains("gratis"), "{}", sent[2]);
    assert_eq!(app.count("select count(*) from notices where kind = 'session_summary'").await, 3);
}

#[sqlx::test(migrations = false)]
async fn a_first_challenge_answered_right_is_said_so_once(pool: PgPool) {
    let (app, child) = setup(pool).await;
    learning::upsert_skills(&app.state.db, &fractions()).await.unwrap();
    let first = app.past_session(&child, "2 days", 12).await;
    answered(&app, &first, "example.0", &[true, true, true]).await;
    review(&app, &first).await;
    app.deliver_events().await;
    let next = app.past_session(&child, "1 day", 12).await;
    answered(&app, &next, "example.2", &[false, false]).await;
    review(&app, &next).await;
    app.deliver_events().await;

    let sent = mailed(&app);
    assert_eq!(sent.len(), 2);
    // No list of skills the child got right, and no empty heading.
    assert!(
        sent[0].contains(
            "\n\nEn los retos de hoy no encontramos temas por reforzar.\n\nTe quedan 3 sesiones gratis."
        ),
        "{}",
        sent[0]
    );
    assert!(!sent[0].contains("Para reforzar") && !sent[0].contains("Mitades"), "{}", sent[0]);
    assert!(!sent[0].contains("Cuando resuelva"), "{}", sent[0]);
    // That line was what to reinforce: it is not given again with the next misses.
    assert!(!tells_what_to_reinforce(&sent[1]) && !sent[1].contains("gratis"), "{}", sent[1]);
}

// Regression: a team member's session with a student carried the student's
// first summary when it was reviewed first, so the family's own first
// summary got neither the balance nor what to reinforce.
#[sqlx::test(migrations = false)]
async fn a_team_session_with_the_student_takes_nothing_from_the_students_first_summary(pool: PgPool) {
    let (app, child) = setup(pool).await;
    learning::upsert_skills(&app.state.db, &fractions()).await.unwrap();
    let team = app.past_session(&child, "2 days", 12).await;
    sqlx::query("update sessions set audience = 'operator' where id = $1::uuid")
        .bind(&team)
        .execute(&app.state.pool)
        .await
        .unwrap();
    answered(&app, &team, "example.2", &[false, false, false]).await;
    review(&app, &team).await;
    app.deliver_events().await;
    let own = app.past_session(&child, "1 day", 12).await;
    answered(&app, &own, "example.1", &[false, true, false]).await;
    review(&app, &own).await;
    app.deliver_events().await;

    let sent = mailed(&app);
    assert_eq!(sent.len(), 2);
    // The family reads the team's session as it is, with nothing added.
    assert!(!tells_what_to_reinforce(&sent[0]) && !sent[0].contains("gratis"), "{}", sent[0]);
    // A team session does not count against the trial, and only the student's
    // own session's misses are named. The team session's answers are not the
    // student's own either: nothing tells of topics to come instead of these.
    assert!(sent[1].contains("\n\nPara reforzar\n• Tercios\n\nTe quedan 3 sesiones gratis."), "{}", sent[1]);
    assert!(!sent[1].contains("Cuartos"), "{}", sent[1]);
}

#[sqlx::test(migrations = false)]
async fn the_quota_email_waits_for_the_summary_and_two_workers_cannot_repeat_it(pool: PgPool) {
    let (app, child) = setup(pool).await;
    another_guardian(&app).await;
    sqlx::query("update plan_tiers set name = 'Taller', price_cents = 2317")
        .execute(&app.state.pool)
        .await
        .unwrap();
    let family: String =
        sqlx::query_scalar("select id::text from families").fetch_one(&app.state.pool).await.unwrap();
    let sibling = app.child_of(&family).await;
    for ago in ["3 days", "2 days", "1 day"] {
        app.past_session(&sibling, ago, 12).await;
    }
    let last = app.past_session(&child, "30 minutes", 12).await;
    notices::tell_trials_over(&app.state).await.unwrap();
    assert!(app.mail.sent.lock().unwrap().is_empty());
    review(&app, &last).await;
    notices::tell_trials_over(&app.state).await.unwrap();
    assert!(app.mail.sent.lock().unwrap().is_empty());
    app.deliver_events().await;
    assert_eq!(app.mail.sent.lock().unwrap().len(), 2);

    tokio::try_join!(notices::tell_trials_over(&app.state), notices::tell_trials_over(&app.state)).unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    let mail = app.mail.sent.lock().unwrap().clone();
    assert_eq!(mail.len(), 4);
    assert!(mail[..2].iter().any(|(_, _, body)| body.contains("No te quedan sesiones gratis.")));
    assert!(mail[..2].iter().any(|(_, _, body)| body.contains("You have no free sessions left.")));
    let (_, title, es) = mail[2..].iter().find(|(to, _, _)| to == "family@example.org").unwrap();
    assert_eq!(title, "Terminó tu prueba gratis de Aule");
    assert!(es.starts_with("Hola, Tutor:\n\nTaller cuesta S/ 23.17 al mes.\n\nVer el plan: https://example.org/session/?billing=return\n"));
    let (_, title, en) = mail[2..].iter().find(|(to, _, _)| to == "other@example.org").unwrap();
    assert_eq!(title, "Your free Aule trial has ended");
    assert!(en.starts_with("Hi Alex,\n\nTaller costs S/ 23.17 per month.\n\nView plan: https://example.org/session/?billing=return\n"));
    unsubscribe(&app, en).await;
    assert_eq!(app.count("select count(*) from guardians where not notices_by_email").await, 1);
    assert_eq!(app.count("select count(*) from notices").await, 1);
    assert_eq!(app.count("select count(*) from families where trial_end_seen_at is not null").await, 1);
}

#[sqlx::test(migrations = false)]
async fn the_trial_clock_uses_the_first_counted_session_and_does_not_backfill_old_mail(pool: PgPool) {
    let (app, child) = setup(pool).await;
    let (_, old) = family_ready(&app, "old@example.org").await;
    let (_, active) = family_ready(&app, "active@example.org").await;
    app.mail.sent.lock().unwrap().clear();
    app.past_session(&child, "30 days 1 hour", 12).await;
    // An uncounted session cannot move an old expiration into today's window.
    app.past_session(&old, "45 days", 12).await;
    app.past_session(&old, "5 hours", 1).await;
    app.past_session(&active, "32 days", 1).await;
    let failed = app.past_session(&active, "31 days", 12).await;
    let operator = app.past_session(&active, "30 days 1 hour", 12).await;
    sqlx::query("update sessions set end_reason = 'provider_error' where id = $1::uuid")
        .bind(failed)
        .execute(&app.state.pool)
        .await
        .unwrap();
    sqlx::query("update sessions set audience = 'operator' where id = $1::uuid")
        .bind(operator)
        .execute(&app.state.pool)
        .await
        .unwrap();
    app.past_session(&active, "29 days", 12).await;
    sqlx::query("update plan_tiers set position = 10").execute(&app.state.pool).await.unwrap();
    sqlx::query(
        "insert into plan_tiers (id, name, price_cents, currency, sessions_per_week, active, position)
         values ('inactive', 'Off', 400, 'PEN', 1, false, 0),
                ('gift', 'Gift', 0, 'PEN', 1, true, 1),
                ('first', 'Ejemplo', 1805, 'PEN', 1, true, 2)",
    )
    .execute(&app.state.pool)
    .await
    .unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    let mail = app.mail.sent.lock().unwrap();
    assert_eq!(mail.len(), 1);
    assert_eq!(mail[0].0, "family@example.org");
    assert!(mail[0].2.contains("Ejemplo cuesta S/ 18.05 al mes."));
}

#[sqlx::test(migrations = false)]
async fn paid_granted_team_waiting_and_unsubscribed_families_are_not_sent_an_offer(pool: PgPool) {
    let (mut app, opted_out) = setup(pool).await;
    app.past_session(&opted_out, "30 days 2 hours", 12).await;
    sqlx::query("update guardians set notices_by_email = false").execute(&app.state.pool).await.unwrap();
    for plan in ["paid", "granted"] {
        let (_, child) = family_ready(&app, &format!("{plan}@example.org")).await;
        app.past_session(&child, "30 days 2 hours", 12).await;
        sqlx::query(
            "insert into subscriptions (id, family_id, plan, starts_at, ends_at)
             select gen_random_uuid(), family_id, $2, now() - interval '1 day', now() + interval '1 day'
             from children where id = $1::uuid",
        )
        .bind(child)
        .bind(plan)
        .execute(&app.state.pool)
        .await
        .unwrap();
    }
    let (_, team) = family_ready(&app, "team@example.org").await;
    app.past_session(&team, "30 days 2 hours", 12).await;
    app.mail.sent.lock().unwrap().clear();
    notices::tell_trials_over(&app.state).await.unwrap();
    assert!(app.mail.sent.lock().unwrap().is_empty());

    let (_, waiting) = family_ready(&app, "waiting@example.org").await;
    app.past_session(&waiting, "30 days 2 hours", 12).await;
    sqlx::query("update families set beta_accepted_at = null").execute(&app.state.pool).await.unwrap();
    Arc::make_mut(&mut app.state.config).closed_beta = true;
    app.mail.sent.lock().unwrap().clear();
    notices::tell_trials_over(&app.state).await.unwrap();
    assert!(app.mail.sent.lock().unwrap().is_empty());
}

// A family from a campaign's link (`signin::is_campaign`) came for a free
// session, not for a trial of so many: the page is told so, its first summary
// says what to reinforce and no count, and the end of its trial is seen without
// mail. A family from a link that is not a campaign's is told both, as before.
#[sqlx::test(migrations = false)]
async fn a_campaign_family_is_told_what_to_reinforce_and_nothing_of_its_trial(pool: PgPool) {
    let (app, child) = setup(pool).await;
    another_guardian(&app).await;
    let (linked_token, linked) = family_ready(&app, "linked@example.org").await;
    learning::upsert_skills(&app.state.db, &fractions()).await.unwrap();
    // The first came from a Facebook group's post, the other from a school's link.
    sqlx::query(
        "update families set source = case when id = (select family_id from children where id = $1::uuid)
                                           then 'fb01' else 'colegio-2' end",
    )
    .bind(&child)
    .execute(&app.state.pool)
    .await
    .unwrap();
    let campaign_token = app.sign_in("family@example.org", "Tutor").await;
    for (token, campaign) in [(&campaign_token, true), (&linked_token, false)] {
        let (_, plan) = app.call(Method::GET, "/v1/me/plan", Some(token.as_str()), None).await;
        // The trial is counted all the same: only what the family is told changes.
        assert_eq!(
            (plan["plan"].as_str(), plan["left"].as_i64(), plan["campaign"].as_bool()),
            (Some("trial"), Some(4), Some(campaign))
        );
    }

    for student in [&child, &linked] {
        let first = app.past_session(student, "3 days", 12).await;
        answered(&app, &first, "example.2", &[false, false, true, false]).await;
        review(&app, &first).await;
    }
    app.mail.sent.lock().unwrap().clear();
    app.deliver_events().await;
    let mail = app.mail.sent.lock().unwrap().clone();
    assert_eq!(mail.len(), 3);
    let to = |address: &str| mail.iter().find(|(to, _, _)| to == address).unwrap().2.clone();
    // What to reinforce stays, and only the mail's links follow it: no count, in either language.
    let spanish = to("family@example.org");
    assert!(
        spanish.contains("\n\nPara reforzar\n• Cuartos\n\nAule: https://example.org/session/\n"),
        "{spanish}"
    );
    assert!(!spanish.contains("gratis"), "{spanish}");
    let english = to("other@example.org");
    assert!(!english.contains("free session"), "{english}");
    let told = to("linked@example.org");
    assert!(told.contains("\n\nPara reforzar\n• Cuartos\n\nTe quedan 3 sesiones gratis."), "{told}");

    // Each uses its four sessions: both trials end, and only the other family is told.
    for student in [&child, &linked] {
        for ago in ["2 days", "1 day", "5 hours"] {
            app.past_session(student, ago, 12).await;
        }
    }
    app.mail.sent.lock().unwrap().clear();
    notices::tell_trials_over(&app.state).await.unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    let mail = app.mail.sent.lock().unwrap().clone();
    assert_eq!(mail.len(), 1, "{mail:?}");
    assert_eq!(mail[0].0, "linked@example.org");
    assert!(mail[0].2.contains("?billing=return"), "{}", mail[0].2);
    // The campaign family's end is seen all the same, so it is not looked at again.
    assert_eq!(app.count("select count(*) from families where trial_end_seen_at is not null").await, 2);
}

async fn past_plan(app: &App, child: &str, from: &str, until: &str) {
    sqlx::query(
        "insert into subscriptions (id, family_id, plan, starts_at, ends_at)
         select gen_random_uuid(), family_id, 'granted', now() - $2::interval, now() - $3::interval
         from children where id = $1::uuid",
    )
    .bind(child)
    .bind(from)
    .bind(until)
    .execute(&app.state.pool)
    .await
    .unwrap();
}

// Regression: with open enrollment a plan does not pause the trial. A gift of
// thirty days that ended minutes before the thirtieth day of the trial, or a
// plan that held on that day and lapsed within the next one, read as a trial
// ending and was sent the offer.
#[sqlx::test(migrations = false)]
async fn a_trial_that_shared_its_days_with_a_plan_is_seen_and_not_mailed(pool: PgPool) {
    let (app, gifted) = setup(pool).await;
    let (_, lapsed) = family_ready(&app, "lapsed@example.org").await;
    let (_, earlier) = family_ready(&app, "earlier@example.org").await;
    app.mail.sent.lock().unwrap().clear();
    // The first session came ten minutes into a gift of thirty days.
    app.past_session(&gifted, "30 days 1 hour", 12).await;
    past_plan(&app, &gifted, "30 days 1 hour 10 minutes", "1 hour 10 minutes").await;
    // The thirtieth day came while a plan held, and the plan ended an hour ago.
    app.past_session(&lapsed, "30 days 5 hours", 12).await;
    past_plan(&app, &lapsed, "10 days", "1 hour").await;
    // A plan that was over before the first session is no part of the trial.
    app.past_session(&earlier, "30 days 2 hours", 12).await;
    past_plan(&app, &earlier, "40 days", "35 days").await;
    notices::tell_trials_over(&app.state).await.unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    let mail = app.mail.sent.lock().unwrap().clone();
    assert_eq!(mail.len(), 1);
    assert_eq!(mail[0].0, "earlier@example.org");
    assert_eq!(app.count("select count(*) from families where trial_end_seen_at is not null").await, 3);
}

#[sqlx::test(migrations = false)]
async fn no_offer_without_a_working_checkout_or_a_plan_on_sale_or_while_everyone_is_free(pool: PgPool) {
    let (mut app, child) = setup(pool).await;
    app.past_session(&child, "30 days 3 hours", 12).await;
    Arc::make_mut(&mut app.state.config).free_access = true;
    notices::tell_trials_over(&app.state).await.unwrap();
    assert!(app.mail.sent.lock().unwrap().is_empty());
    Arc::make_mut(&mut app.state.config).free_access = false;
    let gateway = app.state.payments.take();
    notices::tell_trials_over(&app.state).await.unwrap();
    assert!(app.mail.sent.lock().unwrap().is_empty());
    app.state.payments = gateway;
    sqlx::query("update plan_tiers set active = false").execute(&app.state.pool).await.unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    assert!(app.mail.sent.lock().unwrap().is_empty());
    // A later change to what is sold does not mail an offer retroactively.
    sqlx::query("update plan_tiers set active = true").execute(&app.state.pool).await.unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    assert!(app.mail.sent.lock().unwrap().is_empty());
}

#[sqlx::test(migrations = false)]
async fn a_grant_pauses_the_closed_trial_and_a_current_plan_has_no_free_balance(pool: PgPool) {
    let (mut app, child) = setup(pool).await;
    Arc::make_mut(&mut app.state.config).closed_beta = true;
    sqlx::query("update families set beta_accepted_at = now() - interval '31 days 1 hour'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    sqlx::query(
        "insert into subscriptions (id, family_id, plan, starts_at, ends_at)
         select gen_random_uuid(), id, 'granted', now() - interval '2 days', now() + interval '1 day' from families",
    ).execute(&app.state.pool).await.unwrap();
    let first = app.past_session(&child, "1 day 12 hours", 12).await;
    review(&app, &first).await;
    app.deliver_events().await;
    let mail = app.mail.sent.lock().unwrap().clone();
    assert_eq!(mail.len(), 1);
    assert!(!mail[0].2.contains("gratis"));
    // There is one session off the plan. Two paused days leave time on the trial.
    app.past_session(&child, "15 days", 12).await;
    sqlx::query("update subscriptions set ends_at = now() - interval '1 hour'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    assert_eq!(app.mail.sent.lock().unwrap().len(), 1);
    assert_eq!(app.count("select count(*) from families where trial_end_seen_at is not null").await, 0);
    // With one paused day the same trial ended an hour ago.
    sqlx::query("update subscriptions set ends_at = starts_at + interval '1 day'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    assert_eq!(app.mail.sent.lock().unwrap().len(), 2);
}

#[sqlx::test(migrations = false)]
async fn a_trial_never_interrupts_an_open_session_or_retries_an_ambiguous_delivery(pool: PgPool) {
    struct LostReply(AtomicUsize);

    #[async_trait]
    impl Mailer for LostReply {
        async fn send(&self, _: &str, _: &str, _: &str) -> std::result::Result<(), MailError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Err(MailError("connection lost".into()))
        }
    }

    let (mut app, child) = setup(pool).await;
    let mailer = Arc::new(LostReply(AtomicUsize::new(0)));
    app.state.mailer = Some(mailer.clone());
    app.past_session(&child, "30 days 1 hour", 12).await;
    let open = app.past_session(&child, "20 minutes", 12).await;
    sqlx::query("update sessions set status = 'active', ended_at = null where id = $1::uuid")
        .bind(&open)
        .execute(&app.state.pool)
        .await
        .unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    assert_eq!(mailer.0.load(Ordering::SeqCst), 0);
    sqlx::query(
        "update sessions set status = 'ended', ended_at = now(), reviewed_at = now() where id = $1::uuid",
    )
    .bind(open)
    .execute(&app.state.pool)
    .await
    .unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    notices::tell_trials_over(&app.state).await.unwrap();
    assert_eq!(mailer.0.load(Ordering::SeqCst), 1);
}
