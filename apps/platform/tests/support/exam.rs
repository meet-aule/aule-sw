//! The diagnosis as an exam on the screen: its sheet, its marking, what it
//! says, and what it leaves of the first meeting and of what is free.

use super::card_trial::{asked_for_a_card, open, refusal};
use super::first_session::{finish as finish_meeting, first_status, fixture, lines, offer, start};
use super::*;

fn named(name: &str) -> Value {
    json!({ "es": name, "en": name })
}

/// The invented package with an exam: three core questions and two others of
/// each area, all with options but the last, which is typed.
fn with_exam(path: &str, doc: &mut Value) {
    if path == "t2/examen.json" {
        let level = |id: &str, from: usize| json!({ "id": id, "desde": from, "nombre": named(id), "dice": named(&format!("says {id}")) });
        *doc = json!({
            "formato": "aule.examen/1", "version": "test", "idioma": "es", "estado": "test",
            "areas": { "red": named("Red"), "blue": named("Blue"), "green": named("Green"), "pink": named("Pink") },
            "niveles": [level("previo", 0), level("inicio", 6), level("proceso", 11), level("satisfactorio", 16)],
        });
    }
    if path == "programa.json" {
        doc["sin_retos"] =
            json!({ "encuadre": lines("Only a talk"), "a_despedida": lines("bye without challenges") });
        for language in ["es", "en"] {
            doc["resumen"][language]["conversacion"] = json!("A talk");
        }
    }
    if path == "t1.json" {
        // A required question about the challenges, asked before the others, and
        // an answer whose usual line names them.
        doc["casillas"].as_array_mut().unwrap().push(json!({
            "id": "first_challenge", "tipo": "opcion", "requerida": true,
            "valores": [{ "id": "red", "dice": "red", "significa": "Red", "palabras": ["rojo"] }]
        }));
        doc["nodos"].as_array_mut().unwrap().push(json!({
            "id": "first_challenge", "llena": "first_challenge", "prioridad": 0, "retos": true,
            "cuando": { "casilla": "first_challenge", "estado": "desconocida" },
            "pregunta": lines("Which challenge first?")
        }));
        doc["casillas"][0]["valores"][1]["eco"] = lines("Mica, and then the challenges");
        doc["casillas"][0]["valores"][1]["sin_retos"] = lines("Mica, just that");
    }
    if !path.starts_with("t2/items/") {
        return;
    }
    for item in doc["items"].as_array_mut().unwrap() {
        let id = item["id"].as_str().unwrap().to_string();
        match id.split('-').nth(3).unwrap() {
            "0" | "1" | "2" | "4" => {
                item["examen"] = json!({ "alternativas": [
                    { "texto": "7", "error": "Counts one less." }, { "texto": "8", "correcta": true },
                    { "texto": "9", "error": "Counts one more." },
                ] });
            }
            "5" => {
                item["examen"] = json!({ "escribe": true, "unidad": "cm", "pregunta": format!("Type {id}") })
            }
            _ => {}
        }
    }
}

/// The same package once somebody wrote how to go over the fourth grade's
/// questions with options. The green ones now ask something else.
fn with_written(path: &str, doc: &mut Value) {
    with_exam(path, doc);
    if path != "t2/items/p4.json" {
        return;
    }
    for item in doc["items"].as_array_mut().unwrap() {
        if item["examen"]["alternativas"].is_null() {
            continue;
        }
        let green = item["competencia"] == "green";
        let sheet = &mut item["examen"];
        sheet["alternativas"][0]["pista"] = json!("Did you count the first box?");
        sheet["pista"] = json!("Start with the red boxes.");
        sheet["parecida"] = json!({
            "texto": "There are 3 red boxes and 2 blue ones. How many boxes are there?",
            "respuesta": "5", "acepta": ["five"], "pista": "Count on from the red ones.",
            "en_pantalla": "3 + 2 = ?", "verificar": "3+2",
        });
        sheet["ensena"] = json!({
            "dice": "I say 3 and 2 make 6.", "comprueba": "What comes two after 3?",
            "verdad": "3 and 2 make 5: 4 is one more and 5 is two more.", "respuesta": "5",
            "acepta": ["five"], "verificar": "3+2",
        });
        if green {
            sheet["pregunta"] = json!("Another green question?");
        }
    }
}

async fn exam_app(pool: PgPool, who: ExamFor) -> (App, String, String) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    Arc::make_mut(&mut app.state.config).exam = who;
    offer(&mut app, with_exam);
    app.admin(
        Method::PUT,
        "/v1/skills",
        Some(json!({ "skills": [{ "id": "mock.item", "subject": "matematica", "name": "Mock skill" }] })),
    )
    .await;
    let child = app.child().await;
    app.consent(&child, "voice", true).await;
    let ana = app.sign_in("ana@example.org", "Ana").await;
    (app, child, ana)
}

async fn begin(app: &App, guardian: &str, child: &str) -> (StatusCode, Value) {
    app.call(Method::POST, &format!("/v1/children/{child}/exam"), Some(guardian), None).await
}

async fn reply(app: &App, guardian: &str, exam: &Value, n: usize, answer: Value) -> StatusCode {
    let path = format!("/v1/exams/{}/answers/{n}", exam["id"].as_str().unwrap());
    app.call(Method::PUT, &path, Some(guardian), Some(answer)).await.0
}

async fn hand_in(app: &App, guardian: &str, exam: &Value) -> (StatusCode, Value) {
    let path = format!("/v1/exams/{}/finish", exam["id"].as_str().unwrap());
    app.call(Method::POST, &path, Some(guardian), None).await
}

/// Answers the whole sheet: right but for `wrong`, and not knowing `unknown`.
async fn fill(app: &App, guardian: &str, exam: &Value, wrong: &[usize], unknown: &[usize]) {
    for question in exam["questions"].as_array().unwrap() {
        let n = question["n"].as_u64().unwrap() as usize;
        let typed = question["options"].as_array().unwrap().is_empty();
        let answer = match (unknown.contains(&n), wrong.contains(&n), typed) {
            (true, ..) => json!({}),
            (_, true, true) => json!({ "typed": "5" }),
            (_, false, true) => json!({ "typed": "8" }),
            (_, true, false) => json!({ "choice": 0 }),
            (_, false, false) => json!({ "choice": 1 }),
        };
        assert_eq!(reply(app, guardian, exam, n, answer).await, StatusCode::NO_CONTENT, "{n}");
    }
}

async fn standing(app: &App, child: &str) -> Value {
    app.admin(Method::GET, &format!("/v1/children/{child}"), None).await.1["exam"].clone()
}

