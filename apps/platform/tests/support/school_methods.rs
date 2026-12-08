//! Teaching the way the child's school does (AUL-19): the method a guardian
//! chooses from a list, what the tutor and the planner are told of it, the
//! guide that goes with each planned skill and with the family's topic, and
//! the count of what the methods lack. The methods are a synthetic package's
//! (`tests/fixtures/content/methods/metodos.json`). Run with the harness in
//! `api.rs`.

use aule_platform::learning::explanations::Explanations;
use aule_platform::learning::methods::Methods;
use aule_platform::supervisor::{EXPLANATION_LABEL, SCHOOL_LABEL, TOPIC_LABEL};

use super::*;

/// The clock's skill in the catalog below: fourth grade's.
const CLOCK: &str = "tiempo.leer-horas-y-minutos";
const TOLD_THE_METHOD: &str = "Their school teaches math with the method «Método de las fichas (ejemplo)»: \
«Ejemplo: primero con fichas, después con un dibujo de barras y al final con números.» Use the words of \
their class: «reagrupar» for «llevar», «desagrupar» for «prestar».";

/// Whether a plan is asked for a family whose topic is the clock, with the
/// clock's skill among those it may name: the scripted planner then names it.
pub fn asks_for_the_clock(read: &str) -> bool {
    let read: Value = serde_json::from_str(read).unwrap_or_default();
    let topic = read["family_objective"]["topic"].as_str().unwrap_or_default();
    let catalog = read["family_objective"]["catalog"].as_array();
    let offered = catalog.is_some_and(|ids| ids.iter().any(|id| id == CLOCK));
    topic.contains("reloj") && offered
}

/// The plan the scripted planner writes then: it works on a skill of the
/// student's grade, as the learner model offers, and names the clock's skill
/// as the family's topic.
pub fn clock_brief() -> Value {
    json!({
        "goal": "Explore the clock.",
        "skills": [{ "skill_id": "longitud.comparar-largos", "why": "Ready.", "start_with": "Which is longer?" }],
        "approach": [],
        "remember": [],
        "topic_skill_id": CLOCK,
    })
}

/// Stores a catalog with the skills the fixture's guides are for, as `serve`
/// stores the package's.
async fn store_catalog(app: &App) {
    let skills = json!({ "skills": [
        { "id": "fractions.add", "subject": "math", "name": "Suma de fracciones" },
        { "id": "longitud.comparar-largos", "subject": "math", "name": "Comparar largos y alturas", "grade": "P1" },
        { "id": "numeros.contar-hasta-10", "subject": "math", "name": "Contar hasta 10", "grade": "P1" },
        { "id": CLOCK, "subject": "math", "name": "Leer la hora con minutos", "grade": "P4" },
    ]});
    let (status, stored) = app.admin(Method::PUT, "/v1/skills", Some(skills)).await;
    assert_eq!(status, StatusCode::OK, "{stored}");
}

/// The app with the fixture's methods, for mathematics, and its catalog.
async fn app_with_methods(pool: PgPool) -> App {
    let mut app = app(pool);
    let fixture = std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/content"));
    let methods = Methods::from_package(fixture, Some("methods/metodos.json"), Some("math")).unwrap();
    app.state.methods = Arc::new(methods);
    app.router = http::router(app.state.clone());
    store_catalog(&app).await;
    app
}

/// A child of a new family, in `grade`, whose guardian chose `method` for
/// mathematics or none, and consented to voice; returns the child's id.
async fn child_taught_with(app: &App, email: &str, grade: &str, method: Option<&str>) -> String {
    let family = json!({ "name": "Quispe", "guardian": { "email": email, "name": "Ana" } });
    let (status, family) = app.admin(Method::POST, "/v1/families", Some(family)).await;
    assert_eq!(status, StatusCode::CREATED, "{family}");
    let mut profile = json!({ "nickname": "Mateo", "grade": grade, "interests": ["football"] });
    if let Some(method) = method {
        profile["school_methods"] = json!({ "math": method });
    }
    let children = format!("/v1/families/{}/children", family["family_id"].as_str().unwrap());
    let (status, child) = app.admin(Method::POST, &children, Some(profile)).await;
    assert_eq!(status, StatusCode::CREATED, "{child}");
    let id = child["id"].as_str().unwrap().to_string();
    app.consent(&id, "voice", true).await;
    id
}

