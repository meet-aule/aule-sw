//! Forma de los gráficos del banco: lo que la validación exige de cada uno.

use aule_core::banco::Grafico;
use aule_core::fraccion::Fraccion;

/// Problemas de forma en un gráfico (para la validación del banco).
pub fn problemas(g: &Grafico) -> Vec<String> {
    let mut v = vec![];
    match g {
        Grafico::Barra {
            partes, sombreadas, ..
        }
        | Grafico::Circulo { partes, sombreadas } => {
            if *partes == 0 || *partes > 24 {
                v.push(format!("partes fuera de rango: {partes}"));
            }
            if sombreadas > partes {
                v.push(format!("{sombreadas} sombreadas de {partes} partes"));
            }
        }
        Grafico::Barras { filas } => {
            if filas.is_empty() || filas.len() > 5 {
                v.push("barras: entre 1 y 5 filas".into());
            }
            for f in filas {
                if f.partes == 0 || f.sombreadas > f.partes || f.partes > 24 {
                    v.push(format!("fila inválida {}/{}", f.sombreadas, f.partes));
                }
            }
        }
        Grafico::Circulos { partes, sombreadas } => {
            if *partes == 0 || sombreadas.div_ceil(*partes) > 4 {
                v.push("círculos: máximo 4 círculos".into());
            }
        }
        Grafico::Recta {
            desde,
            hasta,
            divisiones,
            marca,
            ..
        } => {
            if hasta <= desde || *divisiones == 0 || (hasta - desde) as u32 * divisiones > 40 {
                v.push("recta: rango o divisiones inválidos".into());
            }
            if let Some(m) = marca {
                match m.parse::<Fraccion>() {
                    Ok(f) => {
                        if f < Fraccion::entero(*desde) || f > Fraccion::entero(*hasta) {
                            v.push(format!("recta: marca {m} fuera de rango"));
                        }
                    }
                    Err(e) => v.push(format!("recta: marca '{m}' no es fracción: {e}")),
                }
            }
        }
        Grafico::Conjunto {
            total, marcados, ..
        } => {
            if *total == 0 || *total > 30 || marcados > total {
                v.push(format!("conjunto inválido {marcados}/{total}"));
            }
        }
    }
    v
}
