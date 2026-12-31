//! Conversación libre con Aule (chat general). La IA conversa y devuelve una
//! intención estructurada; el motor decide qué hacer con ella. Aquí está el
//! respaldo determinista: el clasificador de intenciones, con las palabras
//! que nombran cada término del glosario del tema.
//!
//! Regla pedida por Cesar (2026-11-15): el Alumno puede pedir que Aule aclare el
//! vocabulario del enunciado en cualquier momento, también en el Tamizaje; no cuenta como pista.

use crate::texto::{contiene_palabra, es_no_se, leer_fraccion, normalizar};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Intencion {
    /// Pregunta qué significa una palabra o concepto (no es pista).
    AclararPalabra,
    /// Pide que se repita o explique el enunciado.
    RepetirEnunciado,
    /// Saludo, comentario, algo fuera de tema.
    Charla,
    /// Dice que está cansado (Aule sugiere el botón, no lo activa solo).
    EstoyCansado,
    /// "No entiendo nada", "esto es difícil".
    NoEntiendoNada,
    /// Escribió lo que parece la respuesta del ejercicio en el chat.
    RespuestaAlEjercicio,
    /// Pide ayuda para resolver (en etapas/tarea → sistema de pistas).
    PedirAyuda,
    /// Pide directamente la respuesta.
    PedirRespuesta,
}

impl Intencion {
    pub fn nombre(&self) -> &'static str {
        match self {
            Intencion::AclararPalabra => "aclarar_palabra",
            Intencion::RepetirEnunciado => "repetir_enunciado",
            Intencion::Charla => "charla",
            Intencion::EstoyCansado => "estoy_cansado",
            Intencion::NoEntiendoNada => "no_entiendo_nada",
            Intencion::RespuestaAlEjercicio => "respuesta_al_ejercicio",
            Intencion::PedirAyuda => "pedir_ayuda",
            Intencion::PedirRespuesta => "pedir_respuesta",
        }
    }
}

/// Qué puede y qué no puede hacer Aule en este momento de la sesión.
#[derive(Clone, Debug, Serialize)]
pub struct ContextoChat {
    /// "Calentamiento Pregunta 2 de 5", "Etapa 2: Refuerzo · Ejercicio 3 de 5"...
    pub momento: String,
    /// Enunciado del ejercicio o paso en pantalla (si hay).
    pub enunciado: Option<String>,
    /// En este momento hay pistas (Etapa 1 al explicar, Etapa 2, Tarea, Corrección).
    pub hay_pistas: bool,
    /// Tamizaje o Simulación: sin ayuda sobre cómo resolver.
    pub sin_ayuda: bool,
    pub en_tamizaje: bool,
    pub en_pausa: bool,
    /// Segundos que faltan de la Pausa activa (si hay).
    pub pausa_restante_s: Option<u64>,
    pub terminada: bool,
}

// Las reglas que valen igual con un ejercicio en pantalla y en la Pausa activa.
const REGLA_CANSANCIO: &str =
    "If they are tired, acknowledge it warmly; the engine proposes breaks, not you.";
const REGLA_REPETIR: &str = "If they repeat a question or say 'what?', rephrase more simply; never repeat a sentence you already said.";
const REGLA_NO_TERMINA: &str = "The session is not over until the session engine ends it. Never say goodbye, never say or hint that the session is finished or that it is enough for today, and never send the student away to rest, to their homework or to another day. If the student wants to stop, acknowledge it warmly in one line; the engine decides what happens next.";

