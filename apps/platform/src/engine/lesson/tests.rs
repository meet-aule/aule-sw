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
            "decline":"Done","right":"Yes","assisted":"Together","check":"Check","finish":"Done",
            "revisit":"Later","confirm":"Is it {answer}?"},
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

fn want(want: Want) -> Reading {
    Reading { want, ..Reading::default() }
}

fn given(given: Given) -> Reading {
    Reading { given, ..Reading::default() }
}

fn asking<'a>(program: &'a Program, route: &'a Route, index: usize) -> Runner<'a> {
    let mut progress = Progress::new("sample", route, &[]);
    (progress.phase, progress.index) = (Phase::Question, index);
    Runner { program, route, progress }
}

fn says(reply: &Reply) -> Vec<&str> {
    reply.turn.lines.iter().map(|line| line.say.as_str()).collect()
}

#[test]
fn only_a_result_is_an_answer_and_a_second_explanation_invites_their_perspective() {
    let (program, route) = lesson();
    let mut r = Runner { program: &program, route: &route, progress: Progress::new("sample", &route, &[]) };
    r.answer("yes", false);
    assert_eq!(
        r.respond("I'm lost", false, want(Want::Help)).turn.converse.as_deref(),
        Some("practice_example")
    );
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
        let out = r.respond("No entiendo el 13", false, want(Want::Help));
        assert_eq!(out.focus.unwrap(), format!("Code?\n{hint}"));
        assert!(out.evidence.is_none());
    }
    // With no clue left, the solution is told and the next question asked.
    let out = r.respond("todavía no entiendo", false, want(Want::Help));
    assert_eq!(says(&out), ["Worked", "Code?"]);
    assert!(r.progress.active() && r.progress.index == 1 && out.evidence.is_none());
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
        ("done", Want::Leave),
        ("yes", Want::Ready),
    ];
    // All 9^4 paths both in practice and at the independent check.
    for index in [0, 2] {
        for mut code in 0..inputs.len().pow(4) {
            let mut r = asking(&program, &route, index);
            let mut said = vec![];
            for _ in 0..4 {
                let (text, wanted) = inputs[code % inputs.len()];
                code /= inputs.len();
                said.push(text);
                let out = r.respond(text, false, want(wanted));
                assert!(out.evidence.is_none() && !out.turn.right && !out.turn.closed);
                if index == 2 {
                    assert!(out.focus.is_none());
                    assert_eq!(r.progress.hints, 0);
                }
            }
            // Only a wish to leave, silence or the end of the route gives the class back.
            let left = said.contains(&"done") || said.windows(2).any(|pair| pair == ["", ""]);
            let unclear = said.iter().filter(|text| ["noise", "yes"].contains(text)).count();
            let ended = index == 2 && (said.contains(&"lost") || unclear >= usize::from(UNCLEAR));
            assert_eq!(r.progress.active(), !left && !ended, "{said:?}");
            let active = r.progress.active();
            let hints = r.progress.hints;
            let out = r.respond("13", false, want(Want::Leave));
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

fn task(answer: &str, options: &[&str], readings: &[&[&str]]) -> Task {
    serde_json::from_value(json!({
        "id":"mock.id/1","habilidad":"mock.id","enunciado":"Which?","respuesta":answer,
        "opciones":options,"lecturas":readings,"pistas":["A","B"]
    }))
    .unwrap()
}

fn spanish() -> Program {
    serde_json::from_value(json!({"formato":1,"idioma":"es-PE","lineas":{},"lectores":{
        "posicion_1":["la primera"],"posicion_2":["la segunda"],"posicion_3":["la tercera"],
        "posicion_4":["la cuarta"],"opcion":["opción"],"excluye":["no","menos"]
    }}))
    .unwrap()
}

#[test]
fn a_number_is_graded_as_a_child_says_it_and_only_when_it_is_the_result() {
    let (program, t) = (spanish(), task("84", &[], &[]));
    for (text, right) in [
        ("Creo que es 84, ¿no?", true),
        ("Me sale 84. ¿Está bien?", true),
        ("mmm, ochenta y cuatro", true),
        ("48, no, 84", true),
        ("creo que es 84, no?", true),
        ("me sale 48, está bien?", false),
        ("Es 84 porque sumé 50 más 34", true),
        ("Creo que es 48, ¿no?", false),
        ("Me sale 840", false),
        ("Me sale 8,4", false),
        ("84, no, 48", false),
    ] {
        assert_eq!(t.grade(text, &program), Some(right), "{text}");
    }
    let sum = "9 más 5 son 14, llevo 1, 2 más 5 más 1 son 8, sale 84";
    for (text, named, result) in [
        (sum, vec!["14", "1", "8", "84"], Some("84")),
        ("¿Es 84?", vec!["84"], Some("84")),
        ("es 84?", vec!["84"], Some("84")),
        ("¿Por qué 84?", vec!["84"], Some("84")),
        ("84, no, espera, 48", vec!["84", "48"], Some("48")),
        ("48 no espera 84", vec!["48", "84"], None),
        ("No creo que sea 84", vec!["84"], None),
        ("84 o 48", vec!["84", "48"], None),
        ("casi 84", vec![], None),
        ("uso 50 más 34", vec![], None),
    ] {
        let said = t.said(text, &program);
        assert_eq!(t.grade(text, &program), None, "{text}");
        assert_eq!(
            (said.named, said.result.as_deref()),
            (named.into_iter().map(String::from).collect(), result),
            "{text}"
        );
    }
    for (answer, named, right) in
        [("3/4", "0.75", true), ("3/4", "4/3", false), ("1,25", "1.25", true), ("1250", "1.250", false)]
    {
        assert_eq!(task(answer, &[], &[]).right(named), Some(right), "{answer} {named}");
    }
}

#[test]
fn an_option_is_read_inside_a_sentence_and_never_guessed_between_two() {
    let program = spanish();
    let colours = task("rojo", &["rojo", "azul", "rojo oscuro"], &[]);
    for (text, right) in [
        ("Creo que es el rojo, ¿no?", true),
        ("El rojo, porque hay más", true),
        ("Yo digo que es el azul", false),
        ("Creo que es el rojo oscuro", false),
    ] {
        assert_eq!(colours.grade(text, &program), Some(right), "{text}");
    }
    let sizes = task("3 bolsas", &["3 bolsas", "33 bolsas"], &[&["tres bolsas"], &["treinta y tres bolsas"]]);
    let numbers = task("3", &["3", "33"], &[&["tres"], &["treinta y tres"]]);
    let whether = task("Sí", &["Sí", "No"], &[]);
    for (t, text, named, result) in [
        (&colours, "No es el azul, es el rojo", vec!["azul", "rojo"], None),
        (&colours, "El rojo tiene más que el azul", vec!["rojo", "azul"], None),
        (&colours, "El rojo es más bonito", vec!["rojo"], Some("rojo")),
        (&colours, "¿Por qué el rojo?", vec!["rojo"], Some("rojo")),
        (&colours, "Me quedo con la segunda", vec!["azul"], Some("azul")),
        (&colours, "Está rojizo", vec![], None),
        (&whether, "Creo que sí", vec!["Sí"], Some("Sí")),
        (&sizes, "Son ciento tres bolsas", vec![], None),
    ] {
        let said = t.said(text, &program);
        assert_eq!(t.grade(text, &program), None, "{text}");
        assert_eq!(
            (said.named, said.result.as_deref()),
            (named.into_iter().map(String::from).collect(), result),
            "{text}"
        );
    }
    for (t, text, right) in [
        (&sizes, "Creo que son tres bolsas", true),
        (&sizes, "Creo que son treinta y tres bolsas", false),
        (&numbers, "Creo que son tres", true),
        (&numbers, "Creo que son treinta y tres", false),
    ] {
        assert_eq!(t.grade(text, &program), Some(right), "{text}");
    }
}

#[test]
fn a_clause_names_its_option_and_looser_words_only_suggest_one() {
    let program = spanish();
    let left = task(
        "Falta 1. Son 7 y queda 2",
        &["Falta 1. Son 7 y queda 2", "Alcanza. Son 9 y queda 0", "Falta 1. Son 6 y queda 3"],
        &[],
    );
    for (text, right) in [
        ("son siete y queda dos", true),
        ("Creo que son 7 y queda 2, ¿no?", true),
        ("Falta uno, son 7 y queda 2", true),
        ("Son 6 y queda 3.", false),
    ] {
        assert_eq!(left.grade(text, &program), Some(right), "{text}");
    }
    let more = task("El rojo tiene más", &["El rojo tiene más", "El azul tiene más"], &[]);
    let row = task("2, 4, 6", &["2, 4, 6", "3, 5, 7"], &[]);
    for (t, text, part, result) in [
        // Two options begin so, and another may fit what follows the clause.
        (&left, "falta uno", false, None),
        (&left, "son 7 y queda 2 libres", true, Some("Falta 1. Son 7 y queda 2")),
        (&left, "son 8 y queda 1", false, None),
        (&more, "pues el rojo", false, Some("El rojo tiene más")),
        (&more, "uno tiene más", false, None),
        (&more, "el rojo y el azul", false, None),
        (&row, "sale 4", false, None),
    ] {
        let said = t.said(text, &program);
        assert_eq!(t.grade(text, &program), None, "{text}");
        assert_eq!((said.part, said.result.as_deref()), (part, result), "{text}");
    }
    // A whole option comes before the same words in a longer one.
    let longer = task("Falta 1", &["Falta 1. Son 7", "Falta 1"], &[]);
    assert_eq!(longer.grade("falta uno", &program), Some(true));
}

#[test]
fn a_part_named_by_the_unit_is_heard_with_its_number() {
    let program = spanish();
    let counting = |key: &str, unit: &str| -> Task {
        serde_json::from_value(json!({
            "id":"mock.id/1","habilidad":"mock.id","enunciado":"How many?","respuesta":key,
            "pistas":["A","B"],"unidad":unit
        }))
        .unwrap()
    };
    let (eighths, quarters) = (counting("3", "octavos"), counting("2", "cuartos"));
    for (t, text, right) in [
        (&eighths, "3", true),
        (&eighths, "3 octavos", true),
        (&eighths, "creo que son tres octavos", true),
        (&eighths, "3/8", true),
        (&eighths, "5 octavos", false),
        (&eighths, "3 cuartos", false),
        // Two in all, and eight of them.
        (&quarters, "8 cuartos", false),
        (&quarters, "2 cuartos", true),
        (&quarters, "1/2", false),
    ] {
        assert_eq!(t.grade(text, &program), Some(right), "{text}");
    }
    for t in [&eighths, &task("3/8", &[], &[])] {
        assert_eq!(t.grade("No sé, 3 octavos", &program), None);
        let said = t.said("No sé, 3 octavos", &program).result.unwrap();
        assert_eq!((said.as_str(), t.aloud(&said).as_str()), ("3/8", "tres octavos"));
        assert_eq!(t.right(&said), Some(true));
    }
}

#[test]
fn a_doubtful_answer_is_said_back_and_counts_only_after_a_yes() {
    let (program, route) = lesson();
    let doubt = |text: &str| {
        let mut r = asking(&program, &route, 0);
        let out = r.answer(text, false);
        assert!(out.evidence.is_none() && !out.turn.right && !r.progress.tried);
        // A reconnection asks the same, and offers no clue over it.
        assert_eq!(says(&r.opening()), says(&out));
        assert!(out.wire(&r.progress)["check_in"].is_null());
        (r, says(&out).join(" "))
    };
    let (mut r, asked) = doubt("¿Es 13?");
    assert_eq!(asked, "Is it 13?");
    // Its buttons are no acceptance of the practice, and tapping one is read.
    assert_eq!(r.opening().turn.lines[0].choices.as_ref().unwrap().options, CONFIRM);
    let solved = r.answer("yes, why?", false);
    assert!(solved.turn.right && solved.evidence.unwrap().correct);
    let (mut r, _) = doubt("¿Es 13?");
    assert!(!r.needs_reading(CONFIRM[0]) && r.answer(CONFIRM[0], false).turn.right);
    let (mut r, _) = doubt("¿Es 13?");
    assert_eq!(says(&r.answer(CONFIRM[1], false)), ["Code?"]);
    // A yes to a wrong one is a wrong answer.
    for (wrong, aloud) in [("31", "31"), ("130", "130"), ("1.3", "uno coma tres")] {
        let (mut r, asked) = doubt(&format!("¿Es {wrong}?"));
        assert_eq!(asked, format!("Is it {aloud}?"));
        let out = r.answer("yes", false);
        assert!(!out.turn.right && r.progress.tried && r.progress.hints == 1);
    }
    let (mut r, _) = doubt("¿Es 31?");
    assert_eq!(says(&r.answer("no", false)), ["Code?"]);
    assert!(r.progress.pending.is_none() && !r.progress.tried);
    // Another answer takes its place, graded when it is clear.
    let (mut r, _) = doubt("¿Es 31?");
    assert!(r.answer("no, 13", false).turn.right);
    let (mut r, _) = doubt("¿Es 31?");
    assert_eq!(says(&r.answer("yes, 13", false)), ["Is it 13?"]);
    // With no line to say it back, it asks again and a yes confirms nothing.
    let (mut program, route) = lesson();
    program.lineas.remove("confirm");
    let mut r = asking(&program, &route, 0);
    assert_eq!(says(&r.answer("¿Es 13?", false)), ["Again?"]);
    assert!(r.answer("yes", false).evidence.is_none());
}

#[test]
fn an_answer_with_marks_is_said_back_in_words_and_still_graded() {
    let fractions = ["3/8", "8/3"];
    let authored: [&[&str]; 2] = [&["tres de cada ocho", "tres octavos"], &["ocho de cada tres"]];
    for (answer, options, readings, said, aloud, right) in [
        ("3/8", &fractions[..], &authored[..], "¿Es 3/8?", "tres de cada ocho", true),
        ("3/8", &fractions, &[], "¿Son ocho tercios?", "ocho tercios", false),
        ("0,75", &["0,75", "7,5"], &[], "¿Es 0,75?", "cero coma setenta y cinco", true),
        ("25%", &["25%", "75%"], &[], "¿Es 75%?", "setenta y cinco por ciento", false),
        ("3/4", &[], &[], "¿Es 4/3?", "cuatro tercios", false),
        ("1,25", &[], &[], "¿Es 1,25?", "uno coma veinticinco", true),
        ("2 1/4", &[], &[], "¿Es 2 1/4?", "dos enteros y un cuarto", true),
    ] {
        let (program, mut route) = lesson();
        route.tasks[0] = task(answer, options, readings);
        let mut r = asking(&program, &route, 0);
        assert_eq!(says(&r.answer(said, false)), [format!("Is it {aloud}?")]);
        assert_eq!(r.answer("yes", false).turn.right, right, "{said}");
    }
    // Words and whole numbers go as written.
    for plain in ["13", "3 bolsas", "el más pequeño"] {
        assert_eq!(task(plain, &[plain, "x"], &[&["?"], &["x"]]).aloud(plain), plain);
    }
}

#[test]
fn a_progress_saved_before_answers_were_said_back_still_loads() {
    let (_, route) = lesson();
    let mut saved = serde_json::to_value(Progress::new("sample", &route, &[])).unwrap();
    saved.as_object_mut().unwrap().remove("pending").unwrap();
    assert!(serde_json::from_value::<Progress>(saved).unwrap().pending.is_none());
}

#[test]
fn the_model_points_at_an_answer_and_code_grades_it() {
    let (program, route) = lesson();
    let sum = "9 más 2 son 11, más 2, 13";
    let heard = |reading: Reading| {
        let mut r = asking(&program, &route, 0);
        let out = r.respond(sum, false, reading);
        (out.turn.right, r.progress.tried, r.progress.pending, out.turn.converse)
    };
    assert_eq!(heard(given(Given::Sure("13".into()))), (true, false, None, None));
    assert_eq!(heard(given(Given::Sure("11".into()))), (false, true, None, None));
    assert_eq!(heard(given(Given::Nothing)), (false, false, None, None));
    // Thinking aloud up to a likely result is asked back. A request for help is helped.
    let both = |want| Reading { want, ..given(Given::Maybe("13".into())) };
    assert_eq!(heard(both(Want::Listen)), (false, false, Some("13".into()), None));
    assert_eq!(heard(both(Want::Help)), (false, false, None, Some("practice_clue".into())));
    // A wish to leave is honored even with an answer beside it.
    let mut r = asking(&program, &route, 0);
    let leaving = Reading { want: Want::Leave, ..given(Given::Sure("13".into())) };
    assert!(r.respond("11 más 2, 13, quiero parar", false, leaving).evidence.is_none());
    assert_eq!(r.progress.phase, Phase::Released);
}

#[test]
fn what_is_not_understood_moves_an_accepted_practice_on_and_never_ends_it() {
    let (program, route) = lesson();
    let offer =
        || Runner { program: &program, route: &route, progress: Progress::new("sample", &route, &[]) };
    // Nobody is put into a practice they have not accepted, nor taken to refuse it.
    let mut r = offer();
    for _ in 1..UNCLEAR {
        assert_eq!(says(&r.answer("noise", false)), ["Again?"]);
    }
    let out = r.answer("noise", false);
    assert!(says(&out).is_empty() && out.wire(&r.progress)["resume"] == json!(true));
    assert!(r.progress.phase == Phase::Released && !r.progress.declined);
    // Whatever they say of the example, unless they ask for something.
    for (text, wanted) in
        [("noise", Want::Other), ("Dame uno a mí", Want::Ready), ("13", Want::Other), ("same", Want::Listen)]
    {
        let mut r = offer();
        r.answer("yes", false);
        assert_eq!(says(&r.respond(text, false, want(wanted))), ["Code?"], "{text}");
        assert_eq!((r.progress.phase, r.progress.index), (Phase::Question, 0));
    }
    let mut r = asking(&program, &route, 0);
    assert_eq!(says(&r.answer("noise", false)), ["Again?"]);
    assert_eq!(says(&r.answer("noise", false)), ["Again?", "Code?"]);
    let told = r.answer("noise", false);
    assert_eq!(says(&told), ["Worked", "Code?"]);
    assert!(told.evidence.is_none() && r.progress.index == 1);
    // An answer heard on the last of them is still said back, once.
    r.answer("noise", false);
    r.answer("noise", false);
    assert_eq!(says(&r.answer("¿Es 13?", false)), ["Is it 13?"]);
    assert_eq!(says(&r.answer("¿Es 13?", false)), ["Worked", "Check", "Code?"]);
    // A wrong try before it stays on record as unsolved.
    let mut r = asking(&program, &route, 0);
    r.answer("31", false);
    // The first words after a clue may answer what it asks.
    assert_eq!(says(&r.answer("noise", false)), ["Code?"]);
    for _ in 1..UNCLEAR {
        assert!(r.answer("noise", false).evidence.is_none());
    }
    let unsolved = r.answer("noise", false).evidence.unwrap();
    assert!(!unsolved.correct && unsolved.credit == Some(0.0));
    // The check ends with its solution, by help or by three unclear turns.
    for (turns, wanted) in [(1, Want::Help), (UNCLEAR, Want::Other)] {
        let mut r = asking(&program, &route, 2);
        for _ in 1..turns {
            r.respond("noise", false, want(wanted));
        }
        let out = r.respond("noise", false, want(wanted));
        assert_eq!(says(&out), ["Worked", "Later"]);
        assert!(out.evidence.is_none() && r.progress.phase == Phase::Released);
    }
}

#[test]
fn what_a_clue_asks_has_no_options_and_its_answer_is_not_one_of_them() {
    let (program, mut route) = lesson();
    route.tasks[0] = task("28 fichas", &["28 fichas", "20 fichas"], &[]);
    let clue = || {
        let mut r = asking(&program, &route, 0);
        let out = r.answer("20 fichas", false);
        assert_eq!(says(&out), ["Retry", "A"]);
        assert!(out.turn.lines[1].choices.is_none() && r.progress.clue_asked);
        r
    };
    for reading in [Given::Unread, Given::Nothing, Given::Maybe("28 fichas".into())] {
        let mut r = clue();
        let back = r.respond("24, porque 4 por 6", false, given(reading));
        assert_eq!(says(&back), ["Which?"]);
        assert!(back.turn.lines[0].choices.is_some() && back.evidence.is_none());
        assert_eq!((r.progress.hints, r.progress.unknown, r.progress.clue_asked), (1, 0, false));
    }
    // One they are sure of is an answer to the question.
    let sure = given(Given::Sure("28 fichas".into()));
    assert!(clue().respond("la que tiene más", false, sure).turn.right);
}

#[test]
fn a_number_in_response_to_a_clue_can_be_an_intermediate_result() {
    let (program, route) = lesson();
    let mut r = Runner { program: &program, route: &route, progress: Progress::new("sample", &route, &[]) };
    r.progress.phase = Phase::Question;
    for hints in 1..=2 {
        let hint = r.respond("stuck", false, want(Want::Help));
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
