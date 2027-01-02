//! Authored practice uses only synthetic tokens and a toy skill here.

use super::*;
use aule_platform::{
    engine::lesson::{Bank, Manifest},
    learning::Skill,
};
use std::fs;

fn catalog() -> Vec<Skill> {
    vec![
        serde_json::from_value(json!({"id":"mock.item","name":"Alpha","grade":"P4","subject":"math"}))
            .unwrap(),
    ]
}

fn fixture(mutate: impl FnOnce(&mut Value, &mut Value, &mut Value)) -> Result<Bank, String> {
    let dir = std::env::temp_dir().join(format!("aule-practice-{}", uuid::Uuid::now_v7()));
    let root = dir.join("items");
    fs::create_dir_all(&root).unwrap();
    let mut manifest = json!({"path":"items","grades":["P4"],"program":"test.json"});
    let mut program = json!({
        "formato":1,"idioma":"es-PE",
        "lineas":{"offer":"Try {skill}?","ready":"Ready?","check":"Check","right":"Right","assisted":"With help",
            "retry":"Retry","help":"Help","unsure":"Again?","decline":"Your turn.","finish":"Done","revisit":"Later","stop":"Bye","skip":"Skip"},
        "lectores":{"yes":["yes"],"no":["no"],"next":["go"],"help":["help"],"skip":["skip"],"repeat":["again"],
            "stop":["stop"],"change":["switch"],"posicion_1":["first"],"posicion_2":["second"],"posicion_3":["third"],
            "posicion_4":["fourth"],"opcion":["choice"],"excluye":["except"]}
    });
    let mut items = (1..=6)
        .map(|n| {
            json!({
                "id":format!("mock.item/{n}"),"habilidad":"mock.item","enunciado":format!("Code {n}?"),
                "respuesta":"13","pistas":["A","B"],"solucion":"Worked","reto":n==3 || n==4
            })
        })
        .collect::<Vec<_>>();
    items[1]["opciones"] = json!(["14", "13"]);
    items[1]["lecturas"] = json!([["green"], ["gold"]]);
    items[4]["en_casa"] = json!(true);
    items[5]["abierta"] = json!(true);
    items[5]["criterio"] = json!("Rubric");
    let mut file = json!({"grado":"P4","tareas":items,"rutas":[{
        "habilidad":"mock.item","alias":["Orbit"],"ejemplo":"Sample","error":"Contrast",
        "pizarra":{"title":"Chart","drawing":{"kind":"dot_array","rows":2,"columns":3}}
    }]});
    mutate(&mut manifest, &mut program, &mut file);
    fs::write(root.join("test.json"), program.to_string()).unwrap();
    fs::write(root.join("p4.json"), file.to_string()).unwrap();
    let spec: Manifest = serde_json::from_value(manifest).unwrap();
    let result = Bank::load(&dir, &spec, &catalog());
    fs::remove_dir_all(&dir).unwrap();
    result
}