#[test]
fn a_package_whose_exam_cannot_be_put_or_marked_does_not_load() {
    let program = fixture(with_exam).unwrap();
    // Twenty questions a sheet, for eleven grades and two forms.
    assert_eq!(program.exam_questions(), Some(20 * 11 * 2));
    assert_eq!(program.check_routes().unwrap(), 11 * 3 * 2 * 3 + 9);
    assert_eq!(fixture(|_, _| {}).unwrap().exam_questions(), None);

    for (file, field, bad) in [
        ("t2/examen.json", "/formato", json!("aule.examen/9")),
        ("t2/examen.json", "/niveles/2/desde", json!(6)),
        ("t2/examen.json", "/niveles/0/desde", json!(1)),
        ("t2/examen.json", "/niveles/3/id", json!("excelente")),
        ("t2/examen.json", "/areas/red", json!({ "es": "", "en": "Red" })),
        ("programa.json", "/sin_retos/encuadre", json!({ "6_8": ["only for some"] })),
        ("programa.json", "/sin_retos", json!({ "no_such_line": lines("never said") })),
        // The first item of the grade, with options.
        ("t2/items/p4.json", "/items/0/examen/alternativas/0", json!({ "texto": "8" })),
        ("t2/items/p4.json", "/items/0/examen/alternativas/0", json!({ "texto": "7" })),
        ("t2/items/p4.json", "/items/0/examen/alternativas/0", json!({ "texto": "7", "correcta": true })),
        ("t2/items/p4.json", "/items/0/examen", json!({})),
        ("t2/items/p4.json", "/items/0/examen", json!({ "escribe": true, "pregunta": "{mascota}?" })),
        // A sheet one question short.
        ("t2/items/p4.json", "/items/0/examen", Value::Null),
    ] {
        let broken = fixture(|path, doc| {
            with_exam(path, doc);
            if path == file {
                *doc.pointer_mut(field).unwrap() = bad.clone();
            }
        });
        assert!(broken.is_err(), "{file} {field} {bad}");
    }
    // A drawing is only looked at, and a typed answer is one that can be read.
    for (key, bad) in [
        ("examen", json!({ "escribe": true, "figura": { "kind": "number_line", "respond": {} } })),
        ("examen", json!({ "escribe": true, "figura": { "kind": "embed" } })),
        ("respuesta", json!("a rhombus")),
    ] {
        let broken = fixture(|path, doc| {
            with_exam(path, doc);
            if path == "t2/items/p4.json" {
                let items = doc["items"].as_array_mut().unwrap();
                let item = items.iter_mut().find(|item| item["examen"]["escribe"] == true).unwrap();
                item[key] = bad.clone();
            }
        });
        assert!(broken.is_err(), "{key} {bad}");
    }
}

#[test]
fn a_package_whose_words_for_going_over_a_question_cannot_be_said_does_not_load() {
    assert!(fixture(with_written).is_ok());
    let answered_on = |kind: &str| json!({ "kind": kind, "respond": {} });
    for (field, bad) in [
        ("/alternativas/0/pista", json!(" ")),
        ("/alternativas/0/pista", json!("Count the {things}.")),
        // Nobody needs a hint after the right one, and no hint says it.
        ("/alternativas/1", json!({ "texto": "8", "correcta": true, "pista": "Well done." })),
        ("/pista", json!("They are 8, right?")),
        ("/pista", json!("word ".repeat(26))),
        ("/parecida/respuesta", json!("")),
        ("/parecida/pista", json!("They are 5.")),
        ("/parecida", json!({ "texto": "2 + 2 = ?", "respuesta": "4" })),
        (
            "/parecida",
            json!({ "texto": "2 + 2 = ?", "respuesta": "4", "pista": "x", "figura": answered_on("clock") }),
        ),
        (
            "/parecida",
            json!({ "texto": "2 + 2 = ?", "respuesta": "4", "pista": "x", "figura": { "kind": "embed" } }),
        ),
        // The mistake comes after the one more like it.
        ("/parecida", Value::Null),
        ("/ensena/verdad", json!("word ".repeat(41))),
    ] {
        let broken = fixture(|path, doc| {
            with_written(path, doc);
            if path == "t2/items/p4.json" {
                let sheet = &mut doc["items"][0]["examen"];
                if let Some(one) = sheet.pointer_mut(field) {
                    *one = bad.clone();
                }
            }
        });
        assert!(broken.is_err(), "{field} {bad}");
    }
}

