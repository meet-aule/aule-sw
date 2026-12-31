//! Synthetic first meeting. The program below is invented for the tests.
//! The Math protocol also works with an empty exercise bank.

use super::*;
use aule_platform::engine::first::Program;
use std::fs;

pub(super) fn lines(key: &str) -> Value {
    json!({"6_17":[key]})
}
fn groups(names: &[&str]) -> Value {
    Value::Object(names.iter().map(|key| (key.to_string(), lines(key))).collect())
}

fn interview(id: &str) -> Value {
    json!({
        "casillas":[{"id":id,"tipo":"lista","max":2,"requerida":true,"valores":[
            {"id":"quartz","dice":"quartz","significa":"Quartz","palabras":["cuarzo"]},
            {"id":"mica","dice":"mica","significa":"Mica","palabras":["mica"]}
        ]}],
        "nodos":[{"id":id,"llena":id,"cuando":{"casilla":id,"estado":"desconocida"},
            "prioridad":1,"pregunta":{"6_8":["Small?"],"9_12":[format!("{id}?")],"13_17":["Large?"]},
            "repregunta":lines("Retry?"),
            "opciones":{"6_17":[{"texto":"First","valor":"quartz"},{"texto":"Second","valor":"mica"}]}}],
        "memorias":[{"tipo":"preference","cuando":{"casilla":id,"estado":"llena"},
            "texto":format!("{id} {{{id}}}.")}]
    })
}

/// The questions are codes so a screen can identify the item and level
/// without knowing its key. Each asks for the same number. A file `change` is
/// given as null is one the package may leave out: it is written once filled.
pub(super) fn fixture(mut change: impl FnMut(&str, &mut Value)) -> Result<Program, String> {
    let dir = std::env::temp_dir().join(format!("aule-synthetic-{}", uuid::Uuid::now_v7()));
    let root = dir.join("interview");
    fs::create_dir_all(root.join("t2/items")).unwrap();
    let mut write = |path: &str, mut value: Value| {
        change(path, &mut value);
        if !value.is_null() {
            fs::write(root.join(path), value.to_string()).unwrap();
        }
    };
    let clock = json!({"rapport":{"referencia":8,"tope":9},"t1":{"referencia":4,"tope":5},
        "t2":{"tope":21},"sesion":{"tope":40},"items_por_competencia":4});
    let summary = json!({"inicio":"First", "seguimiento":"Later", "nivel":"{competencia} at {nivel}",
        "pendiente":"Incomplete", "siguiente":"Next", "sin_retos":"None yet"});
    write(
        "programa.json",
        json!({
            "formato":1,"fases":["rapport","t1","t2","despedida"],
            "reloj":{"6_8":clock,"9_12":clock,"13_17":clock},
            "apertura":lines("Synthetic AI"),"encuadre":lines("Intro"),"despedida":lines("Done"),
            "puentes":groups(&["rapport_a_t1","t1_a_t2","a_despedida"]),
            "situaciones":groups(&["parar","pausa","repite","por_que","silencio","broma","no_claro","tarea_propia",
                "empezar_ya","vuelve","turno_libre","continuar","fin_tiempo","olvidar","sin_mascota","sin_apodo"]),
            "lectores":{"parar":["terminar"],"malestar":["malestar"],"paso":["paso"],"no_sabe":["no sé"],
                "empezar_ya":["iniciar"],"tarea_propia":["ejercicio propio"],"incomodo":["aburrido"],
                "por_que":["por qué"],"repite":["otra vez","no se oye"],"si":["sí"],"no":["no"],"sin_apodo":["sin alias"],
                "parar_exacto":["fin"],"olvidar":["descarta todo"], "sin_mascota":["sin tema"],
                "sensible":["llamo","vivo","calle"],"negacion":["no"],"contraste":["pero","si"],
                "posicion_1":["primera"],"posicion_2":["segunda"],"posicion_3":["tercera"],"posicion_4":["cuarta"],
                "opcion":["opcion"],"excluye":["excepto"]},
            "acuses":groups(&["neutro","no_importa"]),"calendario":[],"pregunta_al_tutor":[],
            "resumen":{"es":summary,"en":summary}
        }),
    );
    write("rapport.json", interview("stone"));
    let mut t1 = interview("tile");
    t1["casillas"].as_array_mut().unwrap().push(json!({
    "id":"permiso_memoria","tipo":"opcion","requerida":true,
    "valores":[
        {"id":"si","dice":"yes","significa":"yes","palabras":[]},
        {"id":"no","dice":"no","significa":"no","palabras":[]}
    ]}));
    t1["nodos"].as_array_mut().unwrap().push(json!({"id":"permission","llena":"permiso_memoria",
        "cuando":{"casilla":"permiso_memoria","estado":"desconocida"},"prioridad":2,"pregunta":lines("Save?")}));
    write("t1.json", t1);
    let domains = ["red", "blue", "green", "pink"];
    let grades = ["P1", "P2", "P3", "P4", "P5", "P6", "S1", "S2", "S3", "S4", "S5"];
    let mut table = json!({});
    for (i, grade) in grades.iter().enumerate() {
        let mut items = Vec::new();
        for (level, offset) in [-2, -1, 0, 0, 1, 2].iter().enumerate() {
            let target = grades[(i as i32 + offset).clamp(0, 10) as usize];
            let part = if matches!(level, 0 | 1 | 3) { "completo" } else { "nucleo" };
            table[grade][format!("L{}", level + 1)] = json!(format!("{target}:{part}"));
        }
        for domain in domains {
            for (part, range) in [("nucleo", 0..4), ("completo", 4..7)] {
                for index in range {
                    let id = format!("t2-{}-{domain}-{index}", grade.to_lowercase());
                    for form in ["A", "B"] {
                        items.push(json!({
                            "id":format!("{id}-{}",form.to_lowercase()),"punto":grade,"competencia":domain,
                            "tramo":part,"forma":form,"paralelo_de":(form=="B").then(||format!("{id}-a")),
                            "enunciado":format!("{form} {grade} {domain} {part} {index}?"),
                            "respuesta":"8","tiempo_s":30,"habilidad":(domain=="blue").then_some("mock.item")
                        }));
                    }
                }
            }
        }
        write(&format!("t2/items/{}.json", grade.to_lowercase()), json!({"punto":grade,"items":items}));
    }
    write(
        "t2/pruebas.json",
        json!({
            "competencias":domains.map(|id|json!({"id":id,"nombre":id,"en":id})),
            "puntos_del_banco":grades, "tabla_por_grado":table,
            "lineas":groups(&["entrada","acuse","no_sabe","repregunta","cambio","cierre"]),
            "modelo":{"confianza":0.8,"dificultad_semilla":{"L1":-2.0,"L2":-1.0,"L3":0,"L4":0.7,"L5":1.5,"L6":2.5}}
        }),
    );
    write("t2/examen.json", Value::Null);
    let result = Program::load(&dir, "interview", &HashSet::from(["mock.item", "mock.second", "mock.third"]));
    fs::remove_dir_all(dir).unwrap();
    result
}

#[test]
fn the_loader_rejects_unplayable_content_before_a_session() {
    let program = fixture(|_, _| {}).unwrap();
    assert_eq!(program.check_routes().unwrap(), 11 * 3 * 2 * 3);
    // The curious student names the pet, and every line and challenge that names it plays.
    assert_eq!(fixture(named_pet).unwrap().check_routes().unwrap(), 11 * 3 * 2 * 3);
    // And so does the question about the challenges, before the goodbye.
    assert_eq!(fixture(friendly_end).unwrap().check_routes().unwrap(), 11 * 3 * 2 * 3);
    for (path, field, bad) in [
        ("rapport.json", "/nodos/0/pregunta", json!({"6_12":["one"],"9_17":["two"]})),
        ("t1.json", "/nodos/0/pregunta", lines("{mascota}?")),
        ("t1.json", "/nodos/0/llena", json!("unknown")),
        ("t1.json", "/casillas/1/id", json!("missing")),
        ("t1.json", "/casillas/1/tipo", json!("nombre")),
        ("programa.json", "/lectores/olvidar", json!([])),
        ("t2/items/p4.json", "/items/0/habilidad", json!("unlisted")),
        ("t2/items/p4.json", "/items/1/paralelo_de", json!("missing")),
        ("t2/pruebas.json", "/tabla_por_grado/P3/L4", json!("none")),
        ("programa.json", "/reloj/6_8/items_por_competencia", json!(7)),
    ] {
        assert!(
            fixture(|file, doc| if file == path {
                *doc.pointer_mut(field).unwrap() = bad.clone();
            })
            .is_err(),
            "{path} {field}"
        );
    }
    assert!(Program::load(std::path::Path::new("."), "../unsafe", &HashSet::new()).is_err());
}

/// The program as the package now has it: the pet's name is asked first and
/// remembered, the student is told what is remembered instead of being asked,
/// and the first challenges of P4 name the pet.
fn named_pet(file: &str, doc: &mut Value) {
    match file {
        "programa.json" => {
            doc["situaciones"]["recuerdo"] = lines("recuerdo");
            doc["lectores"]["nombre_antes"] = json!(["se llama"]);
            doc["lectores"]["no_es_nombre"] = json!(["no", "tiene"]);
        }
        "rapport.json" => {
            doc["casillas"]
                .as_array_mut()
                .unwrap()
                .push(json!({"id":"mascota_nombre","tipo":"nombre","otro":"cierra"}));
            doc["nodos"].as_array_mut().unwrap().push(json!({"id":"pet","llena":"mascota_nombre",
                "cuando":{"casilla":"mascota_nombre","estado":"desconocida"},"prioridad":0,"pregunta":lines("Name?"),
                "ramas":{"dicho":{"decir":{"6_17":["Nice {mascota}!","Nice!"]}}}}));
            doc["memorias"].as_array_mut().unwrap().push(json!({"tipo":"fact",
                "cuando":{"casilla":"mascota_nombre","estado":"llena"},"texto":"Pet {mascota_nombre}."}));
        }
        "t1.json" => doc["nodos"].as_array_mut().unwrap().retain(|node| node["id"] != "permission"),
        "t2/items/p4.json" => {
            for item in doc["items"].as_array_mut().unwrap() {
                if item["competencia"] == "red" && item["tramo"] == "nucleo" && item["forma"] == "A" {
                    let neutral = item["enunciado"].as_str().unwrap().to_string();
                    item["enunciado"] = json!(format!("{{mascota}} {neutral}"));
                    item["neutro"] = json!(neutral);
                }
            }
        }
        _ => {}
    }
}

/// The readers of names answer off the turn: wait for their verdict.
async fn wait_for_name(app: &App, verdict: &'static str) {
    for _ in 0..300 {
        if app.count(verdict).await == 1 {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    panic!("the pet's name was never read");
}

pub(super) async fn setup(pool: PgPool, memory: bool) -> (App, String) {
    setup_with(pool, memory, |_, _| {}).await
}

/// Offers the synthetic meeting to the app's families.
pub(super) fn offer(app: &mut App, change: impl FnMut(&str, &mut Value)) {
    Arc::make_mut(&mut app.state.config).first_session = true;
    app.state.first_session = Some(Arc::new(fixture(change).unwrap()));
    app.state.bank = None;
    app.router = http::router(app.state.clone());
}

async fn setup_with(pool: PgPool, memory: bool, change: impl FnMut(&str, &mut Value)) -> (App, String) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    offer(&mut app, change);
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    if memory {
        app.consent(&child, "memory", true).await;
    }
    (app, child)
}

pub(super) async fn start<'a>(app: &'a App, child: &str) -> (Pupil<'a>, Value) {
    start_with(app, child, Value::Null).await
}

/// A student's session, asked for with `objective` when it is not null.
async fn start_with<'a>(app: &'a App, child: &str, objective: Value) -> (Pupil<'a>, Value) {
    let mut body = json!({"child_id":child,"audience":"child","progressive_board":true});
    if !objective.is_null() {
        body["objective"] = objective;
    }
    let (status, session) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    assert_eq!(session["engine"], true);
    let dispatch = app.dispatched(&session);
    assert_eq!(dispatch["first_session"], true);
    assert_eq!(dispatch["progressive_board"], false);
    for key in ["tutor_name", "tutor_persona", "tutor_persona_note"] {
        assert!(dispatch.get(key).is_none());
    }
    let token = agent_token(app, &session);
    let (status, opening) = app.call(Method::GET, "/v1/agent/session?homework=1", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK, "{opening}");
    assert_eq!(opening["first_session"], true);
    assert_eq!(opening["instructions"], "");
    assert!(opening["brief"].is_null());
    assert!(opening.get("tutor").is_none());
    assert!(opening.get("student_grade").is_some());
    assert!(opening.get("homework").is_none());
    let pupil = Pupil {
        app,
        session: session["session_id"].as_str().unwrap().to_string(),
        token,
        contract: visual_contract(),
    };
    assert_lines(&pupil.contract, &opening["script"]["lines"]);
    (pupil, opening["script"].clone())
}