/// Waits for a session's plan. What the plan lacks is counted before it is kept.
async fn planned(app: &App, session: &str) {
    let plans = || {
        sqlx::query_scalar::<_, i64>("select count(*) from session_briefs where session_id = $1::uuid")
            .bind(session.to_string())
            .fetch_one(&app.state.pool)
    };
    eventually("the session has its plan", || async { plans().await.unwrap() == 1 }).await;
}

/// A session the team opens with the child's profile, asked for nothing;
/// returns the agent's token once its plan is written.
async fn plain_session(app: &App, child: &str) -> String {
    let (session, token) = app.session(child).await;
    planned(app, &session).await;
    token
}

/// A child's session for what the family asked; returns the agent's token
/// once its plan is written.
async fn session_for(app: &App, child: &str, objective: Value) -> String {
    let body = json!({ "child_id": child, "audience": "child", "objective": objective });
    let (status, session) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    planned(app, session["session_id"].as_str().unwrap()).await;
    agent_token(app, &session)
}

/// What the tutor is told as the session starts.
async fn instructions(app: &App, token: &str) -> String {
    let (status, start) = app.call(Method::GET, "/v1/agent/session", Some(token), None).await;
    assert_eq!(status, StatusCode::OK, "{start}");
    start["instructions"].as_str().unwrap().to_string()
}

/// The instructions of the latest plan asked for, and what it was given to read.
fn last_plan(app: &App) -> (String, Value) {
    let (system, read) = app.llm.planned.lock().unwrap().last().cloned().expect("a plan was asked for");
    (system, serde_json::from_str(&read).unwrap())
}

/// What was counted as missing: each method and skill with its plans.
async fn gaps(app: &App) -> Vec<(String, String, i64)> {
    sqlx::query_as("select method_id, skill_id, plans from method_gaps order by method_id, skill_id")
        .fetch_all(&app.state.pool)
        .await
        .unwrap()
}

fn gap(method: &str, skill: &str, plans: i64) -> (String, String, i64) {
    (method.to_string(), skill.to_string(), plans)
}