#[sqlx::test(migrations = false)]
async fn a_sheet_is_answered_left_taken_up_and_handed_in_once(pool: PgPool) {
    let (app, child, ana) = exam_app(pool, ExamFor::Everyone).await;
    assert_eq!(
        standing(&app, &child).await,
        json!({ "status": "not_started", "due": true, "again": false, "result": false })
    );
    let (status, exam) = begin(&app, &ana, &child).await;
    assert_eq!(status, StatusCode::CREATED, "{exam}");
    let questions = exam["questions"].as_array().unwrap();
    assert_eq!((questions.len(), &exam["total"], &exam["grade"]), (20, &json!(20), &json!("P4")));
    // The areas take turns, the grade's core first and the typed ones last.
    assert_eq!(questions[0]["text"], "A P4 red nucleo 0?");
    assert_eq!(questions[1]["text"], "A P4 blue nucleo 0?");
    assert_eq!(questions[12]["text"], "A P4 red completo 4?");
    assert_eq!((&questions[16]["options"], &questions[16]["unit"]), (&json!([]), &json!("cm")));
    assert_eq!((&questions[16]["keys"], &questions[0]["keys"]), (&json!("decimal"), &json!(null)));
    assert_eq!((&questions[0]["options"], &questions[0]["audio"]), (&json!(["7", "8", "9"]), &json!(false)));
    // Nothing on the sheet says which one is right, or why the others are not.
    for told in ["\"right\"", "\"answer\"", "mistake", "Counts one", "skill", "mock.item", "\"band\""] {
        assert!(!exam.to_string().contains(told), "{told}: {exam}");
    }

    // An answer that cannot be read is not kept.
    for (n, bad) in [
        (1, json!({ "choice": 3 })),
        (1, json!({ "typed": "8" })),
        (1, json!({ "choice": 1, "typed": "8" })),
        (17, json!({ "choice": 0 })),
        (17, json!({ "typed": "what?" })),
        (17, json!({ "typed": " " })),
    ] {
        assert_eq!(reply(&app, &ana, &exam, n, bad.clone()).await, StatusCode::BAD_REQUEST, "{n} {bad}");
    }
    assert_eq!(reply(&app, &ana, &exam, 21, json!({})).await, StatusCode::NOT_FOUND);
    assert_eq!(reply(&app, &ana, &exam, 0, json!({})).await, StatusCode::NOT_FOUND);

    // Left halfway, it is the same sheet with its answers, the last one of each.
    assert_eq!(reply(&app, &ana, &exam, 1, json!({ "choice": 0 })).await, StatusCode::NO_CONTENT);
    assert_eq!(reply(&app, &ana, &exam, 1, json!({ "choice": 1 })).await, StatusCode::NO_CONTENT);
    assert_eq!(reply(&app, &ana, &exam, 2, json!({})).await, StatusCode::NO_CONTENT);
    let (status, taken_up) = begin(&app, &ana, &child).await;
    assert_eq!((status, &taken_up["id"]), (StatusCode::OK, &exam["id"]));
    assert_eq!(taken_up["answers"], json!({ "1": { "choice": 1 }, "2": {} }));
    assert_eq!(standing(&app, &child).await["status"], "in_progress");
    assert_eq!(hand_in(&app, &ana, &exam).await.0, StatusCode::CONFLICT);
    assert_eq!(app.count("select count(*) from attempts").await, 0);

    // Blue is the weakest: one wrong, two not known. Red has one wrong.
    fill(&app, &ana, &exam, &[6, 17], &[2, 10]).await;
    let (status, result) = hand_in(&app, &ana, &exam).await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(
        (&result["status"], &result["right"], &result["total"]),
        (&json!("finished"), &json!(16), &json!(20))
    );
    assert_eq!(
        result["level"],
        json!({ "id": "satisfactorio", "position": 3, "says": named("says satisfactorio") })
    );
    assert_eq!(result["levels"].as_array().unwrap().len(), 4);
    assert_eq!(result["areas"][0], json!({ "id": "red", "name": named("Red"), "right": 4, "total": 5 }));
    assert_eq!(result["areas"][1]["right"], 2);
    // What was not known teaches less about how they think than what was missed.
    assert_eq!((&result["reinforce"], &result["review"]), (&json!(["Mock skill"]), &json!(6)));
    assert_eq!(result["plan"], json!([{ "name": "Mock skill", "learned": false }]));
    assert_eq!(result["before"], Value::Null);
    // The questions not known are no evidence, and handing it in again adds none.
    assert_eq!(hand_in(&app, &ana, &exam).await, (StatusCode::OK, result.clone()));
    assert_eq!(
        app.count("select count(*) from attempts where source = 'engine' and session_id is null").await,
        18
    );
    assert_eq!(app.count("select count(*) from attempts where choice").await, 14);
    assert_eq!(app.count("select count(*) from attempts where not correct").await, 2);
    assert_eq!(reply(&app, &ana, &exam, 1, json!({})).await, StatusCode::CONFLICT);
    let (_, latest) = app.call(Method::GET, &format!("/v1/children/{child}/exam"), Some(&ana), None).await;
    assert_eq!(latest, json!({ "open": null, "finished": result }));

    // The other form waits until a month of lessons is nearly over.
    assert_eq!(begin(&app, &ana, &child).await.0, StatusCode::CONFLICT);
    sqlx::query("update exams set started_at = started_at - interval '22 days', finished_at = finished_at - interval '22 days'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(
        standing(&app, &child).await,
        json!({ "status": "finished", "due": false, "again": true, "result": true })
    );
    let (status, second) = begin(&app, &ana, &child).await;
    assert_eq!(
        (status, &second["questions"][0]["text"]),
        (StatusCode::CREATED, &json!("B P4 red nucleo 0?"))
    );
    fill(&app, &ana, &second, &[], &[]).await;
    let (_, better) = hand_in(&app, &ana, &second).await;
    assert_eq!((&better["right"], &better["review"]), (&json!(20), &Value::Null));
    assert_eq!(better["plan"], json!([]));
    assert_eq!(better["before"], json!({ "right": 16, "total": 20, "level": named("satisfactorio") }));

    // What was learned of the child goes with its exams.
    let forget = Some(json!({ "forget": true }));
    let (status, answer) =
        app.call(Method::POST, &format!("/v1/children/{child}/rapport"), Some(&ana), forget).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{answer}");
    assert_eq!(app.count("select count(*) from exams").await, 0);
}

#[sqlx::test(migrations = false)]
async fn a_sheet_is_the_familys_own(pool: PgPool) {
    let (app, child, ana) = exam_app(pool, ExamFor::Everyone).await;
    let (_, exam) = begin(&app, &ana, &child).await;
    let luis = app.sign_in("luis@example.org", "Luis").await;
    assert_eq!(begin(&app, &luis, &child).await.0, StatusCode::NOT_FOUND);
    assert_eq!(reply(&app, &luis, &exam, 1, json!({ "choice": 1 })).await, StatusCode::NOT_FOUND);
    assert_eq!(hand_in(&app, &luis, &exam).await.0, StatusCode::NOT_FOUND);
    let id = exam["id"].as_str().unwrap();
    for path in [format!("/v1/children/{child}/exam"), format!("/v1/exams/{id}/questions/1/audio")] {
        assert_eq!(app.call(Method::GET, &path, Some(&luis), None).await.0, StatusCode::NOT_FOUND, "{path}");
    }
    // Not recorded in this package.
    let path = format!("/v1/exams/{id}/questions/1/audio");
    assert_eq!(app.call(Method::GET, &path, Some(&ana), None).await.0, StatusCode::NOT_FOUND);
}

/// The answers of the one sheet there is, as the database keeps them.
async fn kept_answers(app: &App) -> Value {
    sqlx::query_scalar("select answers from exams").fetch_one(&app.state.pool).await.unwrap()
}

/// An answer with how long its page says the question was in front of the student.
fn timed(mut answer: Value, shown_ms: Value) -> Value {
    answer["shown_ms"] = shown_ms;
    answer
}

