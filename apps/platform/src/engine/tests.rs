//! The engine driven the way the API drives it, without a database: a whole
//! session with the compiled-in bank, the rules for reading speech, what the
//! student's screen may get, and rebuilding an engine from its inputs.

use super::visuals::tests::{assert_follows, contract};
use super::*;
use aule_core::motor::{NO_TENGO_TAREA, SEGUIMOS};

fn bank() -> Option<Arc<Banco>> {
    static BANK: std::sync::OnceLock<Arc<Banco>> = std::sync::OnceLock::new();
    Some(
        BANK.get_or_init(|| {
            Arc::new(
                contenido::cargar_validado(std::path::Path::new(concat!(
                    env!("CARGO_MANIFEST_DIR"),
                    "/../../.test-content/fractions"
                )))
                .expect("valid test package"),
            )
        })
        .clone(),
    )
}

fn goal(objective: Option<&Value>, language: &str) -> Option<(Goal, Option<Date>)> {
    super::goal(bank().as_deref(), objective, language)
}

fn setup(goal: Goal) -> Setup {
    Setup {
        student: "Mateo".into(),
        interests: vec!["fútbol".into()],
        guardian: "Ana".into(),
        today: aule_core::fecha::ymd(2026, 11, 14).unwrap(),
        goal,
        due: aule_core::fecha::ymd(2026, 11, 19),
        start: Start {
            minutes: 90,
            planned_minutes: None,
            kept: Kept::default(),
            minute: Some(16 * 60),
            hint_methods: vec![],
        },
    }
}

fn engine(goal: Goal) -> Engine {
    Engine::new(setup(goal), bank().unwrap())
}

/// A student who answers what the engine awaits, right or wrong, with the
/// explanation in its own field the way a caller that can tell them apart does.
struct Student {
    engine: Engine,
    /// The engine's clock, moved by the test.
    now: u64,
    records: Vec<Record>,
    turns: Vec<Turn>,
}

impl Student {
    fn new(goal: Goal) -> Self {
        Self::from(setup(goal))
    }

    fn from(setup: Setup) -> Self {
        Self::opened(setup, 0)
    }

    /// A student whose tutor can do `homework` with a photo of the homework.
    fn opened(setup: Setup, homework: u8) -> Self {
        let engine = Engine::new(setup, bank().unwrap());
        let mut student = Self { engine, now: 0, records: Vec::new(), turns: Vec::new() };
        let opening = student.engine.open(0, homework);
        student.keep(opening);
        student
    }

    fn keep(&mut self, turn: Turn) -> Turn {
        self.records.extend(self.engine.unsaved().iter().cloned());
        self.engine.saved();
        self.turns.push(turn.clone());
        turn
    }

    fn says(&mut self, said: &str) -> Turn {
        self.now += 45_000;
        let turn = self.engine.said(self.now, said, None, false);
        self.keep(turn)
    }

    fn explains(&mut self, said: &str, explanation: &str) -> Turn {
        self.now += 45_000;
        let turn = self.engine.said(self.now, said, Some(explanation), false);
        self.keep(turn)
    }

    /// Shows a photo of the homework, which the tutor reads as `outcome`.
    fn shows(&mut self, outcome: Reading, level: Option<u8>, confidence: Option<u8>) -> Turn {
        self.now += 5_000;
        let turn = self.engine.homework(self.now, outcome, level, confidence).unwrap();
        self.keep(turn)
    }

    /// Answers what is awaited. `right` chooses the answer and the explanation.
    fn answers(&mut self, right: bool) -> Turn {
        match self.engine.motor.esperando() {
            Esperando::Respuesta { respuesta, opciones, claves, .. } => {
                let answer = match (right, opciones.iter().find(|option| **option != respuesta)) {
                    (true, _) => respuesta,
                    (false, Some(other)) => other.clone(),
                    (false, None) => "97/98".to_string(),
                };
                // A wrong answer is wrong whatever the reasons given for it.
                self.explains(&answer, &explanation(&claves, true))
            }
            Esperando::Explicacion { claves, .. } => {
                let explanation = explanation(&claves, right);
                self.says(&explanation)
            }
            Esperando::Conversacion { sugerencias } => self.says(&sugerencias[0]),
            Esperando::Actividad { opciones } => {
                // Does the activity, and is back when the break is over.
                let turn = self.says(&opciones[0]);
                self.now += 5 * 60_000;
                turn
            }
            // This student has no photo of the homework to show.
            Esperando::FotoTarea => self.says("no tengo"),
            Esperando::Nada => panic!("nothing is awaited at {}", self.engine.motor.actividad()),
        }
    }

    fn at(&self) -> String {
        self.engine.motor.actividad()
    }

    /// Answers right until the engine is somewhere whose name starts with `stage`.
    fn until(&mut self, stage: &str) {
        for _ in 0..400 {
            if self.at().starts_with(stage) {
                return;
            }
            self.answers(true);
        }
        panic!("never reached {stage}: at {}", self.at());
    }
}

/// An explanation that touches every group of key words, or none of them.
fn explanation(keys: &[Vec<String>], right: bool) -> String {
    if !right {
        return "lo hice así nomás".to_string();
    }
    let words: Vec<&str> = keys.iter().filter_map(|group| group.first()).map(String::as_str).collect();
    format!("lo pensé así: {}", words.join(" y "))
}

fn said_by_tutor(turn: &Turn) -> String {
    turn.lines.iter().map(|line| line.say.as_str()).collect::<Vec<_>>().join(" | ")
}

#[test]
fn a_session_runs_from_the_greeting_to_the_report() {
    let contract = contract();
    let mut student = Student::new(Goal::Homework);

    // The opening: a fixed introduction, and the plan as a question.
    let opening = student.turns[0].clone();
    assert!(
        opening.lines[0]
            .say
            .starts_with("¡Hola, Mateo! Mi nombre es Aule. Soy tu tutor de inteligencia artificial."),
        "{opening:?}"
    );
    assert!(!opening.lines[0].reword, "the introduction is spoken and shown as written");
    assert!(opening.lines.last().unwrap().say.contains("Tarea de Fracciones"), "{opening:?}");
    assert!(opening.lines.iter().all(|line| !line.echoes));
    assert_eq!((opening.converse.clone(), opening.closed), (None, false));

    // "Yes" starts the screening: the engine names it, and the platform adds
    // the statement of the first question, which the engine only shows.
    let first = student.says("sí, empecemos");
    assert_eq!(student.at(), "tamizaje:1");
    assert_eq!(first.converse, None);
    let question = first.lines.last().unwrap();
    assert!(question.say.contains('¿'), "{question:?}");
    assert_eq!(question.show.as_ref().unwrap()["kind"], "fraction_circle");
    assert!(said_by_tutor(&first).contains("Pregunta 1 de 5"));

    // Five questions: right, wrong, "no sé", right, right.
    student.answers(true);
    assert_eq!(student.at(), "tamizaje:2");
    student.answers(false);
    assert_eq!(student.at(), "tamizaje:3");
    let gave_up = student.says("no sé");
    assert_eq!((student.at().as_str(), &gave_up.converse), ("tamizaje:4", &None), "{gave_up:?}");
    student.answers(true);
    let last = student.answers(true);
    // Right, then wrong: the student is at level 1 and discovers level 2.
    assert_eq!(student.at(), "etapa1:2:teoria", "{}", said_by_tutor(&last));
    // Below the homework's level, the screening closes with the plan, word for
    // word: what is reinforced before the homework, and why.
    let plan = "He analizado cómo te fue en los ejercicios, y antes de que hagamos la tarea, te voy a \
                ayudar a reforzar las fracciones equivalentes, las sumas y restas con el mismo denominador \
                y las sumas y restas con distinto denominador. Esto es importante para que aprendas a \
                hacer la tarea por tu cuenta.";
    assert!(last.lines.iter().any(|line| line.say == plan && !line.reword), "{}", said_by_tutor(&last));

    // Discovery: the theory moves on with "sigue"; a worked example is spoken step by step.
    student.until("etapa1:2:no_asistido");
    let example = student.turns.last().unwrap().clone();
    assert!(example.lines.len() > 3, "the statement and each step are lines: {example:?}");
    student.until("etapa2:2");

    // Practice: a wrong answer gets the engine's hint and the exercise stays.
    let wrong = student.answers(false);
    assert_eq!(student.at(), "etapa2:2:1");
    assert!(said_by_tutor(&wrong).contains("Te dejo una pregunta para pensar"), "{wrong:?}");
    assert_eq!(wrong.converse, None);
    let right = student.answers(true);
    assert_eq!(student.at(), "etapa2:2:2", "{}", said_by_tutor(&right));

    // To the end, answering right, with the breaks the engine gives.
    for _ in 0..600 {
        if student.engine.closed() {
            break;
        }
        student.answers(true);
    }
    assert!(student.engine.closed(), "still at {}", student.at());
    let goodbye = student.turns.last().unwrap();
    assert!(goodbye.closed && said_by_tutor(goodbye).contains("Mateo"), "{goodbye:?}");

    // Every line of the session: something to say, and a screen that follows the contract.
    let lines: Vec<&Line> = student.turns.iter().flat_map(|turn| &turn.lines).collect();
    assert!(lines.len() > 100);
    let mut kinds = std::collections::BTreeSet::new();
    for line in &lines {
        assert!(!line.say.trim().is_empty());
        if let Some(visual) = &line.show {
            assert_follows(&contract, visual);
            kinds.insert(visual["kind"].as_str().unwrap().to_string());
        }
    }
    for kind in ["exercise", "fraction_bars", "fraction_circle", "table"] {
        assert!(kinds.contains(kind), "{kind} was never shown: {kinds:?}");
    }
    // Answering what was awaited never needed the model.
    assert!(student.turns.iter().all(|turn| turn.converse.is_none()));

    // The family's report, in the engine's words.
    let report = student.engine.report().unwrap();
    assert!(report.starts_with("¡Hola, Ana! Te saluda Aule, tutor de Mateo."), "{report}");
    assert!(report.contains("Matemáticas"), "{report}");
}

#[test]
fn an_engine_rebuilt_from_its_inputs_is_the_same_engine() {
    let mut student = Student::new(Goal::ExamPrep);
    student.says("sí");
    student.answers(true);
    student.answers(false);
    student.says("no sé");
    student.answers(true);
    student.answers(true);
    // Time does things too: a break asked for, an activity, the break ending
    // on its own, and a hint for an exercise that takes too long.
    student.until("etapa2:2");
    student.says("estoy cansado");
    assert_eq!(student.at(), "pausa");
    student.says("saltos de estrella");
    student.now += 6 * 60_000;
    let back = student.says("ya volví");
    assert!(said_by_tutor(&back).contains("seguimos"), "{back:?}");
    assert_eq!(student.at(), "etapa2:2:1");
    student.now += 10 * 60_000;
    let late = student.says("mmm espera");
    assert!(said_by_tutor(&late).contains("te está tomando un ratito"), "{late:?}");
    student.answers(false);
    student.says("no sé");
    student.answers(true);
    assert!(student.records.iter().filter(|record| record.input == Input::Tick).count() >= 2);

    let view = |engine: &Engine| serde_json::to_value(engine.motor.vista()).unwrap();
    for upto in [1, 2, student.records.len() / 2, student.records.len()] {
        let rebuilt = Engine::replay(setup(Goal::ExamPrep), bank().unwrap(), &student.records[..upto]);
        if upto == student.records.len() {
            assert_eq!(view(&rebuilt), view(&student.engine));
            assert_eq!(rebuilt.step(student.now), student.engine.step(student.now));
        }
        assert_eq!(rebuilt.stored(), upto);
    }

    // The rebuilt engine goes on exactly like the live one.
    let mut rebuilt = Engine::replay(setup(Goal::ExamPrep), bank().unwrap(), &student.records);
    for said in ["3/4", "no sé", "¿qué significa simplificar?", "estoy cansado"] {
        student.now += 20_000;
        let live = student.engine.said(student.now, said, None, false);
        assert_eq!(rebuilt.said(student.now, said, None, false), live, "{said}");
        assert_eq!(view(&rebuilt), view(&student.engine), "{said}");
    }

    // What is stored reads back as the same inputs.
    for record in &student.records {
        let stored = serde_json::to_value(&record.input).unwrap();
        assert_eq!(serde_json::from_value::<Input>(stored).unwrap(), record.input);
    }
    assert_eq!(serde_json::to_value(Input::Start { homework: 0 }).unwrap(), json!({ "kind": "start" }));
    assert_eq!(
        serde_json::to_value(Input::Chat { text: "hola".into(), intent: Intencion::Charla }).unwrap(),
        json!({ "kind": "chat", "text": "hola", "intent": "charla" })
    );
}

/// Every string anywhere in a JSON value.
fn strings(value: &Value, found: &mut Vec<String>) {
    match value {
        Value::String(text) => found.push(text.clone()),
        Value::Array(items) => items.iter().for_each(|item| strings(item, found)),
        Value::Object(fields) => fields.values().for_each(|field| strings(field, found)),
        _ => {}
    }
}

/// Every field name anywhere in a JSON value.
fn names(value: &Value, found: &mut std::collections::BTreeSet<String>) {
    match value {
        Value::Array(items) => items.iter().for_each(|item| names(item, found)),
        Value::Object(fields) => {
            for (name, field) in fields {
                found.insert(name.clone());
                names(field, found);
            }
        }
        _ => {}
    }
}

