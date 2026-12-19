use super::board::Board;
use super::*;

#[test]
fn only_contract_safe_read_only_boards_are_authored() {
    let contract = super::super::visuals::tests::contract();
    for drawing in [
        json!({"kind":"exercise","lines":["A","B"]}),
        json!({"kind":"table","headers":["A","B"],"cells":[["x","y"]]}),
        json!({"kind":"clock","hour":3,"minute":15}),
        json!({"kind":"fraction_bars","fractions":[{"numerator":1,"denominator":4}]}),
        json!({"kind":"number_line","from":-1,"to":1,"step":0.5,"marks":[0]}),
        json!({"kind":"dot_array","rows":3,"columns":2}),
        json!({"kind":"rectangle","width":4,"height":7}),
        json!({"kind":"polygon","points":[[0,0],[4,0],[3,1]]}),
        json!({"kind":"plot","chart":"bar","categories":["x","y"],"values":[4,5]}),
    ] {
        let board: Board = serde_json::from_value(json!({"title":"Example","drawing":drawing})).unwrap();
        super::super::visuals::tests::assert_follows(&contract, &board.visual().unwrap());
    }
    for drawing in [
        json!({"kind":"table","headers":["A","B"],"cells":[["x"]]}),
        json!({"kind":"number_line","from":0,"to":1,"step":0.1,"marks":[2]}),
        json!({"kind":"plot","chart":"line","categories":["x"],"values":[3,4]}),
        json!({"kind":"polygon","points":[[0,0],[1,1],[2,2]]}),
        json!({"kind":"clock","hour":13,"minute":12}),
    ] {
        let board: Board = serde_json::from_value(json!({"title":"Example","drawing":drawing})).unwrap();
        assert!(board.visual().is_none());
    }
}

fn route(grade: &str) -> Route {
    Route {
        grade: grade.into(),
        name: "Topic".into(),
        aliases: vec!["topic".into()],
        example: "example".into(),
        mistake: "mistake".into(),
        board: json!(null),
        tasks: vec![],
    }
}

fn observation(id: &str, correct: bool) -> crate::entity::attempt::Model {
    let now = crate::when::now();
    crate::entity::attempt::Model {
        id: uuid::Uuid::now_v7(),
        child_id: uuid::Uuid::nil(),
        session_id: None,
        skill_id: id.into(),
        question_id: None,
        session_exercise_id: None,
        item_revision: None,
        evaluator_revision: Some("test".into()),
        hints: Some(0),
        correct,
        credit: None,
        choice: false,
        difficulty: None,
        source: "engine".into(),
        at: now,
        created_at: now,
    }
}

#[test]
fn a_later_success_or_decline_defers_that_skill_and_suggestions_never_go_above_grade() {
    let mut bank = Bank::default();
    for (id, grade) in [("a", "P3"), ("b", "P5"), ("c", "S2")] {
        bank.routes.insert(id.into(), route(grade));
    }
    let history = [
        observation("unlinked", false),
        observation("c", false),
        observation("b", true),
        observation("b", false),
        observation("a", false),
    ];
    assert_eq!(bank.suggested("P2", &history, None), None);
    assert_eq!(bank.suggested("S1", &history, None), Some("a"));
    assert_eq!(bank.suggested("S1", &history, Some("a")), None);
    assert_eq!(bank.suggested("S2", &history, None), Some("c"));
    assert_eq!(bank.requested("P4", "TOPIC"), Some("a"));
    assert_eq!(bank.requested("S3", "topic"), Some("c"));
    assert_eq!(bank.requested("S3", "not this topic"), None);
    bank.routes.insert("d".into(), route("S2"));
    assert_eq!(bank.requested("S3", "topic"), None);
}

fn lesson() -> (Program, Route) {
    let program = serde_json::from_value(json!({
        "formato":1,"idioma":"es-PE",
        "lineas":{"ready":"Ready?","retry":"Retry","unsure":"Again?","help":"Help",
            "decline":"Done","right":"Yes","assisted":"Together","check":"Check","finish":"Done"},
        "lectores":{"yes":["yes"],"no":["no"],"next":["go"],"help":["help"],"skip":["skip"],"repeat":["again"],
            "stop":["stop"],"change":["switch"],"posicion_1":["first"],"posicion_2":["second"],
            "posicion_3":["third"],"posicion_4":["fourth"]}
    })).unwrap();
    let mut route = route("P4");
    route.tasks = (1..=3)
        .map(|i| {
            serde_json::from_value(json!({
                "id":format!("sample/{i}"),"habilidad":"sample","enunciado":"Code?",
                "respuesta":"13","pistas":["A","B"],"solucion":"Worked","reto":i==3
            }))
            .unwrap()
        })
        .collect();
    (program, route)
}