#[test]
fn validates_every_declared_task_and_simulates_real_replies() {
    let bank = fixture(|_, _, _| {}).unwrap();
    assert_eq!(bank.counts(), (6, 4, 1));
    assert_eq!(bank.check_routes().unwrap(), 7);
    let old = fixture(|manifest, _, file| {
        manifest.as_object_mut().unwrap().remove("program");
        file.as_object_mut().unwrap().remove("rutas");
    })
    .unwrap();
    assert!(!old.active());
    assert_eq!(old.counts(), (6, 4, 0));
    assert!(fixture(|m, _, _| m["path"] = json!("gone")).is_err());
    assert!(fixture(|m, _, _| m["path"] = json!("../items")).is_err());
    assert!(fixture(|m, _, _| m["grades"] = json!(["P4", "P4"])).is_err());
    assert!(fixture(|_, p, _| p["lectores"]["yes"] = json!(["no"])).is_err());
    // The line that says an answer back is optional, and useless without its answer.
    assert!(fixture(|_, p, _| p["lineas"]["confirm"] = json!("Is it {answer}?")).is_ok());
    for line in ["Is it?", "Is it {answer} or {other}?"] {
        assert!(fixture(|_, p, _| p["lineas"]["confirm"] = json!(line)).is_err());
    }
    assert!(fixture(|_, _, f| f["tareas"][2]["id"] = json!("mock.item/2")).is_err());
    assert!(fixture(|_, _, f| f["tareas"][1]["respuesta"] = json!("15")).is_err());
    assert!(fixture(|_, _, f| f["tareas"][3]["en_casa"] = json!(true)).is_err());
    assert!(fixture(|_, _, f| f["tareas"][2]["enunciado"] = json!("Code 1?")).is_err());
    assert!(fixture(|_, _, f| f["rutas"][0]["pizarra"]["drawing"]["answer"] = json!(true)).is_err());
    assert!(fixture(|_, _, f| f["rutas"][0]["pizarra"]["drawing"]["columns"] = json!(100)).is_err());
    assert!(fixture(|_, _, f| f["rutas"] = json!([])).is_err());
}

pub(super) fn enable(app: &mut App, enabled: bool) {
    Arc::make_mut(&mut app.state.config).skill_practice = enabled;
    app.state.practice_bank = Arc::new(fixture(|_, _, _| {}).unwrap());
    app.router = http::router(app.state.clone());
}

async fn setup(pool: PgPool, enabled: bool) -> (App, String) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    enable(&mut app, enabled);
    aule_platform::learning::upsert_skills(&app.state.db, &catalog()).await.unwrap();
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    (app, child)
}

fn ask() -> Value {
    json!({"kind":"explore","subject":"matematica","topic":"Orbit"})
}

async fn join(app: &App, token: &str) -> Value {
    let (status, start) = app.call(Method::GET, "/v1/agent/session?homework=1", Some(token), None).await;
    assert_eq!(status, StatusCode::OK, "{start}");
    assert_eq!(start["skill_practice"], true);
    assert!(start["homework"].is_null() && start["first_session"].is_null());
    start["script"].clone()
}