impl ContextoChat {
    /// Reglas para la IA, en lenguaje claro.
    // Instructions for the model are English; the engine's spoken lines stay localized.
    pub fn reglas(&self) -> String {
        if self.en_pausa {
            return self.reglas_de_pausa();
        }
        let mut r = vec![
            "Never give the current exercise's answer, its solution steps, or solve it yourself. Do not call pose_exercise or check_answer: the session engine owns this exercise.".to_string(),
            "If asked what a word or concept means (such as simplify, numerator or equivalent), give a short explanation and an example with DIFFERENT numbers and a different result from the current exercise, then return naturally to it. This is not a hint and is always allowed.".to_string(),
            "If they seem to give an exercise answer, do not judge it or say whether it is correct: naturally ask them to repeat it with their reasoning, or show their notebook.".to_string(),
            "Set no task of your own: never ask the student to count, compute or solve anything, and ask nothing that has a right answer; the session engine asks every such question. If the student answers something you asked, or something from an earlier step, do not judge it and do not return to it: the only step there is, is the current one.".to_string(),
            REGLA_CANSANCIO.to_string(),
            "For greetings, chatter or off-topic talk, respond warmly in one short line and return to the exercise.".to_string(),
            REGLA_REPETIR.to_string(),
        ];
        if self.sin_ayuda {
            r.push(format!(
                "This is {}: no help with solving is allowed. If they ask for help or the answer, explain warmly that you want to see their own thinking{}, and offer to clarify any word in the statement.",
                if self.en_tamizaje { "calentamiento" } else { "a simulation" },
                if self.en_tamizaje { "; remind them they may leave it if overwhelmed" } else { "" }
            ));
        } else if self.hay_pistas {
            r.push("If they ask for help solving or for the answer, respond with one brief, warm acknowledgement: the system supplies the hint immediately after your message; do not give it yourself.".into());
        }
        if self.terminada {
            r.push("The session has ended: chat briefly and say a warm goodbye.".into());
        } else {
            r.push(REGLA_NO_TERMINA.into());
        }
        r.join("\n- ")
    }

    /// [PROPUESTA] Las reglas de la Pausa activa, y solo esas. En la pausa no
    /// hay ejercicio en pantalla, así que ninguna manda volver a uno: con las
    /// reglas de un ejercicio al lado, el modelo decía «Volvamos a la tarea.
    /// Pregunta 2 de 5» en plena pausa y el Alumno le respondía una pregunta
    /// que nadie le había hecho (sesión de prueba del 2026-11-30).
    fn reglas_de_pausa(&self) -> String {
        [
            format!(
                "This is an active break ({} remaining): chat calmly and encourage movement or breathing; never name, repeat or go back to an exercise or a question, and never announce that work resumes: the session engine resumes it when the break ends.",
                self.pausa_restante_s.map(minutos).unwrap_or_else(|| "a few minutes".into())
            ),
            "No exercise is open during the break: give no answer and no solution step, and do not call pose_exercise or check_answer.".to_string(),
            "If asked what a word or concept means (such as simplify, numerator or equivalent), give a short explanation in plain words, with no numbers. This is not a hint and is always allowed.".to_string(),
            "If they say a number or what seems an answer, do not judge it or say whether it is correct: tell them warmly to keep it for after the break.".to_string(),
            "Set no task of your own: never ask the student to count, compute or solve anything, and ask nothing that has a right answer.".to_string(),
            REGLA_CANSANCIO.to_string(),
            "For greetings, chatter or off-topic talk, respond warmly in one short line.".to_string(),
            REGLA_REPETIR.to_string(),
            REGLA_NO_TERMINA.to_string(),
        ]
        .join("\n- ")
    }
}

fn minutos(s: u64) -> String {
    match (s / 60, s % 60) {
        (0, x) => format!("{x} seconds"),
        (1, 0) => "1 minute".into(),
        (m, 0) => format!("{m} minutes"),
        (m, x) => format!("{m} min {x} s"),
    }
}

/// Palabras con las que se nombra cada término del tema.
const GLOSARIO: &[&[&str]] = &[
    &[
        "simplific",
        "simplifica",
        "forma mas simple",
        "mas simple",
        "reducir",
        "irreducible",
    ],
    &["numerador", "el de arriba", "numero de arriba"],
    &["denominador", "el de abajo", "numero de abajo"],
    &["equivalent"],
    &["mixto"],
    &["impropia"],
    &["propia"],
    &[
        "denominador comun",
        "mcm",
        "minimo comun multiplo",
        "comun multiplo",
    ],
    &["fraccion", "fracciones"],
    &["comparar", "mayor", "menor"],
    &["de una cantidad", "fraccion de"],
];