/// The step must not carry what the engine keeps from the student: the
/// expected answer, the key words of the explanation, the criteria.
fn assert_no_answer(student: &Student) {
    let step = student.engine.step(student.now);
    let text = step.to_string();
    let mut fields = std::collections::BTreeSet::new();
    names(&step, &mut fields);
    let allowed = [
        "stage",
        "progress",
        "route",
        "name",
        "detail",
        "state",
        "card",
        "elapsed_seconds",
        "closed",
        "mode",
        "title",
        "statement",
        "visual",
        "options",
        "asks_answer",
        "asks_explanation",
        "is_exercise",
        "note",
        "hints_allowed",
        "format_help",
        "awaits",
        "choices",
        "multiple",
        // inside a visual
        "kind",
        "fractions",
        "numerator",
        "denominator",
        "label",
        "labelled",
        "groups",
        "icon",
        "count",
        "fill",
        "from",
        "to",
        "step",
        "marks",
    ];
    for field in &fields {
        assert!(allowed.contains(&field.as_str()), "unexpected field {field} at {}", student.at());
    }
    let mut shown = Vec::new();
    strings(&step, &mut shown);
    let card = student.engine.card();
    // What the engine itself puts in front of the student.
    let visible = card
        .as_ref()
        .map(|card| format!("{} {} {}", card.enunciado, card.nota.clone().unwrap_or_default(), card.titulo))
        .unwrap_or_default();
    match student.engine.motor.esperando() {
        Esperando::Respuesta { respuesta, opciones, criterio, claves, .. } => {
            if opciones.is_empty() {
                // The answer is nowhere as a value of its own, and nowhere at
                // all unless the engine's own statement names it.
                assert!(!shown.contains(&respuesta), "the answer {respuesta} is a field at {}", student.at());
                if respuesta.contains('/') && !visible.contains(&respuesta) {
                    assert!(
                        !text.contains(&respuesta),
                        "the answer {respuesta} is in the step at {}",
                        student.at()
                    );
                }
            } else {
                // The options are shown; which one is right is not. (A
                // drawing may label a bar with the same fraction.)
                assert_eq!(step["card"]["options"], json!(opciones));
                let mut rest = step.clone();
                rest["card"]["options"] = Value::Null;
                rest["card"]["visual"] = Value::Null;
                let mut outside = Vec::new();
                strings(&rest, &mut outside);
                assert!(!outside.contains(&respuesta), "the right option is marked at {}", student.at());
            }
            if let Some(criteria) = criterio {
                assert!(!text.contains(&criteria));
            }
            for group in claves.iter().filter(|group| group.len() > 1) {
                assert!(!text.contains(&serde_json::to_string(group).unwrap()));
            }
        }
        Esperando::Explicacion { criterio, claves, .. } => {
            assert!(!text.contains(&criterio));
            for group in claves.iter().filter(|group| group.len() > 1) {
                assert!(!text.contains(&serde_json::to_string(group).unwrap()));
            }
        }
        _ => {}
    }
    // The engine's log of rules, its report and its measures are not for the screen either.
    for hidden in ["TAM-", "PIS-", "Te saluda Aule", "primer_intento"] {
        assert!(!text.contains(hidden), "{hidden} at {}", student.at());
    }
}

#[test]
fn the_students_screen_never_gets_the_answer_or_how_it_is_checked() {
    let mut student = Student::new(Goal::Homework);
    assert_no_answer(&student);
    let mut stages = std::collections::BTreeSet::new();
    for turn in 0..800 {
        if student.engine.closed() {
            break;
        }
        // Wrong now and then, so the screening leaves levels to discover, and
        // hints, worked examples and repeats are seen too.
        student.answers(turn % 3 != 1);
        assert_no_answer(&student);
        stages.insert(student.at().split(':').next().unwrap().to_string());
    }
    assert!(student.engine.closed());
    for stage in ["tamizaje", "etapa1", "etapa2", "terminada"] {
        assert!(stages.contains(stage), "{stage} was never seen: {stages:?}");
    }
    let step = student.engine.step(student.now);
    assert_eq!((step["closed"].clone(), step["card"].clone()), (json!(true), Value::Null));
    assert!(step["route"].as_array().unwrap().iter().all(|part| part["state"] == "done"), "{step}");
}

/// A student in the screening, at its first question (3/8 of a circle).
fn in_screening() -> Student {
    let mut student = Student::new(Goal::Homework);
    student.says("sí");
    assert_eq!(student.at(), "tamizaje:1");
    student
}

/// A student practising level 2 on their own.
fn in_practice() -> Student {
    let mut student = in_screening();
    student.answers(true);
    for _ in 0..4 {
        student.answers(false);
    }
    student.until("etapa2:2");
    student
}

#[test]
fn a_rebuilt_session_uses_the_chosen_methods_spoken_and_graphical_hints() {
    use aule_core::banco::{Grafico, PistaGrafica, PistasMetodo};

    let mut student = in_practice();
    let exercise_id = student.engine.motor.ejercicio_actual().unwrap().id;
    let mut bank = (*bank().unwrap()).clone();
    let exercise =
        bank.niveles.iter_mut().flat_map(|n| &mut n.ejercicios).find(|e| e.id == exercise_id).unwrap();
    let original = exercise.pistas[0].clone();
    let time_for_hint = u64::from(exercise.tiempo_s) * 1_000 + 1;
    exercise.pistas_por_metodo.insert(
        "fichas".into(),
        PistasMetodo {
            pistas: [
                "¿Qué representa la marca del ejemplo?".into(),
                "¿Dónde pondrías la segunda marca?".into(),
            ],
            pista_grafica: PistaGrafica {
                texto: "Compara las marcas de prueba.".into(),
                grafico: Grafico::Recta { desde: 0, hasta: 4, divisiones: 1, marca: None, pregunta: false },
            },
        },
    );
    let methods = crate::learning::methods::Methods::from_package(
        std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/content")),
        Some("methods/metodos.json"),
        Some("math"),
    )
    .unwrap();
    assert!(check_method_hints(&bank, &Default::default()).unwrap_err().contains("unknown method"));
    check_method_hints(&bank, &methods).unwrap();
    let bank = Arc::new(bank);
    for method in [vec![], vec!["otra-escuela".into()]] {
        let mut setup = setup(Goal::Homework);
        setup.start.hint_methods = method;
        let mut engine = Engine::replay(setup, bank.clone(), &student.records);
        let turn = engine.said(student.now + 1, "dame una pista", None, false);
        assert!(said_by_tutor(&turn).contains(&original), "{turn:?}");
    }

    let choice = BTreeMap::from([("math".into(), "fichas".into())]);
    let method_ids = methods.hint_method_ids(Some(&choice));
    assert_eq!(method_ids, ["fichas", "minedu"]);
    assert_eq!(methods.hint_method_ids(None), ["minedu"]);
    let mut inherited = (*bank).clone();
    let e =
        inherited.niveles.iter_mut().flat_map(|n| &mut n.ejercicios).find(|e| e.id == exercise_id).unwrap();
    let national = e.pistas_por_metodo.remove("fichas").unwrap();
    e.pistas_por_metodo.insert("minedu".into(), national);
    let mut inherited_setup = setup(Goal::Homework);
    inherited_setup.start.hint_methods = method_ids.clone();
    let mut engine = Engine::replay(inherited_setup, Arc::new(inherited), &student.records);
    let hint = engine.said(student.now + 1, "dame una pista", None, false);
    assert!(said_by_tutor(&hint).contains("¿Qué representa la marca del ejemplo?"));

    let mut setup = setup(Goal::Homework);
    setup.start =
        serde_json::from_value(super::start_from(setup.start.kept, 90, None, 16 * 60, method_ids).unwrap())
            .unwrap();
    student.engine = Engine::replay(setup.clone(), bank.clone(), &student.records);
    let hint = student.engine.said(student.now + 1, "dame una pista", None, false);
    assert!(said_by_tutor(&hint).contains("¿Qué representa la marca del ejemplo?"));
    student.keep(hint);
    student.engine = Engine::replay(setup, bank, &student.records);
    let hint = student.engine.said(student.now + 2, "dame una pista", None, false);
    assert!(said_by_tutor(&hint).contains("¿Dónde pondrías la segunda marca?"));
    let drawing = student.engine.pass(student.now + time_for_hint);
    assert!(said_by_tutor(&drawing).contains("Compara las marcas de prueba."), "{drawing:?}");
    assert!(
        drawing.lines.iter().filter_map(|line| line.show.as_ref()).any(|v| v["kind"] == "number_line"),
        "{drawing:?}"
    );
}

#[test]
fn the_course_a_homework_photo_is_read_against_is_the_banks_own() {
    // The agent takes a course only as: a topic of at most 60 characters, and
    // at most nine levels numbered from 1 with no gap, each with at most 160
    // characters on one line (`apps/agent`, `homework.course_from`).
    let bank = bank().unwrap();
    let course = homework_course(Some(bank.as_ref())).unwrap();
    assert_eq!(course["topic"], bank.tema.as_str());
    assert!((1..=60).contains(&bank.tema.chars().count()));
    let levels = course["levels"].as_array().unwrap();
    assert_eq!(levels.len(), bank.niveles.len());
    assert!((1..=9).contains(&levels.len()));
    for (number, (level, kept)) in levels.iter().zip(&bank.niveles).enumerate() {
        assert_eq!(level["level"], number as u64 + 1, "{level}");
        let about = level["about"].as_str().unwrap();
        assert_eq!(about, kept.titulo);
        assert!((1..=160).contains(&about.chars().count()) && !about.contains('\n'), "{about}");
    }
}

#[test]
fn a_tired_student_at_night_rests_and_the_session_closes() {
    // At 22:50 where the family lives, "estoy cansado" ends the session kindly
    // instead of proposing an active break (PAU-07).
    let mut night = setup(Goal::Homework);
    night.start.minute = Some(22 * 60 + 50);
    let mut student = Student::from(night);
    let turn = student.says("estoy cansado");
    let said = said_by_tutor(&turn);
    assert!(said.contains("Ya es tarde") && !said.contains("Pausa activa"), "{turn:?}");
    assert!(turn.closed && student.engine.closed(), "{turn:?}");
}

#[test]
fn a_spoken_answer_is_split_into_the_number_and_how_it_was_worked_out() {
    // The number first, then why: the engine's own reader would take the "3"
    // after the last "es", so the part before "porque" is what is graded.
    let mut student = in_screening();
    let turn = student.says("tres octavos porque el ocho es el total de partes y tres las pintadas");
    assert_eq!(student.at(), "tamizaje:2", "{turn:?}");
    assert!(matches!(
        &student.records.last().unwrap().input,
        Input::Graded {
            read: Some(read), correct: true, wrong_form: false, explained: Some(true),
            unreadable: false, outcome: Some(_),
        } if read == "3/8"
    ));
    // The screening says thanks and moves on: never whether it was right.
    let said = said_by_tutor(&turn);
    assert!(said.contains("Gracias") && !said.contains("bien") && !said.contains("correct"), "{said}");

    // Only the number: it is held, and the student is asked once how they got it.
    let mut student = in_screening();
    let turn = student.says("tres octavos");
    assert_eq!(student.at(), "tamizaje:1");
    assert_eq!(said_by_tutor(&turn), ASK_HOW);
    assert_eq!(student.records.last().unwrap().input, Input::Hold { said: "tres octavos".into() });
    let turn = student.says("el ocho es el total de partes y el tres las que están pintadas");
    assert_eq!(student.at(), "tamizaje:2", "{turn:?}");
    assert!(matches!(
        &student.records.last().unwrap().input,
        Input::Graded { read: Some(read), correct: true, explained: Some(true), .. } if read == "3/8"
    ));

    // Asked once, not twice: a second answer without a reason is graded as it is.
    let mut student = in_screening();
    student.says("tres octavos");
    student.says("no sé explicarlo");
    assert_eq!(student.at(), "tamizaje:2");
    assert!(matches!(
        student.records.last().unwrap().input,
        Input::Graded { correct: true, explained: Some(false), .. }
    ));

    // The answer comes at the end of the sentence.
    let mut student = in_screening();
    student.says("conté ocho partes en total y tres pintadas, así que son tres octavos");
    assert!(matches!(
        &student.records.last().unwrap().input,
        Input::Graded { read: Some(read), correct: true, explained: Some(true), .. } if read == "3/8"
    ));

    // A held answer belongs to its exercise: it is not used for the next one.
    let mut student = in_screening();
    student.says("tres octavos");
    student.says("quiero salir del tamizaje");
    assert!(!student.at().starts_with("tamizaje"));
    assert!(
        student
            .engine
            .held
            .as_ref()
            .is_none_or(|held| Some(&held.card) != student.engine.card().as_ref().map(card_key).as_ref())
    );
}

#[test]
fn talk_three_times_running_at_a_question_gets_the_question_again() {
    // In the screening, where the engine's clock brings no hint between turns.
    let mut student = in_screening();
    let at = student.at();
    let asked = match student.engine.motor.esperando() {
        aule_core::motor::Esperando::Respuesta { enunciado, .. } => enunciado,
        other => panic!("the screening waits for an answer: {other:?}"),
    };
    // Twice the model answers, and nothing moves.
    for said in ["mi perro se llama Rocky", "hoy comí pizza"] {
        let turn = student.says(said);
        assert!(turn.lines.is_empty() && turn.converse.is_some(), "{turn:?}");
        assert_eq!(turn.board_help, Some("identify"));
    }
    // The third time running, the engine says its question again and that is
    // the whole turn: the model is not asked. By voice a misheard number is
    // talk too, and the exercise would wait behind it for ever.
    let turn = student.says("me gusta el fútbol");
    assert_eq!(turn.converse, None, "{turn:?}");
    assert_eq!(said_by_tutor(&turn), asked);
    assert_eq!(student.at(), at);
    // Then talk is talk again.
    let turn = student.says("mi perro se llama Rocky");
    assert!(turn.lines.is_empty() && turn.converse.is_some(), "{turn:?}");
}