#[test]
fn only_a_result_is_an_answer_and_a_second_explanation_invites_their_perspective() {
    let (program, route) = lesson();
    let mut r = Runner { program: &program, route: &route, progress: Progress::new("sample", &route, &[]) };
    r.answer("yes", false);
    assert_eq!(r.respond("I'm lost", false, Want::Help).turn.converse.as_deref(), Some("practice_example"));
    assert_eq!(r.answer("help", false).turn.converse.as_deref(), Some("practice_locate"));
    r.answer("go", false);
    for text in
        ["Le di mil vueltas y sigo perdido", "No entiendo el 13", "¿Por qué 13?", "I was looking at page 13"]
    {
        assert!(r.needs_reading(text), "{text}");
    }
    for text in ["13", "trece", "me salió trece", "Creo que es 13", "doce", "help", "again"] {
        assert!(!r.needs_reading(text), "{text}");
    }
    for hint in ["A", "B"] {
        let out = r.respond("No entiendo el 13", false, Want::Help);
        assert_eq!(out.focus.unwrap(), format!("Code?\n{hint}"));
        assert!(out.evidence.is_none());
    }
    let out = r.respond("todavía no entiendo", false, Want::Help);
    assert_eq!(r.progress.phase, Phase::Released);
    assert!(out.turn.lines.is_empty() && out.evidence.is_none());
}

#[test]
fn four_turn_paths_preserve_the_check_and_assisted_credit() {
    let (program, route) = lesson();
    let inputs = [
        ("lost", Want::Help),
        ("again", Want::Other),
        ("my method", Want::Listen),
        ("a moment", Want::Wait),
        ("may I", Want::Ask),
        ("noise", Want::Other),
        ("", Want::Other),
        ("hmm", Want::Clarify),
        ("done", Want::Leave),
        ("yes", Want::Ready),
    ];
    // All 10^4 paths both in practice and at the independent check.
    for index in [0, 2] {
        for mut code in 0..inputs.len().pow(4) {
            let mut r =
                Runner { program: &program, route: &route, progress: Progress::new("sample", &route, &[]) };
            r.progress.phase = Phase::Question;
            r.progress.index = index;
            for _ in 0..4 {
                let (text, want) = inputs[code % inputs.len()];
                code /= inputs.len();
                let out = r.respond(text, false, want);
                assert!(out.evidence.is_none() && !out.turn.right && !out.turn.closed);
                assert_eq!(r.progress.index, index);
                if index == 2 {
                    assert!(out.focus.is_none());
                    assert_eq!(r.progress.hints, 0);
                }
            }
            let active = r.progress.active();
            let hints = r.progress.hints;
            let out = r.respond("13", false, Want::Leave);
            if active {
                let attempt = out.evidence.unwrap();
                assert_eq!(attempt.correct, hints == 0);
                assert_eq!(
                    attempt.credit,
                    Some(if hints == 0 { 1.0 } else { crate::practice::ASSISTED_CREDIT })
                );
            } else {
                assert!(out.evidence.is_none());
            }
        }
    }
}

#[test]
fn a_number_in_response_to_a_clue_can_be_an_intermediate_result() {
    let (program, route) = lesson();
    let mut r = Runner { program: &program, route: &route, progress: Progress::new("sample", &route, &[]) };
    r.progress.phase = Phase::Question;
    for hints in 1..=2 {
        let hint = r.respond("stuck", false, Want::Help);
        assert_eq!(hint.turn.converse.as_deref(), Some("practice_clue"));
        let intermediate = r.answer("10", false);
        assert_eq!(intermediate.turn.lines[0].say, "Code?");
        assert!(intermediate.evidence.is_none());
        assert_eq!(r.progress.hints, hints);
        assert!(!r.progress.tried);
        assert_eq!(r.progress.index, 0);
    }
    let solved = r.answer("13", false).evidence.unwrap();
    assert_eq!(solved.credit, Some(crate::practice::ASSISTED_CREDIT));
    assert!(!solved.correct);
    assert!(!r.progress.after_clue);
}

// Regression after #702. A synthetic compound unit contains an operator word.
#[test]
fn numeric_practice_accepts_the_full_authored_unit_without_losing_a_sign() {
    let task: Task = serde_json::from_value(json!({
        "id": "mock.id/1", "habilidad": "mock.id", "enunciado": "Rate?",
        "respuesta": "3.125", "pistas": ["A", "B"], "unidad": "pulsos por órbita"
    }))
    .unwrap();
    let program: Program = serde_json::from_value(json!({
        "formato": 1, "idioma": "es-PE", "lineas": {}, "lectores": {}
    }))
    .unwrap();
    for text in ["3.125", "3.125 pulsos por órbita", "3,125 PULSOS  POR ÓRBITA."] {
        assert_eq!(task.grade(text, &program), Some(true), "{text}");
    }
    assert_eq!(task.grade("-3.125 pulsos por órbita", &program), Some(false));
    assert_eq!(task.grade("pulsos por órbita", &program), None);
}
