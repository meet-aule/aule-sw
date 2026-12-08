//! El evaluador del contenido (`aule_core::expr`) contra una referencia escrita
//! aquí, en decenas de miles de expresiones de una semilla fija.
//!
//! `check-content` lo corre sobre cada `verificar` del banco: una respuesta que
//! el banco guarda es tan correcta como esta aritmética. La referencia no
//! comparte código con él: las expresiones se generan como árboles, se escriben
//! como podría escribirlas un autor y se calculan desde el árbol, nunca desde el
//! texto, con fracciones exactas de enteros de 128 bits. Un lector propio, que
//! sube por precedencias en vez de bajar por reglas, lee cualquier texto de
//! vuelta a un árbol. En cada caso:
//!
//! - un valor es el exacto, en su mínima expresión y con el denominador positivo;
//! - una comparación se decide con los valores exactos;
//! - una división entre cero, y un texto que no es una expresión ni una
//!   comparación de dos, se rechazan;
//! - nada entra en pánico;
//! - un número que las fracciones de 64 bits del evaluador no pueden guardar se
//!   rechaza, nunca da la vuelta. Si todo valor del camino cabe en 31 bits (o en
//!   63 sin divisiones), ningún producto de dos se desborda y el valor se debe
//!   dar; más allá, rechazar está permitido y un valor equivocado no.

use aule_core::expr::{evaluar, Valor};
use std::panic::catch_unwind;

/// Un generador pequeño con semilla fija: los mismos casos en cada corrida.
struct Azar(u64);

impl Azar {
    fn siguiente(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn menor_que(&mut self, tope: u64) -> u64 {
        self.siguiente() % tope
    }

    fn uno_en(&mut self, n: u64) -> bool {
        self.menor_que(n) == 0
    }

    fn uno_de<T: Copy>(&mut self, opciones: &[T]) -> T {
        opciones[self.menor_que(opciones.len() as u64) as usize]
    }
}

// La referencia ----------------------------------------------------------------

/// El literal más grande con que calcula la referencia.
const MAYOR_LITERAL: u128 = 10u128.pow(30);

/// Un valor exacto, en su mínima expresión y con el denominador positivo.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Exacta {
    num: i128,
    den: i128,
}