#[test]
fn an_answer_that_cannot_be_taken_is_asked_for_again_by_the_tutor_itself() {
    // A number too long to be an answer still sounds like one: the tutor asks
    // for it again in its own words, and the model is not asked.
    let mut student = in_screening();
    let at = student.at();
    let turn = student.says("1234567890");
    assert_eq!(turn.converse, None, "{turn:?}");
    assert_eq!(said_by_tutor(&turn), SAY_AGAIN);
    assert_eq!(student.at(), at);
    assert!(matches!(
        &student.records.last().unwrap().input,
        Input::Chat { intent: Intencion::RespuestaAlEjercicio, .. }
    ));
    // Talk is still talk, and goes to the model.
    let turn = student.says("mi perro se llama Rocky");
    assert!(turn.lines.is_empty() && turn.converse.is_some(), "{turn:?}");
    // The third time running that nothing could be taken, the engine says
    // its question again in place of the tutor's line.
    let turn = student.says("1234567890");
    assert_eq!(turn.converse, None, "{turn:?}");
    assert_ne!(said_by_tutor(&turn), SAY_AGAIN);
    assert_eq!(student.at(), at);
}

#[test]
fn a_number_the_hearing_writes_for_the_right_one_is_told_from_a_wrong_answer() {
    // «Dos» is written «Doce» often, and «Tres» «Trece».
    assert!(heard_for("2", "Doce"));
    assert!(heard_for("2", "es doce"));
    assert!(heard_for("12", "Dos."));
    assert!(heard_for("3", "trece"));
    // The right answer, or any other wrong one, is graded as it was heard.
    assert!(!heard_for("2", "dos"));
    assert!(!heard_for("2", "cinco"));
    assert!(!heard_for("12", "trece"));
    // Only whole numbers: a fraction is not mistaken for one.
    assert!(!heard_for("2/5", "doce"));
    assert!(!heard_for("2", "doce quintos"));
    assert!(!heard_for("Verdadero", "doce"));
}

/// A student at a step answered by the number 2 alone, with nothing to choose
/// from and nothing to explain: the first level's guided example asks how
/// many parts are painted.
fn at_an_answer_of_two() -> Student {
    let mut student = in_screening();
    // A screening answered wrong starts at the first level.
    for _ in 0..10 {
        if !student.at().starts_with("tamizaje") {
            break;
        }
        student.answers(false);
    }
    for _ in 0..80 {
        let found = matches!(
            student.engine.motor.esperando(),
            Esperando::Respuesta { respuesta, opciones, pide_explicacion, .. }
                if respuesta == "2" && opciones.is_empty() && !pide_explicacion
        );
        if found {
            return student;
        }
        student.answers(true);
    }
    panic!("no step answered by 2 was reached: at {}", student.at());
}

/// What is said a moment after the tutor's line, before the engine's clock
/// has anything to add to the turn. `typed` is the answer box of the page.
fn says_at_once(student: &mut Student, said: &str, typed: bool) -> Turn {
    student.now += 3_000;
    let turn = student.engine.said(student.now, said, None, typed);
    student.keep(turn)
}

/// Whether each answer graded so far was right, in order.
fn marks(student: &Student) -> Vec<bool> {
    student
        .records
        .iter()
        .filter_map(|record| match &record.input {
            Input::Graded { correct, .. } => Some(*correct),
            _ => None,
        })
        .collect()
}

#[test]
fn a_misheard_currency_unit_does_not_count_as_a_wrong_numeric_answer() {
    let mut student = at_an_answer_of_two();
    let at = student.at();
    let wrong = |s: &Student| s.engine.working.as_ref().map_or(0, |work| work.wrong);
    let before = wrong(&student);
    let turn = says_at_once(&mut student, "Dos bolitas con 60 céntimos.", false);
    assert!(said_by_tutor(&turn).contains("repit"), "{turn:?}");
    assert!(turn.converse.is_none(), "{turn:?}");
    assert_eq!(student.at(), at);
    assert_eq!(wrong(&student), before);
    assert!(matches!(
        student.records.last().unwrap().input,
        Input::Graded { unreadable: true, outcome: Some(GradeResult::Open), .. }
    ));
}

#[test]
fn a_spoken_number_that_sounds_like_the_right_one_is_asked_for_once_more() {
    // «Dos» written «Doce»: the tutor asks for it again, and nothing is graded.
    let mut student = at_an_answer_of_two();
    let (at, marked) = (student.at(), marks(&student));
    let turn = says_at_once(&mut student, "Doce", false);
    assert_eq!(turn.converse, None, "{turn:?}");
    assert_eq!(said_by_tutor(&turn), SAY_AGAIN);
    assert_eq!((student.at(), marks(&student)), (at, marked.clone()));
    assert!(matches!(&student.records.last().unwrap().input, Input::Chat { .. }));
    // Said the same way again, it is the student's answer: graded as it was
    // heard, and not asked for a third time.
    for _ in 0..2 {
        let turn = says_at_once(&mut student, "Doce", false);
        assert_eq!(turn.converse, None, "{turn:?}");
        assert_ne!(said_by_tutor(&turn), SAY_AGAIN);
        let still = matches!(
            student.engine.motor.esperando(),
            Esperando::Respuesta { respuesta, .. } if respuesta == "2"
        );
        if !still {
            break;
        }
    }
    let after = marks(&student);
    assert!(after.len() > marked.len() && after[marked.len()..].iter().all(|right| !right), "{after:?}");

    // Heard right the second time, it is right.
    let mut student = at_an_answer_of_two();
    let marked = marks(&student);
    let turn = says_at_once(&mut student, "es doce", false);
    assert_eq!(said_by_tutor(&turn), SAY_AGAIN);
    says_at_once(&mut student, "Dos.", false);
    assert_eq!(marks(&student)[marked.len()..].to_vec(), vec![true]);

    // A wrong number that sounds like no other is marked at once, and so is
    // «doce» written in the answer box of the page.
    for (said, typed) in [("cinco", false), ("doce", true)] {
        let mut student = at_an_answer_of_two();
        let marked = marks(&student);
        let turn = says_at_once(&mut student, said, typed);
        assert_ne!(said_by_tutor(&turn), SAY_AGAIN, "{said}");
        assert_eq!(marks(&student)[marked.len()..].to_vec(), vec![false], "{said}");
    }
}

#[test]
fn a_report_that_the_question_cannot_be_heard_or_seen_spends_no_hint_or_attempt() {
    for mut student in [in_screening(), in_practice()] {
        let at = student.at();
        let before = marks(&student);
        let question = student.engine.card().unwrap().enunciado;
        for (said, typed) in [("No se escucha la pregunta.", false), ("Profe, no se ve bien.", true)] {
            let stored = student.records.len();
            let turn = says_at_once(&mut student, said, typed);
            assert_eq!(student.at(), at, "{said}");
            assert_eq!(marks(&student), before, "{said}");
            let inputs: Vec<_> = student.records[stored..].iter().map(|record| &record.input).collect();
            assert_eq!(inputs, [&Input::Chat { text: String::new(), intent: Intencion::RepetirEnunciado }]);
            assert_eq!(turn.converse, None, "{said}");
            assert_eq!(said_by_tutor(&turn), question, "{said}");
        }
    }
    let mut student = in_screening();
    student.says("tres octavos");
    let before = marks(&student);
    student.says("no se oye la pregunta");
    assert_eq!(student.at(), "tamizaje:1");
    assert_eq!(marks(&student), before);
}

#[test]
fn asking_for_a_hint_is_not_the_answer_one() {
    // By voice «una pista» was read as the number 1 and marked wrong.
    for said in ["No sé. ¿Aula me das una pista?", "No sé cuánto es, me das una pista."] {
        let mut student = at_an_answer_of_two();
        let (at, marked, stored) = (student.at(), marks(&student), student.records.len());
        let turn = says_at_once(&mut student, said, false);
        assert_eq!(turn.converse, None, "{said}: {turn:?}");
        assert_eq!((student.at(), marks(&student)), (at, marked), "{said}");
        assert!(student.records[stored..].iter().any(|record| record.input == Input::Help), "{said}");
    }
    // Nor does an article make an answer of talk: it goes to the model.
    let mut student = in_screening();
    let marked = marks(&student);
    let turn = student.says("tengo una duda");
    assert!(turn.lines.is_empty() && turn.converse.is_some(), "{turn:?}");
    assert_eq!(marks(&student), marked);
}

#[test]
fn what_is_not_an_answer_goes_where_the_engine_expects_it() {
    // In the screening there are no hints: asking for one gets the engine's fixed line.
    let mut student = in_screening();
    let turn = student.says("¿me ayudas?");
    assert!(said_by_tutor(&turn).contains("En estas primeras preguntas no te puedo dar pistas"), "{turn:?}");
    assert_eq!((student.at().as_str(), &turn.converse), ("tamizaje:1", &None));

    // A question about a word is conversation: the model answers, under rules
    // that forbid helping with the exercise or saying whether it is right.
    let turn = student.says("¿qué significa numerador?");
    assert!(turn.lines.is_empty(), "{turn:?}");
    let rules = turn.converse.unwrap();
    assert!(rules.contains("screening") && rules.contains("Never give the current exercise"), "{rules}");
    assert!(rules.contains("do not judge it or say whether it is correct"), "{rules}");
    assert!(rules.contains("Set no task of your own"), "{rules}");
    assert!(rules.contains("The session is not over until the session engine ends it."), "{rules}");
    assert!(rules.contains("no help with solving is allowed"), "{rules}");
    assert!(!rules.contains("Mateo") && !rules.contains("3/8"), "{rules}");
    assert_eq!(student.at(), "tamizaje:1");
    assert_eq!(
        student.records.last().unwrap().input,
        Input::Chat { text: "¿qué significa numerador?".into(), intent: Intencion::AclararPalabra }
    );

    // "No entiendo" is a question too; "no sé" is giving the question up.
    let turn = student.says("no entiendo la pregunta");
    assert!(turn.converse.is_some() && student.at() == "tamizaje:1", "{turn:?}");
    let turn = student.says("ni idea");
    assert_eq!((student.at().as_str(), &turn.converse), ("tamizaje:2", &None));

    // Hearing the statement again needs no model: the platform reads it.
    let turn = student.says("¿me repites la pregunta?");
    assert_eq!(turn.converse, None);
    assert_eq!(turn.lines.len(), 1);
    assert_eq!(turn.lines[0].say, student.engine.card().unwrap().enunciado);

    // Chatter is conversation, and moves nothing.
    let turn = student.says("mi perro se llama Rocky");
    assert!(turn.lines.is_empty() && turn.converse.is_some(), "{turn:?}");
    assert_eq!(student.at(), "tamizaje:2");

    // The student may leave the screening, as the engine told them.
    let turn = student.says("me siento abrumado, quiero salir");
    assert!(said_by_tutor(&turn).contains("Dejamos el calentamiento aquí"), "{turn:?}");
    assert!(!student.at().starts_with("tamizaje"));

    // In practice there are hints: "no sé" and "ayúdame" both get the next one.
    let mut student = in_practice();
    let turn = student.says("no sé");
    assert!(said_by_tutor(&turn).contains("Te ayudo con una pregunta"), "{turn:?}");
    assert_eq!(turn.converse, None);
    let turn = student.says("dame una pista");
    assert_eq!((student.at().as_str(), &turn.converse), ("etapa2:2:1", &None));
    assert!(!turn.lines.is_empty());

    // Tired: the engine's break, with its activities on the screen.
    let turn = student.says("estoy cansado");
    assert_eq!(student.at(), "pausa");
    assert_eq!(turn.lines.last().unwrap().show.as_ref().unwrap()["kind"], "table");
    // In the break, naming an activity chooses it; anything else is talk. Being
    // sleepy never picks the star jumps: a calm activity is proposed instead.
    let turn = student.says("tengo sueño");
    let said = said_by_tutor(&turn);
    assert!(said.contains("Respiración del globo") && !said.contains("Saltos de estrella"), "{turn:?}");
    let turn = student.says("¿cuánto falta?");
    assert!(turn.lines.is_empty(), "{turn:?}");
    assert!(turn.converse.unwrap().contains("active break"));

    // "Ya volví" before doing any activity is answered, then one is proposed,
    // a calm one since the break began with "estoy cansado"; said after the
    // activity, it ends the break.
    let mut student = in_practice();
    student.says("estoy cansado");
    let turn = student.says("ya volví");
    let said = said_by_tutor(&turn);
    assert!(said.contains("Antes de seguir") && said.contains("Respiración del globo"), "{turn:?}");
    assert_eq!(student.at(), "pausa");
    student.says("ya volví");
    assert_ne!(student.at(), "pausa");

    // In the theory, "sigue" moves on and a question does not.
    let mut student = in_screening();
    student.answers(true);
    for _ in 0..4 {
        student.answers(false);
    }
    assert_eq!(student.at(), "etapa1:2:teoria");
    let card = student.engine.card().unwrap().enunciado;
    let turn = student.says("¿y por qué se llaman equivalentes los dos?");
    assert!(turn.converse.is_some(), "{turn:?}");
    assert_eq!(student.engine.card().unwrap().enunciado, card);
    student.says("entendido, sigue");
    assert_ne!(student.engine.card().unwrap().enunciado, card);
}

