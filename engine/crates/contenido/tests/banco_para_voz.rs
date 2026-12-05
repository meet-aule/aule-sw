//! El banco se dice en voz alta: ningún texto pide escribir, apretar o hacer
//! clic, ni habla de una duración de sesión o de un enlace. "Cómo se escribe"
//! enseña la notación y sí vale.

use std::fs;

const NO_PARA_VOZ: [&str; 12] = [
    "escribe",
    "escríbe",
    "escríbel",
    "escribir",
    "aprieta",
    "presiona",
    "haz clic",
    "botón",
    "recuadro",
    "whatsapp",
    "hora y media",
    "http",
];

fn directorio_del_banco() -> std::path::PathBuf {
    std::env::var_os("AULE_CONTENT_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            std::path::PathBuf::from(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../../.test-content"
            ))
        })
        .join("fractions")
}

#[test]
fn ningun_texto_del_banco_pide_escribir_ni_apretar() {
    let mut marcados = Vec::new();
    for entrada in fs::read_dir(directorio_del_banco()).expect("la carpeta del banco") {
        let ruta = entrada.expect("un archivo").path();
        if ruta.extension().is_none_or(|ext| ext != "toml") {
            continue;
        }
        let texto = fs::read_to_string(&ruta).expect("un archivo legible");
        for (n, linea) in texto.lines().enumerate() {
            let baja = linea
                .to_lowercase()
                .replace("se escribe", "")
                .replace("leer, escribir", "");
            if let Some(palabra) = NO_PARA_VOZ.iter().find(|p| baja.contains(*p)) {
                marcados.push(format!("{}:{}: {palabra}", ruta.display(), n + 1));
            }
        }
    }
    assert!(
        marcados.is_empty(),
        "textos que no sirven en una sesión por voz:\n{}",
        marcados.join("\n")
    );
}

#[test]
fn las_pistas_compartidas_conservan_el_contexto_del_problema() {
    use aule_core::banco::Grafico;

    let banco = contenido::cargar_validado(&directorio_del_banco()).unwrap();
    // Each of these variants changes the objects being counted. The same
    // spoken hints and picture serve all variants of a given exercise.
    for (id, ajenas) in [
        ("n2-e06", &["canicas", "azules"][..]),
        ("n5-e05", &["figuritas", "regaló"][..]),
        (
            "n5-e06",
            &["soles", "libro", "polo", "gastó", "gastado"][..],
        ),
    ] {
        let ejercicio = banco
            .niveles
            .iter()
            .flat_map(|n| &n.ejercicios)
            .find(|e| e.id == id)
            .unwrap();
        let enunciado = ejercicio.enunciado_para(Some("cocina"));
        assert_ne!(enunciado, ejercicio.enunciado);
        let pista = ejercicio.pista_grafica.as_ref().unwrap();
        let mut textos: Vec<&str> = ejercicio.pistas.iter().map(String::as_str).collect();
        textos.push(&pista.texto);
        match &pista.grafico {
            Grafico::Conjunto { icono, .. } => assert!(icono.is_none(), "{id}: {enunciado}"),
            Grafico::Barras { filas } => {
                textos.extend(filas.iter().filter_map(|f| f.etiqueta.as_deref()))
            }
            _ => {}
        }
        for texto in textos {
            assert!(
                !ajenas.iter().any(|p| texto.contains(p)),
                "{enunciado} / {texto}"
            );
        }
    }
}