/// The time of a question comes with its answer, as the page measured it: it
/// is kept there, summed over the question's visits and up to five minutes,
/// and nothing a sheet marks, says or tells comes from it.
#[sqlx::test(migrations = false)]
async fn the_time_of_a_question_is_kept_with_its_answer_and_says_nothing(pool: PgPool) {
    let (app, child, ana) = exam_app(pool, ExamFor::Everyone).await;
    let (_, exam) = begin(&app, &ana, &child).await;
    let kept = StatusCode::NO_CONTENT;

    // Its visits add up, whether the answer changes or stays.
    assert_eq!(reply(&app, &ana, &exam, 1, json!({ "choice": 0, "shown_ms": 41_250 })).await, kept);
    assert_eq!(reply(&app, &ana, &exam, 1, json!({ "choice": 1, "shown_ms": 8_000 })).await, kept);
    assert_eq!(kept_answers(&app).await["1"]["shown_ms"], 49_250);
    // The same answer passed again is the one given then, with the time it took now.
    sqlx::query(r#"update exams set answers = jsonb_set(answers, '{1,at}', '"2026-12-01T10:00:00Z"')"#)
        .execute(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(reply(&app, &ana, &exam, 1, json!({ "choice": 1, "shown_ms": 750 })).await, kept);
    assert_eq!(
        kept_answers(&app).await["1"],
        json!({ "reply": { "choice": 1 }, "right": true, "at": "2026-12-01T10:00:00Z", "shown_ms": 50_000 })
    );
    // «No lo sé» took its time too.
    assert_eq!(reply(&app, &ana, &exam, 2, json!({ "shown_ms": 12_000 })).await, kept);
    let unknown = kept_answers(&app).await["2"].clone();
    assert_eq!(
        (&unknown["reply"], &unknown["right"], &unknown["shown_ms"]),
        (&json!({}), &Value::Null, &json!(12_000))
    );

    // A screen left open is five minutes of its question and no more, in one visit or in many.
    for (n, visits) in [(3, vec![json!(3_600_000), json!(1_000)]), (4, vec![json!(200_000), json!(u64::MAX)])]
    {
        for (visit, shown_ms) in visits.into_iter().enumerate() {
            let answer = timed(json!({ "choice": visit }), shown_ms);
            assert_eq!(reply(&app, &ana, &exam, n, answer.clone()).await, kept, "{n} {answer}");
        }
        assert_eq!(kept_answers(&app).await[n.to_string()]["shown_ms"], 300_000, "{n}");
    }

    // What is not a whole number of milliseconds is no time, and its answer is kept all the same.
    let not_times = [
        json!(-1),
        json!(1.5),
        json!(1e30),
        json!("9000"),
        json!(true),
        json!([9000]),
        json!({ "ms": 9000 }),
        Value::Null,
    ];
    for (turn, bad) in not_times.into_iter().enumerate() {
        // Another option each time, to see it kept.
        let choice = turn % 2;
        let answer = timed(json!({ "choice": choice }), bad);
        assert_eq!(reply(&app, &ana, &exam, 5, answer.clone()).await, kept, "{answer}");
        let fifth = kept_answers(&app).await["5"].clone();
        assert_eq!(
            (&fifth["reply"], fifth.get("shown_ms")),
            (&json!({ "choice": choice }), None),
            "{answer}"
        );
        // Nor does it take away the time a question had.
        assert_eq!(
            reply(&app, &ana, &exam, 1, timed(json!({ "choice": 1 }), answer["shown_ms"].clone())).await,
            kept
        );
        assert_eq!(kept_answers(&app).await["1"]["shown_ms"], 50_000, "{answer}");
    }
    // An answer that cannot be read is not kept for coming with a time, and neither is its time.
    assert_eq!(
        reply(&app, &ana, &exam, 1, json!({ "choice": 3, "shown_ms": 5_000 })).await,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(kept_answers(&app).await["1"]["shown_ms"], 50_000);

    // The sheet taken up says what was answered, and no more.
    let (_, taken_up) = begin(&app, &ana, &child).await;
    assert_eq!(taken_up["answers"]["1"], json!({ "choice": 1 }));
    assert_eq!(taken_up["answers"]["2"], json!({}));
    assert!(!taken_up.to_string().contains("shown_ms"), "{taken_up}");

    // A page from before sends no time. Its answers are kept as they always were,
    // and the times the sheet had stay: here it answers the whole sheet again.
    fill(&app, &ana, &exam, &[6, 17], &[2, 10]).await;
    let answers = kept_answers(&app).await;
    let times: Vec<_> =
        (1..=7).map(|n| answers[n.to_string()].get("shown_ms").and_then(Value::as_u64)).collect();
    assert_eq!(times, [Some(50_000), Some(12_000), Some(300_000), Some(300_000), None, None, None]);
    assert_eq!(answers["1"]["at"], "2026-12-01T10:00:00Z");
    assert_ne!(answers["4"]["at"], "2026-12-01T10:00:00Z");

    // It says what the same sheet says with no time on it (the first test's): the
    // count, the level, what to reinforce, the question to go over and the evidence.
    let (status, result) = hand_in(&app, &ana, &exam).await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(
        (&result["right"], &result["level"]["id"], &result["reinforce"], &result["review"]),
        (&json!(16), &json!("satisfactorio"), &json!(["Mock skill"]), &json!(6))
    );
    assert_eq!(app.count("select count(*) from attempts").await, 18);
    assert_eq!(app.count("select count(*) from attempts where not correct").await, 2);
    // Nothing the family's page reads has it, and the tutor is not told.
    let (_, latest) = app.call(Method::GET, &format!("/v1/children/{child}/exam"), Some(&ana), None).await;
    let (_, page) = app.call(Method::GET, &format!("/v1/children/{child}"), Some(&ana), None).await;
    let asked = json!({ "exam_question": { "exam": exam["id"], "question": 6 } });
    let (status, session) = open(&app, &ana, &child, asked).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let token = agent_token(&app, &session);
    let (_, opening) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert!(opening["instructions"].as_str().unwrap().contains("They answered \"7\""), "{opening}");
    for told in [&result, &latest, &page, &session, &opening] {
        assert!(!told.to_string().contains("shown_ms"), "{told}");
    }
    // The sheet is where it stays, handed in too, and where the team reads it (the README's query).
    let read: Vec<(i32, String, Option<bool>, Option<i32>)> = sqlx::query_as(
        "select n::int as question, questions -> (n::int - 1) ->> 'item' as item,
                (answer ->> 'right')::boolean as answered_right,
                (answer ->> 'shown_ms')::int as shown_ms
         from exams, jsonb_each(answers) as kept(n, answer)
         where id = $1::uuid
         order by question",
    )
    .bind(exam["id"].as_str().unwrap())
    .fetch_all(&app.state.pool)
    .await
    .unwrap();
    assert_eq!(read.len(), 20);
    let times: Vec<_> = read.iter().take(3).map(|(n, _, right, shown_ms)| (*n, *right, *shown_ms)).collect();
    assert_eq!(
        times,
        [(1, Some(true), Some(50_000)), (2, None, Some(12_000)), (3, Some(true), Some(300_000))]
    );
    assert!(read.iter().all(|(_, item, ..)| !item.is_empty()), "{read:?}");
}

#[sqlx::test(migrations = false)]
async fn the_team_can_have_the_exam_before_the_families(pool: PgPool) {
    let (mut app, child, ana) = exam_app(pool, ExamFor::Team).await;
    assert_eq!(standing(&app, &child).await, Value::Null);
    assert_eq!(begin(&app, &ana, &child).await.0, StatusCode::SERVICE_UNAVAILABLE);
    Arc::make_mut(&mut app.state.config).admin_emails = vec!["ana@example.org".into()];
    app.router = http::router(app.state.clone());
    assert_eq!(standing(&app, &child).await["due"], true);
    assert_eq!(begin(&app, &ana, &child).await.0, StatusCode::CREATED);
}

#[sqlx::test(migrations = false)]
async fn beside_the_exam_the_first_meeting_is_a_conversation(pool: PgPool) {
    let (app, child, ana) = exam_app(pool, ExamFor::Everyone).await;
    let (pupil, opening) = start(&app, &child).await;
    // Its frame is the one of a meeting without challenges.
    assert!(
        opening.to_string().contains("Only a talk") && !opening.to_string().contains("Intro"),
        "{opening}"
    );
    // The last answer closes it, where the challenges are offered without the exam.
    assert_ne!(pupil.says(json!({ "said": "mica" })).await["closed"], true);
    let bye = pupil.says(json!({ "said": "mica" })).await;
    assert_eq!(bye["closed"], true, "{bye}");
    assert!(bye.to_string().contains("bye without challenges"), "{bye}");
    assert!(
        bye.to_string().contains("Mica, just that") && !bye.to_string().contains("then the challenges"),
        "{bye}"
    );
    finish_meeting(&pupil).await;
    assert_eq!(first_status(&app, &child).await, "finished");
    sqlx::query("update sessions set started_at = started_at - interval '20 minutes'")
        .execute(&app.state.pool)
        .await
        .unwrap();
    // However long it was, the diagnosis is still to do, and it is the exam.
    let page = app.admin(Method::GET, &format!("/v1/children/{child}"), None).await.1;
    assert_eq!((&page["free_diagnosis"], &page["exam"]["due"]), (&json!(true), &json!(true)), "{page}");
    let (_, exam) = begin(&app, &ana, &child).await;
    fill(&app, &ana, &exam, &[1], &[]).await;
    assert_eq!(hand_in(&app, &ana, &exam).await.1["right"], 19);
    assert_eq!(standing(&app, &child).await["due"], false);
}

#[sqlx::test(migrations = false)]
async fn a_question_of_the_exam_is_gone_over_with_the_tutor(pool: PgPool) {
    let (app, child, ana) = exam_app(pool, ExamFor::Everyone).await;
    let (_, exam) = begin(&app, &ana, &child).await;
    let asked = |n: usize| json!({ "exam_question": { "exam": exam["id"], "question": n } });
    // Not before it is handed in: the tutor is told the answer.
    assert_eq!(open(&app, &ana, &child, asked(2)).await.0, StatusCode::CONFLICT);
    fill(&app, &ana, &exam, &[2], &[]).await;
    hand_in(&app, &ana, &exam).await;
    let mut both = asked(2);
    both["objective"] = json!({ "kind": "homework", "subject": "matematica" });
    assert_eq!(open(&app, &ana, &child, both).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(open(&app, &ana, &child, asked(21)).await.0, StatusCode::NOT_FOUND);

    let (status, session) = open(&app, &ana, &child, asked(2)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    assert_ne!(app.dispatched(&session)["first_session"], true);
    let token = agent_token(&app, &session);
    let (status, opening) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK, "{opening}");
    let told = opening["instructions"].as_str().unwrap();
    // It ends after them, and does not go on until the clock.
    assert!(told.contains("after the last") && told.contains("call end_session"), "{told}");
    // The tutor's first words are about it, with it on the board.
    assert_eq!(
        opening["exam_review"],
        json!({
            "show": { "kind": "exercise", "lines": ["A P4 blue nucleo 0?"] },
            "reads": null,
            "answered": true,
            // The agent follows in code which one is at hand, against its key.
            "questions": [{
                "question": 2,
                "text": "A P4 blue nucleo 0?",
                "show": { "kind": "exercise", "lines": ["A P4 blue nucleo 0?"] },
                "options": ["7", "8", "9"],
                "right": "8",
                "answered": true,
            }],
            "rest": {
                "solved": (1..=20).filter(|n| *n != 2).collect::<Vec<usize>>(), "before": [], "later": [],
            },
        })
    );
    for part in
        ["A P4 blue nucleo 0?", "7; 8; 9", "They answered \"7\"", "\"8\": never say it", "Counts one less."]
    {
        assert!(told.contains(part), "{part}: {told}");
    }

    // Regression: #885. The exam found their level already: no exercise here is
    // a question to find it, of which nothing right or wrong is told, and what
    // follows a right answer is the exam's next question, not a harder exercise.
    let post = async |path: &str, body: Value| {
        app.call(Method::POST, &format!("/v1/agent/session/{path}"), Some(&token), Some(body)).await
    };
    let (status, posed) = post("exercises", json!({ "expression": "23 x 14" })).await;
    assert_eq!(status, StatusCode::CREATED, "{posed}");
    assert_eq!((&posed["stage"], &posed["probe"]), (&json!("practice"), &json!(false)));
    let (_, wrong) = post("answers", json!({ "said": "312" })).await;
    assert_eq!((&wrong["verdict"], &wrong["closed"]), (&json!("incorrect"), &json!(false)), "{wrong}");
    let (_, right) = post("answers", json!({ "said": "322" })).await;
    assert_eq!((&right["closed"], &right["say"]), (&json!(true), &json!("Correct. Say so.")), "{right}");
}

/// Three questions a session, the ones not known among them, and the next
/// session goes on with what is left.
#[sqlx::test(migrations = false)]
async fn what_was_not_known_is_gone_over_too_and_the_next_session_goes_on(pool: PgPool) {
    let (app, child, ana) = exam_app(pool, ExamFor::Everyone).await;
    let (_, exam) = begin(&app, &ana, &child).await;
    // 6 and 17 are wrong, 2 and 10 not known; the weakest area is that of 2, 6 and 10.
    fill(&app, &ana, &exam, &[6, 17], &[2, 10]).await;
    let (_, result) = hand_in(&app, &ana, &exam).await;
    assert_eq!(result["review"], 6);
    let asked = |n: usize| json!({ "exam_question": { "exam": exam["id"], "question": n } });
    let told = async |session: &Value| {
        let token = agent_token(&app, session);
        let (_, opening) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
        let told = opening["instructions"].as_str().unwrap().to_owned();
        let numbers = told
            .lines()
            .filter_map(|line| line.strip_prefix("Question ")?.split_once(':')?.0.parse::<usize>().ok());
        (numbers.collect::<Vec<_>>(), told.clone(), opening["exam_review"]["rest"].clone())
    };
    // Every session ends with the student having spoken so many times.
    let after = async |turns: i32| {
        sqlx::query(
            "update sessions set status = 'ended', started_at = now() - interval '5 minutes',
                    ended_at = now(), child_turns = $1",
        )
        .bind(turns)
        .execute(&app.state.pool)
        .await
        .unwrap();
        let path = format!("/v1/children/{child}/exam");
        app.call(Method::GET, &path, Some(&ana), None).await.1["finished"]["review"].clone()
    };

    let (status, session) = open(&app, &ana, &child, asked(6)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let (questions, notes, rest) = told(&session).await;
    assert_eq!(questions, [6, 2, 17], "{notes}");
    assert_eq!((&rest["before"], &rest["later"]), (&json!([]), &json!([10])));
    assert!(notes.contains("They said they did not know it."), "{notes}");
    // Left as it began, all of it is still to do; two questions in, the third.
    assert_eq!(after(1).await, 6);
    assert_eq!(after(16).await, 17);

    let (status, session) = open(&app, &ana, &child, asked(17)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let (questions, _, rest) = told(&session).await;
    assert_eq!(questions, [17, 10]);
    assert_eq!((&rest["before"], &rest["later"]), (&json!([6, 2]), &json!([])));
    assert_eq!(rest["solved"].as_array().unwrap().len(), 16);
    // With nothing left, it starts over.
    assert_eq!(after(16).await, 6);
}

/// A sheet keeps its questions as they were handed out, but what is written for
/// going over them is the package's of the day the session starts.
#[sqlx::test(migrations = false)]
async fn what_is_written_for_a_question_reaches_a_sheet_finished_before(pool: PgPool) {
    let (mut app, child, ana) = exam_app(pool, ExamFor::Everyone).await;
    let (_, exam) = begin(&app, &ana, &child).await;
    fill(&app, &ana, &exam, &[2, 3], &[]).await;
    hand_in(&app, &ana, &exam).await;
    offer(&mut app, with_written);
    let asked = |n: usize| json!({ "exam_question": { "exam": exam["id"], "question": n } });
    let (status, session) = open(&app, &ana, &child, asked(2)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let token = agent_token(&app, &session);
    let (_, opening) = app.call(Method::GET, "/v1/agent/session", Some(&token), None).await;
    let questions = &opening["exam_review"]["questions"];
    assert_eq!(
        questions[0]["written"],
        json!({
            "hints": [{ "option": "7", "says": "Did you count the first box?" }],
            "hint": "Start with the red boxes.",
            "alike": {
                "text": "There are 3 red boxes and 2 blue ones. How many boxes are there?",
                "right": "5",
                "accepts": ["five"],
                "show": { "kind": "exercise", "lines": ["3 + 2 = ?"] },
                "hint": "Count on from the red ones.",
            },
            "teach": {
                "says": "I say 3 and 2 make 6.",
                "asks": "What comes two after 3?",
                "truth": "3 and 2 make 5: 4 is one more and 5 is two more.",
                "right": "5",
                "accepts": ["five"],
                "show": {
                    "kind": "exercise",
                    "title": "Aule lo intenta: ¿está bien?",
                    "lines": ["I say 3 and 2 make 6."],
                },
                "show_truth": {
                    "kind": "exercise", "lines": ["3 and 2 make 5: 4 is one more and 5 is two more."],
                },
            },
        })
    );
    // Its item asks something else today: those words are not for this sheet.
    assert_eq!((&questions[1]["question"], questions[1].get("written")), (&json!(3), None));
    let told = opening["instructions"].as_str().unwrap();
    assert!(told.contains("is said for you, or else give one more like it"), "{told}");
    assert!(!told.contains("I say 3 and 2") && !told.contains("How many boxes"), "{told}");

    // Whoever reads the conversation knows that the mistake was on purpose.
    let turns = json!({ "after_guidance": 0, "turns": [
        { "seq": 0, "role": "tutor", "content": "Now teach me. I say 3 and 2 make 6." },
        { "seq": 1, "role": "child", "content": "I say 3 and 2 make 6." },
    ] });
    let (status, answer) = app.call(Method::POST, "/v1/agent/session/turns", Some(&token), Some(turns)).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    eventually("guidance settled", || async { app.state.watching.lock().unwrap().is_empty() }).await;
    app.call(Method::POST, "/v1/agent/session/end", Some(&token), Some(json!({}))).await;
    while jobs::work_once(&app.state).await.unwrap() {}
    let read: Value = serde_json::from_str(app.llm.reviewed.lock().unwrap().last().unwrap()).unwrap();
    assert_eq!(
        read["conversation"][0]["said"],
        "Now teach me. [wrong on purpose, for the student to correct, and no evidence: I say 3 and 2 make 6.]"
    );
    assert_eq!(read["conversation"][1]["said"], "I say 3 and 2 make 6.");

    // A question with a mistake to correct takes three turns more: sixteen do
    // not reach the second one, and nineteen do.
    for (turns, next) in [(16, 3), (19, 2)] {
        sqlx::query("update sessions set child_turns = $1")
            .bind(turns)
            .execute(&app.state.pool)
            .await
            .unwrap();
        let path = format!("/v1/children/{child}/exam");
        let page = app.call(Method::GET, &path, Some(&ana), None).await.1;
        assert_eq!(page["finished"]["review"], next, "{turns}: {page}");
    }
}

/// The plan the family is shown is what a class with nothing asked for goes on
/// with, topic by topic, in the tutor's plan and in the guided practice alike.
#[sqlx::test(migrations = false)]
async fn a_class_goes_on_with_the_plan_the_exam_leaves(pool: PgPool) {
    let (mut app, child, ana) = exam_app(pool, ExamFor::Everyone).await;
    // Blue's core questions are each about a skill of their own, and the first builds on the second.
    offer(&mut app, |path, doc| {
        with_exam(path, doc);
        if path.starts_with("t2/items/") {
            for item in doc["items"].as_array_mut().unwrap() {
                let id = item["id"].as_str().unwrap().to_string();
                let parts: Vec<&str> = id.split('-').collect();
                match (parts[2], parts[3]) {
                    ("blue", "1") => item["habilidad"] = json!("mock.second"),
                    ("blue", "2") => item["habilidad"] = json!("mock.third"),
                    _ => {}
                }
            }
        }
    });
    super::skill_practice::enable(&mut app, true);
    // The first meeting is over: these are classes.
    Arc::make_mut(&mut app.state.config).first_session = false;
    app.router = http::router(app.state.clone());
    let skill = |id: &str, name: &str, prerequisites: Value| json!({ "id": id, "subject": "math", "name": name, "grade": "P4", "prerequisites": prerequisites });
    let skills = json!({ "skills": [
        skill("mock.item", "First", json!(["mock.second"])),
        skill("mock.second", "Second", json!([])),
        skill("mock.third", "Third", json!([])),
        // What the learner model alone would have a class start.
        skill("mock.ready", "Ready", json!([])),
    ] });
    assert_eq!(app.admin(Method::PUT, "/v1/skills", Some(skills)).await.0, StatusCode::OK);

    let (_, exam) = begin(&app, &ana, &child).await;
    fill(&app, &ana, &exam, &[2, 6], &[10]).await;
    let (_, result) = hand_in(&app, &ana, &exam).await;
    let topic = |name: &str, learned: bool| json!({ "name": name, "learned": learned });
    assert_eq!(result["reinforce"], json!(["First", "Second", "Third"]));
    assert_eq!(result["plan"], json!([topic("Second", false), topic("First", false), topic("Third", false)]));

    // A class asked for nothing: whether it is guided practice, and what the tutor's plan chooses from.
    let class = async || {
        let (status, session) = open(&app, &ana, &child, json!({})).await;
        assert_eq!(status, StatusCode::CREATED, "{session}");
        let id = session["session_id"].as_str().unwrap().to_string();
        eventually("the class has its plan", || async {
            sqlx::query_scalar::<_, i64>("select count(*) from session_briefs where session_id = $1::uuid")
                .bind(&id)
                .fetch_one(&app.state.pool)
                .await
                .unwrap()
                == 1
        })
        .await;
        let read = app.llm.planned.lock().unwrap().last().cloned().unwrap().1;
        let read: Value = serde_json::from_str(&read).unwrap();
        let chosen_from: Vec<(String, String)> = read["candidates"]
            .as_array()
            .unwrap()
            .iter()
            .map(|one| (one["skill_id"].as_str().unwrap().into(), one["reason"].as_str().unwrap().into()))
            .collect();
        sqlx::query("update sessions set status = 'ended', started_at = now(), ended_at = now()")
            .execute(&app.state.pool)
            .await
            .unwrap();
        (session["engine"] == true, chosen_from)
    };
    let of = |skills: &[(&str, &str)]| -> Vec<(String, String)> {
        skills.iter().map(|(id, reason)| (id.to_string(), reason.to_string())).collect()
    };
    let first = class().await;
    assert_eq!(first, (false, of(&[("mock.second", "in_progress"), ("mock.item", "in_progress")])));
    // The latest wrong answer is of a skill with guided practice, but the plan has another before it.
    assert!(!class().await.0);

    // Learned, a topic stays in the plan as such and the classes go on with the next ones.
    let correction = json!({ "skill_id": "mock.second", "level": 0.95 });
    let path = format!("/v1/children/{child}/corrections");
    assert_eq!(app.admin(Method::POST, &path, Some(correction)).await.0, StatusCode::CREATED);
    let page = app.call(Method::GET, &format!("/v1/children/{child}/exam"), Some(&ana), None).await.1;
    assert_eq!(
        page["finished"]["plan"],
        json!([topic("Second", true), topic("First", false), topic("Third", false)])
    );
    let next = class().await;
    // The third was not known, which leaves no evidence of it: it is one to start.
    assert_eq!(next, (true, of(&[("mock.item", "in_progress"), ("mock.third", "ready")])));
}

/// While only the diagnosis is free, that is the exam and the session that
/// goes over it: no lesson before, beside or after them.
#[sqlx::test(migrations = false)]
async fn the_free_diagnosis_is_the_exam_and_one_session_about_it(pool: PgPool) {
    let (app, child, ana) = exam_app(pool, ExamFor::Everyone).await;
    asked_for_a_card(&app, 7, "10 days").await;
    assert_eq!(refusal(open(&app, &ana, &child, json!({})).await), "card_needed");
    let (_, exam) = begin(&app, &ana, &child).await;
    fill(&app, &ana, &exam, &[2, 3], &[]).await;
    hand_in(&app, &ana, &exam).await;
    let asked = |n: usize| json!({ "exam_question": { "exam": exam["id"], "question": n } });
    assert_eq!(refusal(open(&app, &ana, &child, json!({})).await), "card_needed");
    let (status, session) = open(&app, &ana, &child, asked(2)).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    // Long enough to count, it was the free one.
    sqlx::query(
        "update sessions set status = 'ended', started_at = now() - interval '15 minutes', ended_at = now()",
    )
    .execute(&app.state.pool)
    .await
    .unwrap();
    assert_eq!(refusal(open(&app, &ana, &child, asked(3)).await), "card_needed");
    let page = app.admin(Method::GET, &format!("/v1/children/{child}"), None).await.1;
    assert_eq!(page["free_diagnosis"], false);
}

/// The exam's app with mail settings, so a mail has its links, a level named
/// apart in each language, and an inbox with nothing in it yet.
async fn mailing_app(pool: PgPool) -> (App, String, String) {
    let (mut app, child, ana) = exam_app(pool, ExamFor::Everyone).await;
    Arc::make_mut(&mut app.state.config).mail = Some(aule_platform::config::Mail {
        smtp_url: "smtp://localhost:1025".into(),
        from: "Aule <admin@example.org>".into(),
        public_url: "https://example.org/session".into(),
    });
    offer(&mut app, |path, doc| {
        with_exam(path, doc);
        if path == "t2/examen.json" {
            doc["niveles"][3]["nombre"] = json!({ "es": "Logrado", "en": "Achieved" });
        }
    });
    app.mail.sent.lock().unwrap().clear();
    (app, child, ana)
}

async fn finished_events(app: &App) -> i64 {
    app.count("select count(*) from outbox where type = 'exam.finished.v1'").await
}

/// Long enough after the sheets so far for the other form to be taken.
async fn later(app: &App) {
    sqlx::query("update exams set started_at = started_at - interval '22 days', finished_at = finished_at - interval '22 days'")
        .execute(&app.state.pool)
        .await
        .unwrap();
}

#[sqlx::test(migrations = false)]
async fn each_sheet_handed_in_is_mailed_to_each_guardian_once_in_their_language(pool: PgPool) {
    let (app, child, ana) = mailing_app(pool).await;
    // Alex reads English, and Sam takes no notices by email. Ana's phone takes pushes.
    sqlx::raw_sql(
        "insert into guardians (id, family_id, email, name, language)
         select gen_random_uuid(), id, 'alex@example.org', 'Alex Smith', 'en' from families;
         insert into guardians (id, family_id, email, name, notices_by_email)
         select gen_random_uuid(), id, 'sam@example.org', 'Sam', false from families;",
    )
    .execute(&app.state.pool)
    .await
    .unwrap();
    assert_eq!(
        register(&app, "a-phone-token-of-twenty-characters", &ana, "android").await,
        StatusCode::NO_CONTENT
    );

    // Nothing is told of a sheet still open.
    let (_, exam) = begin(&app, &ana, &child).await;
    fill(&app, &ana, &exam, &[6, 17], &[2, 10]).await;
    assert_eq!(finished_events(&app).await, 0);
    let (status, result) = hand_in(&app, &ana, &exam).await;
    assert_eq!((status, &result["right"]), (StatusCode::OK, &json!(16)), "{result}");
    // Handed in again, it is the same sheet: one event, of ids alone.
    assert_eq!(hand_in(&app, &ana, &exam).await.1, result);
    assert_eq!(events_follow_the_contracts(&app).await, ["exam.finished.v1"]);
    let told: Value = sqlx::query_scalar("select data from outbox").fetch_one(&app.state.pool).await.unwrap();
    assert_eq!(told, json!({ "exam_id": exam["id"], "child_id": child }));

    app.deliver_events().await;
    let spanish = mailed_to(&app, "ana@example.org");
    assert_eq!(spanish.len(), 1, "{spanish:?}");
    assert_eq!(spanish[0].0, "El diagnóstico de Mateo");
    let text = "Hola, Ana:\n\n\
        Mateo terminó el diagnóstico de matemática. Respondió bien 16 de 20 preguntas. Nivel: Logrado.\n\n\
        Usamos los niveles de la ENLA, la prueba del Minedu. Es una estimación de Aule, no un resultado oficial.\n\n\
        Ver el plan de aprendizaje: https://example.org/session/?page=plan&student=CHILD\n\
        Dejar de recibir avisos por correo: https://example.org/session/unsubscribe?token=";
    assert!(spanish[0].1.starts_with(&text.replace("CHILD", &child)), "{}", spanish[0].1);
    let english = mailed_to(&app, "alex@example.org");
    assert_eq!(english.len(), 1, "{english:?}");
    assert_eq!(english[0].0, "Mateo's check-in");
    let text = "Hi Alex,\n\n\
        Mateo finished the math check-in. 16 of 20 questions right. Level: Achieved.\n\n\
        We use the levels of ENLA, the test of Peru's Ministry of Education. This is Aule's estimate, not an official result.\n\n\
        See the learning plan: https://example.org/session/?page=plan&student=CHILD\n\
        Unsubscribe from email notices: https://example.org/session/unsubscribe?token=";
    assert!(english[0].1.starts_with(&text.replace("CHILD", &child)), "{}", english[0].1);
    // Those are the whole mails: nothing of what was asked or answered. And
    // none went to who turned them off.
    assert_eq!(app.mail.sent.lock().unwrap().len(), 2);
    // It is a mail alone: no notice in the app, whose kinds are a session's, and no push.
    assert_eq!(app.count("select count(*) from notices").await, 0);
    assert!(app.phones.pushed.lock().unwrap().is_empty());

    // The event delivered again, or the sheet handed in again, tells nobody twice.
    sqlx::query("update outbox set delivered_at = null").execute(&app.state.pool).await.unwrap();
    app.deliver_events().await;
    assert_eq!(app.count("select count(*) from outbox where delivered_at is not null").await, 1);
    hand_in(&app, &ana, &exam).await;
    app.deliver_events().await;
    assert_eq!(app.mail.sent.lock().unwrap().len(), 2);
    assert_eq!(app.count("select count(*) from exams where told_at is not null").await, 1);

    // The other form, once it may be taken, is a sheet of its own: it has its
    // mail too, and neither sheet is told of twice.
    later(&app).await;
    let (status, second) = begin(&app, &ana, &child).await;
    assert_eq!(status, StatusCode::CREATED, "{second}");
    fill(&app, &ana, &second, &[], &[]).await;
    hand_in(&app, &ana, &second).await;
    assert_eq!(finished_events(&app).await, 2);
    app.deliver_events().await;
    let spanish = mailed_to(&app, "ana@example.org");
    assert_eq!(spanish.len(), 2, "{spanish:?}");
    assert!(spanish[1].1.contains("Respondió bien 20 de 20 preguntas."), "{}", spanish[1].1);
    let english = mailed_to(&app, "alex@example.org");
    assert_eq!(english.len(), 2, "{english:?}");
    assert!(english[1].1.contains("20 of 20 questions right."), "{}", english[1].1);
    sqlx::query("update outbox set delivered_at = null").execute(&app.state.pool).await.unwrap();
    app.deliver_events().await;
    for sheet in [&exam, &second] {
        hand_in(&app, &ana, sheet).await;
    }
    app.deliver_events().await;
    assert_eq!(app.mail.sent.lock().unwrap().len(), 4);
    assert_eq!(app.count("select count(*) from exams where told_at is not null").await, 2);
}

/// A mail is a sheet's, not a child's: one whose first sheet was handed in
/// before there was an event for it is told of the next.
#[sqlx::test(migrations = false)]
async fn a_sheet_is_mailed_though_the_one_before_it_never_was(pool: PgPool) {
    let (app, child, ana) = mailing_app(pool).await;
    let (_, first) = begin(&app, &ana, &child).await;
    fill(&app, &ana, &first, &[6, 17], &[2, 10]).await;
    hand_in(&app, &ana, &first).await;
    sqlx::query("delete from outbox").execute(&app.state.pool).await.unwrap();
    later(&app).await;
    let (_, second) = begin(&app, &ana, &child).await;
    fill(&app, &ana, &second, &[], &[]).await;
    hand_in(&app, &ana, &second).await;
    app.deliver_events().await;
    let mails = mailed_to(&app, "ana@example.org");
    assert_eq!(mails.len(), 1, "{mails:?}");
    assert!(mails[0].1.contains("Respondió bien 20 de 20 preguntas."), "{}", mails[0].1);
    // The first stays as it was, handed in again too.
    hand_in(&app, &ana, &first).await;
    app.deliver_events().await;
    assert_eq!(app.mail.sent.lock().unwrap().len(), 1);
    assert_eq!(app.count("select count(*) from exams where form = 'A' and told_at is null").await, 1);
    assert_eq!(app.count("select count(*) from exams where form = 'B' and told_at is not null").await, 1);
}

#[sqlx::test(migrations = false)]
async fn a_sheet_handed_in_before_or_gone_since_is_mailed_to_nobody(pool: PgPool) {
    let (app, child, ana) = mailing_app(pool).await;
    // Handed in before there was an event for it: handing it in again writes
    // none, and nothing walks the sheets to tell of them.
    let (_, exam) = begin(&app, &ana, &child).await;
    fill(&app, &ana, &exam, &[], &[]).await;
    hand_in(&app, &ana, &exam).await;
    sqlx::query("delete from outbox").execute(&app.state.pool).await.unwrap();
    assert_eq!(hand_in(&app, &ana, &exam).await.0, StatusCode::OK);
    assert_eq!(finished_events(&app).await, 0);
    app.deliver_events().await;
    assert_eq!(app.count("select count(*) from exams where told_at is null").await, 1);

    // What was learned of the child is forgotten before the worker tells of
    // the sheet: the event goes with the sheet.
    later(&app).await;
    let (_, second) = begin(&app, &ana, &child).await;
    fill(&app, &ana, &second, &[], &[]).await;
    hand_in(&app, &ana, &second).await;
    assert_eq!(finished_events(&app).await, 1);
    let forget = Some(json!({ "forget": true }));
    let (status, answer) =
        app.call(Method::POST, &format!("/v1/children/{child}/rapport"), Some(&ana), forget).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{answer}");
    assert_eq!((finished_events(&app).await, app.count("select count(*) from exams").await), (0, 0));

    // The child is erased before the worker tells of the sheet. The event goes
    // with the child, and one already on its way finds no sheet to tell of.
    let (_, third) = begin(&app, &ana, &child).await;
    fill(&app, &ana, &third, &[], &[]).await;
    hand_in(&app, &ana, &third).await;
    let (id, event_type, subject, data, time): OutboxRow =
        sqlx::query_as("select id, type, subject, data, time from outbox")
            .fetch_one(&app.state.pool)
            .await
            .unwrap();
    let on_its_way = events::envelope(id, &event_type, subject.as_deref(), time, &data);
    let erased = app.call(Method::DELETE, &format!("/v1/children/{child}"), Some(&ana), None).await;
    assert_eq!(erased.0, StatusCode::NO_CONTENT, "{}", erased.1);
    assert_eq!(finished_events(&app).await, 0);
    app.deliver_events().await;
    aule_platform::notices::on_event(&app.state, &on_its_way).await.unwrap();
    assert!(app.mail.sent.lock().unwrap().is_empty());
}