#[sqlx::test(migrations = false)]
async fn a_guardian_chooses_the_schools_method_from_a_list_and_nothing_else_is_kept(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app_with_methods(pool).await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let (_, me) = app.call(Method::GET, "/v1/me", Some(&ana), None).await;
    // The list a family is offered: by subject, the national curriculum first.
    assert_eq!(
        me["school_methods"],
        json!([{
            "subject": "math",
            "family_subject": "matematica",
            "methods": [
                {
                    "id": "minedu",
                    "name": "Currículo nacional (ejemplo)",
                    "for_families": "Ejemplo: en clase usan los cuadernos de trabajo que reparte el Estado."
                },
                {
                    "id": "fichas",
                    "name": "Método de las fichas (ejemplo)",
                    "for_families": "Ejemplo: en clase cuentan con fichas y dibujan barras antes de escribir la operación."
                }
            ]
        }])
    );
    let children = format!("/v1/families/{}/children", me["family_id"].as_str().unwrap());
    let consents =
        json!({ "voice": true, "memory": false, "transcripts": false, "policy_version": "2026-12" });
    let named = |name: &str, methods: Value| json!({ "nickname": name, "school_methods": methods });

    // Chosen as the child is added, and read back.
    let mut added = named("Mateo", json!({ "math": "fichas" }));
    added["consents"] = consents.clone();
    let (status, child) = app.call(Method::POST, &children, Some(&ana), Some(added)).await;
    assert_eq!(status, StatusCode::CREATED, "{child}");
    assert_eq!(child["school_methods"], json!({ "math": "fichas" }));
    let path = format!("/v1/children/{}", child["id"].as_str().unwrap());
    let put = |body: Value| app.call(Method::PUT, &path, Some(&ana), Some(body));

    // Left out of a change it keeps its value: an app that does not know the
    // field erases nothing.
    let (status, kept) = put(json!({ "nickname": "Mateo", "grade": "P2" })).await;
    assert_eq!((status, &kept["school_methods"]), (StatusCode::OK, &json!({ "math": "fichas" })), "{kept}");
    // Another method of the list.
    let (_, changed) = put(named("Mateo", json!({ "math": "minedu" }))).await;
    assert_eq!(changed["school_methods"], json!({ "math": "minedu" }));
    // «No lo sé»: null, nothing chosen, or the subject left empty.
    for none in [json!(null), json!({}), json!({ "math": null }), json!({ "math": "" })] {
        put(named("Mateo", json!({ "math": "fichas" }))).await;
        let (status, cleared) = put(named("Mateo", none.clone())).await;
        assert_eq!((status, &cleared["school_methods"]), (StatusCode::OK, &Value::Null), "{none}");
    }
    let (_, read) = app.call(Method::GET, &path, Some(&ana), None).await;
    assert_eq!(read["child"]["school_methods"], Value::Null);
    let chosen = "select count(*) from children where school_methods is not null";
    assert_eq!(app.count(chosen).await, 0);

    // Only a method of the list, for a subject that has methods: a school's
    // name, or anything else a person could type, is refused and never kept.
    for refused in [
        json!({ "math": "otro" }),
        json!({ "math": "Colegio de Ejemplo" }),
        json!({ "ciencia": "fichas" }),
        json!({ "matematica": "fichas" }),
        json!({ "math": ["fichas"] }),
        json!("fichas"),
    ] {
        let (status, body) = put(named("Mateo", refused.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}: {body}");
        let mut another = named("Lucía", refused.clone());
        another["consents"] = consents.clone();
        let (status, body) = app.call(Method::POST, &children, Some(&ana), Some(another)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}: {body}");
    }
    assert_eq!(app.count("select count(*) from children").await, 1, "a refused child is not made");
    assert_eq!(app.count(chosen).await, 0);
}

#[sqlx::test(migrations = false)]
async fn a_plan_for_a_child_with_a_method_carries_its_guide_and_the_words_of_the_class(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app_with_methods(pool).await;
    let child = child_taught_with(&app, "ana@example.org", "P4", Some("fichas")).await;
    let token = plain_session(&app, &child).await;

    // The planner reads the method with the student, its summary and its
    // words, and none of its guides: those go to the tutor, under the skills
    // the plan chose.
    let (_, read) = last_plan(&app);
    assert_eq!(
        read["student"]["school_method"],
        json!({
            "name": "Método de las fichas (ejemplo)",
            "summary": "Ejemplo: primero con fichas, después con un dibujo de barras y al final con números.",
            "vocabulary": { "llevar": "reagrupar", "prestar": "desagrupar" }
        })
    );
    assert!(!read.to_string().contains("cada fracción es un trozo"), "{read}");
    assert!(read["family_objective"].is_null(), "nothing was asked for: {read}");

    // The tutor is told the method with the student's profile...
    let told = instructions(&app, &token).await;
    let profile =
        format!("The student's name is Mateo. School grade: P4. They like: football.\n{TOLD_THE_METHOD}");
    assert!(told.starts_with(&profile), "{told}");
    // ...and, under the skill its plan works on, how that method teaches it.
    let guide = format!(
        "- Work on fractions.add: Started last week. Start with: Half a pitch plus a quarter?\n  {SCHOOL_LABEL} \
         «Ejemplo: cada fracción es un trozo de una barra del mismo largo; se juntan los trozos y se cuentan.» \
         On the board: «fraction_bars con dos barras iguales, una partida en cuartos.» Avoid: «Ejemplo: no \
         empieces por la regla escrita.»\n- Approach: One step at a time."
    );
    assert!(told.contains(&guide), "{told}");
    // Its sources and its state are the team's, and the stored plan keeps no guide.
    for kept_back in ["example.org", "Fuente inventada", "curado", "borrador"] {
        assert!(!told.contains(kept_back), "{kept_back}: {told}");
    }
    let stored: Value =
        sqlx::query_scalar("select brief from session_briefs").fetch_one(&app.state.pool).await.unwrap();
    assert!(!stored.to_string().contains("cada fracción es un trozo"), "{stored}");
    // A plan finished after the tutor started carries the guide the same way.
    sqlx::query("update session_briefs set sent_at_start = false").execute(&app.state.pool).await.unwrap();
    let (_, late) =
        app.call(Method::POST, "/v1/agent/session/turns", Some(&token), Some(json!({ "turns": [] }))).await;
    assert!(late["plan"].as_str().unwrap().contains(&guide), "{late}");
    // The method has a guide for what was planned: nothing is missing.
    assert_eq!(app.count("select count(*) from method_gaps").await, 0);

    // In a session the engine runs there is no plan to follow, and the tutor
    // is still told how the student's school teaches.
    let (_, token) = engine_session(&app, &child, fractions("homework")).await;
    eventually("the engine's session has its plan", || async {
        app.count("select count(*) from session_briefs").await == 2
    })
    .await;
    let told = instructions(&app, &token).await;
    assert!(told.starts_with(&profile), "{told}");
    assert!(!told.contains("How their school teaches") && !told.contains("Work on"), "{told}");
    assert_eq!(
        app.count("select count(*) from method_gaps").await,
        0,
        "its plan is not followed, nor counted"
    );
}

#[sqlx::test(migrations = false)]
async fn without_a_method_the_plan_has_no_guide_and_what_it_works_on_is_counted(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app_with_methods(pool).await;
    let child = child_taught_with(&app, "ana@example.org", "P4", None).await;
    let token = plain_session(&app, &child).await;

    // Nothing of a method reaches the planner or the tutor.
    let (_, read) = last_plan(&app);
    assert!(read["student"].get("school_method").is_none(), "{read}");
    let told = instructions(&app, &token).await;
    assert!(told.contains("- Work on fractions.add: Started last week."), "{told}");
    for absent in ["Their school teaches", "How their school teaches", "On the board:"] {
        assert!(!told.contains(absent), "{absent}: {told}");
    }
    // The skill its plan works on is counted under no method, plan after plan.
    assert_eq!(gaps(&app).await, [gap("desconocido", "fractions.add", 1)]);
    plain_session(&app, &child).await;
    assert_eq!(gaps(&app).await, [gap("desconocido", "fractions.add", 2)]);
    // A method that has no guide for it, nor a base that has, counts it as its own.
    let national = child_taught_with(&app, "bea@example.org", "P4", Some("minedu")).await;
    let token = plain_session(&app, &national).await;
    assert!(!instructions(&app, &token).await.contains("How their school teaches"));
    assert_eq!(gaps(&app).await, [gap("desconocido", "fractions.add", 2), gap("minedu", "fractions.add", 1)]);

    // The team reads what to curate next, the most asked for first.
    let (status, view) = app.admin(Method::GET, "/v1/metrics/method-gaps", None).await;
    assert_eq!(status, StatusCode::OK, "{view}");
    let rows = view["gaps"].as_array().unwrap();
    assert_eq!(rows.len(), 2, "{view}");
    assert_eq!(
        (&rows[0]["method"], &rows[0]["skill_id"], &rows[0]["skill"], &rows[0]["plans"]),
        (&json!("desconocido"), &json!("fractions.add"), &json!("Suma de fracciones"), &json!(2))
    );
    assert_eq!((&rows[1]["method"], &rows[1]["plans"]), (&json!("minedu"), &json!(1)));
    assert!(rows.iter().all(|row| row["last_at"].as_str().is_some_and(|at| at.ends_with('Z'))), "{view}");
    // Only the team: a family's token is refused, and so is no token.
    let family = app.sign_in("ana@example.org", "Ana").await;
    let path = "/v1/metrics/method-gaps";
    assert_eq!(app.call(Method::GET, path, Some(&family), None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(app.call(Method::GET, path, None, None).await.0, StatusCode::UNAUTHORIZED);
    // The table holds a method's id, a skill's, a count and a time: nothing of a child.
    let columns: Vec<String> = sqlx::query_scalar(
        "select column_name::text from information_schema.columns where table_name = 'method_gaps' order by 1",
    )
    .fetch_all(&app.state.pool)
    .await
    .unwrap();
    assert_eq!(columns, ["last_at", "method_id", "plans", "skill_id"]);
}

#[sqlx::test(migrations = false)]
async fn the_familys_topic_gets_its_schools_guide_whatever_the_plan_works_on(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app_with_methods(pool).await;
    // What the teacher guides say of the clock's skill, for the child without a method.
    let explained = "Que diga primero la hora y después los minutos.";
    let explanations = json!({
        "formato": 1,
        "explicaciones": { "reloj": { "texto": explained, "fuentes": [] } },
        "habilidades": [{ "id": CLOCK, "explicacion": "reloj" }]
    });
    app.state.explanations = Arc::new(Explanations::parse(explanations.to_string().as_bytes()).unwrap());
    app.router = http::router(app.state.clone());
    // A first grader asked to explore the clock, which the catalog puts in fourth grade.
    let clock = json!({ "kind": "explore", "subject": "matematica", "topic": "Leer la hora en el reloj", "due": null });
    let header = format!("- The topic the family asked for is the skill {CLOCK}:");

    // With a method: no clock skill is offered to the plan, which works on
    // another, and the school's way with the clock still reaches the tutor.
    let child = child_taught_with(&app, "ana@example.org", "P1", Some("fichas")).await;
    let token = session_for(&app, &child, clock.clone()).await;
    let (_, read) = last_plan(&app);
    let offered: Vec<&str> =
        read["candidates"].as_array().unwrap().iter().map(|one| one["skill_id"].as_str().unwrap()).collect();
    assert_eq!(offered, ["longitud.comparar-largos", "numeros.contar-hasta-10", "fractions.add"], "{read}");
    // With the objective, the planner is given the subject's whole catalog to
    // name the topic's skill from; the session keeps what the family asked.
    assert_eq!(
        read["family_objective"]["catalog"],
        json!(["fractions.add", "longitud.comparar-largos", "numeros.contar-hasta-10", CLOCK])
    );
    let asked: Value =
        sqlx::query_scalar("select objective from sessions").fetch_one(&app.state.pool).await.unwrap();
    assert_eq!(asked, clock);
    let told = instructions(&app, &token).await;
    let guide = format!(
        "{header}\n  {TOPIC_LABEL} «Ejemplo: la aguja corta dice la hora y la larga cuenta de cinco en cinco \
         alrededor del reloj.» On the board: «clock con la aguja larga en el 12 y después en el 6.» Avoid: \
         «Ejemplo: no pases a los minutos sueltos antes de contar de cinco en cinco.»\n  {EXPLANATION_LABEL} \
         «{explained}»\n- Work on longitud.comparar-largos: Ready. Start with: Which is longer?"
    );
    assert!(told.contains(&guide), "{told}");
    // Its strand's guide is the school's way: only the planned skill it has nothing for is missing.
    assert_eq!(gaps(&app).await, [gap("fichas", "longitud.comparar-largos", 1)]);
    // The plan keeps the catalog's id for the topic.
    let stored: Value =
        sqlx::query_scalar("select brief from session_briefs").fetch_one(&app.state.pool).await.unwrap();
    assert_eq!(stored["topic_skill_id"], CLOCK);

    // Without a method: what the teacher guides say of it, and the topic's
    // skill counted with the planned one under no method.
    let other = child_taught_with(&app, "bea@example.org", "P1", None).await;
    let token = session_for(&app, &other, clock).await;
    let told = instructions(&app, &token).await;
    let national =
        format!("{header}\n  {EXPLANATION_LABEL} «{explained}»\n- Work on longitud.comparar-largos: Ready.");
    assert!(told.contains(&national), "{told}");
    assert!(!told.contains("How their school teaches"), "{told}");
    assert_eq!(
        gaps(&app).await,
        [
            gap("desconocido", "longitud.comparar-largos", 1),
            gap("desconocido", CLOCK, 1),
            gap("fichas", "longitud.comparar-largos", 1)
        ]
    );
    // What the family typed is in no count: only ids of the catalog are.
    let typed = "select count(*) from method_gaps where skill_id not in (select id from skills)";
    assert_eq!(app.count(typed).await, 0);
}

#[sqlx::test(migrations = false)]
async fn how_their_class_does_it_is_a_fact_every_later_plan_reads(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app_with_methods(pool).await;
    let child = child_taught_with(&app, "ana@example.org", "P4", None).await;
    app.consent(&child, "memory", true).await;
    // What a review kept of how the class adds, and newer memories that
    // would push it out of the latest ones a plan reads.
    sqlx::query(
        "insert into memories (id, child_id, kind, content, created_at)
         select gen_random_uuid(), $1::uuid, 'fact', 'En su clase suman canjeando decenas.', now()
         union all
         select gen_random_uuid(), $1::uuid, 'struggle', 'Struggle number ' || n, now() + make_interval(secs => n)
         from generate_series(1, 10) n",
    )
    .bind(&child)
    .execute(&app.state.pool)
    .await
    .unwrap();

    plain_session(&app, &child).await;
    let (_, read) = last_plan(&app);
    let memories = read["memories"].as_array().unwrap();
    assert!(
        memories
            .iter()
            .any(|memory| memory["kind"] == "fact"
                && memory["content"] == "En su clase suman canjeando decenas."),
        "{read}"
    );
}

#[sqlx::test(migrations = false)]
async fn a_package_without_methods_offers_none_and_changes_nothing(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    store_catalog(&app).await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let (_, me) = app.call(Method::GET, "/v1/me", Some(&ana), None).await;
    assert_eq!(me["school_methods"], json!([]), "nothing to choose from");
    // No method can be chosen, and «No lo sé» is still a child's profile.
    let children = format!("/v1/families/{}/children", me["family_id"].as_str().unwrap());
    let consents =
        json!({ "voice": true, "memory": false, "transcripts": false, "policy_version": "2026-12" });
    let profile = |methods: Value| json!({ "nickname": "Mateo", "grade": "P4", "school_methods": methods, "consents": consents });
    let (status, refused) =
        app.call(Method::POST, &children, Some(&ana), Some(profile(json!({ "math": "fichas" })))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    let (status, child) = app.call(Method::POST, &children, Some(&ana), Some(profile(json!(null)))).await;
    assert_eq!(status, StatusCode::CREATED, "{child}");
    assert_eq!(child["school_methods"], Value::Null);

    // Its plan is asked for and told as it always was, and nothing is counted.
    let token = plain_session(&app, child["id"].as_str().unwrap()).await;
    let (_, read) = last_plan(&app);
    assert!(read["student"].get("school_method").is_none(), "{read}");
    let told = instructions(&app, &token).await;
    assert!(
        told.starts_with("The student's name is Mateo. School grade: P4.\n\nPlan for this session"),
        "{told}"
    );
    assert!(!told.contains("school teaches"), "{told}");
    assert_eq!(app.count("select count(*) from method_gaps").await, 0);
}