#[test]
fn an_explanation_asks_whether_to_go_on_and_talk_on_it_has_a_limit() {
    let mut student = in_screening();
    student.answers(true);
    for _ in 0..4 {
        student.answers(false);
    }
    assert_eq!(student.at(), "etapa1:2:teoria");
    // The engine's own question ends the explanation: by voice there is no
    // "go on" button, and without it a child does not know it is their turn.
    let offered = vec!["Entendido, sigue".to_string(), "No entendí".to_string()];
    let brought = student.turns.last().unwrap().clone();
    assert_eq!(brought.lines.last().unwrap().say, SEGUIMOS, "{brought:?}");
    assert_eq!(tappable(&brought), Some(offered.clone()));
    assert_eq!(student.engine.step(student.now)["choices"]["options"], json!(offered));

    // Twice the model answers and the explanation stays. The third time in a
    // row the engine goes on by itself, and the model is not asked.
    let card = student.engine.card().unwrap().enunciado;
    for said in ["Tres partes de cuatro, ¿no?", "Cuatro"] {
        let turn = student.says(said);
        assert!(turn.lines.is_empty() && turn.converse.is_some(), "{turn:?}");
        assert_eq!(student.engine.card().unwrap().enunciado, card);
    }
    let moved = student.says("mi perro se llama Rocky");
    assert_eq!(moved.converse, None, "{moved:?}");
    assert_eq!(moved.lines[0].say, "Sigamos, y lo vas a ver en lo que viene.", "{moved:?}");
    assert_eq!(moved.lines.last().unwrap().say, SEGUIMOS);
    assert_eq!(tappable(&moved), Some(offered));
    assert_ne!(student.engine.card().unwrap().enunciado, card);

    // Said aloud: «no» has it explained again, «sigamos» goes on.
    let card = student.engine.card().unwrap().enunciado;
    let again = student.says("no");
    assert!(said_by_tutor(&again).starts_with("Vamos de nuevo, despacito:"), "{again:?}");
    assert_eq!(again.lines.last().unwrap().say, SEGUIMOS);
    assert_eq!((again.converse.clone(), student.engine.card().unwrap().enunciado), (None, card.clone()));
    let on = student.says("sigamos");
    assert_eq!(on.converse, None, "{on:?}");
    assert_ne!(student.engine.card().unwrap().enunciado, card);

    // By voice a child rarely says one word: what starts by agreeing goes on
    // too, and the model is not asked; with a question in it, it is talk.
    let card = student.engine.card().unwrap().enunciado;
    let asked = student.says("Sí, ¿pero por qué no cambia el de abajo?");
    assert!(asked.lines.is_empty() && asked.converse.is_some(), "{asked:?}");
    assert_eq!(student.engine.card().unwrap().enunciado, card);
    let on = student.says("Ya, entendí. Los pedazos siguen siendo iguales.");
    assert_eq!(on.converse, None, "{on:?}");
    assert_ne!(student.engine.card().unwrap().enunciado, card);
}

#[test]
fn a_typed_answer_is_an_answer_and_nothing_else() {
    let mut student = in_practice();
    let at = student.at();
    // Not a number: the engine asks for it again, with no model and no hint.
    student.now += 1000;
    let turn = student.engine.said(student.now, "hola", None, true);
    assert!(said_by_tutor(&turn).contains("No te entendí la respuesta"), "{turn:?}");
    assert_eq!((student.at(), turn.converse), (at.clone(), None));
    // "Estoy cansado" in the answer box is not a request for a break.
    let turn = student.engine.said(student.now, "estoy cansado", None, true);
    assert_eq!((student.at(), turn.converse), (at, None));

    // The screening wants the explanation in its own box.
    let mut student = in_screening();
    let turn = student.engine.said(1000, "3/8", None, true);
    assert_eq!(said_by_tutor(&turn), ASK_HOW);
    let turn = student.engine.said(2000, "3/8", Some("el 8 es el total y el 3 las pintadas"), true);
    assert_eq!(student.at(), "tamizaje:2", "{turn:?}");

    // An explanation that was written is not asked for again, even a thin one.
    let mut student = in_screening();
    let turn = student.engine.said(1000, "3/8", Some("lo vi en el dibujo"), true);
    assert_ne!(said_by_tutor(&turn), ASK_HOW);
    assert_eq!(student.at(), "tamizaje:2", "{turn:?}");
}

#[test]
fn strange_input_does_not_break_the_engine() {
    let mut student = in_screening();
    // A number too long for exact fractions is not an answer: it is talk.
    for said in [
        "99999999999999999999/3",
        "9223372036854775807 9223372036854775807/9223372036854775807",
        "1/0",
        "////",
        "🙂🙂🙂",
        "tres octavos tres octavos tres octavos porque porque porque",
        "es es es son son da da igual",
    ] {
        let turn = student.says(said);
        assert!(!turn.closed, "{said}");
    }
    let mut student = in_practice();
    for said in ["99999999999999999999", "0/0 porque sí", "-3/-8", "1 1 1/2"] {
        student.says(said);
    }
    assert!(student.at().starts_with("etapa"));
    assert!(has_long_number("es 1234567") && !has_long_number("es 123456 y 3/8"));
}

#[test]
fn a_line_that_answers_the_students_own_words_is_marked() {
    // Whatever the student says in their own words reaches the engine as
    // text or chat. Lines that follow are marked, so the agent does not treat
    // them as fixed text; and the engine never repeats the words themselves.
    let marker = "zanahorias moradas";
    let mut student = Student::new(Goal::Explore);
    let mut marked = 0;
    for _ in 0..3 {
        for said in [format!("me gustan las {marker}"), format!("¿qué son las {marker}?")] {
            let turn = student.says(&said);
            for line in &turn.lines {
                assert!(!line.say.contains(marker), "{line:?}");
                marked += usize::from(line.echoes);
            }
            assert!(turn.converse.as_deref().is_none_or(|rules| !rules.contains(marker)));
        }
        student.answers(true);
    }
    assert!(marked > 0);
    // Lines for a graded answer, a hint or a break are the engine's own.
    let mut student = in_practice();
    for turn in [student.answers(false), student.says("no sé"), student.says("estoy cansado")] {
        assert!(turn.lines.iter().all(|line| !line.echoes), "{turn:?}");
    }
    // The report does not quote the student either, except a topic they asked for.
    assert!(!student.engine.report().unwrap_or_default().contains(marker));
}

#[test]
fn only_what_the_bank_covers_is_run_by_the_engine() {
    let objective = |kind: &str, subject: Value, topic: Value| json!({ "kind": kind, "subject": subject, "topic": topic, "due": "2026-11-19" });
    let due = aule_core::fecha::ymd(2026, 11, 19);
    let math = json!("matematica");
    assert_eq!(
        goal(Some(&objective("homework", math.clone(), json!("Fracciones"))), "es"),
        Some((Goal::Homework, due))
    );
    assert_eq!(
        goal(Some(&objective("exam_prep", math.clone(), json!("suma de fracciones equivalentes"))), "es"),
        Some((Goal::ExamPrep, due))
    );
    // No subject: the topic decides.
    assert_eq!(
        goal(Some(&objective("explore", Value::Null, json!("fracción"))), "es"),
        Some((Goal::Explore, due))
    );
    for topic in [
        "Álgebra sin fracciones",
        "infracciones de tránsito",
        "Geometría, no quiero trabajar con fracciones",
        "Todo excepto la fracción",
        "Quiero álgebra, no las fracciones",
    ] {
        assert_eq!(goal(Some(&objective("explore", math.clone(), json!(topic))), "es"), None, "{topic}");
    }
    for topic in ["Fracciones sin calculadora", "No entiendo las fracciones", "Números fraccionarios"] {
        assert_eq!(
            goal(Some(&objective("explore", math.clone(), json!(topic))), "es"),
            Some((Goal::Explore, due)),
            "{topic}"
        );
    }
    // No date is fine: the engine asks the student for it.
    let undated = json!({ "kind": "homework", "subject": "matematica", "topic": "fracciones", "due": null });
    assert_eq!(goal(Some(&undated), "es"), Some((Goal::Homework, None)));

    for (objective, language) in [
        // An exam already sat needs the exam itself, which the platform does not have.
        (Some(objective("exam_review", math.clone(), json!("fracciones"))), "es"),
        (Some(objective("homework", math.clone(), json!("decimales"))), "es"),
        (Some(objective("homework", math.clone(), Value::Null)), "es"),
        (Some(objective("homework", json!("ciencia"), json!("fracciones de la luz"))), "es"),
        // The engine speaks Spanish only.
        (Some(objective("homework", math.clone(), json!("fracciones"))), "en"),
        (None, "es"),
    ] {
        assert_eq!(goal(objective.as_ref(), language), None, "{objective:?} {language}");
    }

    // Each kind starts the engine on its own path.
    for (kind, said) in [
        (Goal::Homework, "tu Tarea de Fracciones"),
        (Goal::ExamPrep, "prepararnos para tu Evaluación de Fracciones"),
        (Goal::Explore, "aprender algo nuevo de Fracciones"),
    ] {
        let opening = engine(kind).open(0, 0);
        assert!(said_by_tutor(&opening).contains(said), "{opening:?}");
    }
}

#[test]
fn the_opening_is_the_same_until_something_happens() {
    let mut engine = engine(Goal::Homework);
    let opening = engine.open(0, 0);
    assert_eq!(engine.unsaved(), [Record { at_ms: 0, input: Input::Start { homework: 0 } }]);
    engine.saved();
    // A tutor that asks again gets the same lines, and the engine is not started twice.
    assert_eq!(engine.open(5000, 0), opening);
    assert!(engine.unsaved().is_empty());

    // Later, a tutor that reconnects is told where the session is.
    engine.said(6000, "sí", None, false);
    engine.saved();
    let again = engine.open(9000, 0);
    assert_eq!(again.lines.len(), 1);
    assert_eq!(again.lines[0].say, engine.card().unwrap().enunciado);
    assert!(engine.unsaved().is_empty());
}

/// A session that starts from what an earlier one left.
fn next_session(goal: Goal, kept: Kept) -> Student {
    let mut setup = setup(goal);
    setup.start.kept = kept;
    Student::from(setup)
}

#[test]
fn a_student_who_was_screened_is_not_screened_again() {
    let mut first = in_screening();
    first.answers(true);
    first.answers(true);
    for _ in 0..3 {
        first.answers(false);
    }
    assert!(first.at().starts_with("etapa1:3"), "{}", first.at());
    first.says("me gustaría aprender de zanahorias moradas");
    let kept = first.engine.kept();
    assert_eq!(kept.levels.get("Fracciones"), Some(&2));
    assert_eq!(kept.sessions, 1);
    assert!(kept.unfinished_screenings.is_empty());

    // What is kept is levels and ids: no name, nothing the student said.
    let stored = serde_json::to_value(&kept).unwrap();
    let text = stored.to_string();
    for word in ["Mateo", "Ana", "fútbol", "zanahorias"] {
        assert!(!text.contains(word), "{word} is kept: {text}");
    }
    let fields: Vec<&str> = stored.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        fields,
        ["levels", "minutes_per_level", "sessions", "unfinished_screenings", "used_exercises"]
    );
    let kept: Kept = serde_json::from_value(stored).unwrap();

    // The next session goes straight to the level after the one reached.
    let mut second = next_session(Goal::Homework, kept.clone());
    let started = second.says("sí");
    assert_eq!(second.at(), "etapa1:3:teoria", "{}", said_by_tutor(&started));
    assert!(!said_by_tutor(&started).contains("Pregunta 1 de 5"));
    assert!(!said_by_tutor(&started).contains("calentamiento"));
    assert_eq!(second.engine.kept().sessions, 2);

    // A session rebuilt from its inputs starts from the same profile.
    second.until("etapa2:3");
    second.answers(true);
    let mut setup = setup(Goal::Homework);
    setup.start.kept = kept;
    let rebuilt = Engine::replay(setup, bank().unwrap(), &second.records);
    assert_eq!(rebuilt.step(second.now), second.engine.step(second.now));
    // ...and not from nothing: without the profile the same inputs give another session.
    let blank = Engine::replay(self::setup(Goal::Homework), bank().unwrap(), &second.records);
    assert_ne!(blank.step(second.now), second.engine.step(second.now));
}

#[test]
fn a_screening_left_half_way_is_taken_up_where_it_stopped() {
    // The engine's rule (TAM-06): out with no wrong answer yet, the screening
    // goes on next time from the last level answered, with another question.
    let mut first = in_screening();
    first.answers(true);
    first.says("quiero salir del tamizaje");
    let kept = first.engine.kept();
    assert_eq!(kept.unfinished_screenings.len(), 1, "{kept:?}");

    let mut second = next_session(Goal::Homework, kept);
    let started = second.says("sí");
    let said = said_by_tutor(&started);
    assert!(said.contains("La vez pasada empezamos el calentamiento"), "{said}");
    assert!(said.contains("Pregunta 1 de 5") && !said.contains("son 5 preguntas, de la más fácil"), "{said}");
    assert_ne!(second.engine.card().unwrap().id, Some("n1-t1".to_string()), "another question of that level");

    // Closed by the agent in the middle of the screening: the same.
    let mut cut = in_screening();
    cut.answers(true);
    cut.answers(true);
    let mut third = next_session(Goal::Homework, cut.engine.kept());
    assert!(said_by_tutor(&third.says("sí")).contains("Pregunta 3 de 5"));
}