impl Exacta {
    /// None si el numerador o el denominador necesitan más de 128 bits.
    fn nueva(num: Option<i128>, den: Option<i128>) -> Option<Self> {
        let (num, den) = (num?, den?);
        let (mut a, mut b) = (num.unsigned_abs(), den.unsigned_abs());
        while b != 0 {
            (a, b) = (b, a % b);
        }
        let mcd = i128::try_from(a).ok()?;
        let signo = den.signum();
        Some(Exacta {
            num: (num / mcd).checked_mul(signo)?,
            den: (den / mcd).checked_mul(signo)?,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Op {
    Mas,
    Menos,
    Por,
    Entre,
}

/// Por qué un caso no tiene valor.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SinValor {
    /// Divide entre cero en algún punto: el evaluador lo debe rechazar.
    EntreCero,
    /// Un valor del camino necesita más de 128 bits, o un literal pasa de
    /// `MAYOR_LITERAL`: la referencia no lo sabe, y solo un pánico falla.
    FueraDeAlcance,
}

fn operar(op: Op, a: Exacta, b: Exacta) -> Result<Exacta, SinValor> {
    let por = |x: i128, y: i128| x.checked_mul(y);
    let cruzados = || Some((por(a.num, b.den)?, por(b.num, a.den)?));
    let valor = match op {
        Op::Mas => Exacta::nueva(
            cruzados().and_then(|(x, y)| x.checked_add(y)),
            por(a.den, b.den),
        ),
        Op::Menos => Exacta::nueva(
            cruzados().and_then(|(x, y)| x.checked_sub(y)),
            por(a.den, b.den),
        ),
        Op::Por => Exacta::nueva(por(a.num, b.num), por(a.den, b.den)),
        Op::Entre if b.num == 0 => return Err(SinValor::EntreCero),
        Op::Entre => Exacta::nueva(por(a.num, b.den), por(a.den, b.num)),
    };
    valor.ok_or(SinValor::FueraDeAlcance)
}

#[derive(Clone, Debug, PartialEq)]
enum Arbol {
    Numero(u128),
    Negativo(Box<Arbol>),
    Operacion(Op, Box<Arbol>, Box<Arbol>),
}

/// El valor exacto de un árbol, el mayor numerador o denominador del camino y
/// si divide.
#[derive(Clone, Copy, Debug)]
struct Calculo {
    valor: Exacta,
    mayor: u128,
    divide: bool,
}

impl Calculo {
    /// Si el evaluador debe dar el valor: con todo valor del camino en 31 bits
    /// ningún producto de dos pasa de 62, y sin divisiones todo valor es un
    /// entero que una fracción de 64 bits guarda tal cual.
    fn al_alcance(&self) -> bool {
        self.mayor <= i32::MAX as u128 || (!self.divide && self.mayor <= i64::MAX as u128)
    }
}

fn calcular(arbol: &Arbol) -> Result<Calculo, SinValor> {
    match arbol {
        Arbol::Numero(n) if *n > MAYOR_LITERAL => Err(SinValor::FueraDeAlcance),
        Arbol::Numero(n) => Ok(Calculo {
            valor: Exacta {
                num: *n as i128,
                den: 1,
            },
            mayor: *n,
            divide: false,
        }),
        Arbol::Negativo(adentro) => {
            let c = calcular(adentro)?;
            let num = c.valor.num.checked_neg().ok_or(SinValor::FueraDeAlcance)?;
            Ok(Calculo {
                valor: Exacta { num, ..c.valor },
                ..c
            })
        }
        Arbol::Operacion(op, izquierda, derecha) => {
            // Los dos lados primero: una división entre cero lo es aunque otro
            // valor quede fuera del alcance de la referencia.
            let (izquierda, derecha) = (calcular(izquierda), calcular(derecha));
            let entre_cero = matches!(derecha, Ok(d) if *op == Op::Entre && d.valor.num == 0);
            if entre_cero
                || matches!(izquierda, Err(SinValor::EntreCero))
                || matches!(derecha, Err(SinValor::EntreCero))
            {
                return Err(SinValor::EntreCero);
            }
            let (izquierda, derecha) = (izquierda?, derecha?);
            let valor = operar(*op, izquierda.valor, derecha.valor)?;
            let mayor = izquierda
                .mayor
                .max(derecha.mayor)
                .max(valor.num.unsigned_abs())
                .max(valor.den.unsigned_abs());
            Ok(Calculo {
                valor,
                mayor,
                divide: izquierda.divide || derecha.divide || *op == Op::Entre,
            })
        }
    }
}

fn comparar(op: &str, a: Exacta, b: Exacta) -> Option<bool> {
    let (x, y) = (a.num.checked_mul(b.den)?, b.num.checked_mul(a.den)?);
    Some(match op {
        "<" => x < y,
        ">" => x > y,
        "<=" => x <= y,
        ">=" => x >= y,
        _ => x == y,
    })
}

/// Lo que dice un texto: un número, o una comparación de dos.
#[derive(Clone, Debug, PartialEq)]
enum Escrito {
    Numero(Arbol),
    Comparacion(Arbol, &'static str, Arbol),
}

/// Lo que el evaluador debe responder a un texto.
#[derive(Debug)]
enum Esperado {
    Valor(Calculo),
    Verdad {
        cierta: bool,
        al_alcance: bool,
    },
    Rechazo,
    /// Fuera del alcance de la referencia: solo un pánico falla.
    Cualquiera,
}

/// Lo que se espera de un texto, de cómo lo lee la referencia (None: no es una
/// expresión).
fn esperado(escrito: Option<&Escrito>) -> Esperado {
    match escrito {
        None => Esperado::Rechazo,
        Some(Escrito::Numero(arbol)) => match calcular(arbol) {
            Ok(c) => Esperado::Valor(c),
            Err(SinValor::EntreCero) => Esperado::Rechazo,
            Err(SinValor::FueraDeAlcance) => Esperado::Cualquiera,
        },
        Some(Escrito::Comparacion(izquierda, op, derecha)) => {
            match (calcular(izquierda), calcular(derecha)) {
                (Err(SinValor::EntreCero), _) | (_, Err(SinValor::EntreCero)) => Esperado::Rechazo,
                (Ok(a), Ok(b)) => match comparar(op, a.valor, b.valor) {
                    Some(cierta) => Esperado::Verdad {
                        cierta,
                        al_alcance: a.al_alcance() && b.al_alcance(),
                    },
                    None => Esperado::Cualquiera,
                },
                _ => Esperado::Cualquiera,
            }
        }
    }
}

// El lector de la referencia ----------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
enum Pieza {
    Numero(u128),
    Signo(Op),
    Abre,
    Cierra,
    Compara(&'static str),
}

/// Lee un texto con la gramática del evaluador (enteros, `+ - * / × ÷`, menos
/// delante de un número, un paréntesis u otro menos, paréntesis y a lo más una
/// comparación), por otro camino. None si no es una expresión ni una
/// comparación de dos.
fn leer(texto: &str) -> Option<Escrito> {
    let mut piezas = Vec::new();
    let mut letras = texto.chars().peekable();
    while let Some(c) = letras.next() {
        let pieza = match c {
            c if c.is_whitespace() => continue,
            '0'..='9' => {
                let mut valor = c.to_digit(10).map(u128::from);
                while let Some(cifra) = letras.peek().and_then(|d| d.to_digit(10)) {
                    letras.next();
                    valor = valor.and_then(|v| v.checked_mul(10)?.checked_add(u128::from(cifra)));
                }
                // Uno más largo que la referencia queda fuera de su alcance.
                Pieza::Numero(valor.filter(|v| *v <= MAYOR_LITERAL).unwrap_or(u128::MAX))
            }
            '+' => Pieza::Signo(Op::Mas),
            '-' => Pieza::Signo(Op::Menos),
            '*' | '×' => Pieza::Signo(Op::Por),
            '/' | '÷' => Pieza::Signo(Op::Entre),
            '(' => Pieza::Abre,
            ')' => Pieza::Cierra,
            '<' | '>' if letras.peek() == Some(&'=') => {
                letras.next();
                Pieza::Compara(if c == '<' { "<=" } else { ">=" })
            }
            '<' => Pieza::Compara("<"),
            '>' => Pieza::Compara(">"),
            '=' => Pieza::Compara("="),
            _ => return None,
        };
        piezas.push(pieza);
    }
    let comparaciones: Vec<usize> = (0..piezas.len())
        .filter(|&i| matches!(piezas[i], Pieza::Compara(_)))
        .collect();
    match comparaciones[..] {
        [] => Some(Escrito::Numero(completo(&piezas)?)),
        [en] => {
            let Pieza::Compara(op) = piezas[en] else {
                unreachable!()
            };
            Some(Escrito::Comparacion(
                completo(&piezas[..en])?,
                op,
                completo(&piezas[en + 1..])?,
            ))
        }
        _ => None,
    }
}

/// El árbol de todas las piezas, o None si sobran o faltan.
fn completo(piezas: &[Pieza]) -> Option<Arbol> {
    let mut lector = Lector { piezas, en: 0 };
    let arbol = lector.expresion(1)?;
    (lector.en == piezas.len()).then_some(arbol)
}

struct Lector<'a> {
    piezas: &'a [Pieza],
    en: usize,
}

impl Lector<'_> {
    /// Las operaciones de precedencia `desde` o mayor, de izquierda a derecha.
    fn expresion(&mut self, desde: u8) -> Option<Arbol> {
        let mut arbol = self.operando()?;
        while let Some(&Pieza::Signo(op)) = self.piezas.get(self.en) {
            let precedencia = if matches!(op, Op::Mas | Op::Menos) {
                1
            } else {
                2
            };
            if precedencia < desde {
                break;
            }
            self.en += 1;
            let derecha = self.expresion(precedencia + 1)?;
            arbol = Arbol::Operacion(op, Box::new(arbol), Box::new(derecha));
        }
        Some(arbol)
    }

    fn operando(&mut self) -> Option<Arbol> {
        let pieza = *self.piezas.get(self.en)?;
        self.en += 1;
        match pieza {
            Pieza::Numero(n) => Some(Arbol::Numero(n)),
            Pieza::Signo(Op::Menos) => Some(Arbol::Negativo(Box::new(self.operando()?))),
            Pieza::Abre => {
                let adentro = self.expresion(1)?;
                (self.piezas.get(self.en) == Some(&Pieza::Cierra)).then(|| self.en += 1)?;
                Some(adentro)
            }
            _ => None,
        }
    }
}

// Cómo escribe un autor -----------------------------------------------------------

fn precedencia(arbol: &Arbol) -> u8 {
    match arbol {
        Arbol::Operacion(Op::Mas | Op::Menos, ..) => 1,
        Arbol::Operacion(..) => 2,
        _ => 3,
    }
}

/// El árbol como podría escribirlo un autor: con espacios o sin ellos, × o *,
/// ÷ o /, a veces un cero adelante y paréntesis que no cambian nada. Donde leer
/// de izquierda a derecha con la precedencia de siempre daría otro árbol, los
/// paréntesis están siempre: el texto dice exactamente el árbol.
fn escribir(arbol: &Arbol, azar: &mut Azar, texto: &mut String) {
    match arbol {
        Arbol::Numero(n) => {
            if azar.uno_en(25) {
                texto.push('0');
            }
            texto.push_str(&n.to_string());
        }
        Arbol::Negativo(adentro) => {
            texto.push('-');
            espacio(azar, texto);
            // Tras un menos va un número, un paréntesis u otro menos.
            operando(adentro, precedencia(adentro) < 3, azar, texto);
        }
        Arbol::Operacion(op, izquierda, derecha) => {
            let propia = precedencia(arbol);
            operando(izquierda, precedencia(izquierda) < propia, azar, texto);
            espacio(azar, texto);
            texto.push(match op {
                Op::Mas => '+',
                Op::Menos => '-',
                Op::Por => azar.uno_de(&['*', '*', '*', '×']),
                Op::Entre => azar.uno_de(&['/', '/', '/', '÷']),
            });
            espacio(azar, texto);
            // De izquierda a derecha: a la derecha, la misma precedencia va
            // entre paréntesis.
            operando(derecha, precedencia(derecha) <= propia, azar, texto);
        }
    }
}

fn operando(arbol: &Arbol, hacen_falta: bool, azar: &mut Azar, texto: &mut String) {
    if hacen_falta || azar.uno_en(15) {
        texto.push('(');
        espacio(azar, texto);
        escribir(arbol, azar, texto);
        espacio(azar, texto);
        texto.push(')');
    } else {
        escribir(arbol, azar, texto);
    }
}

fn espacio(azar: &mut Azar, texto: &mut String) {
    match azar.menor_que(12) {
        0..=5 => {}
        6..=9 => texto.push(' '),
        10 => texto.push_str("  "),
        _ => texto.push(azar.uno_de(&['\t', '\n', '\u{a0}'])),
    }
}

fn escribir_todo(escrito: &Escrito, azar: &mut Azar) -> String {
    let mut texto = String::new();
    espacio(azar, &mut texto);
    match escrito {
        Escrito::Numero(arbol) => operando(arbol, false, azar, &mut texto),
        Escrito::Comparacion(izquierda, op, derecha) => {
            operando(izquierda, false, azar, &mut texto);
            espacio(azar, &mut texto);
            texto.push_str(op);
            espacio(azar, &mut texto);
            operando(derecha, false, azar, &mut texto);
        }
    }
    espacio(azar, &mut texto);
    texto
}

// Los casos ------------------------------------------------------------------------

fn chico(azar: &mut Azar) -> u128 {
    u128::from(azar.menor_que(13))
}

fn mediano(azar: &mut Azar) -> u128 {
    let tope = azar.uno_de(&[13, 100, 1_000, 10_001]);
    u128::from(azar.menor_que(tope))
}

/// Alrededor de donde se acaban los enteros de 32 y de 64 bits.
const BORDES: [u128; 18] = [
    0,
    1,
    2,
    3,
    7,
    10,
    65_536,
    2_147_483_647,
    2_147_483_648,
    4_294_967_295,
    4_294_967_296,
    // Alrededor de la raíz cuadrada de 2^63.
    3_037_000_499,
    3_037_000_500,
    1_000_000_000_000,
    1_000_000_000_000_000_000,
    4_611_686_018_427_387_904,
    9_223_372_036_854_775_806,
    9_223_372_036_854_775_807,
];

fn borde(azar: &mut Azar) -> u128 {
    azar.uno_de(&BORDES)
}

/// Más de lo que cabe en 64 bits con signo.
const DEMASIADO: [u128; 9] = [
    9_223_372_036_854_775_808,
    9_223_372_036_854_775_809,
    10_000_000_000_000_000_000,
    18_446_744_073_709_551_615,
    // 2^64 y 2^64 + 3: dan la vuelta a 0 y a 3.
    18_446_744_073_709_551_616,
    18_446_744_073_709_551_619,
    100_000_000_000_000_000_000,
    10u128.pow(25),
    MAYOR_LITERAL,
];

/// Un árbol al azar de `hojas` números, que `literal` elige.
fn arbol(azar: &mut Azar, hojas: u64, literal: fn(&mut Azar) -> u128) -> Arbol {
    let nodo = if hojas == 1 {
        Arbol::Numero(literal(azar))
    } else {
        let a_la_izquierda = 1 + azar.menor_que(hojas - 1);
        let op = azar.uno_de(&[Op::Mas, Op::Menos, Op::Por, Op::Entre]);
        let izquierda = arbol(azar, a_la_izquierda, literal);
        let derecha = arbol(azar, hojas - a_la_izquierda, literal);
        Arbol::Operacion(op, Box::new(izquierda), Box::new(derecha))
    };
    if azar.uno_en(10) {
        Arbol::Negativo(Box::new(nodo))
    } else {
        nodo
    }
}

/// Un número de más de 64 bits, solo o junto a uno chico.
fn con_demasiado(azar: &mut Azar) -> Arbol {
    let grande = Arbol::Numero(azar.uno_de(&DEMASIADO));
    if azar.uno_en(3) {
        return grande;
    }
    let chico = Arbol::Numero(chico(azar));
    let op = azar.uno_de(&[Op::Mas, Op::Menos, Op::Por, Op::Entre]);
    let (izquierda, derecha) = if azar.uno_en(2) {
        (grande, chico)
    } else {
        (chico, grande)
    };
    Arbol::Operacion(op, Box::new(izquierda), Box::new(derecha))
}

/// Un lado de una comparación: pequeño, para que la referencia compare en 128 bits.
fn lado(azar: &mut Azar) -> Arbol {
    if azar.uno_en(2) {
        let hojas = 1 + azar.menor_que(6);
        arbol(azar, hojas, chico)
    } else {
        let hojas = 1 + azar.menor_que(4);
        arbol(azar, hojas, mediano)
    }
}

/// Otro árbol del mismo valor, escrito como fracción y a veces sin simplificar:
/// las comparaciones también se prueban entre lados iguales.
fn igual(valor: Exacta, azar: &mut Azar) -> Arbol {
    let k = 1 + u128::from(azar.menor_que(3));
    let num = Arbol::Numero(valor.num.unsigned_abs() * k);
    let den = valor.den.unsigned_abs() * k;
    let fraccion = if den == 1 {
        num
    } else {
        Arbol::Operacion(Op::Entre, Box::new(num), Box::new(Arbol::Numero(den)))
    };
    if valor.num < 0 {
        Arbol::Negativo(Box::new(fraccion))
    } else {
        fraccion
    }
}

const COMPARACIONES: [&str; 5] = ["<", ">", "=", "<=", ">="];

/// Símbolos que la gramática no tiene.
const AJENOS: [char; 40] = [
    '.', ',', '^', '%', 'x', 'X', 'a', 'e', '!', '?', '¿', ';', ':', '_', '#', '$', '@', '~', '&',
    '|', '[', ']', '{', '}', '\'', '"', '\\', '−', '–', '·', '⁄', '∕', '½', '²', '٣', '１', 'π',
    '√', '∞', '\u{200b}',
];

fn insertar(texto: &str, pieza: &str, azar: &mut Azar) -> String {
    let lugares: Vec<usize> = texto
        .char_indices()
        .map(|(i, _)| i)
        .chain([texto.len()])
        .collect();
    let en = azar.uno_de(&lugares);
    format!("{}{pieza}{}", &texto[..en], &texto[en..])
}

/// Un texto que seguro no es una expresión, hecho de una que sí lo es.
fn malformado(azar: &mut Azar) -> String {
    let hojas = 1 + azar.menor_que(6);
    let texto = escribir_todo(&Escrito::Numero(arbol(azar, hojas, chico)), azar);
    let hojas = 1 + azar.menor_que(4);
    let otro = escribir_todo(&Escrito::Numero(arbol(azar, hojas, chico)), azar);
    let comparacion = azar.uno_de(&COMPARACIONES);
    match azar.menor_que(11) {
        // Un paréntesis sin pareja.
        0 => format!("({texto}"),
        1 => format!("{texto})"),
        // Un signo sin número a un lado.
        2 => format!("{texto} {}", azar.uno_de(&["+", "-", "*", "/", "×", "÷"])),
        3 => format!("{}{texto}", azar.uno_de(&["+", "*", "/", "×", "÷"])),
        // Un símbolo que la gramática no tiene, o paréntesis vacíos, en cualquier lugar.
        4 => insertar(&texto, &azar.uno_de(&AJENOS).to_string(), azar),
        5 => insertar(&texto, "()", azar),
        // Dos números sin un signo entre ellos, como el mixto «1 1/2».
        6 if otro.trim_start().starts_with('-') => format!("{texto} ({otro})"),
        6 => format!("{texto} {otro}"),
        // Dos signos seguidos, el segundo no un menos.
        7 => format!(
            "{texto} {}{} {otro}",
            azar.uno_de(&["+", "-", "*", "/"]),
            azar.uno_de(&["+", "*", "/", "×", "÷"])
        ),
        // Dos comparaciones, o una con un lado vacío.
        8 => format!(
            "{texto} {comparacion} {otro} {} 1",
            azar.uno_de(&COMPARACIONES)
        ),
        9 => match azar.menor_que(3) {
            0 => format!("{comparacion} {texto}"),
            1 => format!("{texto} {comparacion}"),
            _ => comparacion.to_string(),
        },
        // Comparaciones que la gramática no tiene.
        _ => format!(
            "{texto} {} {otro}",
            azar.uno_de(&["==", "=<", "=>", "<>", "!=", "≤", "≥", "≠", "< =", "> ="])
        ),
    }
}

/// Un texto al azar con los símbolos de la gramática y algunos que no: el
/// lector de la referencia dice qué debe responder el evaluador.
fn ruido(azar: &mut Azar) -> String {
    const PIEZAS: [&str; 30] = [
        "0",
        "1",
        "2",
        "3",
        "5",
        "7",
        "9",
        "12",
        "60",
        "9999999999",
        " ",
        " ",
        "+",
        "-",
        "-",
        "*",
        "/",
        "×",
        "÷",
        "(",
        "(",
        ")",
        ")",
        "<",
        ">",
        "=",
        "<=",
        ">=",
        ".",
        "x",
    ];
    let largo = azar.menor_que(16);
    (0..largo).map(|_| azar.uno_de(&PIEZAS)).collect()
}

// El juicio ----------------------------------------------------------------------

/// Lo que responde el evaluador, o el mensaje de su pánico.
fn evaluar_sin_panico(texto: &str) -> Result<Result<Valor, String>, String> {
    catch_unwind(|| evaluar(texto)).map_err(|panico| {
        panico
            .downcast_ref::<String>()
            .cloned()
            .or_else(|| panico.downcast_ref::<&str>().map(|s| s.to_string()))
            .unwrap_or_default()
    })
}

/// Numerador y denominador de una fracción del evaluador, leídos de cómo se
/// escribe ("-7/8", "3").
fn partes(fraccion: &str) -> (i128, i128) {
    match fraccion.split_once('/') {
        Some((num, den)) => (num.parse().unwrap(), den.parse().unwrap()),
        None => (fraccion.parse().unwrap(), 1),
    }
}

/// None si el evaluador responde lo que `esperado` permite; si no, qué pasó.
fn juzgar(texto: &str, esperado: &Esperado) -> Option<String> {
    let dado = match evaluar_sin_panico(texto) {
        Ok(dado) => dado,
        Err(panico) => return Some(format!("{texto:?}: entró en pánico ({panico})")),
    };
    let falla = match (esperado, &dado) {
        (Esperado::Cualquiera, _) | (Esperado::Rechazo, Err(_)) => return None,
        (Esperado::Rechazo, Ok(valor)) => format!("debía rechazarse y dio {valor:?}"),
        (Esperado::Valor(c), Ok(Valor::Num(f)))
            if partes(&f.to_string()) == (c.valor.num, c.valor.den) =>
        {
            return None
        }
        (Esperado::Valor(c), Err(_)) if !c.al_alcance() => return None,
        (Esperado::Valor(c), _) => {
            format!("debía dar {}/{} y dio {dado:?}", c.valor.num, c.valor.den)
        }
        (Esperado::Verdad { cierta, .. }, Ok(Valor::Bool(b))) if b == cierta => return None,
        (
            Esperado::Verdad {
                al_alcance: false, ..
            },
            Err(_),
        ) => return None,
        (Esperado::Verdad { cierta, .. }, _) => format!("debía dar {cierta} y dio {dado:?}"),
    };
    Some(format!("{texto:?}: {falla}"))
}

/// Cuántos casos de cada clase, y qué se les exigió.
#[derive(Default)]
struct Cuenta {
    casos: usize,
    valores_exigidos: usize,
    verdades_exigidas: usize,
    rechazos_exigidos: usize,
    /// Más allá de 64 bits: el valor exacto o un rechazo.
    exacto_o_rechazo: usize,
    /// Fuera del alcance de la referencia: solo que no entre en pánico.
    sin_panico: usize,
}

impl Cuenta {
    fn anotar(&mut self, esperado: &Esperado) {
        self.casos += 1;
        match esperado {
            Esperado::Valor(c) if c.al_alcance() => self.valores_exigidos += 1,
            Esperado::Verdad {
                al_alcance: true, ..
            } => self.verdades_exigidas += 1,
            Esperado::Valor(_) | Esperado::Verdad { .. } => self.exacto_o_rechazo += 1,
            Esperado::Rechazo => self.rechazos_exigidos += 1,
            Esperado::Cualquiera => self.sin_panico += 1,
        }
    }
}

// Regression: #523. A number beyond 64 bits wrapped around in a release build
// (18446744073709551619 read as 3) and panicked in a debug one.
#[test]
fn cada_expresion_generada_da_su_valor_exacto_o_se_rechaza() {
    let mut azar = Azar(0x5eed_e4a1);
    let mut fallas = Vec::new();
    let mut total = 0;
    // Clase, casos y cómo se hace cada uno. Las que generan árboles los
    // mantienen dentro de 128 bits: n hojas de hasta M no pasan de 2^(n-1)·M^n.
    type Caso = fn(&mut Azar) -> (Option<Escrito>, String);
    let clases: [(&str, usize, Caso); 7] = [
        ("números de 0 a 12, hasta 10", 30_000, |azar| {
            let hojas = 1 + azar.menor_que(10);
            let escrito = Escrito::Numero(arbol(azar, hojas, chico));
            let texto = escribir_todo(&escrito, azar);
            (Some(escrito), texto)
        }),
        ("números de hasta 10^4, hasta 8", 10_000, |azar| {
            let hojas = 1 + azar.menor_que(8);
            let escrito = Escrito::Numero(arbol(azar, hojas, mediano));
            let texto = escribir_todo(&escrito, azar);
            (Some(escrito), texto)
        }),
        ("bordes de 32 y 64 bits, uno o dos", 4_000, |azar| {
            let hojas = 1 + azar.menor_que(2);
            let escrito = Escrito::Numero(arbol(azar, hojas, borde));
            let texto = escribir_todo(&escrito, azar);
            (Some(escrito), texto)
        }),
        ("más de 64 bits", 2_000, |azar| {
            let escrito = Escrito::Numero(con_demasiado(azar));
            let texto = escribir_todo(&escrito, azar);
            (Some(escrito), texto)
        }),
        ("comparaciones", 10_000, |azar| {
            let izquierda = lado(azar);
            let op = azar.uno_de(&COMPARACIONES);
            // Un tercio de las veces, el otro lado vale lo mismo.
            let derecha = match calcular(&izquierda) {
                Ok(c) if azar.uno_en(3) => igual(c.valor, azar),
                _ => lado(azar),
            };
            let escrito = Escrito::Comparacion(izquierda, op, derecha);
            let texto = escribir_todo(&escrito, azar);
            (Some(escrito), texto)
        }),
        ("malformados", 10_000, |azar| (None, malformado(azar))),
        ("ruido", 20_000, |azar| {
            let texto = ruido(azar);
            (leer(&texto), texto)
        }),
    ];
    for (clase, casos, caso) in clases {
        let mut cuenta = Cuenta::default();
        for _ in 0..casos {
            let (escrito, texto) = caso(&mut azar);
            // Lo que se generó se lee de vuelta tal cual: el texto dice el árbol.
            assert_eq!(
                leer(&texto),
                escrito,
                "la referencia no lee lo que escribió: {texto:?}"
            );
            let esperado = esperado(escrito.as_ref());
            if clase != "ruido" {
                assert!(
                    !matches!(esperado, Esperado::Cualquiera),
                    "{texto:?} queda fuera del alcance de la referencia"
                );
            }
            cuenta.anotar(&esperado);
            fallas.extend(juzgar(&texto, &esperado));
        }
        eprintln!(
            "{clase}: {} casos; {} valores y {} comparaciones exigidos, {} rechazos exigidos, \
             {} más allá de 64 bits (exacto o rechazo), {} solo sin pánico",
            cuenta.casos,
            cuenta.valores_exigidos,
            cuenta.verdades_exigidas,
            cuenta.rechazos_exigidos,
            cuenta.exacto_o_rechazo,
            cuenta.sin_panico
        );
        total += cuenta.casos;
    }
    assert_eq!(total, 86_000);
    assert!(
        fallas.is_empty(),
        "{} de {total} casos fallaron; los primeros:\n{}",
        fallas.len(),
        fallas
            .iter()
            .take(30)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    );
}

// Regression: #523, the 64-bit edges at the end of the list.
/// Casos escritos a mano: lo que un autor escribe, cada forma de rechazo y los
/// bordes de 64 bits. "error" es un rechazo; "true" y "false", una comparación.
#[test]
fn lo_que_escribe_un_autor_se_lee_como_quiso_decir() {
    let casos: &[(&str, &str)] = &[
        // Precedencia, y de izquierda a derecha.
        ("2 + 3 * 4", "14"),
        ("(2 + 3) * 4", "20"),
        ("10 - 4 - 3", "3"),
        ("10 - (4 - 3)", "9"),
        ("24 / 4 / 2", "3"),
        ("24 / (4 / 2)", "12"),
        ("2 * 3 / 4", "3/2"),
        ("1 / 2 * 4", "2"),
        ("3/4 + 1/6", "11/12"),
        ("1 - 2/5 - 1/5", "2/5"),
        ("(2/3) * 12", "8"),
        // Signos.
        ("-3", "-3"),
        ("-3/4", "-3/4"),
        ("3/-4", "-3/4"),
        ("2 * -3", "-6"),
        ("2 - -3", "5"),
        ("--3", "3"),
        ("-(1 + 2) * 3", "-9"),
        ("1 - 1", "0"),
        ("0 * -5", "0"),
        // Formas de escribir.
        ("3 × 4 ÷ 6", "2"),
        ("  7  ", "7"),
        ("007", "7"),
        ("3\t+\u{a0}4", "7"),
        ("((((1))))", "1"),
        // En su mínima expresión, con el signo arriba.
        ("6/8", "3/4"),
        ("-6/-8", "3/4"),
        ("6/-8", "-3/4"),
        ("4/2", "2"),
        ("0/5", "0"),
        // Comparaciones, por valor.
        ("2/3 > 3/5", "true"),
        ("1/2 = 2/4", "true"),
        ("1/2 = 1/3", "false"),
        ("1/2 <= 2/4", "true"),
        ("1/2 >= 3/4", "false"),
        ("1/2 < 1/2", "false"),
        ("-1/2 < 0", "true"),
        ("3 > 2 + 1", "false"),
        ("2 + 1 >= 3", "true"),
        // La división entre cero, dondequiera que esté.
        ("1/0", "error"),
        ("0/0", "error"),
        ("1/(2 - 2)", "error"),
        ("0 * (1/0)", "error"),
        ("1/0 > 1", "error"),
        ("1 < 1/0", "error"),
        // Lo que no es una expresión.
        ("", "error"),
        ("   ", "error"),
        ("1 1/2", "error"),
        ("0.5", "error"),
        ("0,5", "error"),
        ("2(3)", "error"),
        ("(2)(3)", "error"),
        ("2^3", "error"),
        ("50%", "error"),
        ("3 : 4", "error"),
        ("3 − 4", "error"),
        ("+3", "error"),
        ("3 +", "error"),
        ("3 + * 4", "error"),
        ("(3", "error"),
        ("3)", "error"),
        ("()", "error"),
        ("1 < 2 < 3", "error"),
        ("1 == 1", "error"),
        ("1 =< 2", "error"),
        ("1 => 2", "error"),
        ("1 != 2", "error"),
        ("< 1", "error"),
        ("1 <", "error"),
        ("1 ≤ 2", "error"),
        ("x + 1", "error"),
        // Más allá de 64 bits: se rechaza, nunca da la vuelta.
        ("9223372036854775807", "9223372036854775807"),
        ("-9223372036854775807", "-9223372036854775807"),
        ("9223372036854775807 > 9223372036854775806", "true"),
        ("3037000499 * 3037000499", "9223372030926249001"),
        ("9223372036854775807 / 9223372036854775807", "1"),
        ("1/3037000500 - 1/3037000500", "0"),
        (
            "1/9223372036854775807 + 1/9223372036854775807",
            "2/9223372036854775807",
        ),
        ("9223372036854775808", "error"),
        ("18446744073709551619", "error"),
        ("99999999999999999999", "error"),
        ("9223372036854775807 + 1", "error"),
        ("-9223372036854775807 - 1", "error"),
        ("3037000500 * 3037000500", "error"),
        ("4294967296 * 4294967296", "error"),
        ("1/4294967296 * 1/4294967296", "error"),
        ("4611686018427387904 * 2 / 2", "error"),
    ];
    let mut fallas = Vec::new();
    for (texto, esperado) in casos {
        let dado = match evaluar_sin_panico(texto) {
            Err(panico) => format!("pánico ({panico})"),
            Ok(Err(_)) => "error".to_string(),
            Ok(Ok(Valor::Num(f))) => f.to_string(),
            Ok(Ok(Valor::Bool(b))) => b.to_string(),
        };
        if dado != *esperado {
            fallas.push(format!("{texto:?}: dio {dado}, se esperaba {esperado}"));
        }
    }
    assert!(
        fallas.is_empty(),
        "{} de {} fallaron:\n{}",
        fallas.len(),
        casos.len(),
        fallas.join("\n")
    );
}

// Regression: #523. 100,000 nested parentheses overflowed the stack.
/// El evaluador lee los paréntesis y los menos anidados recursivamente: un
/// anidamiento más hondo del que permite se rechaza en vez de agotar la pila.
#[test]
fn un_anidamiento_muy_hondo_se_rechaza_sin_agotar_la_pila() {
    let hondo = 100_000;
    let parentesis = format!("{}1{}", "(".repeat(hondo), ")".repeat(hondo));
    assert!(evaluar(&parentesis).is_err());
    assert!(evaluar(&format!("{}1", "-".repeat(hondo))).is_err());
    assert!(evaluar(&format!("1 < {parentesis}")).is_err());
    // El límite: cien niveles se leen, ciento uno no.
    let anidado = |n: usize| format!("{}1{}", "(-".repeat(n), ")".repeat(n));
    assert_eq!(evaluar(&anidado(50)).unwrap(), evaluar("1").unwrap());
    assert!(evaluar(&anidado(51)).is_err());
    // Lo que escribe un autor queda muy por debajo.
    let parentesis = format!("{}1/2{}", "(".repeat(32), ")".repeat(32));
    assert_eq!(evaluar(&parentesis).unwrap(), evaluar("1/2").unwrap());
    let menos = format!("{}1/2", "-".repeat(32));
    assert_eq!(evaluar(&menos).unwrap(), evaluar("1/2").unwrap());
}
