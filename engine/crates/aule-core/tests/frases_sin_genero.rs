//! Ninguna pantalla pregunta si quien estudia es niño o niña, así que una frase
//! fija del motor no lo puede dar por hecho. El tutor ya lo tiene en sus
//! instrucciones; el motor le decía «Tranquilo» a una niña.

use std::fs;
use std::path::Path;

/// Palabras que le hablan a quien escucha y cambian con su género.
const LLAMAN: [&str; 4] = ["tranquilo", "bienvenido", "campeón", "cómodo"];
/// Dos palabras seguidas que también lo suponen.
const PARES: [[&str; 2]; 4] = [
    ["listo", "para"],
    ["lista", "para"],
    ["tú", "solo"],
    ["tú", "mismo"],
];
/// Después de una de estas, un adjetivo en -o o en -a habla de quien escucha.
const DE_QUIEN_ESCUCHA: [&str; 6] = ["estás", "estés", "eres", "sientes", "siéntate", "quédate"];
/// Terminan igual y no hablan de nadie.
const NEUTRAS: [&str; 6] = ["ahora", "cada", "como", "cuando", "nunca", "mucho"];

fn supone_genero(antes: &str, palabra: &str) -> bool {
    let adjetivo = palabra.chars().count() > 3
        && palabra.ends_with(['o', 'a'])
        && !palabra.ends_with("ndo")
        && !NEUTRAS.contains(&palabra);
    LLAMAN.contains(&palabra)
        || PARES.contains(&[antes, palabra])
        || (adjetivo && DE_QUIEN_ESCUCHA.contains(&antes))
}

/// Las palabras del código, sin sus comentarios ni sus pruebas: las de una frase
/// quedan seguidas aunque ocupe varias líneas.
fn palabras(codigo: &str) -> Vec<String> {
    let codigo = codigo.split("\n#[cfg(test)]").next().unwrap_or_default();
    codigo
        .lines()
        .filter(|linea| !linea.trim_start().starts_with("//"))
        .flat_map(|linea| linea.split(|letra: char| !letra.is_alphabetic()))
        .filter(|palabra| !palabra.is_empty())
        .map(str::to_lowercase)
        .collect()
}

fn hallazgos(codigo: &str) -> Vec<String> {
    palabras(codigo)
        .windows(2)
        .filter(|par| supone_genero(&par[0], &par[1]))
        .map(|par| par.join(" "))
        .collect()
}

#[test]
fn ninguna_frase_fija_del_motor_supone_el_genero_de_quien_escucha() {
    let fuentes = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut revisadas = 0;
    let mut mal = Vec::new();
    for archivo in fs::read_dir(fuentes).unwrap() {
        let ruta = archivo.unwrap().path();
        if ruta.extension().is_some_and(|tipo| tipo == "rs") {
            revisadas += 1;
            let nombre = ruta.file_name().unwrap().to_string_lossy().into_owned();
            let encontradas = hallazgos(&fs::read_to_string(&ruta).unwrap());
            mal.extend(
                encontradas
                    .into_iter()
                    .map(|frase| format!("{nombre}: {frase}")),
            );
        }
    }
    assert!(revisadas > 10, "se leyeron {revisadas} archivos");
    assert!(mal.is_empty(), "se escriben sin género: {mal:#?}");
}

#[test]
fn se_reconocen_las_frases_que_lo_suponian() {
    for frase in [
        "\"Pregunta nueva. Tranquilo, con calma.\"",
        "\"¡Te fue muy bien! Estás listo para tu Evaluación.\"",
        "\"Ahora Demo domina las fracciones y ya está listo para la evaluación.\"",
        "\"Hazlos tú solo; yo reviso cada respuesta.\"",
        "\"Si estás \\\n         nervioso\"",
        "\"Siéntate cómodo y pon las manos en tu barriga.\"",
    ] {
        assert!(!hallazgos(frase).is_empty(), "{frase}");
    }
    for frase in [
        "\"Si sigues pensando, te espero. ¿Estás comparando dos barras?\"",
        "\"¿La haces tú o la vemos juntos? Yo recuerdo los pasos y tú hazlo.\"",
        "// Tranquilo: un comentario no se dice.",
        "\"¡Listo, seguimos!\"\n#[cfg(test)]\nmod tests { \"Estás listo\" }",
    ] {
        assert!(hallazgos(frase).is_empty(), "{frase}");
    }
}