#[test]
fn every_graded_exercise_is_evidence_for_the_learner_model() {
    // The screening: one answer each, right or not.
    let mut student = in_screening();
    student.answers(true);
    student.answers(false);
    student.says("no sé");
    student.says("¿qué significa simplificar?");
    student.answers(true);
    student.answers(true);
    let credits: Vec<(&str, f64)> =
        student.engine.outcomes().iter().map(|outcome| (outcome.exercise.as_str(), outcome.credit)).collect();
    assert_eq!(credits, [("n1-t1", 1.0), ("n2-t1", 0.0), ("n3-t1", 0.0), ("n4-t1", 1.0), ("n5-t1", 1.0)]);
    assert_eq!(
        student.engine.outcomes()[0].skill.as_deref(),
        Some("fracciones.concepto-numerador-y-denominador")
    );
    assert_eq!(student.engine.outcomes()[4].skill.as_deref(), Some("fracciones.fraccion-de-una-cantidad"));

    // Practice: full credit at the first try, half after a wrong answer or a hint.
    student.until("etapa2:2");
    let before = student.engine.outcomes().len();
    student.answers(true);
    student.answers(false);
    student.answers(true);
    student.says("dame una pista");
    student.answers(true);
    // An answer nobody could read is not an attempt.
    student.now += 1000;
    let unread = student.engine.said(student.now, "hola", None, true);
    student.keep(unread);
    student.answers(true);
    let practice: Vec<f64> =
        student.engine.outcomes()[before..].iter().map(|outcome| outcome.credit).collect();
    assert_eq!(practice, [1.0, 0.5, 0.5, 1.0]);
    let hints = |n: usize| student.engine.outcomes()[before + n].checked_item.as_ref().unwrap().hints;
    assert_eq!(hints(0), 0);
    assert!(hints(2) >= 1, "the requested hint was issued");
    assert!(student.engine.outcomes()[before..].iter().all(|outcome| outcome.skill.is_some()));
    assert!(student.engine.outcomes().iter().any(|outcome| outcome.choice));

    // Wrong through every hint and the worked example: the engine goes back
    // to the theory, and the exercise counts as not solved.
    let before = student.engine.outcomes().len();
    for _ in 0..12 {
        if student.at().starts_with("etapa1") {
            break;
        }
        student.answers(false);
    }
    assert!(student.at().starts_with("etapa1"), "{}", student.at());
    let failed: Vec<f64> = student.engine.outcomes()[before..].iter().map(|outcome| outcome.credit).collect();
    assert_eq!(failed, [0.0]);

    // A rebuilt engine has the same evidence, so it can be recorded from the stored inputs.
    let rebuilt = Engine::replay(setup(Goal::Homework), bank().unwrap(), &student.records);
    assert_eq!(rebuilt.outcomes(), student.engine.outcomes());

    let mut revised_bank = (*bank().unwrap()).clone();
    for item in &mut revised_bank.niveles[0].tamizaje {
        item.criterio_explicacion = None;
        item.claves_explicacion.clear();
        item.minimo_claves = 0;
    }
    let after_release = Engine::replay(setup(Goal::Homework), Arc::new(revised_bank), &student.records);
    assert_eq!(
        after_release.outcomes(),
        rebuilt.outcomes(),
        "a later bank release cannot regrade a captured outcome"
    );

    // This old decision left a readable screening answer open. Today's rules
    // close that question after one grade; only the recorded decision counts.
    let mut previous = student.records.clone();
    let first_closed = previous
        .iter()
        .position(|record| {
            matches!(record.input, Input::Graded { outcome: Some(GradeResult::Closed(_)), .. })
        })
        .unwrap();
    previous.truncate(first_closed + 1);
    let Input::Graded { outcome, .. } = &mut previous[first_closed].input else { unreachable!() };
    *outcome = Some(GradeResult::Open);
    assert!(Engine::replay(setup(Goal::Homework), bank().unwrap(), &previous).outcomes().is_empty());

    // Inputs written before provenance was captured still grade, with unknown revisions.
    for record in &mut student.records {
        if let Input::Graded { outcome, .. } = &mut record.input {
            *outcome = None;
        }
    }
    let legacy = Engine::replay(setup(Goal::Homework), bank().unwrap(), &student.records);
    assert_eq!(legacy.outcomes().len(), rebuilt.outcomes().len());
    assert!(legacy.outcomes().iter().all(|outcome| outcome.checked_item.is_none()));
}

#[test]
fn a_turn_is_marked_right_only_where_the_engine_tells_the_student_so() {
    // The stages that tell, by the engine's own names for them, and no other.
    for stage in ["etapa1:2:asistido", "etapa1:2:explicar", "etapa2:2:1", "tarea:3", "correccion:1"] {
        assert!(tells(stage), "{stage}");
    }
    for stage in [
        "tamizaje:1",
        "simulacion:2",
        "etapa1:2:teoria",
        "etapa1:2:no_asistido",
        "pausa",
        "bienvenida",
        "siguiente",
        "terminada",
        "",
    ] {
        assert!(!tells(stage), "{stage}");
    }

    // The screening grades an answer and says nothing of it: no turn of it is
    // marked, right or wrong, to the tutor or in what is queued for it.
    let mut student = in_screening();
    for right in [true, false, true] {
        let turn = student.answers(right);
        assert!(!turn.right, "{turn:?}");
        assert!(turn.reply().get("right").is_none() && turn.script().get("right").is_none(), "{turn:?}");
    }

    // A guided step of the discovery answered right is told, and so it is marked.
    let mut student = in_screening();
    student.answers(true);
    for _ in 0..4 {
        student.answers(false);
    }
    student.until("etapa1:2:asistido");
    let step = student.answers(true);
    assert!(step.right, "{step:?}");

    // Practice: a wrong answer and a request for a hint are not marked; the
    // right answer is, in the reply to the tutor and in a script alike.
    let mut student = in_practice();
    let wrong = student.answers(false);
    assert!(!wrong.right && wrong.reply().get("right").is_none(), "{wrong:?}");
    let hint = student.says("dame una pista");
    assert!(!hint.right, "{hint:?}");
    let right = student.answers(true);
    assert!(right.right, "{right:?}");
    assert_eq!((&right.reply()["right"], &right.script()["right"]), (&json!(true), &json!(true)));
    // The mark is that turn's own: the next one starts without it.
    let next = student.answers(false);
    assert!(!next.right, "{next:?}");

    // Typed in the page's answer box it is the same grade: the script the
    // tutor collects carries the mark.
    let mut student = in_practice();
    let Esperando::Respuesta { respuesta, claves, .. } = student.engine.motor.esperando() else {
        panic!("practice awaits an answer");
    };
    student.now += 1000;
    let typed = student.engine.said(student.now, &respuesta, Some(&explanation(&claves, true)), true);
    assert_eq!(typed.script()["right"], json!(true), "{typed:?}");

    // The grade as it is handed to the engine: the right amount is not right
    // yet while how it was worked out is thin, and it is once that holds too.
    let mut student = in_practice();
    student.engine.apply(student.now, graded(None, true, false, Some(false), false));
    assert!(!student.engine.turn(Vec::new(), Reply::Scripted).right);
    student.engine.apply(student.now, graded(None, true, false, Some(true), false));
    assert!(student.engine.turn(Vec::new(), Reply::Scripted).right);
    assert!(!student.engine.turn(Vec::new(), Reply::Scripted).right, "taken by the turn it was graded in");
    // Nor is the right amount written in another form than the one asked for.
    let mut student = in_practice();
    student.engine.apply(student.now, graded(None, false, true, None, false));
    assert!(!student.engine.turn(Vec::new(), Reply::Scripted).right);

    // The simulated exam, like the screening, takes an answer and says nothing of it.
    let mut student = Student::new(Goal::ExamPrep);
    student.until("simulacion");
    let noted = student.answers(true);
    assert!(said_by_tutor(&noted).contains("Anotado."), "{noted:?}");
    assert!(!noted.right && noted.reply().get("right").is_none(), "{noted:?}");
}

#[test]
fn over_a_whole_session_a_marked_turn_is_an_answer_the_engine_found_right_and_said_so() {
    let mut student = Student::new(Goal::Homework);
    let mut marked = std::collections::BTreeSet::new();
    for turn in 0..800 {
        if student.engine.closed() {
            break;
        }
        let (stage, outcomes) = (student.at(), student.engine.outcomes().len());
        // Wrong now and then, so hints, worked examples and repeats are seen too.
        let answered = student.answers(turn % 3 != 1);
        if answered.right {
            assert!(tells(&stage), "{stage}: {answered:?}");
            assert!(!answered.lines.is_empty(), "the engine says so: {answered:?}");
            marked.insert(stage.split(':').next().unwrap().to_string());
        }
        // Where the engine keeps an outcome for the learner model, marked is solved.
        if ["etapa2:", "tarea:", "correccion:"].iter().any(|kept| stage.starts_with(kept)) {
            let solved = student.engine.outcomes()[outcomes..].iter().any(|outcome| outcome.credit > 0.0);
            assert_eq!(answered.right, solved, "{stage}: {answered:?}");
        }
    }
    assert!(student.engine.closed(), "still at {}", student.at());
    for stage in ["etapa1", "etapa2"] {
        assert!(marked.contains(stage), "no right answer was marked in {stage}: {marked:?}");
    }
    assert!(!marked.contains("tamizaje") && !marked.contains("simulacion"), "{marked:?}");
}

#[test]
fn every_exercise_of_the_bank_practises_a_skill_of_the_curriculum() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../.test-content/catalogs/math-primaria.json");
    let catalog: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let known: Vec<&str> =
        catalog["skills"].as_array().unwrap().iter().map(|skill| skill["id"].as_str().unwrap()).collect();
    for (_, _, skill) in SKILLS {
        assert!(known.contains(&skill), "{skill} is not in the catalog");
    }
    let bank = bank().unwrap();
    let all: Vec<&Ejercicio> = bank
        .niveles
        .iter()
        .flat_map(|level| level.tamizaje.iter().chain(&level.ejercicios).chain(&level.simulacion))
        .chain(bank.tareas.iter().flat_map(|homework| &homework.ejercicios))
        .collect();
    assert!(all.len() > 80);
    let skill = |id: &str| {
        let exercise = all.iter().find(|exercise| exercise.id == id).unwrap_or_else(|| panic!("no {id}"));
        skill_of(exercise).unwrap()
    };
    for exercise in &all {
        assert!(skill_of(exercise).is_some_and(|skill| known.contains(&skill)), "{}", exercise.id);
    }
    for (id, expected) in [
        ("n1-e10", "fracciones.concepto-numerador-y-denominador"),
        ("n2-t2", "fracciones.comparar-distinto-denominador"),
        ("n2-e03", "fracciones.equivalentes-y-simplificar"),
        ("n2-e09", "fracciones.equivalentes-y-simplificar"),
        ("n3-t1", "fracciones.sumar-igual-denominador"),
        ("n3-e03", "fracciones.restar-igual-denominador"),
        ("n3-e04", "fracciones.numeros-mixtos-e-impropias"),
        ("n3-e08", "fracciones.numeros-mixtos-e-impropias"),
        ("n4-e03", "fracciones.sumar-distinto-denominador"),
        ("n4-e08", "fracciones.restar-distinto-denominador"),
        ("n5-e03", "fracciones.fraccion-de-una-cantidad"),
        ("n5-e06", "fracciones.problemas-con-fracciones"),
        ("n5-e09", "fracciones.problemas-con-fracciones"),
        ("tar-2", "fracciones.numeros-mixtos-e-impropias"),
        ("tar-4", "fracciones.restar-distinto-denominador"),
    ] {
        assert_eq!(skill(id), expected, "{id}");
    }
}

#[test]
fn time_acts_without_the_student_speaking() {
    // Before the session started, time does nothing and starts nothing.
    let mut idle = engine(Goal::Homework);
    assert_eq!(
        idle.pass(60_000),
        Turn {
            lines: Vec::new(),
            converse: None,
            board_help: None,
            closed: false,
            awaits: None,
            right: false,
            again: false
        }
    );
    assert!(!idle.started() && idle.unsaved().is_empty());

    let mut student = in_practice();
    let exercise = student.engine.card().unwrap();
    let inputs = student.records.len();
    // A moment later: nothing to say, nothing stored.
    student.now += 5_000;
    let quiet = student.engine.pass(student.now);
    assert_eq!((quiet.lines.len(), quiet.converse.clone()), (0, None));
    assert!(student.engine.unsaved().is_empty());

    // Past the exercise's time: the engine's hint, with nobody having spoken.
    student.now += 10 * 60_000;
    let late = student.engine.pass(student.now);
    let late = student.keep(late);
    assert!(said_by_tutor(&late).contains("te está tomando un ratito"), "{late:?}");
    assert_eq!(late.converse, None);
    assert_eq!(student.records[inputs..], [Record { at_ms: student.now, input: Input::Tick }]);
    // It was not an answer: the same exercise, no attempt, and only one hint by time.
    assert_eq!(student.engine.card().unwrap().enunciado, exercise.enunciado);
    assert!(student.engine.outcomes().iter().all(|outcome| outcome.exercise != exercise.id.clone().unwrap()));
    student.now += 10 * 60_000;
    assert!(student.engine.pass(student.now).lines.is_empty());
    // The hint counts when the exercise is then solved.
    student.answers(true);
    assert_eq!(student.engine.outcomes().last().unwrap().credit, 0.5);

    // A break ends on its own, and the exercise is said again.
    student.says("estoy cansado");
    assert_eq!(student.at(), "pausa");
    student.now += 4 * 60_000;
    assert!(student.engine.pass(student.now).lines.is_empty(), "still in the break");
    student.now += 61_000;
    let back = student.engine.pass(student.now);
    let back = student.keep(back);
    assert!(said_by_tutor(&back).contains("seguimos"), "{back:?}");
    assert_eq!(back.lines.last().unwrap().say, student.engine.card().unwrap().enunciado);
    assert!(student.at().starts_with("etapa2"));
    let rebuilt = Engine::replay(setup(Goal::Homework), bank().unwrap(), &student.records);
    assert_eq!(rebuilt.step(student.now), student.engine.step(student.now));
}

/// A student whose screening question was stopped by a break they asked for,
/// doing one of its activities: the student, the stopped question's card, its
/// answer, the key words of its explanation and whether it asks for one.
fn in_a_break() -> (Student, Tarjeta, String, Vec<Vec<String>>, bool) {
    let mut student = in_screening();
    let card = student.engine.card().unwrap();
    let Esperando::Respuesta { respuesta, claves, pide_explicacion, .. } = student.engine.motor.esperando()
    else {
        panic!("no answer is awaited at {}", student.at());
    };
    student.says("esto es aburrido");
    assert_eq!(student.at(), "pausa");
    let Esperando::Actividad { opciones } = student.engine.motor.esperando() else {
        panic!("no activity is offered at {}", student.at());
    };
    student.says(&opciones[0]);
    assert_eq!(student.at(), "pausa");
    (student, card, respuesta, claves, pide_explicacion)
}

/// That student at the moment the break's time is over, with nothing said since.
fn as_a_break_ends() -> (Student, Tarjeta, String, Vec<Vec<String>>, bool) {
    let mut found = in_a_break();
    found.0.now += 5 * 60_000;
    assert_eq!(found.0.at(), "pausa", "nobody ticks the engine while nobody speaks");
    found
}