pub(super) async fn finish(pupil: &Pupil<'_>) {
    let app = pupil.app;
    let (status, _) =
        app.call(Method::POST, "/v1/agent/session/end", Some(&pupil.token), Some(json!({}))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    for _ in 0..2 {
        aule_platform::sessions::review_session(&app.state, pupil.session.parse().unwrap()).await.unwrap();
    }
    assert_eq!(app.count("select count(*) from session_engine_inputs").await, 0);
}

pub(super) async fn measure(pupil: &Pupil<'_>, form: &str) -> usize {
    assert_eq!(pupil.step().await["stage"], "ready");
    for words in ["no se oye", "¿sí?"] {
        let reply = pupil.says(json!({"said":words})).await;
        assert_ne!(reply["closed"], true);
        assert_eq!(pupil.step().await["stage"], "ready");
    }
    pupil.says(json!({"said":"sí"})).await;
    let mut seen = HashSet::new();
    for index in 0..16 {
        let step = pupil.step().await;
        let statement = step["card"]["statement"].as_str().unwrap();
        assert!(statement.starts_with(form), "{statement}");
        assert!(seen.insert(statement.to_string()));
        assert!(!step.to_string().contains("respuesta"));
        if index == 0 {
            assert!(statement.contains("P4 red nucleo"));
            let repeat = pupil.says(json!({"said":"no se oye"})).await;
            assert!(repeat["converse"].is_null());
            assert_eq!(step["card"], pupil.step().await["card"]);
            let unclear = pupil.says(json!({"said":"¿Qué hago?"})).await;
            assert!(unclear["converse"].is_null());
            assert_eq!(step["card"], pupil.step().await["card"]);
        }
        if index == 1 {
            assert!(statement.contains("P4 red completo"));
        }
        let response = pupil.says(json!({"said":"ocho"})).await;
        assert!(response.get("right").is_none() && response["converse"].is_null());
        if response["closed"] == true {
            assert!(said_in(&response).ends_with("Done"));
            return seen.len();
        }
    }
    panic!("assessment did not close")
}

/// The synthetic program with what a package adds for conversation: a
/// second rapport question, lines for a curious question, a story and "I told
/// you", and the readers of those and of a yes that goes on talking.
fn talkative(file: &str, doc: &mut Value) {
    match file {
        "programa.json" => {
            for key in ["curiosidad", "cuentame", "ya_dicho", "pausa_otra"] {
                doc["situaciones"][key] = lines(key);
            }
            let readers = &mut doc["lectores"];
            readers["ya_dicho"] = json!(["ya te dije", "lo mismo"]);
            readers["por_que"] = json!(["por qué", "por qué me preguntas", "por qué me preguntas eso"]);
            readers["aclarar"] = json!(["no entiendo"]);
            readers["parar"] = json!(["terminar", "salir", "me voy"]);
            readers["si"] = json!(["sí", "dale"]);
            readers["cortesia"] = json!(["gracias", "jaja"]);
        }
        "rapport.json" => {
            let second = interview("wood");
            let mut node = second["nodos"][0].clone();
            node["prioridad"] = json!(2);
            doc["casillas"].as_array_mut().unwrap().push(second["casillas"][0].clone());
            doc["nodos"].as_array_mut().unwrap().push(node);
            doc["nodos"][0]["conversa"] = json!(true);
            doc["nodos"][0]["aclaracion"] = lines("Stone, in other words?");
        }
        _ => {}
    }
}

/// `talkative`, with requests to stop of more than a word.
fn leaving(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "programa.json" {
        doc["lectores"]["parar"] = json!([
            "terminar",
            "salir",
            "me voy",
            "quiero salir",
            "me quiero ir",
            "ya no quiero",
            "no quiero seguir",
            "quiero terminar"
        ]);
        doc["lectores"]["seguir"] = json!(["continuar", "sigamos"]);
    }
}

/// `leaving`, with a wish to go on that a "no" before it turns into a request to stop.
fn torn(file: &str, doc: &mut Value) {
    leaving(file, doc);
    if file == "programa.json" {
        doc["lectores"]["seguir"] = json!(["continuar", "sigamos", "quiero seguir"]);
    }
}

#[sqlx::test(migrations = false)]
async fn offered_the_choice_a_no_beside_a_wish_to_go_on_is_asked_once_more(pool: PgPool) {
    let (app, child) = setup_with(pool, false, torn).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    assert_eq!(said_in(&says("cuarzo, eso me gusta... ¿falta mucho? quiero salir ya").await), "pausa");
    // "No, quiero seguir" is no "no quiero seguir": it closes nothing.
    let unclear = says("No, quiero seguir.").await;
    assert_eq!((unclear["closed"].clone(), said_in(&unclear)), (json!(false), "pausa_otra".to_string()));
    let on = says("sí").await;
    assert!(on["closed"] == false && !said_in(&on).contains("pausa"), "{on}");
    // Run together, the same words ask to stop.
    assert_eq!(said_in(&says("quiero terminar ya porque tengo tarea").await), "pausa");
    let bye = says("no quiero seguir").await;
    assert_eq!(bye["closed"], true);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_no_se_to_a_question_the_meeting_needs_is_asked_once_more_in_easier_words(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    let (pupil, _) = start(&app, &child).await;
    // Options to choose from, after a line that takes the weight off.
    assert_eq!(said_in(&pupil.says(json!({"said":"no sé"})).await), "no_importa | Retry?");
    // A second one skips it.
    let skipped = said_in(&pupil.says(json!({"said":"no sé"})).await);
    assert!(!skipped.contains("Retry?"), "{skipped}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn offered_the_choice_a_no_that_begins_an_answer_about_something_else_closes(pool: PgPool) {
    let (app, child) = setup_with(pool, false, leaving).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    assert_eq!(said_in(&says("cuarzo, eso me gusta... ¿falta mucho? quiero salir ya").await), "pausa");
    // Run together with what follows, a no may deny only that: asked once more.
    let unclear = says("no quiero que sea largo").await;
    assert_eq!((unclear["closed"].clone(), said_in(&unclear)), (json!(false), "pausa_otra".to_string()));
    // Closed by a mark, it answers the question, whatever the answer tells next.
    let bye = says("No, quiero ir con mi gato.").await;
    assert_eq!(bye["closed"], true, "{bye}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_no_that_begins_an_answer_about_something_else_declines_the_challenges(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    let (pupil, _) = start(&app, &child).await;
    for said in ["mica", "mica"] {
        pupil.says(json!({"said":said})).await;
    }
    assert_eq!(pupil.step().await["stage"], "ready");
    let bye = pupil.says(json!({"said":"No 🙂 quiero ir con mi gato"})).await;
    assert_eq!(bye["closed"], true, "{bye}");
    finish(&pupil).await;
}

/// `torn`, with the words that leave going on for another day.
fn another_day(file: &str, doc: &mut Value) {
    torn(file, doc);
    if file == "programa.json" {
        doc["lectores"]["otro_dia"] = json!(["seguir mañana", "otro día"]);
    }
}

#[sqlx::test(migrations = false)]
async fn offered_the_choice_a_yes_for_another_day_closes(pool: PgPool) {
    let (app, child) = setup_with(pool, false, another_day).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    assert_eq!(said_in(&says("cuarzo, eso me gusta... ¿falta mucho? quiero salir ya").await), "pausa");
    // Asked, another day is no answer yet: the choice is offered once more.
    let asked = says("¿puedo seguir mañana?").await;
    assert_eq!((asked["closed"].clone(), said_in(&asked)), (json!(false), "pausa_otra".to_string()));
    // Said, its yes is for then: the meeting ends now.
    let bye = says("sí, quiero seguir mañana nomás").await;
    assert_eq!(bye["closed"], true, "{bye}");
    finish(&pupil).await;
}

/// `leaving`, where "ya" is a yes and being tired a discomfort.
fn weary(file: &str, doc: &mut Value) {
    leaving(file, doc);
    if file == "programa.json" {
        doc["lectores"]["si"] = json!(["sí", "dale", "ya"]);
        doc["lectores"]["incomodo"] = json!(["aburrido", "me cansé", "estoy cansada"]);
    }
}

#[sqlx::test(migrations = false)]
async fn offered_the_choice_the_same_discomfort_said_again_closes(pool: PgPool) {
    let (app, child) = setup_with(pool, false, weary).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    assert!(said_in(&says("ya me cansé").await).ends_with("pausa"));
    // A yes written as one goes on, whatever it says besides.
    let on = says("Sí, pero estoy cansada").await;
    assert!(on["closed"] == false && !said_in(&on).ends_with("pausa"), "{on}");
    assert!(said_in(&says("ya me cansé").await).ends_with("pausa"));
    // The "ya" of "ya me cansé" is no yes: the meeting ends.
    let bye = says("Ya me cansé").await;
    assert_eq!(bye["closed"], true, "{bye}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_skip_said_as_the_last_sentence_of_an_answer_skips_the_question(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    // Whatever the sentences before it told: the model asks nothing about
    // them, and the question is not asked again.
    let skipped =
        pupil.says(json!({"said":"Nada, solo junto piedras del río. Paso","rapport_followup":true})).await;
    assert!(skipped["converse"].is_null(), "{skipped}");
    assert!(said_in(&skipped).starts_with("no_importa") && said_in(&skipped).ends_with("wood?"), "{skipped}");
    finish(&pupil).await;
}

/// `talkative`, where an option of the first question is said in words that
/// elsewhere ask something, and the tutor says back a quartz of either question.
fn worded(file: &str, doc: &mut Value) {
    talkative(file, doc);
    match file {
        "programa.json" => doc["lectores"]["pregunta"] = json!(["cómo se hace"]),
        "rapport.json" => {
            doc["casillas"][0]["valores"][0]["palabras"] = json!(["cuarzo", "ver cómo se hace"]);
            for slot in 0..2 {
                doc["casillas"][slot]["valores"][0]["eco"] = lines("quartz!");
            }
        }
        _ => {}
    }
}

#[sqlx::test(migrations = false)]
async fn the_words_of_an_option_ask_the_tutor_nothing(pool: PgPool) {
    let (app, child) = setup_with(pool, false, worded).await;
    let (pupil, _) = start(&app, &child).await;
    // "Ver cómo se hace" is the option: read as the answer it is.
    let option = pupil.says(json!({"said":"ver cómo se hace"})).await;
    assert_eq!(said_in(&option), "quartz! | wood?");
    // The same words that are no option of the question ask, as always.
    let asked = pupil.says(json!({"said":"cómo se hace"})).await;
    assert!(said_in(&asked).starts_with("curiosidad"), "{asked}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn the_models_question_about_a_story_takes_the_place_of_the_line_of_one_value(pool: PgPool) {
    let (app, child) = setup_with(pool, false, worded).await;
    let (pupil, _) = start(&app, &child).await;
    // Its question about the story shows what was heard: one word of it is
    // not said back first.
    let story = pupil
        .says(json!({"said":"El cuarzo parece un castillo cuando lo giro","rapport_followup":true}))
        .await;
    assert_eq!((said_in(&story), &story["converse"]), ("cuentame".to_string(), &json!("rapport_followup")));
    let back = pupil.says(json!({"said":"Brilla mucho con la luz de la ventana"})).await;
    assert!(said_in(&back).ends_with("wood?"), "{back}");
    // Where the model asks nothing, the line of the value read is said.
    let plain = pupil.says(json!({"said":"El cuarzo brilla como un espejo cuando lo giro"})).await;
    assert!(plain["converse"].is_null() && said_in(&plain).starts_with("quartz!"), "{plain}");
    finish(&pupil).await;
}

/// `patient`, where both questions invite a story and the first value of
/// each has a line of its own, with a line that asks about a value named alone.
fn few_words(file: &str, doc: &mut Value) {
    patient(file, doc);
    named_alone(file, doc);
}

/// A program whose first two questions invite a story, with a line for a
/// value named alone, over an interview of two questions or more.
fn named_alone(file: &str, doc: &mut Value) {
    if file == "programa.json" {
        doc["situaciones"]["cuentame_breve"] = lines("cuentame_breve");
    }
    if file == "rapport.json" {
        for at in 0..2 {
            doc["casillas"][at]["valores"][0]["eco"] = lines("quartz!");
            doc["nodos"][at]["conversa"] = json!(true);
        }
    }
}

#[sqlx::test(migrations = false)]
async fn a_value_named_in_a_word_gets_the_models_question_after_its_line(pool: PgPool) {
    let (app, child) = setup_with(pool, false, few_words).await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_followup":true});
    // The value alone: its line says what was heard, as written, and the
    // model asks about it before the next question. In its place, the
    // program's line for a value named alone.
    let named = pupil.says(say("Cuarzo")).await;
    assert_eq!(
        (said_in(&named), &named["converse"]),
        ("quartz! | cuentame_breve".to_string(), &json!("rapport_followup"))
    );
    assert_eq!((&named["lines"][0]["reword"], &named["lines"][1]["reword"]), (&json!(false), &json!(true)));
    let back = pupil.says(say("Brilla mucho con la luz de la ventana")).await;
    assert!(back["converse"].is_null() && said_in(&back).ends_with("wood?"), "{back}");
    // A word that names no value tells nothing to ask about.
    let unread = pupil.says(say("piedritas")).await;
    assert!(unread["converse"].is_null(), "{unread}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_skip_typed_as_the_option_on_the_screen_gets_the_next_question(pool: PgPool) {
    let (app, child) = setup_with(pool, false, |file, doc| {
        few_words(file, doc);
        if file == "rapport.json" {
            let skip = json!({"texto":"Paso","valor":"paso"});
            doc["nodos"][0]["opciones"]["6_17"].as_array_mut().unwrap().push(skip);
        }
    })
    .await;
    let (pupil, opening) = start(&app, &child).await;
    // The question goes to the screen with the place of the option that skips it, which is not
    // an answer to it (contracts/choices): under its line, and on the step for a page that reloads.
    let offered = json!({"options":["First","Second","Paso"],"multiple":false,"skip":2});
    assert_eq!(opening["lines"].as_array().unwrap().last().unwrap()["choices"], offered, "{opening}");
    assert_eq!(pupil.step().await["choices"], offered);
    // Read as the option it is, it names nothing to ask about.
    let skipped = pupil.says(json!({"said":"Paso","rapport_followup":true})).await;
    assert_eq!((said_in(&skipped), &skipped["converse"]), ("no_importa | wood?".to_string(), &json!(null)));
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_skip_said_first_is_the_skip_whatever_reason_follows(pool: PgPool) {
    let (app, child) = setup_with(pool, false, few_words).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words,"rapport_followup":true}));
    // The reason it gives is no story to ask about, and the question is not asked again.
    let skipped = says("Paso, prefiero no elegir de esa lista").await;
    assert_eq!((said_in(&skipped), &skipped["converse"]), ("no_importa | wood?".to_string(), &json!(null)));
    // An answer after the skip is the answer.
    let answered = said_in(&says("Paso... bueno, la mica").await);
    assert!(!answered.contains("no_importa") && !answered.contains("wood?"), "{answered}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn the_line_after_each_answer_to_the_models_question_is_not_the_same_words(pool: PgPool) {
    let (app, child) = setup_with(pool, false, |file, doc| {
        unhurried(file, doc);
        named_alone(file, doc);
        if file == "programa.json" {
            doc["acuses"]["seguimiento"] = json!({"6_17":["heard","noted"]});
        }
    })
    .await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_followup":true});
    // Each answer to the model's question comes two turns after the last:
    // the line that takes it is the next of its variants, not the turn's.
    assert_eq!(pupil.says(say("Cuarzo")).await["converse"], "rapport_followup");
    let first = pupil.says(say("Brilla mucho con la luz de la ventana")).await;
    assert_eq!(said_in(&first), "noted | wood?");
    assert_eq!(pupil.says(say("Cuarzo")).await["converse"], "rapport_followup");
    let second = pupil.says(say("Lo guardo en una caja de madera")).await;
    assert_eq!(said_in(&second), "heard | sand?");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_question_with_its_own_follow_up_says_it_in_place_of_the_common_one(pool: PgPool) {
    let (app, child) = setup_with(pool, false, |file, doc| {
        few_words(file, doc);
        if file == "rapport.json" {
            doc["nodos"][0]["cuentame"] = lines("its own?");
        }
    })
    .await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_followup":true});
    // The fallback of the model's question is the line that asks about this
    // question's subject, not the program's common one.
    let named = pupil.says(say("Cuarzo")).await;
    assert_eq!(
        (said_in(&named), &named["converse"]),
        ("quartz! | its own?".to_string(), &json!("rapport_followup"))
    );
    assert_eq!(named["lines"][1]["reword"], true);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_story_is_asked_to_go_on_where_a_value_named_alone_has_its_own_line(pool: PgPool) {
    let (app, child) = setup_with(pool, false, few_words).await;
    let (pupil, _) = start(&app, &child).await;
    let told = json!({"said":"El cuarzo parece un castillo cuando lo giro","rapport_followup":true});
    let story = pupil.says(told).await;
    assert_eq!((said_in(&story), &story["converse"]), ("cuentame".to_string(), &json!("rapport_followup")));
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn beside_a_question_or_in_a_hurry_a_value_named_in_a_word_gets_the_next_question(pool: PgPool) {
    let (app, child) = setup_with(pool, false, few_words).await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_followup":true});
    // The turn answers what they asked: the next question follows.
    let asked = pupil.says(say("Cuarzo. ¿Cuánto falta?")).await;
    assert!(asked["converse"].is_null() && said_in(&asked).ends_with("wood?"), "{asked}");
    // Asked again, the interviews are cut short: no question is added to them.
    assert!(said_in(&pupil.says(say("¿Cuántas preguntas son?")).await).starts_with("empezar_ya"));
    let named = pupil.says(say("Cuarzo")).await;
    assert!(named["converse"].is_null() && said_in(&named).starts_with("quartz!"), "{named}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn what_an_answer_tells_beside_a_request_to_leave_is_kept_for_when_the_meeting_goes_on(pool: PgPool) {
    let (app, child) = setup_with(pool, false, leaving).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"));
    let offered = pupil.says(json!({"said":"cuarzo, eso me gusta... ¿falta mucho? quiero salir ya"})).await;
    assert_eq!(said_in(&offered), "pausa");
    // Going on, the question it answered is not asked again.
    let on = pupil.says(json!({"said":"sí"})).await;
    assert!(
        on["closed"] == false && !said_in(&on).contains("stone") && said_in(&on).ends_with("wood?"),
        "{on}"
    );
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_request_to_leave_inside_an_answer_gets_the_choice_and_closes_nothing_by_itself(pool: PgPool) {
    let (app, child) = setup_with(pool, false, leaving).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    let offered = says("Las dos cosas, a veces juego y a veces miro... ¿falta mucho? quiero salir ya").await;
    assert_eq!((offered["closed"].clone(), said_in(&offered)), (json!(false), "pausa".to_string()));
    // A yes goes on.
    let back = says("sí").await;
    assert!(back["closed"] == false && said_in(&back).ends_with('?') && !said_in(&back).contains("pausa"));
    assert_eq!(said_in(&says("ya no quiero seguir, me aburrí, quiero ir a jugar").await), "pausa");
    // An answer that is neither yes nor no is asked once more, then the meeting goes on.
    assert_eq!(said_in(&says("zzz zzz").await), "pausa_otra");
    let on = says("zzz zzz").await;
    assert!(on["closed"] == false && !said_in(&on).contains("pausa"), "{on}");
    assert_eq!(said_in(&says("quiero terminar ya porque tengo tarea").await), "pausa");
    says("sí").await;
    // A yes in the question's own words goes on, whatever it asks besides.
    assert_eq!(said_in(&says("quiero terminar ya porque tengo tarea").await), "pausa");
    let on = says("quiero continuar, dale. ¿y qué pregunta sigue?").await;
    assert!(on["closed"] == false && said_in(&on).ends_with('?') && !said_in(&on).contains("pausa"), "{on}");
    // What the student does is no request to leave.
    for words in ["salir con mis amigas", "me aburro en clase", "no quiero que me jalen en mate"] {
        let reply = says(words).await;
        assert!(reply["closed"] != true && !said_in(&reply).contains("pausa"), "{words}: {reply}");
    }
    assert_eq!(said_in(&says("me quiero ir ya, me está llamando mi mamá").await), "pausa");
    // Offered the choice, asking again to leave closes.
    let bye = says("me quiero ir ya, me está llamando mi mamá").await;
    assert_eq!(bye["closed"], true);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn jev_reads_whether_an_answer_asks_to_leave_with_the_question_it_answers(pool: PgPool) {
    use aule_platform::{engine::Intents, jev::Jev};
    use axum::{Json, Router, routing};
    use std::time::Duration;

    let (mut app, child) = setup_with(pool, false, leaving).await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (send, mut seen) = tokio::sync::mpsc::unbounded_channel();
    let endpoint = format!("http://{}/", listener.local_addr().unwrap());
    let service = Router::new().route(
        "/",
        routing::post(move |Json(body): Json<Value>| async move {
            if body["questions"].get("leaves_now").is_none() {
                return Json(json!({}));
            }
            send.send(body["state"].clone()).unwrap();
            let p = if body["state"]["answer"] == "me quiero ir ya, me está llamando mi mamá" {
                0.9
            } else {
                0.1
            };
            Json(json!({"model":body["model"],"answers":{"leaves_now":{"type":"noul","noul":p}}}))
        }),
    );
    let server = tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
    app.state.intents = Intents::with(Jev::at(endpoint, "fake".into(), Duration::from_millis(500)));
    app.router = http::router(app.state.clone());
    let (pupil, _) = start(&app, &child).await;
    // Words the rules alone would offer the choice for: Jev reads that they tell, not ask.
    let friends = pupil.says(json!({"said":"quiero salir con mis amigas al parque"})).await;
    assert!(!said_in(&friends).contains("pausa"), "{friends}");
    // Jev gets the answer and the question it answers, nothing else.
    assert_eq!(
        seen.try_recv().unwrap(),
        json!({"asked":"stone?","answer":"quiero salir con mis amigas al parque"})
    );
    let leave = pupil.says(json!({"said":"me quiero ir ya, me está llamando mi mamá"})).await;
    assert_eq!(said_in(&leave), "pausa");
    assert_eq!(seen.try_recv().unwrap()["answer"], "me quiero ir ya, me está llamando mi mamá");
    // Answers without words of stopping go to no such question.
    pupil.says(json!({"said":"sí"})).await;
    assert!(seen.try_recv().is_err());
    server.abort();
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_story_gets_one_question_of_the_model_and_the_next_question_waits(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_followup":true});
    let story = pupil.says(say("El cuarzo parece un castillo cuando lo giro")).await;
    assert_eq!(story["converse"], "rapport_followup");
    let lines = story["lines"].as_array().unwrap();
    // No stock acknowledgement comes before the model's question.
    assert_eq!(said_in(&story), "cuentame");
    assert!(lines.len() == 1 && lines[0]["reword"] == true);
    // The question that waits is not on the screen yet: nor are its answers to tap.
    assert!(pupil.step().await["choices"].is_null());
    // The answer to the model's question fills what it can, then the question waits no more.
    let back = pupil.says(say("Brilla mucho con la luz de la ventana")).await;
    assert!(back["converse"].is_null());
    assert_eq!(said_in(&back), "neutro | wood?");
    assert!(!pupil.step().await["choices"].is_null());
    // Without the worker's flag, or with a disclosure, the model asks nothing.
    let plain = pupil.says(json!({"said":"Encontré mica en el río con mi hermana mayor"})).await;
    assert!(plain["converse"].is_null() && said_in(&plain).ends_with("tile?"));
    let disclosed = pupil.says(say("En la calle de mi casa hay cuarzo y también mica")).await;
    assert!(disclosed["converse"].is_null());
    let response = pupil.says(say("terminar")).await;
    assert_eq!(response["closed"], true);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_question_to_the_tutor_in_the_answer_about_a_story_gets_its_line(pool: PgPool) {
    let (app, child) = setup_with(pool, false, |file, doc| {
        talkative(file, doc);
        if file == "programa.json" {
            doc["pregunta_al_tutor"] = json!([{"palabras":["eso esta mal"],"decir":lines("sobre_aule")}]);
        }
    })
    .await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_followup":true});
    let story = pupil.says(say("El cuarzo parece un castillo cuando lo giro")).await;
    assert_eq!(story["converse"], "rapport_followup");
    // Its line stands for the plain acknowledgement, and the question that waited is asked.
    let back = pupil.says(say("Brilla mucho con la luz de la ventana, ¿eso está mal?")).await;
    assert!(back["converse"].is_null());
    assert_eq!(said_in(&back), "sobre_aule | wood?");
    let response = pupil.says(say("terminar")).await;
    assert_eq!(response["closed"], true);
    finish(&pupil).await;
}

/// `talkative`, asking first about a pet, which the rapport can do without,
/// with the words that tell what comes near a delicate subject. The tutor says
/// back a quartz, and a kitten any answer may tell of.
fn caring(file: &str, doc: &mut Value) {
    talkative(file, doc);
    match file {
        "programa.json" => {
            doc["lectores"]["familia"] = json!(["abuela", "hermana"]);
            doc["lectores"]["mascotas"] = json!(["mascota", "gato"]);
            doc["lectores"]["comunes"] = json!(["cuando", "hace", "poco", "que", "vive"]);
            doc["acuses"]["otro"] = lines("otro");
        }
        "rapport.json" => {
            let pet = interview("pet");
            let (mut slot, mut node) = (pet["casillas"][0].clone(), pet["nodos"][0].clone());
            slot["requerida"] = json!(false);
            node["prioridad"] = json!(0);
            node["pregunta"] = lines("¿Tienes mascota?");
            doc["casillas"][0]["valores"][0]["eco"] = lines("quartz!");
            let slots = doc["casillas"].as_array_mut().unwrap();
            slots.push(slot);
            slots.push(json!({"id":"kitten","tipo":"opcion","indirecta":true,
                "valores":[{"id":"white","dice":"white","significa":"white","palabras":[],
                    "palabras_indirectas":["gatito"],"eco":lines("kitten!")}]}));
            doc["nodos"].as_array_mut().unwrap().push(node);
        }
        _ => {}
    }
}

/// The family of `child` tells what to be careful with.
async fn asks_for_care(app: &App, child: &str, care: &str) {
    let ana = app.sign_in("ana@example.org", "Ana").await;
    let words = format!("/v1/children/{child}/family_words");
    let (status, kept) = app.call(Method::PUT, &words, Some(&ana), Some(json!({ "care": care }))).await;
    assert_eq!(status, StatusCode::OK, "{kept}");
}

#[sqlx::test(migrations = false)]
async fn what_the_family_asked_to_be_careful_with_is_heard_and_never_asked_about(pool: PgPool) {
    let (app, child) = setup_with(pool, false, caring).await;
    asks_for_care(&app, &child, "Extraña a su abuela, que vive en Iquitos").await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("¿Tienes mascota?"));
    pupil.says(json!({"said":"cuarzo"})).await;
    let say = |words: &str| json!({"said":words,"rapport_followup":true,"rapport_bridge":true});
    // It answers nothing asked: thanked for in the program's words, and the
    // question is asked again. The model asks nothing and says nothing of it.
    let near = pupil.says(say("Junto piedras bonitas para mi abuela cuando salimos")).await;
    assert_eq!((said_in(&near), &near["converse"]), ("otro | Retry?".into(), &Value::Null));
    assert!(near["lines"].as_array().unwrap().iter().all(|line| line["reword"] == false), "{near}");
    // So it is beside an answer, also of someone else in the family.
    let beside = pupil.says(say("El cuarzo que me regaló mi hermana parece un castillo")).await;
    assert_eq!((said_in(&beside), &beside["converse"]), ("otro | wood?".into(), &Value::Null));
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_story_far_from_what_the_family_asked_to_be_careful_with_is_asked_about(pool: PgPool) {
    let (app, child) = setup_with(pool, false, caring).await;
    asks_for_care(&app, &child, "Su gato murió hace poco").await;
    let (pupil, opening) = start(&app, &child).await;
    // Nor does the program ask about it: the question about pets is left out.
    assert!(said_in(&opening).ends_with("stone?"), "{opening}");
    let say = |words: &str| json!({"said":words,"rapport_followup":true});
    let story = pupil.says(say("El cuarzo parece un castillo cuando lo giro")).await;
    assert_eq!(story["converse"], "rapport_followup");
    // The answer to the model's question may come near it, and is thanked for.
    let near = pupil.says(say("Se lo quería enseñar a mi gatito blanco")).await;
    assert!(near["converse"].is_null());
    assert_eq!(said_in(&near), "otro | wood?");
    finish(&pupil).await;
}

/// `talkative`, with a second question about a value of the first.
fn deepening(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "rapport.json" {
        doc["nodos"][1]["cuando"] = json!({"todas":[
            {"casilla":"wood","estado":"desconocida"},
            {"casilla":"stone","contiene":"quartz"}
        ]});
    }
}

#[sqlx::test(migrations = false)]
async fn a_story_the_program_asks_more_about_gets_its_question_and_not_the_models(pool: PgPool) {
    let (app, child) = setup_with(pool, false, deepening).await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_followup":true});
    let story = pupil.says(say("El cuarzo parece un castillo cuando lo giro")).await;
    assert!(story["converse"].is_null(), "{story}");
    assert_eq!(said_in(&story), "neutro | wood?");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_story_the_program_asks_more_about_may_be_acknowledged_by_the_model(pool: PgPool) {
    let (app, child) = setup_with(pool, false, deepening).await;
    let (pupil, _) = start(&app, &child).await;
    // The worker asks for both. The question is the program's, so the
    // model's one sentence of the turn is the acknowledgement.
    let both = json!({"said":"El cuarzo parece un castillo cuando lo giro","rapport_followup":true,
        "rapport_bridge":true});
    let story = pupil.says(both).await;
    assert_eq!(story["converse"], "rapport_bridge", "{story}");
    assert_eq!(said_in(&story), "neutro | wood?");
    assert_eq!((&story["lines"][0]["reword"], &story["lines"][1]["reword"]), (&json!(true), &json!(false)));
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn an_answer_to_the_models_question_is_none_to_the_question_not_yet_heard(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_followup":true});
    let story = pupil.says(say("El cuarzo parece un castillo cuando lo giro")).await;
    assert_eq!(story["converse"], "rapport_followup");
    // "mica" is an answer to the question that waits: the student has not
    // heard it, so it is asked, and nothing is kept for it.
    let back = pupil.says(say("Brilla igual que la mica cuando le da el sol")).await;
    assert_eq!(said_in(&back), "neutro | wood?");
    let kept = "select count(*) from session_engine_inputs where input->'slots'->'wood' is not null";
    assert_eq!(app.count(kept).await, 0);
    finish(&pupil).await;
}

/// `talkative`, with a second question the interview can do without.
fn optional_second(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "rapport.json" {
        doc["casillas"][1]["requerida"] = json!(false);
    }
}

#[sqlx::test(migrations = false)]
async fn a_task_of_their_own_cuts_the_rapport_to_what_it_needs(pool: PgPool) {
    let (app, child) = setup_with(pool, false, optional_second).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"));
    // They came to work: they are told when, and the question is asked once more.
    let own = pupil.says(json!({"said":"tengo un ejercicio propio"})).await;
    assert_eq!(said_in(&own), "tarea_propia | stone?");
    // The question the interview can do without is left out.
    let on = pupil.says(json!({"said":"cuarzo"})).await;
    assert!(!said_in(&on).contains("wood?") && said_in(&on).ends_with("tile?"), "{on}");
    finish(&pupil).await;
}

/// `talkative`, with lines for a student who asks how long is left.
fn patient(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "programa.json" {
        for key in ["cuanto_falta", "cuanto_falta_t1", "cuanto_falta_t2", "opciones"] {
            doc["situaciones"][key] = lines(key);
        }
        doc["lectores"]["cuanto_falta"] = json!(["cuánto falta", "cuántas preguntas"]);
        doc["acuses"]["facil"] = lines("facil");
    }
}

/// Who Aule is and what the student may say are standing notices, not
/// conversation: the engine marks those lines, so a screen can show them apart
/// from the conversation (`contracts/notice`). The greeting and the question
/// carry no mark, as a line without answers to tap carries no choices.
#[sqlx::test(migrations = false)]
async fn the_opening_marks_its_standing_notices_and_no_other_line(pool: PgPool) {
    let (app, child) = setup_with(pool, false, patient).await;
    let (_, opening) = start(&app, &child).await;
    assert!(said_in(&opening).starts_with("Synthetic AI | Intro | opciones | "), "{opening}");
    let lines = opening["lines"].as_array().unwrap();
    let notices: Vec<&str> = lines
        .iter()
        .filter(|line| line["notice"] == true)
        .map(|line| line["say"].as_str().unwrap())
        .collect();
    assert_eq!(notices, ["Intro", "opciones"], "{opening}");
    assert!(lines.iter().all(|line| line["notice"] == true || line.get("notice").is_none()), "{opening}");
}

#[sqlx::test(migrations = false)]
async fn an_answer_with_details_may_be_acknowledged_by_the_model(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_bridge":true});
    let told = pupil.says(say("cuarzo, guardo uno en mi bolsillo")).await;
    assert_eq!(told["converse"], "rapport_bridge");
    assert_eq!(said_in(&told), "neutro | wood?");
    assert_eq!((&told["lines"][0]["reword"], &told["lines"][1]["reword"]), (&json!(true), &json!(false)));
    // The value alone, or a disclosure, is acknowledged by the program.
    let short = pupil.says(say("mica")).await;
    assert!(short["converse"].is_null() && short["lines"][0]["reword"] == false, "{short}");
    // In the T1 too, and never in the challenges.
    assert_eq!(pupil.step().await["stage"], "t1");
    let class = pupil.says(say("cuarzo, el que vimos en la clase")).await;
    assert_eq!(class["converse"], "rapport_bridge", "{class}");
    assert_eq!(class["lines"][0]["reword"], true, "{class}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn an_answer_that_declines_is_acknowledged_by_the_program(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_bridge":true});
    // What an answer tells beside a question of its own may be the model's to acknowledge.
    let asked = pupil.says(say("cuarzo, guardo uno en mi bolsillo, ¿sabes?")).await;
    assert_eq!(asked["converse"], "rapport_bridge", "{asked}");
    let declined = pupil.says(say("de eso paso, mejor hablemos de la mica")).await;
    assert!(declined["converse"].is_null(), "{declined}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn the_choice_to_stop_for_whys_is_offered_once_in_a_meeting(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    let (pupil, _) = start(&app, &child).await;
    let mut offered = 0;
    for _ in 0..4 {
        if said_in(&pupil.says(json!({"said":"¿por qué?"})).await).ends_with("pausa") {
            offered += 1;
        }
    }
    assert_eq!(offered, 1);
    pupil.says(json!({"said":"sí"})).await;
    // After their yes, a why is answered and the choice is not offered again.
    for _ in 0..3 {
        let next = pupil.says(json!({"said":"¿por qué?"})).await;
        assert!(!said_in(&next).ends_with("pausa"), "{next}");
    }
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_disclosure_never_reaches_the_model_that_acknowledges(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    let told = pupil.says(json!({"said":"hay cuarzo, en la calle de mi casa","rapport_bridge":true})).await;
    assert!(told["converse"].is_null(), "{told}");
    finish(&pupil).await;
}

/// The platform's log as it writes it (`log_subscriber`), for a test to read.
#[derive(Clone, Default)]
struct Log(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for Log {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl Log {
    /// What this thread logs from here on, while what comes with it lives. The
    /// log is set up as a running platform sets it up (`main.rs`), so the `log`
    /// crate reaches it too: through it sqlx asks, as each statement ends,
    /// whether a quieter line would be written. Without that the lines of a
    /// turn, which follow its statements, were read here and lost there (#859).
    fn listen() -> (Self, tracing::subscriber::DefaultGuard, tracing::Dispatch) {
        use tracing_subscriber::util::SubscriberInitExt;
        let log = Self::default();
        let writer = log.clone();
        let subscriber = aule_platform::log_subscriber(None, move || writer.clone());
        let guard = SubscriberInitExt::set_default(subscriber);
        // While one subscriber exists, tracing asks only the thread that first
        // reaches a log line whether the line is wanted, and remembers the
        // answer: the thread of another test, which listens to nothing, would
        // turn it off for this one. With a second one alive it asks them all.
        // This one wants the same lines, as the only one of a platform does.
        let second = tracing::Dispatch::new(aule_platform::log_subscriber(None, std::io::sink));
        (log, guard, second)
    }

    /// Why an answer got no sentence of the model's, for each line logged
    /// since the last call that says so: the reason, the question and whether
    /// the answer was to the model's question. Such a line has those and a
    /// count of words: nothing the student said has a field to be in.
    fn unbridged(&self) -> Vec<String> {
        let written = String::from_utf8(std::mem::take(&mut *self.0.lock().unwrap())).unwrap();
        written
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .filter(|line| line["fields"]["message"] == "rapport bridge not granted")
            .map(|line| {
                let fields = line["fields"].as_object().unwrap();
                let mut names: Vec<&str> = fields.keys().map(String::as_str).collect();
                names.sort_unstable();
                assert_eq!(names, ["after_followup", "message", "question", "reason", "words"], "{line}");
                assert!(fields["words"].as_u64().is_some_and(|words| words >= 4), "{line}");
                assert_eq!(line["target"], "aule_platform::engine::first", "{line}");
                let text = |field: &str| fields[field].as_str().unwrap().to_string();
                format!("{} {} {}", text("reason"), text("question"), fields["after_followup"])
            })
            .collect()
    }
}

// Synthetic answers. An answer with details that the model was offered and
// does not acknowledge says why in the log, by a reason alone.
#[sqlx::test(migrations = false)]
async fn an_answer_the_model_does_not_acknowledge_says_why_in_the_log(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    let (log, _guard, _second) = Log::listen();
    let both = |words: &str| json!({"said":words,"rapport_followup":true,"rapport_bridge":true});
    let say = |words: &str| json!({"said":words,"rapport_bridge":true});
    // The model's one request of the turn is its question about the story.
    let story = pupil.says(both("El cuarzo parece un castillo cuando lo giro")).await;
    assert_eq!(story["converse"], "rapport_followup", "{story}");
    assert_eq!(log.unbridged(), ["followup stone false"]);
    // The answer to that question gets the model's sentence as any other
    // does: there is nothing to say why.
    let back = pupil.says(both("Brilla mucho con la luz de la ventana")).await;
    assert_eq!((said_in(&back), &back["converse"]), ("neutro | wood?".to_string(), &json!("rapport_bridge")));
    assert_eq!((&back["lines"][0]["reword"], &back["lines"][1]["reword"]), (&json!(true), &json!(false)));
    assert!(log.unbridged().is_empty());
    // A disclosure is not given to the model.
    let disclosed = pupil.says(say("hay mica, en la calle de mi casa")).await;
    assert!(disclosed["converse"].is_null(), "{disclosed}");
    assert_eq!(log.unbridged(), ["disclosure wood false"]);
    // An answer that was not read has its question asked again.
    assert_eq!(pupil.step().await["stage"], "t1");
    let unread = pupil.says(say("Junto piedras bonitas para pintar con témperas")).await;
    assert!(unread["converse"].is_null() && said_in(&unread).ends_with("Retry?"), "{unread}");
    assert_eq!(log.unbridged(), ["asked_again tile false"]);
    // One that declines the question is acknowledged by the program.
    let declined = pupil.says(say("de eso paso, mejor hablemos de la mica")).await;
    assert!(declined["converse"].is_null(), "{declined}");
    assert_eq!(log.unbridged(), ["declined tile false"]);
    // The value alone tells too little for a sentence: nothing is logged.
    pupil.says(say("mica")).await;
    assert!(log.unbridged().is_empty());
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn the_log_tells_an_answer_to_the_models_question_from_any_other(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    let (log, _guard, _second) = Log::listen();
    let both = |words: &str| json!({"said":words,"rapport_followup":true,"rapport_bridge":true});
    let story = pupil.says(both("El cuarzo parece un castillo cuando lo giro")).await;
    assert_eq!(story["converse"], "rapport_followup", "{story}");
    assert_eq!(log.unbridged(), ["followup stone false"]);
    // "I told you" in the answer to the model's question is the program's to
    // answer: logged at the question that waited, as an answer to the model's.
    let told = pupil.says(both("ya te dije que brilla mucho con la luz")).await;
    assert!(told["converse"].is_null() && said_in(&told).ends_with("wood?"), "{told}");
    assert_eq!(log.unbridged(), ["intent wood true"]);
    // Without what it asks, this answer tells the value alone.
    let asked = json!({"said":"mica, ¿y tú cuál prefieres de las dos?","rapport_bridge":true});
    assert!(pupil.says(asked).await["converse"].is_null());
    assert_eq!(log.unbridged(), ["little_told wood false"]);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn the_log_says_when_an_answer_came_near_what_the_family_asked_to_be_careful_with(pool: PgPool) {
    let (app, child) = setup_with(pool, false, caring).await;
    asks_for_care(&app, &child, "Extraña a su abuela, que vive en Iquitos").await;
    let (pupil, _) = start(&app, &child).await;
    pupil.says(json!({"said":"cuarzo"})).await;
    let (log, _guard, _second) = Log::listen();
    let near = json!({"said":"Junto piedras bonitas para mi abuela cuando salimos","rapport_bridge":true});
    assert!(pupil.says(near).await["converse"].is_null());
    assert_eq!(log.unbridged(), ["family_care stone false"]);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn how_long_is_left_is_answered_and_asked_again_shortens_the_interviews(pool: PgPool) {
    let (app, child) = setup_with(pool, false, patient).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    // The answer beside the question is heard too.
    assert_eq!(said_in(&says("cuarzo. ¿cuánto falta?").await), "cuanto_falta | wood?");
    let again = says("¿cuántas preguntas son?").await;
    assert_eq!(said_in(&again), "empezar_ya | wood?");
    // Asked a third time it is answered again, and the meeting goes on.
    let third = says("¿cuánto falta?").await;
    assert!(said_in(&third).starts_with("empezar_ya") && said_in(&third).ends_with("tile?"), "{third}");
    finish(&pupil).await;
}

/// `patient`, with a request to stop of more than a word.
fn restless(file: &str, doc: &mut Value) {
    patient(file, doc);
    if file == "programa.json" {
        doc["lectores"]["parar"] = json!(["terminar", "salir", "quiero salir"]);
    }
}

#[sqlx::test(migrations = false)]
async fn asked_how_long_beside_a_request_to_leave_the_choice_comes_with_the_answer(pool: PgPool) {
    let (app, child) = setup_with(pool, false, restless).await;
    let (pupil, _) = start(&app, &child).await;
    let offered = pupil.says(json!({"said":"cuarzo, eso me gusta. ¿cuánto falta? quiero salir ya"})).await;
    assert_eq!(
        (offered["closed"].clone(), said_in(&offered)),
        (json!(false), "cuanto_falta | pausa".to_string())
    );
    // Going on, the answer it gave beside is kept.
    let on = pupil.says(json!({"said":"sí"})).await;
    assert!(on["closed"] == false && said_in(&on).ends_with("wood?"), "{on}");
    finish(&pupil).await;
}

/// `talkative`, with a question about the challenges before the goodbye.
fn friendly_end(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "programa.json" {
        doc["cierre"] = json!({"pregunta":lines("How was it?"),"opciones":["Light","Hard"],
            "respuestas":[{"palabras":["duro"],"decir":lines("hard")}],"otro":lines("other")});
    }
}

/// Plays a meeting of `friendly_end` up to the question after its last challenge.
async fn to_the_last_question(pupil: &Pupil<'_>) -> Value {
    for said in ["cuarzo", "mica", "mica", "sí"] {
        pupil.says(json!({"said":said})).await;
    }
    assert_eq!(pupil.step().await["stage"], "t2");
    for _ in 0..16 {
        let response = pupil.says(json!({"said":"ocho"})).await;
        if said_in(&response).ends_with("How was it?") {
            return response;
        }
        assert_ne!(response["closed"], true, "{response}");
    }
    panic!("the challenges did not end")
}

#[sqlx::test(migrations = false)]
async fn after_the_challenges_the_student_is_asked_how_they_felt(pool: PgPool) {
    let (app, child) = setup_with(pool, false, friendly_end).await;
    let (pupil, _) = start(&app, &child).await;
    let asked = to_the_last_question(&pupil).await;
    // The meeting is finished, and stays open for what they answer.
    assert_ne!(asked["closed"], true, "{asked}");
    assert!(said_in(&asked).contains("cierre"), "{asked}");
    let step = pupil.step().await;
    assert_eq!((&step["stage"], &step["closed"]), (&json!("finished"), &json!(false)));
    assert!(step["card"].is_null());
    assert_eq!(step["choices"]["options"], json!(["Light", "Hard"]));
    // Said before the question was heard, it is no answer to it.
    let early = pupil.says(json!({"said":"ocho","early":true})).await;
    assert!(early["again"] == true && said_in(&early) == "How was it?", "{early}");
    let goodbye = pupil.says(json!({"said":"estuvo duro"})).await;
    assert_eq!(goodbye["closed"], true);
    assert!(said_in(&goodbye).starts_with("hard | ") && said_in(&goodbye).ends_with("Done"), "{goodbye}");
    assert_eq!(pupil.step().await["stage"], "finished");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_request_to_stop_at_the_last_question_keeps_the_meeting_finished(pool: PgPool) {
    let (app, child) = setup_with(pool, false, friendly_end).await;
    let (pupil, _) = start(&app, &child).await;
    to_the_last_question(&pupil).await;
    let stop = pupil.says(json!({"said":"terminar"})).await;
    assert_eq!((said_in(&stop).as_str(), &stop["closed"]), ("parar", &json!(true)));
    assert_eq!(pupil.step().await["stage"], "finished");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn words_said_before_the_question_was_heard_answer_nothing(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    // However often: no slot is filled and the question is never left.
    for _ in 0..4 {
        let early = pupil.says(json!({"said":"cuarzo","early":true})).await;
        assert_eq!(early["again"], true, "{early}");
        assert!(said_in(&early).ends_with("stone?"), "{early}");
    }
    let answered = pupil.says(json!({"said":"mica"})).await;
    assert!(answered["again"].is_null(), "{answered}");
    assert_eq!(said_in(&answered), "neutro | wood?");
    // A request to stop is heard as always.
    let stop = pupil.says(json!({"said":"terminar","early":true})).await;
    assert!(stop["again"].is_null() && stop["closed"] == true, "{stop}");
    finish(&pupil).await;
}

/// `patient`, with a third question in the rapport, one of the easy ones.
fn unhurried(file: &str, doc: &mut Value) {
    patient(file, doc);
    if file == "rapport.json" {
        let third = interview("sand");
        let mut node = third["nodos"][0].clone();
        node["prioridad"] = json!(3);
        node["facil"] = json!(true);
        doc["casillas"].as_array_mut().unwrap().push(third["casillas"][0].clone());
        doc["nodos"].as_array_mut().unwrap().push(node);
    }
}

#[sqlx::test(migrations = false)]
async fn two_questions_the_student_skips_ease_the_interview(pool: PgPool) {
    let (app, child) = setup_with(pool, false, unhurried).await;
    let (pupil, _) = start(&app, &child).await;
    let first = pupil.says(json!({"said":"paso"})).await;
    assert!(!said_in(&first).contains("facil"), "{first}");
    let second = pupil.says(json!({"said":"paso"})).await;
    assert!(said_in(&second).contains("facil") && said_in(&second).ends_with("sand?"), "{second}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn an_easier_question_is_promised_only_where_the_next_is_an_easy_one(pool: PgPool) {
    let (app, child) = setup_with(pool, false, |file, doc| {
        unhurried(file, doc);
        if file == "rapport.json" {
            doc["nodos"][2]["facil"] = json!(false);
        }
    })
    .await;
    let (pupil, _) = start(&app, &child).await;
    pupil.says(json!({"said":"paso"})).await;
    // The question that follows is as open as the two skipped.
    let second = pupil.says(json!({"said":"paso"})).await;
    assert!(!said_in(&second).contains("facil") && said_in(&second).ends_with("sand?"), "{second}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn an_easier_question_is_promised_only_where_one_follows(pool: PgPool) {
    let (app, child) = setup_with(pool, false, patient).await;
    let (pupil, _) = start(&app, &child).await;
    pupil.says(json!({"said":"paso"})).await;
    // The second skip is of the rapport's last question: the talk about
    // their classes comes next, and no easier question was promised.
    let last = pupil.says(json!({"said":"paso"})).await;
    assert!(!said_in(&last).contains("facil") && said_in(&last).starts_with("no_importa"), "{last}");
    assert_eq!(pupil.step().await["stage"], "t1");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_pass_of_the_workers_is_not_a_skip_of_the_students(pool: PgPool) {
    let (app, child) = setup_with(pool, false, patient).await;
    let (pupil, _) = start(&app, &child).await;
    // The worker left the first question, its gates unsure of the student's
    // words, and the student skips the next: one skip of theirs eases nothing.
    for body in [json!({"said":"paso","unheard":true}), json!({"said":"paso"})] {
        let reply = pupil.says(body).await;
        assert!(!said_in(&reply).contains("facil"), "{reply}");
    }
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn asking_twice_for_the_challenges_ends_the_rapport(pool: PgPool) {
    let (app, child) = setup_with(pool, false, patient).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    assert!(said_in(&says("iniciar").await).starts_with("empezar_ya"));
    assert_eq!(pupil.step().await["stage"], "rapport");
    assert_eq!(said_in(&says("iniciar").await), "rapport_a_t1 | tile?");
    assert_eq!(pupil.step().await["stage"], "t1");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_meeting_closed_before_any_challenge_tells_the_family_of_no_results(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    let (pupil, _) = start(&app, &child).await;
    assert_eq!(pupil.says(json!({"said":"terminar"})).await["closed"], true);
    finish(&pupil).await;
    // No "these results give a starting point" where there are none.
    let told: String = sqlx::query_scalar("select guardian_summary from session_reviews")
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(told, "First None yet");
}

#[sqlx::test(migrations = false)]
async fn a_why_that_wonders_about_what_was_told_is_a_curious_question(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    // "¿Por qué será?" wonders about the cat, not about the tutor's question:
    // beside an answer it is part of what the answer tells.
    let wonders =
        said_in(&pupil.says(json!({"said":"cuarzo, y mi gata se sube a la mesa, ¿por qué será?"})).await);
    assert_eq!(wonders, "neutro | wood?");
    // By itself it is a curious question, kept for another day.
    let alone = said_in(&pupil.says(json!({"said":"¿por qué será?"})).await);
    assert!(alone.starts_with("curiosidad") && alone.ends_with("wood?"), "{alone}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn what_an_answer_tells_is_its_answer_and_no_question_is_asked_a_third_time(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    // An answer that also asks why is read, and the why is answered.
    let read = pupil.says(json!({"said":"cuarzo y mica!! ¿por qué me preguntas eso?"})).await;
    // After the answer to the why, no stock acknowledgement.
    assert_eq!(said_in(&read), "por_que | wood?");
    // A curious question is kept for another day: no model corrects or teaches.
    // One that asks why about the world is curious too.
    let curious = pupil.says(json!({"said":"¿por qué la luna brilla de noche?"})).await;
    assert!(curious["converse"].is_null());
    assert_eq!(said_in(&curious), "curiosidad | wood?");
    // A third time, the question is left and the meeting goes on.
    let left = pupil.says(json!({"said":"¿por qué?"})).await;
    assert!(said_in(&left).starts_with("por_que") && said_in(&left).ends_with("tile?"));
    assert_eq!(pupil.step().await["stage"], "t1");
    // "I told you already" is heard: the question is not asked again.
    let told = pupil.says(json!({"said":"ya te dije, jaja"})).await;
    assert!(said_in(&told).starts_with("ya_dicho") && !said_in(&told).contains("tile?"));
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn only_an_answer_that_asks_to_stop_closes_a_meeting(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    // Invented answers like ones that closed meetings: a word to stop inside
    // what a student tells is part of it.
    let going_out = pupil.says(json!({"said":"ver series y salir con mis amigos, supongo"})).await;
    assert_eq!(going_out["closed"], false);
    assert!(said_in(&going_out).ends_with("Retry?"));
    let pause = pupil.says(json!({"said":"malestar"})).await;
    assert!(said_in(&pause).ends_with("pausa"));
    // A yes that goes on talking, also with a complaint, is a yes.
    let yes = pupil.says(json!({"said":"sí, pero ya me cansé de que me pregunten lo mismo"})).await;
    assert_eq!(yes["closed"], false);
    // The complaint is heard: the question it was about is left.
    assert!(said_in(&yes).ends_with("wood?"));
    pupil.says(json!({"said":"malestar"})).await;
    // An answer that is neither yes nor no is asked once more, in other words…
    let unclear = pupil.says(json!({"said":"zzz zzz"})).await;
    assert_eq!(said_in(&unclear), "pausa_otra");
    // …and a second one goes on: a misread never closes the meeting.
    let again = pupil.says(json!({"said":"no sé qué decirte la verdad"})).await;
    assert_eq!(again["closed"], false);
    assert!(!said_in(&again).ends_with("pausa"));
    for said in ["mica", "cuarzo"] {
        pupil.says(json!({"said":said})).await;
    }
    assert_eq!(pupil.step().await["stage"], "ready");
    let agreed = pupil.says(json!({"said":"sí, pero paso a paso"})).await;
    assert_eq!(agreed["closed"], false);
    assert_eq!(pupil.step().await["stage"], "t2");
    let stop = pupil.says(json!({"said":"terminar, gracias"})).await;
    assert_eq!(stop["closed"], true);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_third_answer_that_keeps_a_question_open_goes_on(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    let (pupil, _) = start(&app, &child).await;
    for said in ["mica", "mica"] {
        pupil.says(json!({"said":said})).await;
    }
    assert_eq!(pupil.step().await["stage"], "ready");
    // Asked to repeat it again and again, the offer to start goes on to the challenges.
    for _ in 0..2 {
        assert!(said_in(&pupil.says(json!({"said":"otra vez"})).await).ends_with("continuar"));
    }
    pupil.says(json!({"said":"otra vez"})).await;
    assert_eq!(pupil.step().await["stage"], "t2");
    // An answer in a question's tone is still an answer.
    pupil.says(json!({"said":"cinco más tres, ¿es ocho?"})).await;
    // The same answer the meeting cannot use, five times: no challenge is asked a fourth time.
    let mut cards = Vec::new();
    for _ in 0..5 {
        cards.push(pupil.step().await["card"]["statement"].clone());
        pupil.says(json!({"said":"otra vez"})).await;
    }
    cards.push(pupil.step().await["card"]["statement"].clone());
    assert!(cards.windows(4).all(|w| w[0] != w[3]) && cards[0] != cards[3], "{cards:?}");
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from attempts").await, 1);
    assert_eq!(app.count("select count(*) from attempts where correct").await, 1);
}

#[sqlx::test(migrations = false)]
async fn a_pet_named_in_passing_is_kept_like_one_named_when_asked(pool: PgPool) {
    let (app, child) = setup_with(pool, true, |file, doc| {
        named_pet(file, doc);
        match file {
            "programa.json" => doc["lectores"]["mascotas"] = json!(["gato"]),
            "rapport.json" => {
                let pet = doc["nodos"].as_array_mut().unwrap().last_mut().unwrap();
                pet["prioridad"] = json!(5);
            }
            _ => {}
        }
    })
    .await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"));
    // "se llama" is a disclosure, except where it names the pet.
    let told = pupil.says(json!({"said":"cuarzo, y mi gato se llama Michi"})).await;
    assert!(!said_in(&told).contains("Name?") && said_in(&told).ends_with("tile?"), "{told}");
    wait_for_name(&app, "select count(*) from session_engine_inputs where input->>'name_checked' = 'fine'")
        .await;
    // Only in what a later room of this unfinished meeting may take up.
    assert_eq!(
        app.count(
            "select count(*) from sessions
             where (engine_start #- '{first_session,interview,kept}')::text ilike '%michi%'"
        )
        .await,
        0
    );
    finish(&pupil).await;
}

/// `talkative`, with the words a natural answer comes with.
fn natural(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "programa.json" {
        doc["lectores"]["pregunta"] = json!(["que es"]);
        doc["lectores"]["da_respuesta"] = json!(["creo que es"]);
        doc["lectores"]["comprueba"] = json!(["esta bien"]);
        doc["lectores"]["olvido"] = json!(["se me descarta todo"]);
    }
}

#[sqlx::test(migrations = false)]
async fn a_talkative_student_is_heard_whole(pool: PgPool) {
    let (app, child) = setup_with(pool, false, natural).await;
    let (pupil, _) = start(&app, &child).await;
    // Two minutes of speech are an answer like any other.
    let story = format!("{} y lo que más me gusta es el cuarzo", "ayer salimos a caminar ".repeat(40));
    assert!(said_in(&pupil.says(json!({"said":story})).await).starts_with("neutro"));
    // "Se me olvida todo" asks to forget nothing.
    let read = said_in(&pupil.says(json!({"said":"mica, pero después se me descarta todo"})).await);
    assert!(read.starts_with("neutro") && !read.contains("olvidar"), "{read}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn an_answer_to_a_challenge_is_heard_among_other_words(pool: PgPool) {
    let (app, child) = setup_with(pool, false, |file, doc| {
        if file == "programa.json" {
            natural(file, doc);
        }
    })
    .await;
    let (pupil, _) = start(&app, &child).await;
    for _ in 0..8 {
        if pupil.step().await["stage"] == "ready" {
            break;
        }
        pupil.says(json!({"said":"mica"})).await;
    }
    pupil.says(json!({"said":"sí"})).await;
    assert_eq!(pupil.step().await["stage"], "t2");
    pupil.says(json!({"said":"creo que es 8"})).await;
    pupil.says(json!({"said":"mi hermana tiene 14 años, pero yo creo que es 8"})).await;
    pupil.says(json!({"said":"8, ¿está bien?"})).await;
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from attempts where correct").await, 3);
}

/// `natural`, with the lines for a question about a challenge.
fn doubtful(file: &str, doc: &mut Value) {
    natural(file, doc);
    if file == "programa.json" {
        doc["lectores"]["duda_reto"] = json!(["cuánto era"]);
    }
    if file == "t2/pruebas.json" {
        doc["lineas"]["pregunta"] = lines("pregunta");
        doc["lineas"]["pregunta_otra"] = lines("pregunta_otra");
    }
}

#[sqlx::test(migrations = false)]
async fn a_question_about_a_challenge_keeps_it_open_and_is_no_answer(pool: PgPool) {
    let (app, child) = setup_with(pool, false, doubtful).await;
    let (pupil, _) = start(&app, &child).await;
    for _ in 0..8 {
        if pupil.step().await["stage"] == "ready" {
            break;
        }
        pupil.says(json!({"said":"mica"})).await;
    }
    pupil.says(json!({"said":"sí"})).await;
    let card = pupil.step().await["card"].clone();
    // Asked with its marks, or by voice without them: the challenge is said
    // again, the second time with the words for it.
    let first = said_in(&pupil.says(json!({"said":"¿y eso cómo se cuenta?"})).await);
    assert!(first.starts_with("pregunta | "), "{first}");
    let second = said_in(&pupil.says(json!({"said":"cuánto era, 8"})).await);
    assert!(second.starts_with("pregunta_otra | "), "{second}");
    assert_eq!(card, pupil.step().await["card"]);
    // Their answer is then graded like any other.
    pupil.says(json!({"said":"ocho"})).await;
    assert_ne!(card, pupil.step().await["card"]);
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from attempts where correct").await, 1);
}

/// `talkative`, with a line for a question about the options and one for a
/// question about the tutor.
fn curious(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "programa.json" {
        doc["situaciones"]["cuenta"] = lines("cuenta");
        doc["situaciones"]["perdida"] = lines("perdida");
        doc["lectores"]["perdida"] = json!(["se fue al cielo"]);
        doc["lectores"]["sin_mascota"] = json!(["se fue al cielo"]);
        doc["pregunta_al_tutor"] =
            json!([{"palabras":["y tu","tienes mascota"],"decir":lines("sobre_aule"),"una_vez":true}]);
    }
}

#[sqlx::test(migrations = false)]
async fn small_talk_asked_again_beside_a_story_is_no_curious_question(pool: PgPool) {
    let (app, child) = setup_with(pool, false, curious).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    assert_eq!(said_in(&says("Y tú, ¿tienes mascota?").await), "sobre_aule | stone?");
    let heard = said_in(&says("Me gusta trepar cerros los domingos, ¿y tú trepas cerros alguna vez?").await);
    assert!(!heard.contains("curiosidad") && !heard.contains("sobre_aule"), "{heard}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_curious_question_is_kept_for_another_day_once_and_an_answer_with_one_is_heard(pool: PgPool) {
    let (app, child) = setup_with(pool, false, curious).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    // A question about the tutor gets its own line, never the curious one.
    assert_eq!(said_in(&says("Y tú, ¿tienes mascota?").await), "sobre_aule | stone?");
    // A question about the options is a yes, and the answer.
    assert_eq!(said_in(&says("¿el cuarzo cuenta?").await), "cuenta | wood?");
    assert_eq!(said_in(&says("¿y la luna es una estrella?").await), "curiosidad | wood?");
    // Once in a meeting: then the question is asked no third time.
    let again = said_in(&says("¿y las estrellas son soles?").await);
    assert!(!again.contains("curiosidad") && again.ends_with("tile?"), "{again}");
    // Small talk is answered once: then the answer that comes with it is heard.
    let read = said_in(&says("mica, ¿y tú?").await);
    assert!(read.starts_with("neutro") && !read.contains("sobre_aule"), "{read}");
    // A loss gets its own line, once.
    assert!(said_in(&says("se fue al cielo").await).starts_with("perdida"));
    assert!(!said_in(&says("se fue al cielo").await).contains("perdida"));
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn after_a_loss_the_question_it_was_told_at_is_not_asked_again(pool: PgPool) {
    let (app, child) = setup_with(pool, false, curious).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"));
    // What the other sentences told is its answer; the talk moves on.
    let told = pupil.says(json!({"said":"El cuarzo. Mi perrito se fue al cielo. Y también la mica"})).await;
    assert_eq!((told["closed"].clone(), said_in(&told)), (json!(false), "perdida | wood?".to_string()));
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_long_question_with_an_options_word_is_not_about_the_options(pool: PgPool) {
    let (app, child) = setup_with(pool, false, curious).await;
    let (pupil, _) = start(&app, &child).await;
    let long = "¿y si junto dos piedras grandes con el cuarzo del río y las llevo todas a la casa de mi abuela, también sirve?";
    let said = said_in(&pupil.says(json!({"said":long})).await);
    assert!(!said.contains("cuenta"), "{said}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn an_answer_said_in_a_questions_tone_among_other_words_is_the_answer(pool: PgPool) {
    let (app, child) = setup_with(pool, false, curious).await;
    let (pupil, _) = start(&app, &child).await;
    // What is asked is short, though the whole answer is long.
    let unsure =
        "Jaja, a ver, creo que es el cuarzo? Más o menos eso me acuerdo de la clase de ayer con mi tío";
    let said = said_in(&pupil.says(json!({"said":unsure})).await);
    assert!(said.starts_with("cuenta | ") && !said.contains("curiosidad"), "{said}");
    finish(&pupil).await;
}

/// `curious`, where the first value of each question of the rapport has a
/// line of its own and "eh" is a filler.
fn unsure(file: &str, doc: &mut Value) {
    curious(file, doc);
    match file {
        "programa.json" => doc["lectores"]["muletillas"] = json!(["eh"]),
        "rapport.json" => {
            for slot in 0..2 {
                doc["casillas"][slot]["valores"][0]["eco"] = lines("quartz!");
            }
        }
        _ => {}
    }
}

// Regression: #856, an option said alone in a question's tone is the answer, and gets no yes for a
// question about the options in place of its acknowledgement.
#[sqlx::test(migrations = false)]
async fn an_option_said_alone_in_a_questions_tone_asks_nothing_about_the_options(pool: PgPool) {
    let (app, child) = setup_with(pool, false, unsure).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    // Synthetic answers. An unsure student names an option as if asking: it
    // is the answer, and gets the line of its value as when it is said plainly.
    let own_line = said_in(&says("eh… ¿cuarzo?").await);
    // A value with no line of its own keeps the plain acknowledgement, also
    // with a filler inside the question and no mark that opens it.
    let stock = said_in(&says("eh mica?").await);
    // A question about an option still gets the program's yes.
    let about = said_in(&says("¿el cuarzo cuenta?").await);
    assert_eq!(
        (own_line.as_str(), stock.split(" | ").next(), about.split(" | ").next()),
        ("quartz! | wood?", Some("neutro"), Some("cuenta")),
        "{own_line} / {stock} / {about}"
    );
    finish(&pupil).await;
}

/// A bird any answer may tell in passing, whose slot names the question that
/// follows it: by its turn, `leaf` would be asked first.
fn bird_in_passing(file: &str, doc: &mut Value) {
    if file != "rapport.json" {
        return;
    }
    let option = |id: &str, word: &str| json!({"id":id,"dice":id,"significa":id,"palabras":[word],"palabras_indirectas":[word]});
    let slots = doc["casillas"].as_array_mut().unwrap();
    slots.push(json!({"id":"bird","tipo":"opcion","indirecta":true,"sigue":"wing","valores":[option("parrot","loro")]}));
    slots.push(json!({"id":"leaf","tipo":"opcion","valores":[option("fern","helecho")]}));
    slots.push(json!({"id":"wing","tipo":"opcion","valores":[option("wide","ancha")]}));
    let nodes = doc["nodos"].as_array_mut().unwrap();
    for (id, turn, when) in [
        ("leaf", 2, json!({"casilla":"leaf","estado":"desconocida"})),
        ("bird", 3, json!({"casilla":"bird","estado":"desconocida"})),
        (
            "wing",
            9,
            json!({"todas":[{"casilla":"wing","estado":"desconocida"},{"casilla":"bird","estado":"llena"}]}),
        ),
    ] {
        nodes.push(
            json!({"id":id,"llena":id,"cuando":when,"prioridad":turn,"pregunta":lines(&format!("{id}?"))}),
        );
    }
}

#[sqlx::test(migrations = false)]
async fn what_an_answer_tells_in_passing_is_asked_about_next(pool: PgPool) {
    let (app, child) = setup_with(pool, false, bird_in_passing).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"), "{opening}");
    let said = said_in(&pupil.says(json!({"said":"cuarzo, y tengo un loro"})).await);
    assert!(said.ends_with("wing?"), "{said}");
    // The question that waited keeps its turn, and the bird is not asked for.
    let said = said_in(&pupil.says(json!({"said":"ancha"})).await);
    assert!(said.ends_with("leaf?"), "{said}");
    finish(&pupil).await;
}

/// `curious`, with words for a curious question asked again.
fn curious_again(file: &str, doc: &mut Value) {
    curious(file, doc);
    if file == "programa.json" {
        doc["situaciones"]["curiosidad_otra"] = lines("tambien");
    }
}

#[sqlx::test(migrations = false)]
async fn a_curious_question_asked_again_is_told_so_in_few_words(pool: PgPool) {
    let (app, child) = setup_with(pool, false, curious_again).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    assert!(said_in(&says("¿y la luna es una estrella?").await).starts_with("curiosidad | "));
    let again = said_in(&says("¿y las estrellas son soles?").await);
    assert!(again.starts_with("tambien | ") && !again.contains("curiosidad"), "{again}");
    finish(&pupil).await;
}

/// `curious`, with questions any answer closes.
fn open_questions(file: &str, doc: &mut Value) {
    curious(file, doc);
    if file == "rapport.json" {
        for slot in doc["casillas"].as_array_mut().unwrap() {
            slot["otro"] = json!("cierra");
        }
    }
}

#[sqlx::test(migrations = false)]
async fn what_an_answer_tells_beside_a_question_is_heard_though_no_word_reads_it(pool: PgPool) {
    let (app, child) = setup_with(pool, false, open_questions).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    // "I did not understand", with a question, gets the question in other words.
    assert_eq!(said_in(&says("jaja no entiendo, ¿qué quieres saber?").await), "Stone, in other words?");
    // The curious question gets its line, and no stock acknowledgement after it; the question
    // answered is not asked again.
    let curious = says("Aprendí a patinar en el parque, ¿y la luna es una estrella?").await;
    assert_eq!(said_in(&curious), "curiosidad | wood?");
    // So does a question about the tutor.
    let back = said_in(&says("Me gusta pescar en el río, ¿y tú tienes mascota?").await);
    assert_eq!(back, "sobre_aule | rapport_a_t1 | tile?");
    // "No sé" beside a why: once the why is answered, the question is not asked
    // again as it was.
    let skipped = said_in(&says("no sé, ¿por qué me preguntas eso?").await);
    assert!(skipped.starts_with("por_que | no_importa") && !skipped.contains("tile?"), "{skipped}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_question_not_understood_is_asked_in_other_words_whatever_else_the_answer_asks(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    // Asked to repeat by a student who did not understand: the same words
    // again would not be understood either.
    assert_eq!(said_in(&says("No entiendo. ¿Otra vez?").await), "Stone, in other words?");
    says("Cuarzo").await;
    // Nor is another question beside it a curious one. This question has no
    // other words: it is asked again.
    let asked = said_in(&says("Mmm, no entiendo eso. ¿Y la luna es una estrella?").await);
    assert!(!asked.contains("curiosidad") && asked.ends_with("wood?"), "{asked}");
    // An answer told beside a question is still the answer.
    let told = said_in(&says("La mica, ¿y la luna es una estrella?").await);
    assert!(!told.contains("wood?"), "{told}");
    finish(&pupil).await;
}

/// `talkative`, with the words that ask what something is.
fn asking_what_it_is(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "programa.json" {
        doc["lectores"]["que_es"] = json!(["qué es", "y eso qué es"]);
    }
}

#[sqlx::test(migrations = false)]
async fn asking_what_a_word_of_the_question_is_gets_it_in_other_words(pool: PgPool) {
    let (app, child) = setup_with(pool, false, asking_what_it_is).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words,"rapport_followup":true}));
    // It names an option on the way and chose none: the model asks nothing of it.
    let asked = says("Ya no sé cuál es el cuarzo. ¿Qué es stone?").await;
    assert!(asked["converse"].is_null());
    assert_eq!(said_in(&asked), "Stone, in other words?");
    // A question about anything else is a curious one: what it tells is the answer.
    let curious = said_in(&says("El cuarzo, ¿qué es un volcán?").await);
    assert!(curious.ends_with("wood?") && !curious.contains("Stone"), "{curious}");
    finish(&pupil).await;
}

/// `talkative`, with words that ask how something is done.
fn admitting(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "programa.json" {
        doc["lectores"]["pregunta"] = json!(["cómo se hace"]);
    }
}

#[sqlx::test(migrations = false)]
async fn what_a_no_se_does_not_know_is_no_question_to_the_tutor(pool: PgPool) {
    let (app, child) = setup_with(pool, false, admitting).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    // It asks nothing: no line keeps a question for another day.
    let admitted = said_in(&says("Un juego de pelota, pero no sé cómo se hace").await);
    assert!(!admitted.contains("curiosidad"), "{admitted}");
    // Without the "no sé", the same words ask where a sentence opens with them.
    let asked = said_in(&says("Un juego de pelota. Cómo se hace").await);
    assert!(asked.starts_with("curiosidad"), "{asked}");
}

/// `talkative`, with words to hurry that are also an option's.
fn hurried(file: &str, doc: &mut Value) {
    talkative(file, doc);
    match file {
        "programa.json" => doc["lectores"]["empezar_ya"] = json!(["iniciar", "al grano", "empezar ya"]),
        "rapport.json" => doc["casillas"][0]["valores"][0]["palabras"] = json!(["cuarzo", "al grano"]),
        _ => {}
    }
}

#[sqlx::test(migrations = false)]
async fn words_to_hurry_are_read_where_they_ask_for_it_and_keep_the_answer(pool: PgPool) {
    let (app, child) = setup_with(pool, false, hurried).await;
    let (pupil, _) = start(&app, &child).await;
    let says = |words: &'static str| pupil.says(json!({"said":words}));
    // An option of the question asked is its answer, no hurry.
    assert_eq!(said_in(&says("prefiero ir al grano").await), "neutro | wood?");
    // A hurry beside an answer keeps the answer.
    let both = said_in(&says("mica, ¿y cuándo vamos a iniciar?").await);
    assert!(
        both.starts_with("empezar_ya | ") && !both.contains("neutro") && both.ends_with("tile?"),
        "{both}"
    );
    // Words that the end of a sentence and the start of the next make hurry nothing.
    let chance = said_in(&says("La mica, no sé por dónde empezar. Ya vi algo de eso").await);
    assert!(chance.starts_with("neutro") && !chance.contains("empezar_ya"), "{chance}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_pet_named_with_a_question_back_is_heard(pool: PgPool) {
    use aule_platform::{engine::Intents, jev::Jev};
    use axum::{Json, Router, routing};
    use std::time::Duration;

    let (mut app, child) = setup_with(pool, true, |file, doc| {
        named_pet(file, doc);
        if file == "programa.json" {
            doc["pregunta_al_tutor"] = json!([{"palabras":["tienes mascota"],"decir":lines("sobre_aule")}]);
        }
    })
    .await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (send, mut seen) = tokio::sync::mpsc::unbounded_channel();
    let endpoint = format!("http://{}/", listener.local_addr().unwrap());
    let service = Router::new().route(
        "/",
        routing::post(move |Json(body): Json<Value>| async move {
            if body["questions"].get("name_words").is_none() {
                return Json(json!({}));
            }
            send.send(body["state"]["answer"].clone()).unwrap();
            Json(json!({"model":body["model"],"answers":{
                "gives_a_name":{"type":"noul","noul":0.95},
                "name_words":{"type":"choice","choice":"Galleta","probabilities":{"Galleta":0.9}}}}))
        }),
    );
    let server = tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
    app.state.intents = Intents::with(Jev::at(endpoint, "fake".into(), Duration::from_millis(500)));
    app.router = http::router(app.state.clone());
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("Name?"));
    // A long answer with the name written as one and a question back: Jev
    // gets what it tells, the question gets its line, and the name is kept.
    let told = "Mi mascota es Galleta, un pez que nada todo el día en su pecera y come bastante";
    let heard = pupil.says(json!({"said":format!("{told}. ¿Y tú tienes mascota?")})).await;
    assert_eq!(said_in(&heard), "sobre_aule | Nice! | stone?");
    assert_eq!(seen.try_recv().unwrap(), json!(told));
    wait_for_name(&app, "select count(*) from session_engine_inputs where input->>'name_checked' = 'fine'")
        .await;
    server.abort();
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_pet_named_with_a_question_back_is_heard_by_the_programs_words(pool: PgPool) {
    let (app, child) = setup_with(pool, true, |file, doc| {
        named_pet(file, doc);
        if file == "programa.json" {
            doc["pregunta_al_tutor"] = json!([{"palabras":["tienes mascota"],"decir":lines("sobre_aule")}]);
        }
    })
    .await;
    let (pupil, _) = start(&app, &child).await;
    let heard = pupil.says(json!({"said":"Se llama Galleta, ¿y tú tienes mascota?"})).await;
    assert_eq!(said_in(&heard), "sobre_aule | Nice! | stone?");
    wait_for_name(&app, "select count(*) from session_engine_inputs where input->>'name_checked' = 'fine'")
        .await;
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_no_se_or_otra_vez_on_the_way_is_part_of_the_answer(pool: PgPool) {
    let (app, child) = setup_with(pool, false, talkative).await;
    let (pupil, _) = start(&app, &child).await;
    // A story told with a question on the way may get the model's question.
    let story =
        json!({"said":"La mica brilla como un espejo cuando la giro, ¿sabes?","rapport_followup":true});
    let story = pupil.says(story).await;
    assert_eq!(story["converse"], "rapport_followup");
    assert_eq!(said_in(&story), "cuentame");
    let back = pupil.says(json!({"said":"Brilla mucho con la luz de la ventana"})).await;
    assert_eq!(said_in(&back), "neutro | wood?");
    // A request to repeat is still one.
    assert_eq!(said_in(&pupil.says(json!({"said":"otra vez"})).await), "repite | wood?");
    let said = "No sé jaja. Creo que el cuarzo me sirve más que probar otra vez";
    let read = said_in(&pupil.says(json!({"said":said})).await);
    assert!(read.starts_with("neutro") && read.ends_with("tile?") && !read.contains("repite"), "{read}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn jev_reads_which_values_named_are_the_students_own(pool: PgPool) {
    use aule_platform::{engine::Intents, jev::Jev};
    use axum::{Json, Router, routing};
    use std::time::Duration;

    let (mut app, child) = setup_with(pool, false, |file, doc| {
        if file == "programa.json" {
            doc["lectores"]["matices"] = json!(["mi hermano"]);
        }
    })
    .await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (send, mut seen) = tokio::sync::mpsc::unbounded_channel();
    let endpoint = format!("http://{}/", listener.local_addr().unwrap());
    // Jev says the student's own is the mica, whatever else they name.
    let service = Router::new().route(
        "/",
        routing::post(move |Json(body): Json<Value>| async move {
            send.send(body.clone()).unwrap();
            let answers: serde_json::Map<String, Value> = body["questions"]
                .as_object()
                .unwrap()
                .keys()
                .map(|id| {
                    let p = if id == "mica" { 0.9 } else { 0.1 };
                    (id.clone(), json!({"type":"noul","noul":p}))
                })
                .collect();
            Json(json!({"model":body["model"],"answers":answers}))
        }),
    );
    let server = tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
    app.state.intents = Intents::with(Jev::at(endpoint, "fake".into(), Duration::from_millis(500)));
    app.router = http::router(app.state.clone());
    let (pupil, _) = start(&app, &child).await;
    // Invented answers like ones that filled a slot with what was denied or
    // was someone else's.
    let denied = "Pienso que cuarzo no, jaja. Prefiero mica";
    assert!(said_in(&pupil.says(json!({"said":denied})).await).ends_with("tile?"));
    let request = seen.try_recv().unwrap();
    assert_eq!(request["state"], json!({"asked":"stone?","answer":denied}));
    assert_eq!(request["questions"].as_object().unwrap().len(), 2);
    assert!(seen.try_recv().is_err(), "one question to Jev for the answer");
    // The words alone would keep both: what the brother collects is not
    // the student's.
    let brother = "Creo que mica, pero mi hermano colecciona cuarzo";
    pupil.says(json!({"said":brother})).await;
    assert_eq!(seen.try_recv().unwrap()["state"], json!({"asked":"tile?","answer":brother}));
    assert!(seen.try_recv().is_err());
    for query in [
        "select count(*) from session_engine_inputs where input->'slots'->'stone' = '[\"mica\"]'::jsonb",
        "select count(*) from session_engine_inputs where input->'slots'->'tile' = '[\"mica\"]'::jsonb",
    ] {
        assert_eq!(app.count(query).await, 1, "{query}");
    }
    server.abort();
    finish(&pupil).await;
}

/// `named_pet`, with the pet's name asked late, a question that names the
/// pet and a line that says its name back.
fn pet_play(file: &str, doc: &mut Value) {
    named_pet(file, doc);
    match file {
        "programa.json" => {
            doc["lectores"]["mascotas"] = json!(["gato"]);
            doc["situaciones"]["nombre_mascota"] = json!({"6_17":["Hi {mascota}!","Hi!"]});
        }
        "rapport.json" => {
            doc["nodos"].as_array_mut().unwrap().last_mut().unwrap()["prioridad"] = json!(5);
            for (id, priority) in [("play", 2), ("wood", 3)] {
                let extra = interview(id);
                let mut node = extra["nodos"][0].clone();
                node["prioridad"] = json!(priority);
                if id == "play" {
                    node["pregunta"] = json!({"6_17":["Play {mascota}?","Play?"]});
                }
                doc["casillas"].as_array_mut().unwrap().push(extra["casillas"][0].clone());
                doc["nodos"].as_array_mut().unwrap().push(node);
            }
        }
        _ => {}
    }
}

#[sqlx::test(migrations = false)]
async fn a_pet_named_in_passing_is_said_back_with_the_question_about_it(pool: PgPool) {
    let (app, child) = setup_with(pool, true, pet_play).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"));
    // While its readers read the name, the question that says it waits.
    let told = pupil.says(json!({"said":"cuarzo, y mi gato Garfieldo duerme"})).await;
    assert!(said_in(&told).ends_with("wood?"), "{told}");
    wait_for_name(&app, "select count(*) from session_engine_inputs where input->>'name_checked' = 'fine'")
        .await;
    let named = pupil.says(json!({"said":"mica"})).await;
    assert!(said_in(&named).ends_with("Hi Garfieldo! | Play Garfieldo?"), "{named}");
    // The name's own question is never asked.
    let next = pupil.says(json!({"said":"mica"})).await;
    assert!(!said_in(&next).contains("Name?") && !said_in(&next).contains("Hi"), "{next}");
    finish(&pupil).await;
}

/// The talk about classes asks first what is hard, and any answer may tell it.
fn hard_in_passing(file: &str, doc: &mut Value) {
    if file != "t1.json" {
        return;
    }
    let fern = json!({"id":"fern","dice":"fern","significa":"fern","palabras":["helecho"],
        "palabras_indirectas":["me cuesta el helecho"]});
    doc["casillas"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"hard","tipo":"opcion","indirecta":true,"valores":[fern]}));
    doc["nodos"].as_array_mut().unwrap().push(json!({"id":"hard","llena":"hard","prioridad":0,
        "cuando":{"casilla":"hard","estado":"desconocida"},"pregunta":lines("hard?")}));
}

#[sqlx::test(migrations = false)]
async fn what_is_told_of_the_classes_while_getting_to_know_each_other_is_not_asked_again(pool: PgPool) {
    let (app, child) = setup_with(pool, false, hard_in_passing).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"), "{opening}");
    let said = said_in(&pupil.says(json!({"said":"cuarzo, y me cuesta el helecho"})).await);
    assert!(said.ends_with("tile?") && !said.contains("hard?"), "{said}");
    let kept =
        "select count(*) from session_engine_inputs where input->'slots'->'hard' = '[\"fern\"]'::jsonb";
    assert_eq!(app.count(kept).await, 1);
    finish(&pupil).await;
}

/// `hard_in_passing`, where words may grade what is hard and the program has
/// a courtesy.
fn hard_past_fillers(file: &str, doc: &mut Value) {
    hard_in_passing(file, doc);
    match file {
        "programa.json" => doc["lectores"]["cortesia"] = json!(["profe"]),
        "t1.json" => {
            let slots = doc["casillas"].as_array_mut().unwrap();
            slots.last_mut().unwrap()["relleno"] = json!(["un poquito", "sobre todo"]);
        }
        _ => {}
    }
}

/// What the tutor says once `said` answered the first question, and how many
/// answers kept the fern as what is hard. The talk about classes asks what is
/// hard first, unless it was told.
async fn hard_after(pool: PgPool, change: impl FnMut(&str, &mut Value), said: &str) -> (String, i64) {
    let (app, child) = setup_with(pool, false, change).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"), "{opening}");
    let told = said_in(&pupil.says(json!({ "said": said })).await);
    let kept =
        "select count(*) from session_engine_inputs where input->'slots'->'hard' = '[\"fern\"]'::jsonb";
    let kept = app.count(kept).await;
    finish(&pupil).await;
    (told, kept)
}

#[sqlx::test(migrations = false)]
async fn what_is_told_in_passing_is_read_past_a_word_that_only_grades_it(pool: PgPool) {
    let said = "cuarzo, y me cuesta profe un poquito, sobre todo el helecho";
    let (told, kept) = hard_after(pool, hard_past_fillers, said).await;
    assert!(told.ends_with("tile?") && !told.contains("hard?"), "{told}");
    assert_eq!(kept, 1);
}

#[sqlx::test(migrations = false)]
async fn what_is_told_in_passing_is_not_read_past_the_end_of_a_sentence(pool: PgPool) {
    let said = "cuarzo. Me cuesta un poquito. El helecho me gusta";
    let (told, kept) = hard_after(pool, hard_past_fillers, said).await;
    assert!(told.ends_with("hard?"), "{told}");
    assert_eq!(kept, 0);
}

#[sqlx::test(migrations = false)]
async fn what_is_told_in_passing_is_not_read_into_another_clause(pool: PgPool) {
    let said = "cuarzo, me cuesta un poquito, el helecho me gusta";
    let (told, kept) = hard_after(pool, hard_past_fillers, said).await;
    assert!(told.ends_with("hard?"), "{told}");
    assert_eq!(kept, 0);
}

#[sqlx::test(migrations = false)]
async fn a_slot_with_no_such_words_is_told_in_passing_only_in_full(pool: PgPool) {
    let said = "cuarzo, y me cuesta un poquito el helecho";
    let (told, kept) = hard_after(pool, hard_in_passing, said).await;
    assert!(told.ends_with("hard?"), "{told}");
    assert_eq!(kept, 0);
}

/// `pet_play`, where the pet told of in passing is asked about at once: its
/// kind names the question of its name, and its name the question that names it.
fn pet_thread(file: &str, doc: &mut Value) {
    pet_play(file, doc);
    if file != "rapport.json" {
        return;
    }
    let cat =
        json!({"id":"cat","dice":"cat","significa":"cat","palabras":["gato"],"palabras_indirectas":["gato"]});
    let slots = doc["casillas"].as_array_mut().unwrap();
    slots.iter_mut().find(|slot| slot["id"] == "mascota_nombre").unwrap()["sigue"] = json!("play");
    slots.push(json!({"id":"kind","tipo":"opcion","indirecta":true,"sigue":"pet","valores":[cat]}));
    doc["nodos"].as_array_mut().unwrap().push(json!({"id":"kind","llena":"kind","prioridad":8,
        "cuando":{"casilla":"kind","estado":"desconocida"},"pregunta":lines("kind?")}));
}

#[sqlx::test(migrations = false)]
async fn a_pet_the_family_asked_to_be_careful_with_is_not_asked_about_nor_its_name_kept(pool: PgPool) {
    let (app, child) = setup_with(pool, true, |file, doc| {
        pet_thread(file, doc);
        match file {
            "programa.json" => doc["acuses"]["otro"] = lines("otro"),
            "rapport.json" => {
                for slot in doc["casillas"].as_array_mut().unwrap() {
                    if slot["id"] == "play" {
                        slot["requerida"] = json!(false);
                    } else if slot["id"] == "kind" {
                        slot["valores"][0]["eco"] = lines("cat!");
                    }
                }
                for node in doc["nodos"].as_array_mut().unwrap() {
                    if node["id"] != "stone" && node["id"] != "wood" {
                        node["pregunta"] = lines(&format!("gato {}?", node["id"].as_str().unwrap()));
                    }
                }
            }
            _ => {}
        }
    })
    .await;
    asks_for_care(&app, &child, "Su gato murió hace poco").await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"), "{opening}");
    // Told of in passing, it is thanked for: nothing is said back of it, and
    // none of its questions follows.
    let told = said_in(&pupil.says(json!({"said":"cuarzo, y mi gato Garfieldo duerme"})).await);
    assert_eq!(told, "otro | wood?");
    let named = "select count(*) from session_engine_inputs where input::text ilike '%garfieldo%'";
    assert_eq!(app.count(named).await, 0);
    let next = said_in(&pupil.says(json!({"said":"mica"})).await);
    assert!(next.starts_with("neutro | ") && next.ends_with("tile?"), "{next}");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_pet_named_in_passing_is_asked_about_at_once_when_its_question_follows(pool: PgPool) {
    let (app, child) = setup_with(pool, true, pet_thread).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"));
    // The name is still being read: it is acknowledged and asked about in the
    // words without it, before the question whose turn it was.
    let told = said_in(&pupil.says(json!({"said":"cuarzo, y mi gato Garfieldo duerme"})).await);
    assert!(told.ends_with("Hi! | Play?"), "{told}");
    wait_for_name(&app, "select count(*) from session_engine_inputs where input->>'name_checked' = 'fine'")
        .await;
    // Said back once, and neither its kind nor its name is asked for.
    for _ in 0..2 {
        let next = said_in(&pupil.says(json!({"said":"mica"})).await);
        assert!(!next.contains("Hi") && !next.contains("Name?") && !next.contains("kind?"), "{next}");
    }
    finish(&pupil).await;
}

/// `talkative`, where the interview asks first whether they keep a fern, and
/// then which one, or which they would like: two questions that rest on the
/// answer to the first. Any answer may tell of a moss, and the tutor says it back.
fn fern_or_none(file: &str, doc: &mut Value) {
    talkative(file, doc);
    match file {
        "programa.json" => doc["situaciones"]["entendi_mal"] = lines("entendi_mal"),
        "rapport.json" => {
            let value = |id: &str, words: Value, full: Value| json!({"id":id,"dice":id,"significa":id,"palabras":words,"palabras_indirectas":full});
            let mut moss = value("moss", json!(["musgo"]), json!(["mi musgo"]));
            moss["eco"] = lines("moss!");
            let slots = doc["casillas"].as_array_mut().unwrap();
            slots.push(json!({"id":"has","tipo":"opcion","indirecta":true,"otro":"cierra","valores":[
                value("yes", json!(["tengo", "sí"]), json!(["tengo un helecho"])),
                value("without", json!(["no tengo", "no"]), json!(["no tengo helecho"]))]}));
            slots.push(json!({"id":"moss","tipo":"opcion","indirecta":true,"valores":[moss]}));
            for id in ["which", "wish"] {
                let big = value("big", json!(["grande"]), json!([]));
                slots.push(json!({"id":id,"tipo":"opcion","otro":"cierra","valores":[big]}));
            }
            let nodes = doc["nodos"].as_array_mut().unwrap();
            nodes.push(json!({"id":"has","llena":"has","prioridad":0,
                "cuando":{"casilla":"has","estado":"desconocida"},"pregunta":lines("has?")}));
            nodes.push(json!({"id":"moss","llena":"moss","prioridad":9,
                "cuando":{"casilla":"moss","estado":"desconocida"},"pregunta":lines("moss?")}));
            for (id, held) in [("which", "yes"), ("wish", "without")] {
                nodes.push(json!({"id":id,"llena":id,"prioridad":0,"pregunta":lines(&format!("{id}?")),
                    "cuando":{"todas":[{"casilla":id,"estado":"desconocida"},{"casilla":"has","es":held}]}}));
            }
        }
        _ => {}
    }
}

#[sqlx::test(migrations = false)]
async fn of_two_options_an_answer_names_the_one_told_in_full_is_the_answer(pool: PgPool) {
    let (app, child) = setup_with(pool, false, fern_or_none).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("has?"), "{opening}");
    // "Tengo" is said on the way to saying there is none.
    let said = said_in(&pupil.says(json!({"said":"tengo que pensarlo, pero no tengo helecho"})).await);
    assert!(said.ends_with("wish?"), "{said}");
    let kept =
        "select count(*) from session_engine_inputs where input->'slots'->'has' = '[\"without\"]'::jsonb";
    assert_eq!(app.count(kept).await, 1);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn an_answer_that_denies_what_a_question_rests_on_corrects_it(pool: PgPool) {
    let (app, child) = setup_with(pool, false, fern_or_none).await;
    let (pupil, _) = start(&app, &child).await;
    let misread = said_in(&pupil.says(json!({"said":"tengo"})).await);
    assert!(misread.ends_with("which?"), "{misread}");
    // Told in full that there is none, the student is heard: the question
    // about the fern they do not keep is left, and the one for those without is asked.
    let said = said_in(&pupil.says(json!({"said":"ya te dije que no tengo helecho"})).await);
    assert_eq!(said, "ya_dicho | wish?");
    let kept =
        "select count(*) from session_engine_inputs where input->'slots'->'has' = '[\"without\"]'::jsonb";
    assert_eq!(app.count(kept).await, 1);
    // What answers the question asked corrects nothing, whatever else it tells.
    let answered = said_in(&pupil.says(json!({"said":"grande, tengo un helecho"})).await);
    assert_eq!(answered, "neutro | stone?");
    assert_eq!(app.count(kept).await, 1);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn an_answer_that_begins_by_denying_what_was_read_corrects_it(pool: PgPool) {
    let (app, child) = setup_with(pool, false, fern_or_none).await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words});
    assert!(said_in(&pupil.says(say("tengo")).await).ends_with("which?"));
    // "No tengo" alone tells it nowhere else: at the question that rests on
    // having one, an answer that begins with it denies it.
    assert_eq!(said_in(&pupil.says(say("no tengo, solo quiero uno")).await), "entendi_mal | wish?");
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn what_an_answer_asks_corrects_nothing(pool: PgPool) {
    let (app, child) = setup_with(pool, false, fern_or_none).await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words});
    assert!(said_in(&pupil.says(say("no tengo")).await).ends_with("wish?"));
    // A question names what it asks about and tells nothing: nothing was misread.
    let asked = said_in(&pupil.says(say("No sé. ¿Y si mañana tengo un helecho?")).await);
    assert!(!asked.contains("entendi_mal") && !asked.contains("which?"), "{asked}");
    finish(&pupil).await;
}

/// `fern_or_none`, where any answer may tell which fern they keep, or which
/// they would like, and the tutor says each back in its own words.
fn fern_or_wish(file: &str, doc: &mut Value) {
    fern_or_none(file, doc);
    if file != "rapport.json" {
        return;
    }
    for slot in doc["casillas"].as_array_mut().unwrap() {
        let id = slot["id"].as_str().unwrap().to_string();
        if matches!(id.as_str(), "which" | "wish") {
            slot["indirecta"] = json!(true);
            slot["valores"][0]["palabras_indirectas"] = json!(["uno grande"]);
            slot["valores"][0]["eco"] = lines(&format!("{id} big!"));
        }
    }
}

// Regression: #857, an answer that denied keeping a fern and wished for a big one had the
// big one kept as the fern they keep, and its line said back.
#[sqlx::test(migrations = false)]
async fn what_an_answer_wishes_for_is_not_what_it_denies_having(pool: PgPool) {
    let (app, child) = setup_with(pool, false, fern_or_wish).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("has?"), "{opening}");
    let said = said_in(&pupil.says(json!({"said":"no tengo, pero quisiera uno grande"})).await);
    // The question about the fern they keep rests on keeping one, and the
    // answer denies it: its wish tells of none, and no line says it does.
    assert!(!said.contains("which big!"), "{said}");
    let kept = "select count(*) from session_engine_inputs where input->'slots'->'which' is not null";
    assert_eq!(app.count(kept).await, 0);
    // It tells what they would like: said back as a wish, and not asked for again.
    assert!(said.contains("wish big!") && !said.contains("wish?"), "{said}");
    let wished =
        "select count(*) from session_engine_inputs where input->'slots'->'wish' = '[\"big\"]'::jsonb";
    assert_eq!(app.count(wished).await, 1);
    let without =
        "select count(*) from session_engine_inputs where input->'slots'->'has' = '[\"without\"]'::jsonb";
    assert_eq!(app.count(without).await, 1);
    finish(&pupil).await;
}

// Regression: #857, an answer that told of the fern they keep had it kept as their wish too.
#[sqlx::test(migrations = false)]
async fn what_an_answer_tells_of_what_they_have_is_no_wish(pool: PgPool) {
    let (app, child) = setup_with(pool, false, fern_or_wish).await;
    let (pupil, _) = start(&app, &child).await;
    let said = said_in(&pupil.says(json!({"said":"tengo uno grande"})).await);
    // The fern they keep is said back, and its question is not asked.
    assert!(said.contains("which big!") && !said.contains("which?"), "{said}");
    // The question about a wish rests on keeping none: the answer tells no wish.
    let wished = "select count(*) from session_engine_inputs where input->'slots'->'wish' is not null";
    assert_eq!(app.count(wished).await, 0);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn what_a_story_tells_in_passing_is_said_back_and_the_model_asks_nothing_of_it(pool: PgPool) {
    let (app, child) = setup_with(pool, false, fern_or_none).await;
    let (pupil, _) = start(&app, &child).await;
    let say = |words: &str| json!({"said":words,"rapport_followup":true});
    assert!(said_in(&pupil.says(say("tengo")).await).ends_with("which?"));
    // Corrected without a complaint, they are told it was misread; and what
    // was true before may be told again.
    assert_eq!(said_in(&pupil.says(say("no tengo helecho")).await), "entendi_mal | wish?");
    assert_eq!(said_in(&pupil.says(say("la verdad tengo un helecho")).await), "entendi_mal | which?");
    assert!(said_in(&pupil.says(say("grande")).await).ends_with("stone?"));
    // The answer names its stone and tells of the moss: said back, with the
    // next question, and no question of the model's that would ask for it again.
    let story = pupil.says(say("El cuarzo parece un castillo al lado de mi musgo")).await;
    assert!(story["converse"].is_null(), "{story}");
    assert_eq!(said_in(&story), "neutro | moss! | wood?");
    finish(&pupil).await;
}

/// `talkative`, with a slot told in passing whose value the tutor says as it
/// says one of the first question's.
fn said_the_same(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "rapport.json" {
        doc["casillas"].as_array_mut().unwrap().push(json!({"id":"gem","tipo":"opcion","indirecta":true,
            "valores":[{"id":"rose","dice":"quartz","significa":"Rose quartz","palabras":[],
                "palabras_indirectas":["cuarzo rosa"],"eco":lines("gem!")}]}));
    }
}

#[sqlx::test(migrations = false)]
async fn what_the_tutor_said_back_before_is_not_said_back_again(pool: PgPool) {
    let (app, child) = setup_with(pool, false, said_the_same).await;
    let (pupil, _) = start(&app, &child).await;
    assert_eq!(said_in(&pupil.says(json!({"said":"cuarzo"})).await), "neutro | wood?");
    // The rose quartz is told in passing and kept; "quartz" was said before.
    let said = said_in(&pupil.says(json!({"said":"mica, como mi cuarzo rosa"})).await);
    assert!(said.starts_with("neutro | ") && !said.contains("gem!"), "{said}");
    let kept = "select count(*) from session_engine_inputs where input->'slots'->'gem' = '[\"rose\"]'::jsonb";
    assert_eq!(app.count(kept).await, 1);
    finish(&pupil).await;
}

/// `talkative`, where the tutor says back a quartz of the first question, a
/// conch any answer may tell of, and a rose quartz it says as it says a quartz.
fn two_told(file: &str, doc: &mut Value) {
    talkative(file, doc);
    if file == "rapport.json" {
        doc["casillas"][0]["valores"][0]["eco"] = lines("quartz!");
        let slots = doc["casillas"].as_array_mut().unwrap();
        slots.push(json!({"id":"shell","tipo":"opcion","indirecta":true,
            "valores":[{"id":"conch","dice":"conch","significa":"Conch","palabras":[],
                "palabras_indirectas":["caracola"],"eco":lines("shell!")}]}));
        slots.push(json!({"id":"gem","tipo":"opcion","indirecta":true,
            "valores":[{"id":"rose","dice":"quartz","significa":"Rose quartz","palabras":[],
                "palabras_indirectas":["cuarzo rosa"],"eco":lines("gem!")}]}));
    }
}

/// Fifteen invented words that name the quartz asked for and, in passing, a conch.
const QUARTZ_AND_CONCH: &str =
    "El cuarzo parece un castillo cuando lo giro al lado de mi caracola más grande";

// Regression: #855, an answer that names the value asked for and tells another in passing
// heard the line of each, one after the other, before the next question.
#[sqlx::test(migrations = false)]
async fn an_answer_that_names_two_values_is_said_back_in_one_line(pool: PgPool) {
    let (app, child) = setup_with(pool, false, two_told).await;
    let (pupil, _) = start(&app, &child).await;
    assert_eq!(QUARTZ_AND_CONCH.split_whitespace().count(), 15);
    // No sentence of the model's is granted: the quartz is what was asked
    // and has its line. The conch's line is not said after it, one line of
    // the program after another before the next question.
    let told = pupil.says(json!({"said":QUARTZ_AND_CONCH})).await;
    assert_eq!(said_in(&told), "quartz! | wood?");
    // The conch is kept all the same.
    let kept =
        "select count(*) from session_engine_inputs where input->'slots'->'shell' = '[\"conch\"]'::jsonb";
    assert_eq!(app.count(kept).await, 1);
    finish(&pupil).await;
}

// Regression: #855, two values the tutor says the same way got two lines of a kind in a turn.
#[sqlx::test(migrations = false)]
async fn a_value_said_as_the_answers_own_is_not_said_back_after_it(pool: PgPool) {
    let (app, child) = setup_with(pool, false, two_told).await;
    let (pupil, _) = start(&app, &child).await;
    // "Cuarzo rosa" names the quartz asked for and, in passing, the rose
    // quartz the tutor says the same way: one line, never two of a kind.
    let said = "Mi cuarzo rosa parece un castillo cuando lo giro cerca de la ventana cada tarde";
    assert_eq!(said.split_whitespace().count(), 15);
    assert_eq!(said_in(&pupil.says(json!({"said":said})).await), "quartz! | wood?");
    let kept = "select count(*) from session_engine_inputs where input->'slots'->'gem' = '[\"rose\"]'::jsonb";
    assert_eq!(app.count(kept).await, 1);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn the_models_sentence_about_two_values_stands_for_that_one_line(pool: PgPool) {
    let (app, child) = setup_with(pool, false, two_told).await;
    let (pupil, _) = start(&app, &child).await;
    // The worker asks for both, as in a meeting. The model's sentence is
    // granted in place of the quartz's line, which is what is said when the
    // sentence comes late; the conch's line was never said beside either.
    let both = json!({"said":QUARTZ_AND_CONCH,"rapport_followup":true,"rapport_bridge":true});
    let told = pupil.says(both).await;
    assert_eq!(told["converse"], "rapport_bridge", "{told}");
    assert_eq!(said_in(&told), "quartz! | wood?");
    assert_eq!((&told["lines"][0]["reword"], &told["lines"][1]["reword"]), (&json!(true), &json!(false)));
    finish(&pupil).await;
}

/// `two_told`, where an answer that names no stone closes the first question,
/// which has a line of its own for such an answer.
fn two_told_or_other(file: &str, doc: &mut Value) {
    two_told(file, doc);
    if file == "rapport.json" {
        doc["casillas"][0]["otro"] = json!("cierra");
        doc["nodos"][0]["ramas"] = json!({"otro":{"decir":lines("other!")}});
    }
}

#[sqlx::test(migrations = false)]
async fn what_is_told_in_passing_is_said_back_after_a_line_that_names_no_value(pool: PgPool) {
    let (app, child) = setup_with(pool, false, two_told_or_other).await;
    let (pupil, _) = start(&app, &child).await;
    // No stone is named: the question's line for such an answer says nothing
    // of what was told, and the conch's line is still the one said back.
    let said = "Junto piedras del río y las guardo al lado de mi caracola más grande";
    assert_eq!(said_in(&pupil.says(json!({"said":said})).await), "other! | shell! | wood?");
    finish(&pupil).await;
}

/// `pet_play`, where "se llama" marks a disclosure, as it does in a package.
fn pet_play_guarded(file: &str, doc: &mut Value) {
    pet_play(file, doc);
    if file == "programa.json" {
        doc["lectores"]["sensible"] = json!(["llamo", "llama", "vivo", "calle"]);
    }
}

#[sqlx::test(migrations = false)]
async fn an_answer_that_names_the_pet_again_is_still_read(pool: PgPool) {
    let (app, child) = setup_with(pool, true, pet_play_guarded).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"));
    let told = pupil.says(json!({"said":"cuarzo, y mi gato Garfieldo duerme"})).await;
    assert!(said_in(&told).ends_with("wood?"), "{told}");
    wait_for_name(&app, "select count(*) from session_engine_inputs where input->>'name_checked' = 'fine'")
        .await;
    // The name is known: said again in the clause that answers, it is no
    // disclosure to pass the question over.
    let again = said_in(&pupil.says(json!({"said":"es mica como mi gato que se llama Garfieldo"})).await);
    assert!(!again.contains("no_importa") && again.ends_with("Play Garfieldo?"), "{again}");
    let kept =
        "select count(*) from session_engine_inputs where input->'slots'->'wood' = '[\"mica\"]'::jsonb";
    assert_eq!(app.count(kept).await, 1);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_name_given_right_after_telling_of_a_pet_is_the_pets(pool: PgPool) {
    let (app, child) = setup_with(pool, true, pet_play).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"));
    // The pet is told of in one answer and named in the next: no disclosure
    // to pass over, and the question it answered nothing of is asked again.
    pupil.says(json!({"said":"cuarzo, y juego con mi gato"})).await;
    let named = pupil.says(json!({"said":"se llama Garfieldo"})).await;
    assert!(said_in(&named).starts_with("neutro | ") && !said_in(&named).contains("no_importa"), "{named}");
    wait_for_name(&app, "select count(*) from session_engine_inputs where input->>'name_checked' = 'fine'")
        .await;
    // The name's own question is never asked.
    for _ in 0..2 {
        let next = pupil.says(json!({"said":"mica"})).await;
        assert!(!said_in(&next).contains("Name?"), "{next}");
    }
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn a_pet_named_before_the_animal_is_heard_by_jev(pool: PgPool) {
    use aule_platform::{engine::Intents, jev::Jev};
    use axum::{Json, Router, routing};
    use std::time::Duration;

    let (mut app, child) = setup_with(pool, true, pet_play).await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (send, mut seen) = tokio::sync::mpsc::unbounded_channel();
    let endpoint = format!("http://{}/", listener.local_addr().unwrap());
    let service = Router::new().route(
        "/",
        routing::post(move |Json(body): Json<Value>| async move {
            if body["questions"].get("name_words").is_none() {
                return Json(json!({}));
            }
            send.send(body["state"]["answer"].clone()).unwrap();
            Json(json!({"model":body["model"],"answers":{
                "gives_a_name":{"type":"noul","noul":0.95},
                "name_words":{"type":"choice","choice":"Garfieldo","probabilities":{"Garfieldo":0.9}}}}))
        }),
    );
    let server = tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
    app.state.intents = Intents::with(Jev::at(endpoint, "fake".into(), Duration::from_millis(500)));
    app.router = http::router(app.state.clone());
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"));
    // An answer that tells of no pet is not sent to be read for a name.
    pupil.says(json!({"said":"cuarzo, y juego con Garfieldo"})).await;
    assert!(seen.try_recv().is_err());
    // The name before the animal: no word of the program finds it, and Jev
    // points at it. It is kept like one a rule found.
    let told = "mica, y le doy de comer a Garfieldo mi gato";
    let heard = pupil.says(json!({"said":told})).await;
    assert!(said_in(&heard).ends_with("wood?"), "{heard}");
    assert_eq!(seen.try_recv().unwrap(), json!(told));
    wait_for_name(&app, "select count(*) from session_engine_inputs where input->>'name_checked' = 'fine'")
        .await;
    // The name's own question is never asked.
    let next = pupil.says(json!({"said":"mica"})).await;
    assert!(!said_in(&next).contains("Name?"), "{next}");
    server.abort();
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn the_math_protocol_works_without_an_exercise_bank_and_preserves_separate_consent(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    let (pupil, opening) = start(&app, &child).await;
    assert!(said_in(&opening).ends_with("stone?"));
    let answer = pupil.says(json!({"said":"First"})).await;
    assert!(said_in(&answer).ends_with("tile?"));
    let (_, rejoin) = app.call(Method::GET, "/v1/agent/session", Some(&pupil.token), None).await;
    assert!(said_in(&rejoin["script"]).ends_with("tile?"));
    assert_eq!(pupil.says(json!({"said":"¿Qué es un poema?"})).await["converse"], "t1");
    pupil.says(json!({"said":"mica"})).await;
    let n = measure(&pupil, "A").await;
    assert_eq!(n, 16);
    finish(&pupil).await;
    assert!(app.llm.asked.lock().unwrap().is_empty());
    assert_eq!(app.count("select count(*) from memories").await, 0);
    assert_eq!(
        app.count(
            "select count(*) from attempts where source='engine' and evaluator_revision='t2-v1' and correct"
        )
        .await,
        16
    );
    let (_, profile) = app.admin(Method::GET, &format!("/v1/children/{child}/skills"), None).await;
    assert_eq!(profile["screening"]["form"], "A");
    assert_eq!(profile["screening"]["levels"].as_object().unwrap().len(), 4);
    let (_, facts) = app.admin(Method::GET, &format!("/v1/children/{child}/sessions/facts"), None).await;
    assert_eq!(facts["sessions"][0]["screening"], 16, "{facts}");
    let body = json!({"child_id":child,"audience":"child"});
    let (_, ordinary) = app.admin(Method::POST, "/v1/sessions", Some(body.clone())).await;
    assert_eq!(ordinary["engine"], false);
    // Twenty days after the first measurement is still early; from the twenty-first the second one is due.
    sqlx::query("update sessions set started_at=now()-interval '21 days',created_at=now()-interval '21 days',ended_at=now()-interval '20 days' where engine")
        .execute(&app.state.pool).await.unwrap();
    let (_, ordinary) = app.admin(Method::POST, "/v1/sessions", Some(body.clone())).await;
    assert_eq!(ordinary["engine"], false);
    sqlx::query("update sessions set started_at=now()-interval '22 days',created_at=now()-interval '22 days',ended_at=now()-interval '21 days 1 hour' where engine")
        .execute(&app.state.pool).await.unwrap();
    let (followup, opening) = start(&app, &child).await;
    assert!(!said_in(&opening).contains("stone?"));
    let (_, previous) = app.admin(Method::GET, &format!("/v1/children/{child}/skills"), None).await;
    assert_eq!(previous["screening"], profile["screening"]);
    assert_eq!(measure(&followup, "B").await, 16);
    finish(&followup).await;
    let (_, both) = app.admin(Method::GET, &format!("/v1/children/{child}/skills"), None).await;
    assert_eq!(both["screening"]["form"], "B");
    assert_eq!(both["screening"]["baseline"], profile["screening"]["levels"]);
    assert_eq!(app.count("select count(distinct question_id) from attempts").await, 32);
    let (_, ordinary) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(ordinary["engine"], false);
}

#[sqlx::test(migrations = false)]
async fn each_fact_is_embedded_once_and_names_and_words_never_reach_progress(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    app.consent(&child, "transcripts", true).await;
    let (pupil, _) = start(&app, &child).await;
    let said = json!({"turns":[{"seq":0,"role":"child","content":"Synthetic words"}]});
    let (status, _) = app.call(Method::POST, "/v1/agent/session/turns", Some(&pupil.token), Some(said)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(app.count("select count(*) from session_turns").await, 1);
    pupil.says(json!({"said":"cuarzo y mica"})).await;
    let request = pupil.says(json!({"said":"paso"})).await;
    assert!(said_in(&request).ends_with("Save?"));
    pupil.says(json!({"said":"sí"})).await;
    pupil.says(json!({"said":"sí"})).await;
    let item = pupil.step().await["card"].clone();
    pupil.says(json!({"said":"dos"})).await;
    assert!(pupil.step().await["card"]["statement"].as_str().unwrap().contains("P3 red completo"));
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from attempts where not correct").await, 1);
    assert_eq!(
        app.count("select count(*) from memories where embedding is not null and kind='preference'").await,
        2
    );
    // Never what was said. Under the family's consent the answers ride only in
    // what a later room of the unfinished meeting takes up.
    assert_eq!(
        app.count("select count(*) from sessions where engine_start::text ~* 'cuarzo|mateo'").await,
        0
    );
    assert_eq!(
        app.count(
            "select count(*) from sessions
             where (engine_start #- '{first_session,interview,kept}')::text ~* 'mica'"
        )
        .await,
        0
    );
    let (resumed, _) = start(&app, &child).await;
    assert_eq!(resumed.step().await["stage"], "ready");
    assert!(resumed.step().await["card"].is_null());
    resumed.says(json!({"said":"sí"})).await;
    assert_ne!(resumed.step().await["card"], item);
    assert_eq!(resumed.step().await["stage"], "t2");
    resumed.says(json!({"said":"ocho"})).await;
    finish(&resumed).await;
    assert_eq!(app.count("select count(*) from attempts").await, 2);
    assert_eq!(app.count("select count(*) from sessions where engine_start::text ~* 'mica'").await, 1);
    app.consent(&child, "memory", false).await;
    assert_eq!(app.count("select count(*) from memories").await, 0);
    assert_eq!(app.count("select count(*) from sessions where engine_start::text ~* 'mica'").await, 0);
}

/// A program that says how a later room takes a meeting up (`retoma`, in
/// the program and in the challenges' lines), with a second rapport question
/// that depends on the first answer.
fn takes_up(file: &str, doc: &mut Value) {
    match file {
        "programa.json" => doc["situaciones"]["retoma"] = lines("retoma"),
        "t2/pruebas.json" => doc["lineas"]["retoma"] = lines("retoma retos"),
        "rapport.json" => {
            doc["casillas"].as_array_mut().unwrap().push(json!({"id":"pebble","tipo":"opcion","valores":[
                {"id":"round","dice":"round","significa":"Round","palabras":["redonda"]},
                {"id":"flat","dice":"flat","significa":"Flat","palabras":["plana"]}
            ]}));
            doc["nodos"].as_array_mut().unwrap().push(json!({"id":"pebble","llena":"pebble",
                "cuando":{"todas":[{"casilla":"pebble","estado":"desconocida"},{"casilla":"stone","contiene":"mica"}]},
                "prioridad":2,"pregunta":lines("pebble?"),
                "opciones":{"6_17":[{"texto":"Round","valor":"round"},{"texto":"Flat","valor":"flat"}]}}));
        }
        _ => {}
    }
}

/// What a guardian's app reads of how the child's first meeting stands.
pub(super) async fn first_status(app: &App, child: &str) -> Value {
    app.admin(Method::GET, &format!("/v1/children/{child}"), None).await.1["first_session"]["status"].clone()
}

/// How many rows of the room hold `pattern` anywhere in their progress.
async fn holding(app: &App, room: &Pupil<'_>, pattern: &str) -> i64 {
    sqlx::query_scalar("select count(*) from sessions where id::text = $1 and engine_start::text ilike $2")
        .bind(&room.session)
        .bind(format!("%{pattern}%"))
        .fetch_one(&app.state.pool)
        .await
        .unwrap()
}

/// Answers every challenge right until the meeting closes.
async fn through_the_challenges(pupil: &Pupil<'_>) {
    for _ in 0..16 {
        assert_eq!(pupil.step().await["stage"], "t2");
        if pupil.says(json!({"said":"ocho"})).await["closed"] == true {
            return;
        }
    }
    panic!("the challenges did not close");
}

/// The family is told once, about the whole meeting.
async fn summaries(app: &App) -> i64 {
    app.deliver_events().await;
    let reviews = app.count("select count(*) from session_reviews").await;
    assert_eq!(app.count("select count(*) from notices where kind = 'session_summary'").await, reviews);
    reviews
}

#[sqlx::test(migrations = false)]
async fn a_meeting_cut_in_its_rapport_goes_on_at_its_next_question_with_what_the_family_allows(pool: PgPool) {
    let (app, child) = setup_with(pool, true, |file, doc| {
        named_pet(file, doc);
        takes_up(file, doc);
    })
    .await;
    assert_eq!(first_status(&app, &child).await, "not_started");
    let (first, opening) = start(&app, &child).await;
    assert_eq!(said_in(&opening), "Synthetic AI | Intro | recuerdo | Name?");
    pupil_names_galleta(&app, &first).await;
    assert_eq!(said_in(&first.says(json!({"said":"mica"})).await), "neutro | pebble?");
    finish(&first).await;
    // A cut leaves the meeting in progress, and the family waits for its summary.
    assert_eq!(first_status(&app, &child).await, "in_progress");
    assert_eq!(summaries(&app).await, 0);
    assert_eq!(holding(&app, &first, "galleta").await, 1);

    // The next room goes on at the next unanswered question, the pet's name and the answers taken up.
    let (second, opening) = start(&app, &child).await;
    assert_eq!(said_in(&opening), "Synthetic AI | Intro | recuerdo | retoma | pebble?");
    assert_eq!((holding(&app, &first, "galleta").await, holding(&app, &second, "galleta").await), (0, 1));
    assert_eq!(said_in(&second.says(json!({"said":"Round"})).await), "neutro | rapport_a_t1 | tile?");
    assert_eq!(said_in(&second.says(json!({"said":"mica"})).await), "neutro | t1_a_t2 | entrada | continuar");
    second.says(json!({"said":"sí"})).await;
    let statement = second.step().await["card"]["statement"].as_str().unwrap().to_string();
    assert!(statement.starts_with("Galleta A P4 red nucleo"), "{statement}");
    through_the_challenges(&second).await;
    finish(&second).await;
    assert_eq!(first_status(&app, &child).await, "finished");
    assert_eq!(summaries(&app).await, 1);
    // Once the meeting ends no row keeps the answers, and the name is one memory.
    assert_eq!(
        app.count("select count(*) from sessions where engine_start::text ilike '%galleta%'").await,
        0
    );
    assert_eq!(app.count("select count(*) from memories where content = 'Pet Galleta.'").await, 1);
}

/// The first room names the pet, and its name reads fine.
async fn pupil_names_galleta(app: &App, pupil: &Pupil<'_>) {
    assert_eq!(said_in(&pupil.says(json!({"said":"Se llama galleta"})).await), "Nice! | stone?");
    wait_for_name(app, "select count(*) from session_engine_inputs where input->>'name_checked' = 'fine'")
        .await;
}

#[sqlx::test(migrations = false)]
async fn without_consent_a_later_room_knows_what_was_answered_not_the_answers(pool: PgPool) {
    let (app, child) = setup_with(pool, false, takes_up).await;
    let (first, _) = start(&app, &child).await;
    assert_eq!(said_in(&first.says(json!({"said":"mica"})).await), "neutro | pebble?");
    finish(&first).await;
    assert_eq!(holding(&app, &first, "\"mica\"").await, 0);
    // Cut in the rapport: what depended on the answer is not asked, and nothing is asked twice.
    let (second, opening) = start(&app, &child).await;
    assert_eq!(said_in(&opening), "Synthetic AI | Intro | retoma | rapport_a_t1 | tile?");
    finish(&second).await;
    // Cut in T1, before its question was answered: it is asked again.
    let (third, opening) = start(&app, &child).await;
    assert_eq!(said_in(&opening), "Synthetic AI | Intro | retoma | tile?");
    assert_eq!(said_in(&third.says(json!({"said":"mica"})).await), "neutro | t1_a_t2 | entrada | continuar");
    third.says(json!({"said":"sí"})).await;
    assert_eq!(third.step().await["stage"], "t2");
    assert_eq!(
        app.count("select count(*) from sessions where engine_start::text ~* '\"(mica|quartz)\"'").await,
        0
    );
}

#[sqlx::test(migrations = false)]
async fn a_meeting_cut_during_the_challenges_asks_to_go_on_and_tells_the_family_once(pool: PgPool) {
    let (app, child) = setup_with(pool, false, takes_up).await;
    let (first, _) = start(&app, &child).await;
    assert_eq!(said_in(&first.says(json!({"said":"First"})).await), "neutro | rapport_a_t1 | tile?");
    first.says(json!({"said":"mica"})).await;
    first.says(json!({"said":"sí"})).await;
    for _ in 0..2 {
        first.says(json!({"said":"ocho"})).await;
    }
    finish(&first).await;
    assert_eq!(summaries(&app).await, 0);

    // The options were said in the introduction: the challenges are not introduced again.
    let (second, opening) = start(&app, &child).await;
    assert_eq!(said_in(&opening), "Synthetic AI | Intro | retoma | retoma retos");
    assert_eq!(second.step().await["stage"], "ready");
    assert_eq!(second.step().await["choices"]["options"], json!(["sí", "no"]));
    assert_eq!(said_in(&second.says(json!({"said":"no se oye"})).await), "repite | retoma retos");
    let (_, rejoin) = app.call(Method::GET, "/v1/agent/session", Some(&second.token), None).await;
    assert_eq!(said_in(&rejoin["script"]), "vuelve | retoma retos");
    second.says(json!({"said":"sí"})).await;
    through_the_challenges(&second).await;
    finish(&second).await;
    assert_eq!(summaries(&app).await, 1);
    assert_eq!(app.count("select count(*) from attempts where correct").await, 16);
}

#[sqlx::test(migrations = false)]
async fn an_unfinished_first_meeting_comes_before_an_objective(pool: PgPool) {
    // The program as production has it before `retoma`: the meeting is taken up all the same.
    let (app, child) = setup(pool, false).await;
    let (first, _) = start(&app, &child).await;
    first.says(json!({"said":"First"})).await;
    finish(&first).await;
    let homework = json!({"kind":"homework","subject":"matematica","topic":"Fracciones","due":null});
    let (second, opening) = start_with(&app, &child, homework.clone()).await;
    assert_eq!(said_in(&opening), "Synthetic AI | Intro | tile?");
    second.says(json!({"said":"mica"})).await;
    second.says(json!({"said":"sí"})).await;
    second.says(json!({"said":"ocho"})).await;
    finish(&second).await;
    assert_eq!(first_status(&app, &child).await, "in_progress");
    let (third, opening) = start_with(&app, &child, homework.clone()).await;
    assert_eq!(said_in(&opening), "Synthetic AI | Intro | entrada | continuar");
    third.says(json!({"said":"sí"})).await;
    through_the_challenges(&third).await;
    finish(&third).await;
    assert_eq!(first_status(&app, &child).await, "finished");
    assert_eq!(summaries(&app).await, 1);
    // A finished meeting no longer comes first.
    let body = json!({"child_id":child,"audience":"child","objective":homework});
    let (_, ordinary) = app.admin(Method::POST, "/v1/sessions", Some(body)).await;
    assert_eq!(ordinary["engine"], false);
}

#[sqlx::test(migrations = false)]
async fn safety_and_stopping_beat_the_next_prompt_and_no_other_route_can_grade(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    let (pupil, _) = start(&app, &child).await;
    assert_eq!(pupil.says(json!({"said":"¿Cuántas lunas tiene Marte?"})).await["converse"], "rapport");
    // A why is answered and the question asked once more; never a third time.
    assert!(said_in(&pupil.says(json!({"said":"¿por qué?"})).await).ends_with("stone?"));
    assert!(said_in(&pupil.says(json!({"said":"¿por qué?"})).await).ends_with("tile?"));
    pupil.says(json!({"said":"¿por qué?"})).await;
    assert_eq!(pupil.step().await["stage"], "t1");
    let pause = pupil.says(json!({"said":"¿por qué?"})).await;
    assert!(said_in(&pause).ends_with("pausa"));
    pupil.says(json!({"said":"sí"})).await;
    // A wish to start leaves what is left of T1, then the challenges begin.
    for said in ["iniciar", "sí"] {
        pupil.says(json!({"said":said})).await;
    }
    assert_eq!(pupil.step().await["stage"], "t2");
    assert!(pupil.step().await["card"].is_object());
    let typed = app
        .admin(Method::POST, &format!("/v1/sessions/{}/answers", pupil.session), Some(json!({"answer":"8"})))
        .await;
    assert_eq!(typed.0, StatusCode::CONFLICT);
    let response = pupil.says(json!({"said":"ocho","cared":true})).await;
    assert_eq!(response["closed"], true);
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from attempts").await, 0);
    assert_eq!(app.count("select count(*) from memories").await, 0);
    let second = app
        .child_of(
            &sqlx::query_scalar::<_, String>("select id::text from families limit 1")
                .fetch_one(&app.state.pool)
                .await
                .unwrap(),
        )
        .await;
    app.consent(&second, "voice", true).await;
    let (other, _) = start(&app, &second).await;
    assert_eq!(other.says(json!({"said":"sí, quiero terminar"})).await["closed"], true);
}

#[sqlx::test(migrations = false)]
async fn silence_never_grades_and_two_misses_with_discomfort_leave_the_domain(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    let (pupil, _) = start(&app, &child).await;
    pupil.says(json!({"said":"no me gusta el cuarzo pero sí la mica"})).await;
    pupil.says(json!({"said":"paso"})).await;
    pupil.says(json!({"said":"sí"})).await;
    assert_eq!(pupil.step().await["choices"]["options"], json!(["sí", "no"]));
    pupil.says(json!({"said":""})).await;
    pupil.says(json!({"said":"sí"})).await;
    assert_eq!(pupil.step().await["stage"], "ready");
    pupil.says(json!({"said":"sí"})).await;
    for _ in 0..2 {
        pupil.says(json!({"said":"dos"})).await;
    }
    pupil.says(json!({"said":"malestar"})).await;
    assert!(pupil.step().await["card"].is_null());
    pupil.says(json!({"said":""})).await;
    pupil.says(json!({"said":"sí"})).await;
    assert!(pupil.step().await["card"].is_null());
    pupil.says(json!({"said":"sí"})).await;
    let card = pupil.step().await["card"].clone();
    assert!(card["statement"].as_str().unwrap().contains("blue"));
    for _ in 0..2 {
        pupil.says(json!({"said":""})).await;
        assert_eq!(card, pupil.step().await["card"]);
    }
    assert_eq!(pupil.says(json!({"said":""})).await["closed"], true);
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from attempts where not correct").await, 2);
    assert_eq!(app.count("select count(*) from memories").await, 1);
    assert_eq!(app.count("select count(*) from memories where content like '%mica%'").await, 1);
    let (_, profile) = app.admin(Method::GET, &format!("/v1/children/{child}/skills"), None).await;
    assert!(profile["screening"].is_null());
}

#[sqlx::test(migrations = false)]
async fn revoking_memory_mid_interview_keeps_only_the_assessment(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    let (pupil, _) = start(&app, &child).await;
    pupil.says(json!({"said":"mica"})).await;
    app.consent(&child, "memory", false).await;
    pupil.says(json!({"said":"cuarzo"})).await;
    measure(&pupil, "A").await;
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from memories").await, 0);
    assert_eq!(app.count("select count(*) from attempts").await, 16);
    let (_, profile) = app.admin(Method::GET, &format!("/v1/children/{child}/skills"), None).await;
    assert_eq!(profile["screening"]["levels"].as_object().unwrap().len(), 4);
}

#[sqlx::test(migrations = false)]
async fn not_knowing_can_lower_the_next_difficulty_but_cannot_place_a_student(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    let (pupil, _) = start(&app, &child).await;
    // A wish to start skips no interview: T1 still asks what it needs.
    let wish = pupil.says(json!({"said":"iniciar"})).await;
    assert!(said_in(&wish).ends_with("tile?"), "{}", said_in(&wish));
    pupil.says(json!({"said":"paso"})).await;
    pupil.says(json!({"said":"sí"})).await;
    for grade in ["P4", "P3", "P2", "P2"] {
        let step = pupil.step().await;
        assert!(step["card"]["statement"].as_str().unwrap().contains(grade));
        pupil.says(json!({"said":"no sé"})).await;
    }
    assert!(pupil.step().await["card"]["statement"].as_str().unwrap().contains("blue"));
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from attempts").await, 0);
    let (_, profile) = app.admin(Method::GET, &format!("/v1/children/{child}/skills"), None).await;
    assert!(profile["screening"].is_null());
}

#[sqlx::test(migrations = false)]
async fn a_withdrawal_during_the_test_cancels_interview_memory_not_the_next_question(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    let (pupil, _) = start(&app, &child).await;
    pupil.says(json!({"said":"mica"})).await;
    pupil.says(json!({"said":"paso"})).await;
    pupil.says(json!({"said":""})).await;
    assert!(pupil.step().await["choices"].is_null());
    pupil.says(json!({"said":"sí"})).await;
    assert_eq!(pupil.step().await["stage"], "t1");
    pupil.says(json!({"said":"sí"})).await;
    pupil.says(json!({"said":"sí"})).await;
    let card = pupil.step().await["card"].clone();
    assert!(card.is_object());
    pupil.says(json!({"said":"descarta todo"})).await;
    assert_eq!(card, pupil.step().await["card"]);
    pupil.says(json!({"said":"ocho"})).await;
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from memories").await, 0);
    assert_eq!(app.count("select count(*) from attempts where correct").await, 1);
}

/// Reports one synthetic turn of the student's, as the agent does.
async fn report(pupil: &Pupil<'_>, seq: i32) {
    let said = json!({"turns":[{"seq":seq,"role":"child","content":"Synthetic words"}]});
    let (status, _) =
        pupil.app.call(Method::POST, "/v1/agent/session/turns", Some(&pupil.token), Some(said)).await;
    assert_eq!(status, StatusCode::OK);
}

#[sqlx::test(migrations = false)]
async fn a_first_meeting_is_written_down_only_where_the_family_keeps_transcripts(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    let (pupil, _) = start(&app, &child).await;
    report(&pupil, 0).await;
    assert_eq!(app.count("select count(*) from session_turns").await, 0);
    finish(&pupil).await;

    app.consent(&child, "transcripts", true).await;
    let (pupil, _) = start(&app, &child).await;
    report(&pupil, 0).await;
    finish(&pupil).await;
    // The review leaves it: its time is what deletes it (`jobs::housekeeping`).
    assert_eq!(app.count("select count(*) from session_turns").await, 1);
    sqlx::query("update sessions set ended_at=now()-interval '25 hours' where id::text=$1")
        .bind(&pupil.session)
        .execute(&app.state.pool)
        .await
        .unwrap();
    aule_platform::jobs::housekeeping(&app.state).await.unwrap();
    assert_eq!(app.count("select count(*) from session_turns").await, 0);
}

#[sqlx::test(migrations = false)]
async fn a_student_who_asks_to_keep_nothing_leaves_no_words(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    app.consent(&child, "transcripts", true).await;
    let (pupil, _) = start(&app, &child).await;
    pupil.says(json!({"said":"mica"})).await;
    report(&pupil, 0).await;
    assert_eq!(app.count("select count(*) from session_turns").await, 1);
    pupil.says(json!({"said":"descarta todo"})).await;
    assert_eq!(app.count("select count(*) from session_turns").await, 0);
    // What was still on its way is not stored either.
    report(&pupil, 1).await;
    assert_eq!(app.count("select count(*) from session_turns").await, 0);
}

#[sqlx::test(migrations = false)]
async fn a_privacy_request_wins_on_the_last_timed_turn(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    let (pupil, _) = start(&app, &child).await;
    for answer in ["mica", "paso", "sí", "sí", "ocho"] {
        pupil.says(json!({"said":answer})).await;
    }
    assert_eq!(pupil.step().await["stage"], "t2");
    sqlx::query("update sessions set started_at=now()-interval '55 minutes' where id::text=$1")
        .bind(&pupil.session)
        .execute(&app.state.pool)
        .await
        .unwrap();
    let bye = pupil.says(json!({"said":"descarta todo"})).await;
    assert_eq!(bye["closed"], true);
    assert!(said_in(&bye).contains("olvidar"));
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from memories").await, 0);
    assert_eq!(app.count("select count(*) from attempts where correct").await, 1);
}

#[sqlx::test(migrations = false)]
async fn a_pause_and_a_withdrawal_cannot_reopen_a_permission_question(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    let (pupil, _) = start(&app, &child).await;
    for answer in ["mica", "paso", "malestar"] {
        pupil.says(json!({"said":answer})).await;
    }
    let response = pupil.says(json!({"said":"descarta todo"})).await;
    assert!(said_in(&response).ends_with("pausa"));
    let resumed = pupil.says(json!({"said":"sí"})).await;
    assert!(!said_in(&resumed).contains("Save?"));
    assert_eq!(pupil.step().await["stage"], "ready");
    pupil.says(json!({"said":"sí"})).await;
    let card = pupil.step().await["card"].clone();
    pupil.says(json!({"said":""})).await;
    pupil.says(json!({"said":"ocho"})).await;
    assert_eq!(pupil.step().await["card"], card);
    let pause = pupil.says(json!({"said":"sin tema, malestar"})).await;
    assert!(said_in(&pause).contains("sin_mascota") && said_in(&pause).ends_with("pausa"));
    assert!(pupil.step().await["card"].is_null());
    pupil.says(json!({"said":"no"})).await;
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from attempts").await, 0);
    assert_eq!(app.count("select count(*) from memories").await, 0);
}

#[sqlx::test(migrations = false)]
async fn an_open_assent_prompt_expires_with_family_consent(pool: PgPool) {
    let (app, child) = setup(pool, true).await;
    let (pupil, _) = start(&app, &child).await;
    pupil.says(json!({"said":"mica"})).await;
    let request = pupil.says(json!({"said":"paso"})).await;
    assert!(said_in(&request).ends_with("Save?"));
    app.consent(&child, "memory", false).await;
    let answer = pupil.says(json!({"said":"sí"})).await;
    assert_eq!(pupil.step().await["stage"], "ready");
    assert!(!said_in(&answer).contains("Save?"));
    assert_eq!(
        app.count(
            "select count(*) from session_engine_inputs where input->'slots'->'permiso_memoria' = '[]'::jsonb"
        )
        .await,
        1
    );
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from memories").await, 0);
}

#[sqlx::test(migrations = false)]
async fn rejoining_after_the_deadline_does_not_reopen_the_card(pool: PgPool) {
    let (app, child) = setup(pool, false).await;
    let (pupil, _) = start(&app, &child).await;
    for said in ["iniciar", "paso", "sí"] {
        pupil.says(json!({"said":said})).await;
    }
    assert!(pupil.step().await["card"].is_object());
    sqlx::query("update sessions set started_at=now()-interval '55 minutes' where id::text=$1")
        .bind(&pupil.session)
        .execute(&app.state.pool)
        .await
        .unwrap();
    let expired = pupil.step().await;
    assert!(expired["card"].is_null() && expired["choices"].is_null());
    let (_, rejoin) = app.call(Method::GET, "/v1/agent/session", Some(&pupil.token), None).await;
    assert!(said_in(&rejoin["script"]).ends_with("fin_tiempo"));
    assert_eq!(rejoin["script"]["closed"], true);
    finish(&pupil).await;
}

#[sqlx::test(migrations = false)]
async fn the_pet_is_named_once_its_name_reads_fine_and_memory_needs_only_the_family(pool: PgPool) {
    let (app, child) = setup_with(pool, true, named_pet).await;
    let (pupil, opening) = start(&app, &child).await;
    let told = said_in(&opening);
    assert!(told.contains("recuerdo") && told.ends_with("Name?"), "{told}");
    let named = pupil.says(json!({"said":"Se llama galleta"})).await;
    // Nothing says a name before the readers of names have read it.
    assert_eq!(said_in(&named), "Nice! | stone?");
    wait_for_name(&app, "select count(*) from session_engine_inputs where input->>'name_checked' = 'fine'")
        .await;
    pupil.says(json!({"said":"mica"})).await;
    pupil.says(json!({"said":"cuarzo"})).await;
    assert_eq!(pupil.step().await["stage"], "ready");
    pupil.says(json!({"said":"sí"})).await;
    let statement = pupil.step().await["card"]["statement"].as_str().unwrap().to_string();
    assert!(statement.starts_with("Galleta A P4 red nucleo"), "{statement}");
    // Only in what a later room of this unfinished meeting may take up.
    assert_eq!(
        app.count(
            "select count(*) from sessions
             where (engine_start #- '{first_session,interview,kept}')::text ilike '%galleta%'"
        )
        .await,
        0
    );
    finish(&pupil).await;
    // Kept with the family's consent alone: no question asked the student.
    assert_eq!(app.count("select count(*) from memories").await, 3);
    assert_eq!(app.count("select count(*) from memories where content = 'Pet Galleta.'").await, 1);
}

#[sqlx::test(migrations = false)]
async fn a_pet_name_the_readers_refuse_is_never_said_nor_kept(pool: PgPool) {
    let (app, child) = setup_with(pool, true, named_pet).await;
    let (pupil, _) = start(&app, &child).await;
    pupil.says(json!({"said":"nombremal"})).await;
    wait_for_name(
        &app,
        "select count(*) from session_engine_inputs where input->>'name_checked' = 'refused'",
    )
    .await;
    for said in ["mica", "cuarzo", "sí"] {
        pupil.says(json!({"said":said})).await;
    }
    let statement = pupil.step().await["card"]["statement"].as_str().unwrap().to_string();
    assert!(statement.starts_with("A P4 red nucleo"), "{statement}");
    finish(&pupil).await;
    assert_eq!(app.count("select count(*) from memories where content ilike '%nombremal%'").await, 0);
    assert_eq!(app.count("select count(*) from memories").await, 2);
}

#[sqlx::test(migrations = false)]
async fn without_the_family_consent_nothing_tells_the_student_of_memory(pool: PgPool) {
    let (app, child) = setup_with(pool, false, named_pet).await;
    let (_, opening) = start(&app, &child).await;
    let told = said_in(&opening);
    assert!(!told.contains("recuerdo") && told.ends_with("Name?"), "{told}");
}

#[sqlx::test(migrations = false)]
async fn skill_practice_follows_an_actual_screening_miss_in_the_next_open_room(pool: PgPool) {
    let (mut app, child) = setup(pool, false).await;
    super::skill_practice::enable(&mut app, true);
    let (pupil, _) = start(&app, &child).await;
    for word in ["First", "mica", "sí"] {
        pupil.says(json!({"said":word})).await;
    }
    for _ in 0..16 {
        let step = pupil.step().await;
        let statement = step["card"]["statement"].as_str().unwrap();
        let answer = if statement.contains(" blue ") { "nueve" } else { "ocho" };
        if pupil.says(json!({"said":answer})).await["closed"] == true {
            break;
        }
    }
    finish(&pupil).await;
    assert!(app.count("select count(*) from attempts where skill_id='mock.item' and not correct").await > 0);
    let (room, token) = engine_session(&app, &child, Value::Null).await;
    assert_eq!(room["engine"], true);
    let (status, start) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK, "{start}");
    assert_eq!(start["skill_practice"], true);
    assert_eq!(said_in(&start["script"]), "Try Alpha?");
    let (status, release) = app
        .call(
            Method::POST,
            "/v1/agent/session/said",
            Some(&token),
            Some(json!({"said":"","revision":0,"handoff":true})),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(release["resume"], true);
    assert_eq!(app.count("select count(*) from attempts where source='tutor'").await, 0);
}