async fn post(app: &App, token: &str, body: Value) -> Value {
    let (status, reply) = app.call(Method::POST, "/v1/agent/session/said", Some(token), Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{reply}");
    reply
}

#[sqlx::test(migrations = false)]
async fn three_items_reconnect_retry_assistance_and_a_real_handoff(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    let (room, token) = engine_session(&app, &child, ask()).await;
    assert_eq!(room["engine"], true);
    let id = room["session_id"].as_str().unwrap();
    let script = join(&app, &token).await;
    assert_eq!(script["revision"], 0);
    assert_eq!(said_in(&script), "Try Alpha?");
    let contract = visual_contract();
    assert_lines(&contract, &script["lines"]);
    let reply = post(&app, &token, json!({"said":"yes","revision":0})).await;
    assert_lines(&contract, &reply["lines"]);
    assert_eq!(reply["lines"][0]["show"]["kind"], "dot_array");
    let first = post(&app, &token, json!({"said":"go","revision":1})).await;
    assert_eq!(said_in(&first), "Code 1?");
    assert_eq!(join(&app, &token).await, first);
    let blocked =
        app.admin(Method::POST, &format!("/v1/sessions/{id}/answers"), Some(json!({"answer":"13"}))).await;
    assert_eq!(blocked.0, StatusCode::CONFLICT);
    let wrong = post(&app, &token, json!({"said":"15","revision":2})).await;
    assert_eq!(said_in(&wrong), "Retry | A");
    let tap = json!({"said":"13","revision":3});
    let (a, b) = tokio::join!(post(&app, &token, tap.clone()), post(&app, &token, tap));
    for r in [&a, &b] {
        assert_eq!(r["revision"], 4);
        assert!(said_in(r).ends_with("Code 2?"));
        assert_lines(&contract, &r["lines"]);
    }
    assert_eq!(
        app.count("select count(*) from attempts where not correct and credit=0.5 and hints=1").await,
        1
    );
    let next = post(&app, &token, json!({"said":"gold","revision":4})).await;
    assert_eq!(said_in(&next), "Right | Check | Code 3?");
    assert_eq!(app.count("select count(*) from attempts where correct and choice").await, 1);
    let done = post(&app, &token, json!({"said":"trece","revision":5})).await;
    assert_eq!(done["resume"], true, "{done}");
    assert_eq!(done["right"], true);
    assert_eq!(done["closed"], false);
    assert_eq!(post(&app, &token, json!({"said":"13","revision":5})).await["resume"], true);
    assert_eq!(
        app.count("select count(*) from attempts where item_revision is not null and source='tutor'").await,
        3
    );
    assert_eq!(app.count("select count(*) from sessions where not engine and status='active'").await, 1);
    assert_eq!(app.count("select count(*) from sessions where engine_start::text like '%trece%'").await, 0);
    assert_eq!(app.count("select count(*) from memories").await, 0);
    let (status, normal) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(normal["script"].is_null());
    assert_eq!(
        app.call(Method::POST, "/v1/agent/session/end", Some(&token), Some(json!({}))).await.0,
        StatusCode::NO_CONTENT
    );
    let (_, next_token) = engine_session(&app, &child, ask()).await;
    join(&app, &next_token).await;
    for (i, text) in ["yes", "go", "skip", "skip"].iter().enumerate() {
        let reply = post(&app, &next_token, json!({"said":text,"revision":i})).await;
        if i == 3 {
            assert!(said_in(&reply).ends_with("Code 4?"))
        }
    }
    let help = post(&app, &next_token, json!({"said":"help","revision":4})).await;
    assert_eq!(help["resume"], true);
    assert_eq!(said_in(&help), "Worked | Later");
    assert_eq!(app.count("select count(*) from attempts").await, 3);
}

#[sqlx::test(migrations = false)]
async fn honors_the_family_and_never_scores_a_decline_or_a_care_response(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    for objective in [
        Value::Null,
        json!({"kind":"homework","topic":"Orbit"}),
        json!({"kind":"exam_prep","topic":"Orbit"}),
        json!({"kind":"explore","topic":"Not Orbit"}),
        json!({"kind":"explore","subject":"other","topic":"Orbit"}),
    ] {
        let (room, _) = engine_session(&app, &child, objective).await;
        assert_eq!(room["engine"], false, "{room}");
    }
    let (_, token) = engine_session(&app, &child, ask()).await;
    join(&app, &token).await;
    let decline = post(&app, &token, json!({"said":"no","revision":0})).await;
    assert_eq!(decline["resume"], true);
    let (_, token) = engine_session(&app, &child, ask()).await;
    join(&app, &token).await;
    let care = post(&app, &token, json!({"said":"yes","cared":true,"revision":0})).await;
    assert_eq!(care["closed"], true);
    assert_eq!(care["lines"], json!([]));
    assert_eq!(app.count("select count(*) from attempts").await, 0);
}

#[sqlx::test(migrations = false)]
async fn disabled_practice_never_selects_the_program(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    let (room, _) = engine_session(&app, &child, ask()).await;
    assert_eq!(room["engine"], false);
}

#[sqlx::test(migrations = false)]
async fn a_follow_up_does_not_restart_the_example_or_drop_the_exercise(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    let (_, token) = engine_session(&app, &child, ask()).await;
    join(&app, &token).await;
    post(&app, &token, json!({"said":"yes","revision":0})).await;
    let explain = post(&app, &token, json!({"said":"help","revision":1})).await;
    assert_eq!(explain["converse"], "practice_example");
    assert_eq!(explain["lines"], json!([]));
    let first = post(&app, &token, json!({"said":"go","revision":2})).await;
    assert_eq!(said_in(&first), "Code 1?");
    let long =
        post(&app, &token, json!({"said":"I was trying to work it out in my head","revision":3})).await;
    assert!(long["resume"].is_null());
    assert_eq!(app.count("select count(*) from attempts").await, 0);
    assert_eq!(said_in(&join(&app, &token).await), "Code 1?");
    let right = post(&app, &token, json!({"said":"13","revision":4})).await;
    assert_eq!(right["right"], true);
    assert_eq!(app.count("select count(*) from attempts where correct and hints=0").await, 1);
}

#[sqlx::test(migrations = false)]
async fn reads_only_unresolved_turns_and_never_sends_a_key_or_scores_a_request(pool: PgPool) {
    use aule_platform::{engine::Intents, jev::Jev};
    use axum::{Json, Router, routing};
    use std::time::Duration;

    let (mut app, child) = setup(pool, true).await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (send, mut seen) = tokio::sync::mpsc::unbounded_channel();
    let endpoint = format!("http://{}/", listener.local_addr().unwrap());
    let service=Router::new().route("/",routing::post(move |Json(body):Json<Value>| async move {
        send.send(body["state"].clone()).unwrap();
        let label=match body["state"]["utterance"].as_str().unwrap() {
            "Give me a minute" => "wait",
            "First I drew circles" => "listen",
            "late" => { tokio::time::sleep(Duration::from_millis(500)).await; "help" }
            _ => "help",
        };
        let mut p=body["questions"]["want"]["criteria"].clone();
        for (k,v) in p.as_object_mut().unwrap() { *v=json!(u8::from(k==label)); }
        Json(json!({"model":body["model"],"answers":{"want":{"type":"choice","choice":label,"probabilities":p,"confidence":1.0}}}))
    }));
    let server = tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
    app.state.intents = Intents::with(Jev::at(endpoint, "fake".into(), Duration::from_millis(200)));
    app.router = http::router(app.state.clone());
    let (_, token) = engine_session(&app, &child, ask()).await;
    join(&app, &token).await;
    post(&app, &token, json!({"said":"yes","revision":0})).await;
    let start = post(&app, &token, json!({"said":"go","revision":1})).await;
    assert_eq!(start["check_in"], true);
    for (n, (words, kind)) in [
        ("Give me a minute", "practice_wait"),
        ("First I drew circles", "practice_listen"),
        ("No entiendo el 13", "practice_clue"),
    ]
    .iter()
    .enumerate()
    {
        let received = post(&app, &token, json!({"said":words,"revision":n+2})).await;
        assert_eq!(received["converse"], *kind, "{received}");
        assert!(received["check_in"].is_null());
        assert_eq!(seen.try_recv().unwrap(), json!({"stage":"practice","utterance":words}));
        if n == 0 {
            assert!(join(&app, &token).await["check_in"].is_null());
        }
        if n == 2 {
            assert_eq!(received["practice_focus"], "Code 1?\nA");
        } else {
            assert!(received["practice_focus"].is_null());
        }
    }
    post(&app, &token, json!({"said":"Please explain","revision":4})).await;
    assert_eq!(app.count("select count(*) from attempts").await, 0);
    let ok = post(&app, &token, json!({"said":"13","revision":5})).await;
    assert_eq!(ok["right"], true);
    assert_eq!(app.count("select count(*) from attempts where not correct and hints=1").await, 1);
    let late = post(&app, &token, json!({"said":"late","revision":6})).await;
    assert_eq!(said_in(&late), "Again?");
    assert_eq!(seen.try_recv().unwrap()["utterance"], "late");
    let exit = post(&app, &token, json!({"said":"gold","revision":7})).await;
    assert!(exit["check_in"].is_null());
    let care = post(&app, &token, json!({"said":"never send","revision":8,"cared":true})).await;
    assert_eq!(care["closed"], true);
    assert!(seen.try_recv().is_err());
    server.abort();
}

// Regression after #705. A right answer said with doubt or while working it out
// was never graded, and the second one handed the class back.
#[sqlx::test(migrations = false)]
async fn a_spoken_answer_is_chosen_among_those_said_and_counts_once_it_is_sure(pool: PgPool) {
    use aule_platform::{engine::Intents, jev::Jev};
    use axum::{Json, Router, routing};
    use std::time::Duration;

    let (mut app, child) = setup(pool, true).await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (send, mut seen) = tokio::sync::mpsc::unbounded_channel();
    let endpoint = format!("http://{}/", listener.local_addr().unwrap());
    let service = Router::new().route(
        "/",
        routing::post(move |Json(body): Json<Value>| async move {
            send.send(body.clone()).unwrap();
            let (label, p) = match body["state"]["utterance"].as_str().unwrap() {
                "¿Es 31?" => ("31", 0.8),
                "así es" => ("31", 1.0),
                _ => ("13", 1.0),
            };
            let pick = |name: &str, label: &str, p: f64| {
                let mut found = body["questions"][name]["criteria"].clone();
                for (key, value) in found.as_object_mut().unwrap() {
                    *value = json!(if key == label {
                        p
                    } else if key.starts_with("no_") {
                        1.0 - p
                    } else {
                        0.0
                    });
                }
                json!({"type":"choice","choice":label,"probabilities":found,"confidence":p})
            };
            let answers = json!({"want":pick("want", "listen", 1.0),"answer":pick("answer", label, p)});
            Json(json!({"model":body["model"],"answers":answers}))
        }),
    );
    let server = tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
    app.state.intents = Intents::with(Jev::at(endpoint, "fake".into(), Duration::from_secs(2)));
    app.state.practice_bank =
        Arc::new(fixture(|_, p, _| p["lineas"]["confirm"] = json!("Is it {answer}?")).unwrap());
    app.router = http::router(app.state.clone());
    let (room, token) = engine_session(&app, &child, ask()).await;
    join(&app, &token).await;
    for (i, text) in ["yes", "go"].iter().enumerate() {
        post(&app, &token, json!({"said":text,"revision":i})).await;
    }
    let options = |body: &Value| {
        let criteria = body["questions"]["answer"]["criteria"].as_object().unwrap();
        criteria.keys().cloned().collect::<Vec<_>>()
    };

    let asked = post(&app, &token, json!({"said":"¿Es 31?","revision":2})).await;
    assert_eq!(said_in(&asked), "Is it 31?");
    assert_eq!(asked["lines"][0]["choices"]["options"], json!(["Sí", "No"]));
    assert!(asked["check_in"].is_null());
    assert_lines(&visual_contract(), &asked["lines"]);
    assert_eq!(join(&app, &token).await, asked);
    // Only what was said and the answers in it: never the key.
    let sent = seen.try_recv().unwrap();
    assert_eq!(sent["state"], json!({"stage":"practice","utterance":"¿Es 31?"}));
    assert_eq!(options(&sent), ["31", "no_final_answer"]);
    assert!(!sent.to_string().contains("13"));
    assert_eq!(app.count("select count(*) from attempts").await, 0);

    // Agreeing in other words confirms it, and a wrong answer stays wrong.
    let wrong = post(&app, &token, json!({"said":"así es","revision":3})).await;
    assert_eq!(said_in(&wrong), "Retry | A");
    let sent = seen.try_recv().unwrap();
    assert_eq!(sent["state"]["tutor_asked"], "Is your answer 31?");
    assert_eq!(options(&sent), ["31", "no_final_answer"]);

    let sum = "7 más 4 son 11, entonces 13";
    let solved = post(&app, &token, json!({"said":sum,"revision":4})).await;
    assert_eq!(solved["right"], true, "{solved}");
    assert_eq!(options(&seen.try_recv().unwrap()), ["11", "13", "no_final_answer"]);
    assert_eq!(app.count("select count(*) from attempts where not correct and credit=0.5").await, 1);
    assert_eq!(app.count("select count(*) from attempts").await, 1);

    // Under a clue, the screen does not draw the options of the question again.
    let step = format!("/v1/sessions/{}/step", room["session_id"].as_str().unwrap());
    let (_, shown) = app.admin(Method::GET, &step, None).await;
    assert_eq!(shown["choices"]["options"], json!(["14", "13"]), "{shown}");
    let clue = post(&app, &token, json!({"said":"14","revision":5})).await;
    assert_eq!(said_in(&clue), "Retry | A");
    assert!(clue["lines"][1]["choices"].is_null(), "{clue}");
    let (_, shown) = app.admin(Method::GET, &step, None).await;
    assert!(shown["card"].is_object() && shown["choices"].is_null(), "{shown}");

    // With none named it chooses among those on the screen, all told the same way.
    let solved = post(&app, &token, json!({"said":"la que es menor","revision":6})).await;
    assert_eq!(solved["right"], true, "{solved}");
    let sent = seen.try_recv().unwrap();
    let criteria = &sent["questions"]["answer"]["criteria"];
    assert_eq!(criteria.as_object().unwrap().len(), 3, "{criteria}");
    assert_eq!(criteria["14"].as_str().unwrap().replace("14", "13"), criteria["13"]);
    assert_eq!(app.count("select count(*) from attempts where not correct and credit=0.5").await, 2);
    server.abort();
}

// Regression after #702. Reuse the public toy lesson and the test bank title.
#[sqlx::test(migrations = false)]
async fn typed_practice_topic_matches_the_catalog_after_compatibility_normalization(pool: PgPool) {
    let (mut app, child) = setup(pool, true).await;
    app.state.practice_bank = Arc::new(
        fixture(|_, _, f| {
            f["rutas"][0]["alias"] = json!(["Ｏrbit Ⅲ"]);
        })
        .unwrap(),
    );
    app.router = http::router(app.state.clone());
    for text in ["Ｏrbit Ⅲ", "Orbit III"] {
        let (_, token) = engine_session(&app, &child, json!({"kind":"explore","topic":text})).await;
        assert_eq!(join(&app, &token).await["lines"][0]["say"], "Try Alpha?");
    }
}

#[sqlx::test(migrations = false)]
async fn only_an_exact_eligible_exploration_can_narrow_a_course_request(pool: PgPool) {
    let (mut app, child) = setup(pool, true).await;
    let title = test_bank().tema.clone();
    let topic = format!("Orbit {title}");
    app.state.practice_bank = Arc::new(
        fixture(|_, _, f| {
            f["rutas"][0]["alias"] = json!([title, topic]);
        })
        .unwrap(),
    );
    app.router = http::router(app.state.clone());

    let (_, token) = engine_session(&app, &child, json!({"kind":"explore","topic":topic})).await;
    assert_eq!(join(&app, &token).await["lines"][0]["say"], "Try Alpha?");
    for (kind, text) in [
        ("explore", title),
        ("explore", format!("Other {topic}")),
        ("homework", topic.clone()),
        ("exam_prep", topic.clone()),
    ] {
        let (room, token) = engine_session(&app, &child, json!({"kind":kind,"topic":text})).await;
        assert_eq!(room["engine"], true, "{room}");
        let (status, start) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
        assert_eq!(status, StatusCode::OK, "{start}");
        assert!(start["skill_practice"].is_null(), "{start}");
    }
    Arc::make_mut(&mut app.state.config).skill_practice = false;
    app.router = http::router(app.state.clone());
    let (room, token) = engine_session(&app, &child, json!({"kind":"explore","topic":topic})).await;
    assert_eq!(room["engine"], true, "{room}");
    let (status, start) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK, "{start}");
    assert!(start["skill_practice"].is_null(), "{start}");
}