#[test]
fn in_a_break_the_model_is_told_nothing_that_returns_to_an_exercise() {
    let (mut student, ..) = in_a_break();
    let turn = student.says("¿cuánto falta?");
    let rules = turn.converse.expect("the model answers talk in a break");
    assert!(rules.contains("active break"), "{rules}");
    assert!(rules.contains("never name, repeat or go back to an exercise or a question"), "{rules}");
    for phrase in
        ["return to the exercise", "return naturally to it", "the current exercise", "This is screening"]
    {
        assert!(!rules.contains(phrase), "{phrase}: {rules}");
    }
    // Nor does the engine's state name the question the break stopped.
    assert!(rules.contains("\"exercise\":null") && rules.contains("Pausa activa"), "{rules}");
    assert!(!rules.contains("Pregunta"), "{rules}");
    assert_eq!(turn.board_help, Some("off"));
}

#[test]
fn the_right_answer_said_as_a_break_ends_is_graded_and_talk_is_not() {
    // Talk ends the break and is no answer, a number in it or not: the
    // question the break stopped is said again, and nothing is graded.
    for talk in ["ya hice diez saltos", "listo", "no sé", "97/98"] {
        let (mut student, card, ..) = as_a_break_ends();
        let turn = student.says(talk);
        assert_eq!(student.at(), "tamizaje:1", "{talk}");
        assert_eq!(marks(&student), Vec::<bool>::new(), "{talk}");
        assert!(said_by_tutor(&turn).contains("seguimos"), "{talk}: {turn:?}");
        assert_eq!(turn.lines.last().unwrap().say, card.enunciado, "{talk}");
        assert_eq!(turn.converse, None, "{talk}");
    }

    // The right answer to that question, with how it was worked out, is
    // graded: the break's end, the engine's words for an answer, the next question.
    let (mut student, card, answer, keys, _) = as_a_break_ends();
    let turn = student.explains(&answer, &explanation(&keys, true));
    assert_eq!(student.at(), "tamizaje:2", "{turn:?}");
    assert_eq!(marks(&student), [true]);
    let said = said_by_tutor(&turn);
    assert!(said.contains("seguimos") && !said.contains(&card.enunciado), "{turn:?}");
    assert_eq!(turn.lines.last().unwrap().say, student.engine.card().unwrap().enunciado);
    assert_eq!(turn.converse, None);
    // As stored, it is the break's end and then an answer: the engine
    // rebuilt from its inputs is the same.
    let rebuilt = Engine::replay(setup(Goal::Homework), bank().unwrap(), &student.records);
    assert_eq!(rebuilt.step(student.now), student.engine.step(student.now));

    // Said alone where the question also asks how it was worked out, it is
    // kept as any answer is: the question first, then the asking, then the grade.
    let (mut student, card, answer, keys, explained) = as_a_break_ends();
    let turn = student.says(&answer);
    if explained {
        assert_eq!(student.at(), "tamizaje:1", "{turn:?}");
        let said: Vec<&str> = turn.lines.iter().map(|line| line.say.as_str()).collect();
        assert_eq!(said[said.len() - 2..], [card.enunciado.as_str(), ASK_HOW], "{turn:?}");
        student.says(&explanation(&keys, true));
    }
    assert_eq!(student.at(), "tamizaje:2");
    assert_eq!(marks(&student), [true]);

    // A break the engine gives between two exercises stops none: the next
    // one has not been heard, so nothing said as that break ends answers it.
    let mut student = in_practice();
    for _ in 0..600 {
        if student.at() == "pausa" || student.engine.closed() {
            break;
        }
        student.answers(true);
    }
    assert_eq!(student.at(), "pausa", "the engine gave no break of its own");
    assert!(!student.engine.motor.pausa_interrumpio_ejercicio());
    student.says("ya");
    assert_eq!(student.at(), "pausa");
    student.now += 5 * 60_000;
    let graded = marks(&student).len();
    let turn = student.says("3/8");
    assert_ne!(student.at(), "pausa", "{turn:?}");
    assert_eq!(marks(&student).len(), graded, "{turn:?}");
}

/// A whole session of `minutes`, answered right at a steady pace: when it
/// closed, in minutes, how many breaks the engine gave, and whether the
/// homework was done.
fn length_and_breaks(minutes: u32) -> (u64, usize, bool) {
    let mut setup = setup(Goal::Homework);
    setup.start.minutes = minutes;
    let mut student = Student::from(setup);
    student.says("sí");
    student.answers(true);
    for _ in 0..4 {
        student.answers(false);
    }
    for _ in 0..600 {
        if student.engine.closed() {
            break;
        }
        student.answers(true);
    }
    assert!(student.engine.closed(), "{minutes}: still at {}", student.at());
    let breaks = student
        .turns
        .iter()
        .flat_map(|turn| &turn.lines)
        .filter(|line| line.say.starts_with("¡Pausa activa!"))
        .count();
    let done = student.engine.report().is_some_and(|report| report.contains("hemos hecho la tarea"));
    (student.now / 60_000, breaks, done)
}

#[test]
fn primary_engine_uses_the_saved_target_and_extension_even_for_short_lessons() {
    for (planned, limit) in [(1, 1), (12, 16), (75, 90)] {
        let config = settings(limit, Some(planned));
        assert_eq!((config.sesion_recomendada_min, config.sesion_maxima_min), (planned, limit));
        assert!(config.sesion_minima_min <= planned);
    }
}

#[test]
fn the_engines_session_is_as_long_as_the_platforms() {
    // Inside what the engine's rules allow: 30 minutes to an hour and a half.
    for (platform, engine) in [(1, 30), (20, 30), (30, 30), (45, 45), (60, 60), (90, 90), (120, 90)] {
        let settings = settings(platform, None);
        assert_eq!(settings.sesion_maxima_min, engine, "{platform}");
        assert!(settings.sesion_recomendada_min <= settings.sesion_maxima_min);
    }
    // A short session has no break and closes by itself before its time is
    // up (the engine does not start what it cannot finish); a 45-minute one
    // has the break at 30; a long one goes past that, with the break at 30,
    // until the homework is done. Getting three in a row right at the first
    // try ends a level's practice early, so this student is done before 60.
    let (length, breaks, _) = length_and_breaks(30);
    assert!(length <= 31 && breaks == 0, "{length} minutes, {breaks} breaks");
    let (length, breaks, _) = length_and_breaks(45);
    assert!((31..=46).contains(&length) && breaks == 1, "{length} minutes, {breaks} breaks");
    let (length, breaks, done) = length_and_breaks(90);
    assert!((47..=60).contains(&length) && breaks == 1 && done, "{length} minutes, {breaks} breaks, {done}");
}

/// The engine's lines while it waits for a photo of the homework.
const ASK_FOR_THE_PHOTO: &str = "Ahora quiero ver tu tarea, para saber qué practicar. Muéstramela a la cámara, y si no la tienes, dime «no tengo».";
const REMIND_OF_THE_CAMERA: &str =
    "Te escucho. Cuando la tengas, muéstrame tu tarea a la cámara; si no la tienes, dime «no tengo».";

/// A homework session whose tutor can read a photo of the homework, at the
/// end of a screening that leaves the student at level 1.
fn waiting_for_the_photo() -> Student {
    let mut student = Student::opened(setup(Goal::Homework), HOMEWORK_LEVEL);
    student.says("sí");
    student.answers(true);
    for _ in 0..4 {
        student.answers(false);
    }
    assert_eq!(student.at(), "pedir_tarea");
    student
}

#[test]
fn a_photo_of_the_homework_sets_its_level_when_the_tutor_can_read_one() {
    let mut student = waiting_for_the_photo();
    assert_eq!(student.records[0].input, Input::Start { homework: 1 });
    // The screening closes without the plan, and the photo is asked for.
    let closing = student.turns.last().unwrap().clone();
    let said = said_by_tutor(&closing);
    let expected = format!("¡Terminamos el calentamiento! Gracias por pensar conmigo. | {ASK_FOR_THE_PHOTO}");
    assert!(said.ends_with(&expected), "{said}");
    assert!(!said.contains("He analizado"), "{said}");
    assert_eq!((closing.awaits, closing.converse.clone()), (Some("homework_photo"), None));
    assert_eq!(closing.reply()["awaits"], "homework_photo");
    assert_eq!(closing.script()["awaits"], "homework_photo");
    let step = student.engine.step(student.now);
    assert_eq!((&step["awaits"], &step["card"]), (&json!("homework_photo"), &Value::Null));
    assert_no_answer(&student);

    // What is said meanwhile is the engine's to answer: a reminder, no model.
    let talk = student.says("espera, la estoy buscando");
    assert_eq!(said_by_tutor(&talk), REMIND_OF_THE_CAMERA);
    assert_eq!((talk.awaits, talk.converse.clone()), (Some("homework_photo"), None));
    assert!(talk.lines.iter().all(|line| line.echoes));

    // A tutor that reconnects is told what is awaited; that stores nothing.
    let again = student.engine.open(student.now + 1000, 0);
    assert_eq!(said_by_tutor(&again), ASK_FOR_THE_PHOTO);
    assert_eq!(again.awaits, Some("homework_photo"));
    assert!(student.engine.unsaved().is_empty());

    // A photo that cannot be read is asked for again.
    student.now += 5_000;
    let blurry = student.engine.homework(student.now, Reading::Unreadable, None, None).unwrap();
    let blurry = student.keep(blurry);
    assert_eq!(
        said_by_tutor(&blurry),
        "Uy, no la pude ver bien. Acércala un poquito a la cámara, con buena luz, y muéstramela otra vez."
    );
    assert_eq!(blurry.awaits, Some("homework_photo"));
    // An exercise shown belongs to a stage no session has yet.
    assert!(matches!(
        student.engine.homework(student.now, Reading::Shown, None, None),
        Err(ApiError::Conflict(_))
    ));

    // Read at level 3: the homework's level is the target, and only now the plan.
    student.now += 5_000;
    let read = student.engine.homework(student.now, Reading::Read, Some(3), Some(82)).unwrap();
    let read = student.keep(read);
    let said = said_by_tutor(&read);
    let expected = "¡Gracias! Ya vi tu tarea: es de las sumas y restas con el mismo denominador. | He analizado \
                    cómo te fue en los ejercicios, y antes de que hagamos la tarea, te voy a ayudar a reforzar \
                    las fracciones equivalentes y las sumas y restas con el mismo denominador. Esto es importante \
                    para que aprendas a hacer la tarea por tu cuenta. | Etapa 1: Descubrimiento. Empecemos por \
                    las fracciones equivalentes.";
    assert!(said.starts_with(expected), "{said}");
    assert_eq!((read.awaits, read.converse.clone()), (None, None));
    assert!(read.reply().get("awaits").is_none());
    assert!(read.lines.iter().all(|line| !line.echoes));
    assert_eq!(student.at(), "etapa1:2:teoria");
    assert_eq!(
        student.records.last().unwrap().input,
        Input::Homework { outcome: Reading::Read, level: Some(3), confidence: Some(82) }
    );
    assert!(student.engine.step(student.now).get("awaits").is_none());
    // Nothing waits for a photo now: another reading is refused and stores nothing.
    assert!(matches!(
        student.engine.homework(student.now, Reading::Read, Some(4), Some(90)),
        Err(ApiError::Conflict(_))
    ));
    assert!(student.engine.unsaved().is_empty());

    // Rebuilt from its inputs, the same session; stored, the same inputs.
    let rebuilt = Engine::replay(setup(Goal::Homework), bank().unwrap(), &student.records);
    assert_eq!(rebuilt.step(student.now), student.engine.step(student.now));
    for record in &student.records {
        let stored = serde_json::to_value(&record.input).unwrap();
        assert_eq!(serde_json::from_value::<Input>(stored).unwrap(), record.input);
    }
    assert_eq!(
        serde_json::to_value(&student.records[0].input).unwrap(),
        json!({ "kind": "start", "homework": 1 })
    );
    assert_eq!(
        serde_json::to_value(Input::Homework {
            outcome: Reading::Read,
            level: Some(3),
            confidence: Some(82)
        })
        .unwrap(),
        json!({ "kind": "homework", "outcome": "read", "level": 3, "confidence": 82 })
    );
    assert_eq!(
        serde_json::to_value(Input::Homework { outcome: Reading::NoHomework, level: None, confidence: None })
            .unwrap(),
        json!({ "kind": "homework", "outcome": "no_homework" })
    );

    // The family's report says the homework was seen, and plans up to its level.
    let report = student.engine.report().unwrap();
    assert!(
        report.contains(
            "Mateo nos mostró su tarea de Matemáticas: es sobre sumar y restar fracciones con igual \
             denominador y convertir mixtos e impropias."
        ),
        "{report}"
    );
    assert!(!report.contains("sumar y restar fracciones con distinto denominador"), "{report}");
}

#[test]
fn a_photo_shown_before_it_is_asked_for_waits_and_what_was_pending_is_asked_again() {
    let mut student = Student::opened(setup(Goal::Homework), HOMEWORK_LEVEL);
    // From the greeting on, a photo of the homework is the engine's to use,
    // though it waits for none yet.
    assert_eq!(student.turns[0].awaits, Some("homework_photo"));
    assert!(student.engine.step(0).get("awaits").is_none());
    let greeted = student.shows(Reading::Unreadable, None, None);
    let again = "Uy, no pude ver tu tarea en esa foto. Me la muestras otra vez en un ratito.";
    assert_eq!(said_by_tutor(&greeted), format!("{again} | ¿Empezamos?"));

    // In the screening: thanked for, and the open question asked again.
    let question = student.says("sí").lines.last().unwrap().clone();
    let shown = student.shows(Reading::Read, Some(3), Some(82));
    let thanks =
        "¡Gracias! Ya la vi. La usamos en un ratito. | Seguimos con el calentamiento. | Pregunta 1 de 5.";
    assert_eq!(said_by_tutor(&shown), format!("{thanks} | {}", question.say));
    assert_eq!(shown.lines.last(), Some(&question));
    assert_eq!((student.at().as_str(), shown.converse.clone()), ("tamizaje:1", None));

    // With an answer given, what is pending is how they worked it out.
    let Esperando::Respuesta { respuesta, claves, .. } = student.engine.motor.esperando() else { panic!() };
    assert_eq!(said_by_tutor(&student.says(&respuesta)), ASK_HOW);
    let shown = student.shows(Reading::Read, Some(2), Some(90));
    assert_eq!(said_by_tutor(&shown), format!("{thanks} | {ASK_HOW_AGAIN}"));
    student.says(&explanation(&claves, true));
    assert_eq!(student.at(), "tamizaje:2");

    // Its moment comes: it is not asked for, and the plan reaches its level.
    for _ in 0..4 {
        student.answers(false);
    }
    let closing = student.turns.last().unwrap().clone();
    let said = said_by_tutor(&closing);
    let expected = "¡Terminamos el calentamiento! Gracias por pensar conmigo. | Vi que tu tarea es de las sumas y \
                    restas con el mismo denominador. | He analizado cómo te fue en los ejercicios, y antes de que \
                    hagamos la tarea, te voy a ayudar a reforzar las fracciones equivalentes y las sumas y restas \
                    con el mismo denominador.";
    assert!(said.contains(expected) && !said.contains("a la cámara"), "{said}");
    assert_eq!((student.at().as_str(), closing.awaits), ("etapa1:2:teoria", None));
    let rebuilt = Engine::replay(setup(Goal::Homework), bank().unwrap(), &student.records);
    assert_eq!(rebuilt.step(student.now), student.engine.step(student.now));
}

