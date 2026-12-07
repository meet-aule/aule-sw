//! Corrige los casos compartidos de `contracts/math-answers` y compara con lo
//! que ya se sabe de este corrector. Una diferencia nueva, o una que se
//! arregló, hace fallar la prueba y dice qué escribir en `known`.

use aule_core::banco::Forma;
use aule_core::correccion::{corregir, Clave, Veredicto};
use serde_json::Value;

const CORRECTOR: &str = "aule-core";

fn forma(nombre: &str) -> Forma {
    match nombre {
        "any" => Forma::Cualquiera,
        "simplified" => Forma::Simplificada,
        "mixed" => Forma::Mixto,
        "improper" => Forma::Impropia,
        "integer" => Forma::Entero,
        otro => panic!("forma desconocida {otro}"),
    }
}

fn veredicto(v: &Veredicto) -> &'static str {
    match v {
        Veredicto::Correcta => "correct",
        Veredicto::FormaIncorrecta { .. } => "wrong_form",
        Veredicto::Incorrecta => "incorrect",
        Veredicto::Ilegible => "unreadable",
    }
}

#[test]
fn los_casos_compartidos_dan_lo_que_ya_se_sabe() {
    let ruta = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../contracts/math-answers/cases.json"
    );
    let corpus: Value = serde_json::from_str(&std::fs::read_to_string(ruta).unwrap()).unwrap();
    let mut diferencias = Vec::new();
    for caso in corpus["cases"].as_array().unwrap() {
        let id = caso["id"].as_str().unwrap();
        let clave = Clave {
            respuesta: caso["answer"].as_str().unwrap(),
            opciones: &[],
            forma: forma(caso["form"].as_str().unwrap()),
        };
        let dado = veredicto(&corregir(&clave, caso["said"].as_str().unwrap()).veredicto);
        let esperado = caso["known"][CORRECTOR]
            .as_str()
            .unwrap_or_else(|| caso["verdict"].as_str().unwrap());
        if dado != esperado {
            let correcto = caso["verdict"].as_str().unwrap();
            let known = if dado == correcto {
                "quitar".to_string()
            } else {
                format!("\"{dado}\"")
            };
            diferencias.push(format!("{id}: {CORRECTOR} = {known}"));
        }
    }
    assert!(
        diferencias.is_empty(),
        "known de {CORRECTOR} no coincide:\n{}",
        diferencias.join("\n")
    );
}