/// ¿Nombra un término del glosario?
fn nombra_termino(texto: &str) -> bool {
    let n = normalizar(texto);
    GLOSARIO
        .iter()
        .any(|t| t.iter().any(|p| contiene_palabra(&n, p)))
}

fn es_pregunta(n: &str, original: &str) -> bool {
    original.contains('?')
        || original.contains('¿')
        || [
            "que ", "como ", "por que", "porque ", "cual ", "cuando ", "donde ", "quien ",
        ]
        .iter()
        .any(|p| n.starts_with(p))
}

/// Clasificador determinista (respaldo sin IA).
pub fn clasificar(texto: &str) -> Intencion {
    let n = normalizar(texto);
    let pregunta = es_pregunta(&n, texto);
    let pide_significado = n.contains("significa")
        || n.contains("que es ")
        || n.contains("que era")
        || n.contains("que son ")
        || n.contains("a que se refiere")
        || n.contains("recuerda")
        || n.contains("recordar");
    if pide_significado && nombra_termino(texto) {
        return Intencion::AclararPalabra;
    }
    if n.contains("cansad") || n.contains("sueno") || n.contains("aburrid") {
        return Intencion::EstoyCansado;
    }
    if n.contains("respuesta")
        && (n.contains("dime") || n.contains("dame") || n.contains("cual es"))
    {
        return Intencion::PedirRespuesta;
    }
    if n.contains("ayuda")
        || n.contains("pista")
        || n.contains("ayudame")
        || n.contains("como lo hago")
        || n.contains("como se hace")
    {
        return Intencion::PedirAyuda;
    }
    if n.contains("repite")
        || n.contains("repetir")
        || n.contains("otra vez el")
        || n.contains("lee") && n.contains("pregunta")
    {
        return Intencion::RepetirEnunciado;
    }
    if n.contains("no entiendo nada")
        || n.contains("muy dificil")
        || n.contains("no entiendo")
        || (es_no_se(texto) && !pregunta)
    {
        return Intencion::NoEntiendoNada;
    }
    if pide_significado || (pregunta && nombra_termino(texto)) {
        return Intencion::AclararPalabra;
    }
    let palabras = n.split_whitespace().count();
    if !pregunta
        && leer_fraccion(texto).is_some()
        && (palabras <= 3 || texto.contains('/'))
        && palabras <= 6
    {
        return Intencion::RespuestaAlEjercicio;
    }
    Intencion::Charla
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx(tamizaje: bool) -> ContextoChat {
        ContextoChat {
            momento: "Calentamiento Pregunta 2 de 5".into(),
            enunciado: Some("Simplifica 6/8 hasta su forma más simple.".into()),
            hay_pistas: !tamizaje,
            sin_ayuda: tamizaje,
            en_tamizaje: tamizaje,
            en_pausa: false,
            pausa_restante_s: None,
            terminada: false,
        }
    }

    #[test]
    fn instrucciones_del_modelo_por_etapa() {
        let screening = ctx(true);
        let rules = screening.reglas();
        assert!(rules.contains("This is calentamiento: no help with solving is allowed"));
        assert!(rules.contains("may leave it if overwhelmed"));
        // El modelo repite lo que lee: solo la palabra que el Alumno ya oyó.
        assert!(!rules.contains("screening"));
        assert!(rules.contains("Do not call pose_exercise or check_answer"));
        assert!(rules.contains("different result from the current exercise"));
        // The session is the engine's to end: the model never closes it.
        assert!(rules.contains(
            "The session is not over until the session engine ends it. Never say goodbye"
        ));
        assert!(!rules.contains("The session has ended"));
        // The model sets no exercise of its own and does not go back to an earlier step.
        assert!(rules.contains(
            "Set no task of your own: never ask the student to count, compute or solve anything"
        ));
        assert!(rules.contains("the only step there is, is the current one"));
        // Student-facing data is not translated or copied into the policy.
        assert!(!rules.contains(screening.enunciado.as_ref().unwrap()));
        let mut simulation = ctx(true);
        simulation.en_tamizaje = false;
        assert!(simulation
            .reglas()
            .contains("This is a simulation: no help"));
        assert!(!simulation.reglas().contains("may leave it"));
        assert!(ctx(false).reglas().contains("the system supplies the hint"));
        let mut rest = ctx(false);
        rest.hay_pistas = false;
        rest.en_pausa = true;
        rest.pausa_restante_s = Some(90);
        assert!(rest
            .reglas()
            .contains("active break (1 min 30 s remaining)"));
        assert!(!rest.reglas().contains("the system supplies the hint"));
        rest.pausa_restante_s = None;
        assert!(rest.reglas().contains("a few minutes remaining"));
        let mut ended = ctx(false);
        ended.hay_pistas = false;
        ended.terminada = true;
        assert!(ended.reglas().contains("The session has ended"));
        assert!(!ended.reglas().contains("The session is not over"));
        assert_eq!(minutos(20), "20 seconds");
        assert_eq!(minutos(60), "1 minute");
        assert_eq!(minutos(120), "2 minutes");
    }

    #[test]
    fn en_la_pausa_ninguna_regla_manda_volver_a_un_ejercicio() {
        let mut pausa = ctx(false);
        pausa.en_pausa = true;
        pausa.pausa_restante_s = Some(240);
        // Como lo arma el motor: en la pausa no hay enunciado ni pistas.
        pausa.enunciado = None;
        pausa.hay_pistas = false;
        let reglas = pausa.reglas();
        // Lo que con un ejercicio en pantalla manda volver a él, o lo da por abierto.
        for frase in [
            "return to the exercise",
            "return naturally to it",
            "the current exercise",
            "the only step there is",
            "ask them to repeat it",
            "the system supplies the hint",
        ] {
            assert!(!reglas.contains(frase), "{frase}: {reglas}");
            assert!(ctx(false).reglas().contains(frase), "{frase}");
        }
        assert!(reglas.contains(
            "never name, repeat or go back to an exercise or a question, and never announce that work resumes"
        ));
        assert!(reglas.contains("No exercise is open during the break"));
        assert!(reglas.contains("keep it for after the break"));
        // Lo que vale siempre sigue ahí: la sesión no la cierra el modelo, ni propone tareas.
        assert!(reglas.contains(REGLA_NO_TERMINA));
        assert!(reglas.contains(REGLA_CANSANCIO));
        assert!(reglas.contains("Set no task of your own"));
        assert!(reglas.contains("do not call pose_exercise or check_answer"));
        // Fuera de la pausa, las reglas son las de siempre.
        assert!(!ctx(false).reglas().contains("active break"));
        // En el Tamizaje con pausa también mandan las de la pausa.
        let mut tamizaje = ctx(true);
        tamizaje.en_pausa = true;
        assert!(!tamizaje.reglas().contains("This is calentamiento"));
        assert!(tamizaje.reglas().contains("active break"));
    }

    #[test]
    fn intenciones() {
        assert_eq!(
            clasificar("que significa simplificar?"),
            Intencion::AclararPalabra
        );
        assert_eq!(
            clasificar("no se, que signfica simplificar?"),
            Intencion::AclararPalabra
        );
        assert_eq!(
            clasificar("qué era el denominador"),
            Intencion::AclararPalabra
        );
        assert_eq!(clasificar("dime la respuesta"), Intencion::PedirRespuesta);
        assert_eq!(clasificar("estoy cansado"), Intencion::EstoyCansado);
        assert_eq!(clasificar("3/4"), Intencion::RespuestaAlEjercicio);
        assert_eq!(clasificar("hola aule"), Intencion::Charla);
        assert_eq!(clasificar("que?"), Intencion::Charla);
        assert_eq!(clasificar("me ayudas?"), Intencion::PedirAyuda);
        assert_eq!(clasificar("linea 1 linea 2"), Intencion::Charla);
        assert_eq!(clasificar("es 12"), Intencion::RespuestaAlEjercicio);
        // Un artículo no hace de una frase una respuesta.
        assert_eq!(clasificar("tengo una duda"), Intencion::Charla);
        assert_eq!(clasificar("espera un momento"), Intencion::Charla);
        assert_eq!(clasificar("dame una pista"), Intencion::PedirAyuda);
        assert_eq!(clasificar("una"), Intencion::RespuestaAlEjercicio);
    }
}
