//! Every answer the bank waits for, given the ways a student gives it, read
//! and graded the way a session reads and grades it: typed, or said and
//! written down by the hearing («Tres cuartos.», «2 enteros y un cuarto.»,
//! `contracts/math-answers`). A right answer counts however it is said, or
//! is another form when the exercise asks for one; a wrong one never counts.
//!
//! The bank is the content package production loads when AULE_CONTENT_DIR
//! names it, as aule-content's CI runs this test; else the public snapshot
//! the other tests read.

use aule_core::fraccion::mcd;
use math_check::say::{spanish, spanish_part};

use super::*;

fn package_bank() -> Banco {
    let package = std::env::var_os("AULE_CONTENT_DIR").map_or_else(
        || std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../.test-content")),
        std::path::PathBuf::from,
    );
    contenido::cargar_validado(&package.join("fractions"))
        .unwrap_or_else(|errors| panic!("{}", errors.join("\n")))
}

/// Every answer the engine waits for (`Motor::esperando`), and where it is.
/// Screening, exercises, practice, homework and tests wait for the
/// exercise's own key; a step of a guided example takes any form.
fn awaited(bank: &Banco) -> Vec<(String, Clave<'_>)> {
    let mut keys = Vec::new();
    for level in &bank.niveles {
        for exercise in level.tamizaje.iter().chain(&level.ejercicios).chain(&level.simulacion) {
            keys.push((exercise.id.clone(), Clave::from(exercise)));
        }
        for (k, example) in level.etapa1.asistidos.iter().enumerate() {
            for (p, step) in example.pasos.iter().enumerate() {
                let key =
                    Clave { respuesta: &step.respuesta, opciones: &step.opciones, forma: Forma::Cualquiera };
                keys.push((format!("nivel {} asistido {} paso {}", level.nivel, k + 1, p + 1), key));
            }
        }
    }
    for exercise in bank.tareas.iter().flat_map(|task| &task.ejercicios) {
        keys.push((exercise.id.clone(), Clave::from(exercise)));
    }
    for question in bank.evaluaciones.iter().flat_map(|test| &test.preguntas) {
        keys.push((question.ejercicio.id.clone(), Clave::from(&question.ejercicio)));
    }
    keys
}

/// What a session makes of a first answer to `key`, as `Engine::hear` and
/// `Engine::answer` take it when no answer was held before: None when it is
/// not read as an answer (a break, talk for the tutor, or asked again), else
/// its grade. `read` is what Jev made of the turn, when it read it (`intent`);
/// the engine's own list reads it otherwise.
fn session_grade(key: &Clave, said: &str, typed: bool, read: Option<Read>) -> Option<Veredicto> {
    let intent = wanted(key, said, read);
    if (!typed && intent == Intencion::EstoyCansado) || texto::problema_de_audio_o_imagen(said) {
        return None;
    }
    match first_answer(key, said, typed, intent, read) {
        First::Answer(answer) => Some(grade(key, answer, typed).veredicto),
        First::Asks | First::NoAnswer => None,
    }
}

/// Everything Jev may make of a turn, as a fake Jev gives it.
const READINGS: [Read; 9] = [
    Read::Settled(Intencion::AclararPalabra),
    Read::Settled(Intencion::RepetirEnunciado),
    Read::Settled(Intencion::Charla),
    Read::Settled(Intencion::EstoyCansado),
    Read::Settled(Intencion::NoEntiendoNada),
    Read::Settled(Intencion::RespuestaAlEjercicio),
    Read::Settled(Intencion::PedirAyuda),
    Read::Settled(Intencion::PedirRespuesta),
    Read::Unsettled,
];

/// As the hearing writes what was said: a capital and a full stop.
fn sentence(words: &str) -> String {
    let mut chars = words.chars();
    match chars.next() {
        Some(first) => format!("{}{}.", first.to_uppercase(), chars.as_str()),
        None => String::new(),
    }
}

/// Without the accents, as children type.
fn unaccented(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            'á' => 'a',
            'é' => 'e',
            'í' => 'i',
            'ó' => 'o',
            'ú' => 'u',
            c => c,
        })
        .collect()
}

/// A whole number as Spanish says it before a noun: «un cuarto», «veintiún enteros».
fn before_noun(n: i64) -> String {
    let said = spanish(n.unsigned_abs());
    if let Some(start) = said.strip_suffix("veintiuno") {
        return format!("{start}veintiún");
    }
    if let Some(start) = said.strip_suffix("uno") {
        return format!("{start}un");
    }
    said
}

