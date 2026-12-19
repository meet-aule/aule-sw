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