#[test]
fn without_a_photo_the_session_goes_on_with_the_banks_homework() {
    let mut student = waiting_for_the_photo();
    let none = student.says("no tengo");
    let said = said_by_tutor(&none);
    let expected = "¡No pasa nada! | Vamos a practicar con ejercicios míos, como los de una tarea de fracciones. | \
                    He analizado cómo te fue en los ejercicios, y antes de que hagamos la tarea, te voy a ayudar a \
                    reforzar las fracciones equivalentes, las sumas y restas con el mismo denominador y las sumas \
                    y restas con distinto denominador.";
    assert!(said.starts_with(expected), "{said}");
    assert_eq!((none.awaits, none.converse.clone()), (None, None));
    assert_eq!(student.at(), "etapa1:2:teoria");
    assert!(matches!(
        student.engine.homework(student.now, Reading::NoHomework, None, None),
        Err(ApiError::Conflict(_))
    ));
}

#[test]
fn a_tutor_that_cannot_read_a_photo_gets_the_session_as_before() {
    let mut student = Student::new(Goal::Homework);
    assert_eq!(serde_json::to_value(&student.records[0].input).unwrap(), json!({ "kind": "start" }));
    // An input stored before the capability existed reads as none.
    assert_eq!(
        serde_json::from_value::<Input>(json!({ "kind": "start" })).unwrap(),
        Input::Start { homework: 0 }
    );
    student.says("sí");
    student.answers(true);
    for _ in 0..4 {
        student.answers(false);
    }
    assert_eq!(student.at(), "etapa1:2:teoria");
    assert!(student.engine.homework(student.now, Reading::Read, Some(3), Some(90)).is_err());
    assert!(student.turns.iter().all(|turn| turn.awaits.is_none()));
    assert!(!student.turns.iter().flat_map(|turn| &turn.lines).any(|line| line.say.contains("a la cámara")));
    assert!(student.engine.step(student.now).get("awaits").is_none());
    // The shapes the agent gets are the ones it always got.
    let fields = |value: Value| value.as_object().unwrap().keys().cloned().collect::<Vec<_>>();
    let last = student.turns.last().unwrap();
    assert_eq!(fields(last.reply()), ["closed", "converse", "lines"]);
    assert_eq!(fields(last.script()), ["closed", "lines"]);
}

// ---------------------------------------------------- what can be tapped

/// The contract of what a student can tap under a line.
fn choices_contract() -> jsonschema::Validator {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../contracts/choices/choices.v1.schema.json");
    let schema: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    jsonschema::validator_for(&schema).unwrap()
}

/// What a turn offers to tap, under its last line: no line above it offers anything.
fn tappable(turn: &Turn) -> Option<Vec<String>> {
    let (last, before) = turn.lines.split_last()?;
    assert!(before.iter().all(|line| line.choices.is_none()), "{turn:?}");
    last.choices.as_ref().map(|choices| choices.options.clone())
}

#[test]
fn the_engines_questions_offer_what_can_be_tapped_and_a_tap_is_said() {
    // «¿Empezamos?»: «Sí», as the agent gets it and on the step.
    let mut student = Student::new(Goal::Homework);
    let opening = student.turns[0].clone();
    assert!(opening.lines.last().unwrap().say.ends_with("¿Empezamos?"), "{opening:?}");
    assert_eq!(tappable(&opening), Some(vec!["Sí".to_string()]));
    let yes = json!({ "options": ["Sí"], "multiple": false });
    assert_eq!(opening.script()["lines"].as_array().unwrap().last().unwrap()["choices"], yes);
    assert_eq!(student.engine.step(student.now)["choices"], yes);
    assert_no_answer(&student);
    // Tapped, it is what the student said: the screening starts. A line that
    // offers nothing leaves the field out.
    let started = student.says("Sí");
    assert_eq!(student.at(), "tamizaje:1");
    assert_eq!(tappable(&started), None);
    assert!(started.reply()["lines"].as_array().unwrap().iter().all(|line| line.get("choices").is_none()));
    assert!(student.engine.step(student.now).get("choices").is_none());

    // A break: its four activities under «Elige una:», which names them all for
    // a student who listens. Tapped, one is chosen as when it is said, and
    // nothing more is offered.
    let names: Vec<String> =
        aule_core::config::actividades_propuestas().into_iter().map(|activity| activity.nombre).collect();
    let mut student = in_practice();
    let tired = student.says("estoy cansado");
    let asked = &tired.lines.last().unwrap().say;
    assert!(asked.ends_with(&format!("Elige una: {}.", aule_core::informe::lista_o(&names))), "{tired:?}");
    assert_eq!(tappable(&tired), Some(names.clone()));
    assert_eq!(student.engine.step(student.now)["choices"]["options"], json!(names));
    let chosen = student.says(&names[1]);
    assert!(said_by_tutor(&chosen).starts_with(&format!("¡{}!", names[1])), "{chosen:?}");
    assert_eq!(tappable(&chosen), None);
    assert!(student.engine.step(student.now).get("choices").is_none());

    // The homework's photo: «No tengo mi tarea» whenever it is asked for, to
    // a tutor that reconnects too. Tapped, the session goes on without it.
    let mut student = waiting_for_the_photo();
    let no = Some(vec![NO_TENGO_TAREA.to_string()]);
    assert_eq!(tappable(student.turns.last().unwrap()), no);
    assert_eq!(tappable(&student.says("espera, la estoy buscando")), no);
    assert_eq!(tappable(&student.engine.open(student.now + 1000, 0)), no);
    let none = student.says(NO_TENGO_TAREA);
    assert!(
        said_by_tutor(&none).starts_with("¡No pasa nada! | Vamos a practicar con ejercicios míos"),
        "{none:?}"
    );
    assert_eq!(none.awaits, None);
}

#[test]
fn the_option_that_skips_a_question_goes_by_its_place_and_is_left_out_when_none_does() {
    let contract = choices_contract();
    // No question of the motor's has one: its choices are written as before.
    let plain = choices(&["Sí".to_string(), "No".to_string()]).unwrap();
    assert_eq!(plain.skip, None);
    assert_eq!(json!(plain), json!({ "options": ["Sí", "No"], "multiple": false }));
    // With one, its place goes with the options, as the contract has it.
    let skipping = Choices { skip: Some(1), ..plain.clone() };
    assert_eq!(json!(skipping), json!({ "options": ["Sí", "No"], "multiple": false, "skip": 1 }));
    assert!(contract.is_valid(&json!(skipping)));
    assert!(!contract.is_valid(&json!(Choices { skip: Some(2), ..plain.clone() })));
    // Choices written before the field existed read as having none.
    let stored: Choices =
        serde_json::from_value(json!({ "options": ["Sí", "No"], "multiple": false })).unwrap();
    assert_eq!(stored, plain);
}

#[test]
fn an_exercises_options_are_offered_while_it_waits_for_one_and_not_while_it_is_explained() {
    let contract = choices_contract();
    // A true-or-false that asks how it was worked out.
    let mut student = in_practice();
    for _ in 0..40 {
        if student.engine.card().is_some_and(|card| card.pide_explicacion && !card.opciones.is_empty()) {
            break;
        }
        student.answers(true);
    }
    let card = student.engine.card().unwrap();
    assert!(card.pide_respuesta && card.pide_explicacion && !card.opciones.is_empty(), "at {}", student.at());
    // Its options under the line that brought it, and on its card as before.
    let brought = student.turns.last().unwrap().clone();
    assert_eq!(tappable(&brought), Some(card.opciones.clone()), "{brought:?}");
    assert_follows(&contract, &brought.script()["lines"].as_array().unwrap().last().unwrap()["choices"]);
    let step = student.engine.step(student.now);
    assert_eq!(step["card"]["options"], json!(card.opciones));
    assert!(step.get("choices").is_none());
    assert_no_answer(&student);
    // Tapped alone, an option is an answer without its reasons: they are
    // asked for, and nothing is offered while they are said.
    let Esperando::Respuesta { respuesta, .. } = student.engine.motor.esperando() else { panic!() };
    let wrong = card.opciones.iter().find(|option| **option != respuesta).unwrap().clone();
    let at = student.at();
    let how = student.says(&wrong);
    assert_eq!(said_by_tutor(&how), ASK_HOW);
    assert_eq!(tappable(&how), None);
    // Wrong, with them: the hint that follows offers the options again.
    let hint = student.says("lo pensé mirando el dibujo");
    assert_eq!(student.at(), at, "{hint:?}");
    assert_eq!(tappable(&hint), Some(card.opciones.clone()), "{hint:?}");
}

#[test]
fn what_a_whole_session_offers_is_the_engines_or_the_exercises_and_follows_the_contract() {
    let contract = choices_contract();
    let mut student = Student::new(Goal::Homework);
    let (mut exercises, mut questions) = (0, 0);
    for turn in 0..800 {
        if student.engine.closed() {
            break;
        }
        let said = student.answers(turn % 3 != 1);
        let Some(options) = tappable(&said) else { continue };
        assert_follows(
            &contract,
            &serde_json::to_value(said.lines.last().unwrap().choices.as_ref()).unwrap(),
        );
        match student.engine.card().filter(|card| card.pide_respuesta && !card.opciones.is_empty()) {
            Some(card) => {
                assert_eq!(options, card.opciones, "at {}", student.at());
                exercises += 1;
            }
            None => {
                assert_eq!(options, student.engine.motor.opciones(), "at {}", student.at());
                questions += 1;
            }
        }
    }
    assert!(student.engine.closed());
    assert!(exercises > 0 && questions > 0, "exercises {exercises}, questions {questions}");
}

#[test]
fn every_option_of_the_bank_can_be_offered() {
    let contract = choices_contract();
    let bank = bank().unwrap();
    let mut all: Vec<&Vec<String>> = Vec::new();
    for level in &bank.niveles {
        let exercises = level.tamizaje.iter().chain(&level.ejercicios).chain(&level.simulacion);
        all.extend(exercises.map(|exercise| &exercise.opciones));
        all.extend(
            level.etapa1.asistidos.iter().flat_map(|example| &example.pasos).map(|step| &step.opciones),
        );
    }
    for homework in &bank.tareas {
        all.extend(homework.ejercicios.iter().map(|exercise| &exercise.opciones));
    }
    let with_options: Vec<&Vec<String>> = all.into_iter().filter(|options| !options.is_empty()).collect();
    assert!(with_options.len() >= 10, "{}", with_options.len());
    for options in with_options {
        let offered = choices(options).unwrap_or_else(|| panic!("{options:?} cannot be offered"));
        assert_follows(&contract, &serde_json::to_value(&offered).unwrap());
    }
    // Outside the contract, nothing is offered: never options cut down.
    let five: Vec<String> = ["a", "b", "c", "d", "e"].map(String::from).to_vec();
    assert_eq!(choices(&five), None);
    assert_eq!(choices(&["Sí".to_string(), "Sí".to_string()]), None);
    assert_eq!(choices(&["x".repeat(41)]), None);
    assert_eq!(choices(&[" ".to_string()]), None);
    assert_eq!(choices(&[]), None);
}

fn graded_as(answer: &str, forma: Forma, said: &str, typed: bool) -> Veredicto {
    grade(&Clave { respuesta: answer, opciones: &[], forma }, said, typed).veredicto
}

// Regression: #493. The engine's own reader took «doce mil», which the
// hearing writes 12.000, for twelve.
#[test]
fn a_number_is_read_as_the_hearing_writes_it_and_as_it_is_typed() {
    let any = Forma::Cualquiera;
    // Said: in Spanish a comma is the «coma» of a decimal, and a point marks
    // the decimals or groups thousands.
    assert_eq!(graded_as("12000", any, "12.000", false), Veredicto::Correcta);
    assert_eq!(graded_as("12000", any, "Doce mil.", false), Veredicto::Correcta);
    assert_eq!(graded_as("5/4", any, "1,250", false), Veredicto::Correcta);
    assert_eq!(graded_as("3/8", any, "tres octavos", false), Veredicto::Correcta);
    assert_eq!(graded_as("3/8", any, "cinco octavos", false), Veredicto::Incorrecta);
    // Two readings and only one of them right: asked again, never marked wrong.
    assert_eq!(graded_as("12500", any, "12.500", false), Veredicto::Ilegible);
    // Typed: nothing is known of what its comma or its point means.
    assert_eq!(graded_as("12000", any, "12.000", true), Veredicto::Correcta);
    assert_eq!(graded_as("1250", any, "1,250", true), Veredicto::Ilegible);
    assert_eq!(graded_as("3/8", any, "3/8", true), Veredicto::Correcta);
    // What is not an answer is not a wrong one.
    for said in ["no es tres octavos", "Me da 3 o 5.", "espera un momento"] {
        assert_eq!(graded_as("3/8", any, said, false), Veredicto::Ilegible, "{said}");
    }
    // One of the options is still read by the engine.
    let options = ["Verdadero".to_string(), "Falso".to_string()];
    let key = Clave { respuesta: "Falso", opciones: &options, forma: any };
    assert_eq!(grade(&key, "falso", false).veredicto, Veredicto::Correcta);
    assert_eq!(grade(&key, "verdadero", true).veredicto, Veredicto::Incorrecta);
}