/// A fraction in words, when its parts have a name: «un cuarto», «tres cuartos».
fn fraction_words(num: i64, den: i64) -> Option<String> {
    let part = spanish_part(den.unsigned_abs())?;
    Some(if num == 1 { format!("un {part}") } else { format!("{} {part}s", before_noun(num)) })
}

/// The whole part of a mixed number in words: «un entero», «dos enteros».
fn wholes(whole: i64) -> String {
    if whole == 1 { "un entero".to_string() } else { format!("{} enteros", before_noun(whole)) }
}

type Way = (&'static str, String, bool);

/// The ways a student gives an amount written as `written`: typed, and said
/// with digits or with words, alone, after «me sale» or «creo que es», and
/// followed by why.
fn ways(written: &FraccionEscrita) -> Vec<Way> {
    let FraccionEscrita { entero, num, den } = *written;
    let digits = written.to_string();
    let mut ways: Vec<Way> =
        vec![("typed", digits.clone(), true), ("said with digits", sentence(&digits), false)];
    let words = match entero {
        Some(whole) if num != 0 => {
            let fraction = fraction_words(num, den);
            if let Some(fraction) = &fraction {
                let digit_wholes =
                    if whole == 1 { "1 entero".to_string() } else { format!("{whole} enteros") };
                ways.push((
                    "said with digits and words",
                    sentence(&format!("{digit_wholes} y {fraction}")),
                    false,
                ));
            }
            if (num, den) == (1, 2) {
                ways.push((
                    "said as «y medio»",
                    sentence(&format!("{} y medio", spanish(whole.unsigned_abs()))),
                    false,
                ));
            }
            fraction.map(|fraction| format!("{} y {fraction}", wholes(whole)))
        }
        _ if den == 1 => Some(spanish(num.unsigned_abs())),
        _ => {
            let words = fraction_words(num, den);
            if let Some(part) = spanish_part(den.unsigned_abs()) {
                let digit_parts = if num == 1 { format!("1 {part}") } else { format!("{num} {part}s") };
                ways.push(("said with digits and words", sentence(&digit_parts), false));
            }
            let over = format!("{} sobre {}", spanish(num.unsigned_abs()), spanish(den.unsigned_abs()));
            ways.push(("said as «sobre»", sentence(&over), false));
            ways.push(("said as «sobre» with digits", sentence(&format!("{num} sobre {den}")), false));
            if (num, den) == (1, 2) {
                ways.push(("said as «la mitad»", "La mitad.".to_string(), false));
            }
            words
        }
    };
    let spoken = words.clone().unwrap_or_else(|| digits.clone());
    if let Some(words) = &words {
        ways.push(("said in words", sentence(words), false));
        ways.push(("typed in words", unaccented(words), true));
    }
    ways.push(("said after «me sale»", sentence(&format!("me sale {spoken}")), false));
    ways.push(("said after «creo que es»", sentence(&format!("creo que es {spoken}")), false));
    ways.push(("said with why", sentence(&format!("{spoken} porque lo conté en el dibujo")), false));
    if entero.is_none() && den > 1 {
        let total = spanish(den.unsigned_abs());
        ways.push((
            "said with why, naming a number",
            sentence(&format!("{spoken} porque el {total} es el total")),
            false,
        ));
    }
    ways
}

/// The amount `written` stands for, as a numerator and a denominator.
fn amount(written: &FraccionEscrita) -> (i64, i64) {
    match written.entero {
        Some(whole) => (whole * written.den + written.num, written.den),
        None => (written.num, written.den),
    }
}

fn same(a: (i64, i64), b: (i64, i64)) -> bool {
    a.0 * b.1 == b.0 * a.1
}

/// The amount as a decimal, when it ends within two places: typed, said with
/// digits and in words («0,75», «Cero coma setenta y cinco.»).
fn decimal_ways(written: &FraccionEscrita) -> Vec<Way> {
    let (p, q) = amount(written);
    let common = mcd(p, q).max(1);
    let (p, q) = (p / common, q / common);
    if q <= 1 || 100 % q != 0 || p < 0 {
        return Vec::new();
    }
    let hundredths = p * (100 / q);
    let (whole, cents) = (hundredths / 100, hundredths % 100);
    let say = |n: i64| spanish(n.unsigned_abs());
    let (digits, words) = if cents % 10 == 0 {
        (format!("{whole},{}", cents / 10), format!("{} coma {}", say(whole), say(cents / 10)))
    } else if cents < 10 {
        (format!("{whole},0{cents}"), format!("{} coma cero {}", say(whole), say(cents)))
    } else {
        (format!("{whole},{cents}"), format!("{} coma {}", say(whole), say(cents)))
    };
    vec![
        ("typed as a decimal", digits.clone(), true),
        ("said as a decimal with digits", sentence(&digits), false),
        ("said as a decimal in words", sentence(&words), false),
    ]
}

/// The same amount written another way: doubled, and mixed or not.
fn other_forms(written: &FraccionEscrita) -> Vec<FraccionEscrita> {
    let FraccionEscrita { entero, num, den } = *written;
    let mut forms = Vec::new();
    match entero {
        Some(whole) if num != 0 => {
            forms.push(FraccionEscrita { entero: None, num: whole * den + num, den });
            forms.push(FraccionEscrita { entero: Some(whole), num: 2 * num, den: 2 * den });
        }
        _ if den == 1 => forms.push(FraccionEscrita { entero: None, num: 2 * num, den: 2 }),
        _ => {
            forms.push(FraccionEscrita { entero: None, num: 2 * num, den: 2 * den });
            if num > den && num % den != 0 {
                forms.push(FraccionEscrita { entero: Some(num / den), num: num % den, den });
            }
        }
    }
    forms
}

/// Amounts near the right one that are wrong: one more, one less, one more
/// part, the parts turned over.
fn wrong_amounts(written: &FraccionEscrita) -> Vec<FraccionEscrita> {
    let right = amount(written);
    let FraccionEscrita { entero, num, den } = *written;
    let mut wrong = Vec::new();
    match entero {
        Some(whole) if num != 0 => {
            wrong.push(FraccionEscrita { entero: Some(whole + 1), num, den });
            if num + 1 < den {
                wrong.push(FraccionEscrita { entero: Some(whole), num: num + 1, den });
            }
        }
        _ if den == 1 => {
            wrong.push(FraccionEscrita { entero: None, num: num + 1, den: 1 });
            if num > 1 {
                wrong.push(FraccionEscrita { entero: None, num: num - 1, den: 1 });
            }
        }
        _ => {
            wrong.push(FraccionEscrita { entero: None, num: num + 1, den });
            wrong.push(FraccionEscrita { entero: None, num: num + den, den });
            if num != 0 && num != den {
                let turned = if num == 1 {
                    FraccionEscrita { entero: None, num: den, den: 1 }
                } else {
                    FraccionEscrita { entero: None, num: den, den: num }
                };
                wrong.push(turned);
            }
        }
    }
    wrong.retain(|amount_of| !same(amount(amount_of), right));
    wrong
}

/// How a student gives one of the options: as written, and as it is said.
fn option_ways(option: &str) -> Vec<Way> {
    let mut ways: Vec<Way> = vec![("typed", option.to_string(), true)];
    let said: &[&str] = match texto::normalizar(option).as_str() {
        "verdadero" => &["verdadero", "es verdad", "es cierto"],
        "falso" => &["falso", "es falso", "es mentira"],
        "si" => &["sí", "sí, es así"],
        "no" => &["no", "no, no es así"],
        "<" => &["menor", "es menor"],
        ">" => &["mayor", "es mayor"],
        "=" => &["igual", "son iguales"],
        _ => &[],
    };
    ways.extend(said.iter().map(|words| ("said", sentence(words), false)));
    if let Ok(written) = option.parse::<FraccionEscrita>() {
        ways.extend(
            self::ways(&written).into_iter().filter(|(how, _, typed)| !typed && !how.contains("why")),
        );
    }
    ways
}

#[derive(Default)]
struct Tally {
    given: usize,
    failed: Vec<String>,
}

#[test]
fn every_answer_of_the_bank_is_graded_as_a_session_grades_it() {
    let bank = package_bank();
    let keys = awaited(&bank);
    let mut tally: BTreeMap<String, Tally> = BTreeMap::new();
    // Each way is read by the engine's own list and by a fake Jev that reads
    // it as each intent there is, or settles none: an answer is graded whatever it is read to want.
    let mut check = |place: &str, key: &Clave, kind: &str, (how, said, typed): Way, expected: Veredicto| {
        let row = tally.entry(format!("{kind}, {how}")).or_default();
        row.given += 1;
        for read in std::iter::once(None).chain(READINGS.map(Some)) {
            let got = session_grade(key, &said, typed, read);
            if got.as_ref() != Some(&expected) {
                row.failed.push(format!("{place}: «{said}» read as {read:?} was {got:?}, not {expected:?}"));
                break;
            }
        }
    };
    for (place, key) in &keys {
        if !key.opciones.is_empty() {
            for option in key.opciones {
                let right = texto::normalizar(option) == texto::normalizar(key.respuesta);
                let (kind, expected) = if right {
                    ("right option", Veredicto::Correcta)
                } else {
                    ("wrong option", Veredicto::Incorrecta)
                };
                for way in option_ways(option) {
                    check(place.as_str(), key, kind, way, expected.clone());
                }
            }
            continue;
        }
        let written: FraccionEscrita =
            key.respuesta.parse().unwrap_or_else(|error| panic!("{place}: {error}"));
        let as_asked = |form: &FraccionEscrita| {
            if correccion::cumple_forma(form, key.forma) {
                Veredicto::Correcta
            } else {
                Veredicto::FormaIncorrecta { pedida: key.forma }
            }
        };
        for way in ways(&written) {
            check(place.as_str(), key, "right answer", way, Veredicto::Correcta);
        }
        for other in other_forms(&written) {
            for way in ways(&other) {
                check(place.as_str(), key, "right amount in another form", way, as_asked(&other));
            }
        }
        let decimal = if key.forma == Forma::Cualquiera {
            Veredicto::Correcta
        } else {
            Veredicto::FormaIncorrecta { pedida: key.forma }
        };
        for way in decimal_ways(&written) {
            check(place.as_str(), key, "right amount as a decimal", way, decimal.clone());
        }
        for wrong in wrong_amounts(&written) {
            for way in ways(&wrong) {
                check(place.as_str(), key, "wrong amount", way, Veredicto::Incorrecta);
            }
        }
    }
    let given: usize = tally.values().map(|row| row.given).sum();
    let failed: usize = tally.values().map(|row| row.failed.len()).sum();
    let mut report = format!(
        "{} answers awaited ({} with options); {given} given; {failed} not graded as a session should\n",
        keys.len(),
        keys.iter().filter(|(_, key)| !key.opciones.is_empty()).count()
    );
    for (how, row) in &tally {
        report.push_str(&format!("  {how}: {} given, {} not as expected\n", row.given, row.failed.len()));
        for failure in row.failed.iter().take(6) {
            report.push_str(&format!("      {failure}\n"));
        }
    }
    eprintln!("{report}");
    assert_eq!(failed, 0, "{report}");
}

// Regression: #512. «La mitad.» was right for 1/2 by the grader's reading, and never
// reached it: the engine's reader found no number in it, so the student was asked again.
#[test]
fn a_number_only_the_grader_reads_is_still_an_answer() {
    let half = Clave { respuesta: "1/2", opciones: &[], forma: Forma::Cualquiera };
    assert_eq!(session_grade(&half, "La mitad.", false, None), Some(Veredicto::Correcta));
    let three_quarters = Clave { respuesta: "3/4", opciones: &[], forma: Forma::Cualquiera };
    assert_eq!(session_grade(&three_quarters, "La mitad.", false, None), Some(Veredicto::Incorrecta));
}

// An answer that starts like a request is graded whatever Jev reads it to want:
// the list reads «creo que es…» as asking what a word means, and a question mark
// is what makes a request of it, as before Jev read any turn.
#[test]
fn no_reading_takes_an_answer_away() {
    let three_quarters = Clave { respuesta: "3/4", opciones: &[], forma: Forma::Cualquiera };
    for said in [
        "Creo que es tres cuartos.",
        "Me sale tres cuartos.",
        "Me salió 3/4.",
        "Así que son tres cuartos.",
        "Pienso que es tres cuartos.",
        "Espera, espera… tres cuartos.",
        "No sé si está bien, pero me sale tres cuartos.",
        "Repito: tres cuartos.",
        "Dime si está bien: tres cuartos.",
        "La respuesta es tres cuartos.",
    ] {
        assert_eq!(wanted(&three_quarters, said, None), conversacion::clasificar(said), "{said}");
        for read in std::iter::once(None).chain(READINGS.map(Some)) {
            assert_eq!(
                session_grade(&three_quarters, said, false, read),
                Some(Veredicto::Correcta),
                "«{said}» read as {read:?}"
            );
        }
    }
    // A question with a number in it is still read as it asks: by Jev, when it read it.
    let asked = "¿Qué significa tres cuartos?";
    assert_eq!(
        session_grade(&three_quarters, asked, false, Some(Read::Settled(Intencion::AclararPalabra))),
        None
    );
    assert_eq!(session_grade(&three_quarters, asked, false, None), None);
    // A turn with no answer in it is what Jev reads it to want.
    let tired = "Me pesan los ojos.";
    let read = Some(Read::Settled(Intencion::EstoyCansado));
    assert_eq!(wanted(&three_quarters, tired, read), Intencion::EstoyCansado);
    assert_eq!(session_grade(&three_quarters, tired, false, read), None);
    for read in [None, Some(Read::Unsettled)] {
        assert_eq!(wanted(&three_quarters, tired, read), conversacion::clasificar(tired));
    }
    // «No sé» is the engine's own rule to read: giving up, where no hints are given.
    let gives_up = "No sé.";
    let read = Some(Read::Settled(Intencion::PedirAyuda));
    assert_eq!(wanted(&three_quarters, gives_up, read), conversacion::clasificar(gives_up));
}

// A question with a number in it is a request when Jev reads one or cannot settle it, and an
// answer when Jev reads that, when it says the amount alone, and when only the list read it.
#[test]
fn a_question_with_a_number_in_it_is_an_answer_unless_jev_reads_a_request() {
    let three_quarters = Clave { respuesta: "3/4", opciones: &[], forma: Forma::Cualquiera };
    let requests = [
        Read::Settled(Intencion::Charla),
        Read::Settled(Intencion::NoEntiendoNada),
        Read::Settled(Intencion::PedirAyuda),
        Read::Settled(Intencion::PedirRespuesta),
        Read::Unsettled,
    ];
    let answer = Some(Read::Settled(Intencion::RespuestaAlEjercicio));
    for said in ["¿Me pones otro dibujo, con dos quintos?", "¿Y si los dos quintos fueran de otra pizza?"] {
        for read in requests {
            assert_eq!(session_grade(&three_quarters, said, false, Some(read)), None, "«{said}» as {read:?}");
        }
    }
    for said in ["Tres cuartos, ¿está bien?", "¿Puede ser que sean tres cuartos?"] {
        for read in [answer, None] {
            assert_eq!(
                session_grade(&three_quarters, said, false, read),
                Some(Veredicto::Correcta),
                "{said}"
            );
        }
    }
    for said in ["¿Tres cuartos?", "¿Es tres cuartos?"] {
        for read in requests.map(Some).into_iter().chain([answer, None]) {
            assert_eq!(
                session_grade(&three_quarters, said, false, read),
                Some(Veredicto::Correcta),
                "«{said}» read as {read:?}"
            );
        }
    }
    // What is typed in the answer box is an answer.
    let typed = session_grade(&three_quarters, "¿serán 3/4, no?", true, Some(Read::Unsettled));
    assert_eq!(typed, Some(Veredicto::Correcta));
}

/// The pieces the test builds its answers from.
#[test]
fn an_answer_is_said_as_the_hearing_writes_it() {
    assert_eq!(fraction_words(3, 4).as_deref(), Some("tres cuartos"));
    assert_eq!(fraction_words(1, 2).as_deref(), Some("un medio"));
    assert_eq!(fraction_words(21, 12).as_deref(), Some("veintiún doceavos"));
    assert_eq!(fraction_words(3, 13), None);
    assert_eq!(wholes(2), "dos enteros");
    assert_eq!(sentence("tres cuartos"), "Tres cuartos.");
    let mixed: FraccionEscrita = "2 1/4".parse().unwrap();
    let said: Vec<String> = ways(&mixed).into_iter().map(|(_, said, _)| said).collect();
    assert!(said.contains(&"Dos enteros y un cuarto.".to_string()), "{said:?}");
    assert!(said.contains(&"2 enteros y un cuarto.".to_string()), "{said:?}");
    let half: FraccionEscrita = "1/2".parse().unwrap();
    let said: Vec<String> = ways(&half).into_iter().map(|(_, said, _)| said).collect();
    assert!(said.contains(&"La mitad.".to_string()), "{said:?}");
    assert!(said.contains(&"Un medio porque el dos es el total.".to_string()), "{said:?}");
    let decimals: Vec<String> =
        decimal_ways(&"3/4".parse().unwrap()).into_iter().map(|(_, said, _)| said).collect();
    assert_eq!(decimals, ["0,75", "0,75.", "Cero coma setenta y cinco."]);
    assert!(decimal_ways(&"1/3".parse().unwrap()).is_empty());
    let wrong: Vec<String> = wrong_amounts(&"3/4".parse().unwrap()).iter().map(ToString::to_string).collect();
    assert_eq!(wrong, ["4/4", "7/4", "4/3"]);
}
