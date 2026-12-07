//! Regression tests for fix pull requests, with the real bank.

use aule_core::config::Config;
use aule_core::fecha::ymd;
use aule_core::modelo::{EstadoObjetivo, Objetivo, Perfil, TipoObjetivo};
use aule_core::motor::{Calificacion, Entrada, Mensaje, Motor};
use aule_core::reloj::RelojManual;
use std::sync::Arc;

fn bien() -> Entrada {
    Entrada::Calificada(Calificacion {
        respuesta_correcta: true,
        explicacion_correcta: Some(true),
        ..Default::default()
    })
}

// Regression: #150, the session's length is not named when the engine closes it
#[test]
fn al_llegar_al_maximo_el_cierre_no_nombra_cuanto_dura_la_sesion() {
    let hoy = ymd(2026, 11, 14).unwrap();
    let banco = Arc::new(
        contenido::cargar_validado(std::path::Path::new(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../.test-content/fractions"
        )))
        .expect("banco válido"),
    );
    let reloj = RelojManual::new();
    let mut perfil = Perfil::nuevo("Liam", "fútbol", "Ana", hoy);
    perfil.niveles.insert("Fracciones".into(), 3);
    let objetivo = Objetivo {
        id: 1,
        tipo: TipoObjetivo::Tarea,
        curso: "Matemáticas".into(),
        tema: "Fracciones".into(),
        fecha: Some(hoy + time::Duration::days(5)),
        sin_fecha_confirmado: false,
        nivel_objetivo: Some(3),
        tarea_id: None,
        evaluacion_id: None,
        falladas: vec![],
        estado: EstadoObjetivo::Pendiente,
    };
    let config = Config::default();
    let maximo = u64::from(config.sesion_maxima_min);
    let mut m = Motor::new(
        config,
        banco,
        Arc::new(reloj.clone()),
        perfil,
        vec![objetivo],
    );
    let mut dicho: Vec<Mensaje> = Vec::new();
    dicho.extend(m.entrada(Entrada::Comenzar));
    dicho.extend(m.entrada(Entrada::Texto("¡Listo, empecemos!".into())));
    dicho.extend(m.entrada(bien()));

    // The longest session is over: the next answer closes it.
    reloj.avanzar_min(maximo + 1);
    for _ in 0..5 {
        if m.registro().iter().any(|r| r.contains("SES-01")) {
            break;
        }
        dicho.extend(m.entrada(bien()));
    }

    assert!(
        m.registro().iter().any(|r| r.contains("SES-01")),
        "{:?}",
        m.registro()
    );
    let texto = dicho
        .iter()
        .map(|d| d.texto.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    assert!(texto.contains("final de la sesión"), "{texto}");
    assert!(!texto.contains("hora y media"), "{texto}");
}