#[test]
fn the_form_an_exercise_asks_for_is_the_banks_own_rule() {
    let wrong_form = |forma| Veredicto::FormaIncorrecta { pedida: forma };
    // A mixed number: its part is below one, and whether it is simplified is not asked.
    assert_eq!(graded_as("3/2", Forma::Mixto, "1 2/4", true), Veredicto::Correcta);
    assert_eq!(graded_as("3/2", Forma::Mixto, "uno y medio", false), Veredicto::Correcta);
    assert_eq!(graded_as("9/4", Forma::Mixto, "1 5/4", true), wrong_form(Forma::Mixto));
    assert_eq!(graded_as("7/4", Forma::Mixto, "7/4", true), wrong_form(Forma::Mixto));
    assert_eq!(graded_as("1/2", Forma::Simplificada, "un medio", false), Veredicto::Correcta);
    assert_eq!(graded_as("1/2", Forma::Simplificada, "2/4", true), wrong_form(Forma::Simplificada));
    // A decimal is not a fraction in lowest terms.
    assert_eq!(graded_as("1/2", Forma::Simplificada, "0,5", true), wrong_form(Forma::Simplificada));
    assert_eq!(graded_as("17/5", Forma::Impropia, "17/5", true), Veredicto::Correcta);
    assert_eq!(graded_as("17/5", Forma::Impropia, "3 2/5", true), wrong_form(Forma::Impropia));
    assert_eq!(graded_as("6", Forma::Entero, "seis", false), Veredicto::Correcta);
    assert_eq!(graded_as("6", Forma::Entero, "6,0", true), Veredicto::Correcta);
    assert_eq!(graded_as("6", Forma::Entero, "12/2", true), wrong_form(Forma::Entero));
    // A decimal cut short is the right amount badly written, as the shared cases say.
    assert_eq!(graded_as("1/3", Forma::Cualquiera, "0,33", true), wrong_form(Forma::Cualquiera));
}

/// Every answer the bank holds for a number exercise is right when it is
/// given as the bank writes it, said or typed: the bank's answers are
/// validated against the same rule for their form.
#[test]
fn every_number_answer_of_the_bank_is_graded_right() {
    let bank = bank().unwrap();
    let mut keys: Vec<Clave> = Vec::new();
    for level in &bank.niveles {
        let exercises = level.tamizaje.iter().chain(&level.ejercicios).chain(&level.simulacion);
        keys.extend(exercises.map(Clave::from));
        keys.extend(level.etapa1.asistidos.iter().flat_map(|example| &example.pasos).map(|step| Clave {
            respuesta: &step.respuesta,
            opciones: &step.opciones,
            forma: Forma::Cualquiera,
        }));
    }
    keys.extend(bank.tareas.iter().flat_map(|homework| &homework.ejercicios).map(Clave::from));
    keys.extend(
        bank.evaluaciones
            .iter()
            .flat_map(|evaluation| &evaluation.preguntas)
            .map(|q| Clave::from(&q.ejercicio)),
    );
    let numbers: Vec<&Clave> = keys.iter().filter(|key| key.opciones.is_empty()).collect();
    assert!(numbers.len() >= 100, "{}", numbers.len());
    for key in numbers {
        for typed in [false, true] {
            let reading = grade(key, key.respuesta, typed);
            assert_eq!(
                reading.veredicto,
                Veredicto::Correcta,
                "{} ({:?}), typed {typed}",
                key.respuesta,
                key.forma
            );
        }
    }
}

/// The verdict of the engine's grading by its name in `contracts/math-answers`.
fn shared_name(veredicto: &Veredicto) -> &'static str {
    match veredicto {
        Veredicto::Correcta => "correct",
        Veredicto::FormaIncorrecta { .. } => "wrong_form",
        Veredicto::Incorrecta => "incorrect",
        Veredicto::Ilegible => "unreadable",
    }
}

/// Grades the shared cases in `contracts/math-answers` as the engine grades a
/// number, and compares them with what is already known of it. A new
/// difference, or one that got fixed, fails the test and says what to write
/// in `known`. A case with no notation is graded as typed and one the hearing
/// wrote in Spanish as said; the other notations are not the engine's.
#[test]
fn the_shared_cases_give_what_is_known_of_the_engines_grading() {
    const CHECKER: &str = "platform-engine";
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../contracts/math-answers/cases.json");
    let corpus: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut differences = Vec::new();
    for case in corpus["cases"].as_array().unwrap() {
        let typed = match case["notation"].as_str() {
            None => true,
            Some("spanish-speech") => false,
            Some(_) => continue,
        };
        let forma = match case["form"].as_str().unwrap() {
            "any" => Forma::Cualquiera,
            "simplified" => Forma::Simplificada,
            "mixed" => Forma::Mixto,
            "improper" => Forma::Impropia,
            "integer" => Forma::Entero,
            other => panic!("unknown form {other}"),
        };
        let key = Clave { respuesta: case["answer"].as_str().unwrap(), opciones: &[], forma };
        let given = shared_name(&grade(&key, case["said"].as_str().unwrap(), typed).veredicto);
        // The engine has no verdict of its own for a request for help or for a
        // number with two readings: neither is taken for an answer.
        let right = match case["verdict"].as_str().unwrap() {
            "dont_know" | "ambiguous" => "unreadable",
            verdict => verdict,
        };
        let expected = case["known"][CHECKER].as_str().unwrap_or(right);
        if given != expected {
            let known = if given == right { "remove".to_string() } else { format!("\"{given}\"") };
            differences.push(format!("{}: {CHECKER} = {known}", case["id"].as_str().unwrap()));
        }
    }
    assert!(differences.is_empty(), "known for {CHECKER} does not match:\n{}", differences.join("\n"));
}

/// What is said a moment after the tutor's line, read by Jev as wanting `read`.
fn read_by_jev(student: &mut Student, said: &str, read: Intencion) -> Turn {
    made_by_jev(student, said, Read::Settled(read))
}

/// The same, whether Jev settled it or not.
fn made_by_jev(student: &mut Student, said: &str, read: Read) -> Turn {
    student.now += 3_000;
    let turn = student.engine.said_reading(student.now, said, None, false, Some(read));
    student.keep(turn)
}

#[test]
fn jev_is_asked_only_about_a_turn_whose_reading_can_change_what_the_engine_does() {
    let student = at_an_answer_of_two();
    let Esperando::Respuesta { enunciado, .. } = student.engine.motor.esperando() else { unreachable!() };
    // A turn with no answer in it, or a question: the exercise goes with it.
    assert_eq!(student.engine.line_for_jev("Me pesan los ojos."), Some(enunciado.clone()));
    assert_eq!(student.engine.line_for_jev("¿Dos?"), Some(enunciado));
    // A plain answer is read as before, and nothing is asked; nor is silence.
    for said in ["Creo que es dos.", "Me sale dos.", "2", "  "] {
        assert_eq!(student.engine.line_for_jev(said), None, "{said}");
    }
    // Nor while the engine waits for anything but an answer.
    let opening = Student::new(Goal::Homework);
    assert_eq!(opening.engine.line_for_jev("estoy cansado"), None);
}

#[test]
fn whatever_jev_reads_an_answer_to_want_it_is_graded() {
    for read in [
        Intencion::AclararPalabra,
        Intencion::RepetirEnunciado,
        Intencion::Charla,
        Intencion::EstoyCansado,
        Intencion::NoEntiendoNada,
        Intencion::RespuestaAlEjercicio,
        Intencion::PedirAyuda,
        Intencion::PedirRespuesta,
    ] {
        for said in ["Creo que es dos.", "Me sale dos."] {
            let mut student = at_an_answer_of_two();
            let marked = marks(&student);
            read_by_jev(&mut student, said, read);
            assert_eq!(marks(&student), [marked, vec![true]].concat(), "«{said}» read as {read:?}");
        }
    }
}

// Regression: 2026-12-30. In the screening this request was held as the answer «2/5»,
// and the student was asked how they had worked it out.
#[test]
fn a_request_that_names_a_number_is_not_the_answer() {
    const ASKED: &str = "¿Me pones otro dibujo, con dos quintos?";
    let mut student = in_screening();
    let question = student.engine.card().unwrap().enunciado;
    let marked = marks(&student);
    let waits = |student: &Student, turn: &Turn| {
        assert_eq!((student.at().as_str(), &turn.converse), ("tamizaje:1", &None), "{turn:?}");
        assert_eq!(marks(student), marked);
        assert!(!student.records.iter().any(|record| matches!(record.input, Input::Hold { .. })));
    };
    // Jev is not sure what this one wants (talk, 0.46), only that it is no answer.
    for read in [Read::Unsettled, Read::Settled(Intencion::Charla)] {
        let turn = made_by_jev(&mut student, ASKED, read);
        waits(&student, &turn);
        assert_eq!(said_by_tutor(&turn), format!("{STAY} | {question}"));
        let kept = Input::Chat { text: ASKED.into(), intent: Intencion::Charla };
        assert_eq!(student.records.last().unwrap().input, kept);
    }
    // The third time running the engine says its question again by itself: once, not twice.
    let turn = read_by_jev(&mut student, ASKED, Intencion::Charla);
    waits(&student, &turn);
    assert_eq!(said_by_tutor(&turn), question);
    // Read as asking for help, the engine's line for the screening comes first.
    let turn = read_by_jev(&mut student, ASKED, Intencion::PedirAyuda);
    waits(&student, &turn);
    let said = said_by_tutor(&turn);
    assert!(said.contains("no te puedo dar pistas") && said.ends_with(&question), "{said}");
    // The answer is still waited for, and taken.
    assert_eq!(said_by_tutor(&student.says("tres octavos")), ASK_HOW);

    // Where there is help it goes where any request goes: the model, or a hint.
    let mut student = at_an_answer_of_two();
    let marked = marks(&student);
    for read in [Read::Unsettled, Read::Settled(Intencion::Charla)] {
        let turn = made_by_jev(&mut student, ASKED, read);
        assert!(turn.lines.is_empty() && turn.converse.is_some(), "{turn:?}");
    }
    let stored = student.records.len();
    read_by_jev(&mut student, ASKED, Intencion::PedirAyuda);
    assert!(student.records[stored..].iter().any(|record| record.input == Input::Help));
    assert_eq!(marks(&student), marked);
}

#[test]
fn what_jev_reads_a_turn_with_no_answer_to_want_is_what_the_engine_does() {
    // The list reads «me pesan los ojos» as talk; Jev reads a tired student, who gets a break.
    let mut student = at_an_answer_of_two();
    let stored = student.records.len();
    read_by_jev(&mut student, "Me pesan los ojos.", Intencion::EstoyCansado);
    assert!(student.records[stored..].iter().any(|record| record.input == Input::Tired));
    // And a request for a hint the list does not know gets the engine's hint.
    let mut student = at_an_answer_of_two();
    let (stored, marked) = (student.records.len(), marks(&student));
    read_by_jev(&mut student, "Guíame paso a paso, porfa.", Intencion::PedirAyuda);
    assert!(student.records[stored..].iter().any(|record| record.input == Input::Help));
    assert_eq!(marks(&student), marked);
    // Without Jev's reading the list reads the turn, as before.
    let mut student = at_an_answer_of_two();
    let stored = student.records.len();
    says_at_once(&mut student, "Me pesan los ojos.", false);
    assert!(!student.records[stored..].iter().any(|record| record.input == Input::Tired));
}

#[test]
fn a_reading_of_a_moment_the_engine_has_left_is_not_taken() {
    // Jev is asked while an answer is awaited; a reading that comes when the
    // engine waits for anything else is left, and the list reads the turn.
    let mut opening = Student::new(Goal::Homework);
    let stored = opening.records.len();
    read_by_jev(&mut opening, "Me pesan los ojos.", Intencion::EstoyCansado);
    assert!(!opening.records[stored..].iter().any(|record| record.input == Input::Tired));
    let mut opening = Student::new(Goal::Homework);
    let stored = opening.records.len();
    read_by_jev(&mut opening, "estoy cansado", Intencion::Charla);
    assert!(opening.records[stored..].iter().any(|record| record.input == Input::Tired));
}

#[test]
fn a_turn_the_engines_own_rules_read_is_not_jevs() {
    // «No sé» in the screening is giving up: graded, whatever Jev reads it to want.
    let mut student = in_screening();
    assert_eq!(student.engine.line_for_jev("No sé."), None);
    let marked = marks(&student);
    read_by_jev(&mut student, "No sé.", Intencion::PedirAyuda);
    assert_eq!(marks(&student), [marked, vec![false]].concat());
    // Leaving the screening is what its button does, not a break.
    let mut student = in_screening();
    assert_eq!(student.engine.line_for_jev("Ya no quiero seguir."), None);
    let stored = student.records.len();
    read_by_jev(&mut student, "Ya no quiero seguir.", Intencion::EstoyCansado);
    let inputs: Vec<&Input> = student.records[stored..].iter().map(|record| &record.input).collect();
    assert!(inputs.contains(&&Input::LeaveScreening) && !inputs.contains(&&Input::Tired), "{inputs:?}");
    // A problem with the sound has the exercise said again, not a break.
    let mut student = at_an_answer_of_two();
    assert_eq!(student.engine.line_for_jev("No se escucha nada."), None);
    let stored = student.records.len();
    read_by_jev(&mut student, "No se escucha nada.", Intencion::EstoyCansado);
    assert!(!student.records[stored..].iter().any(|record| record.input == Input::Tired));
}
