//! The task catalog and the optional teaching program travel separately
//! from the platform. Older catalogs are checked without running them.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path};

use aule_core::texto::normalizar;
use math_check::Heard;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::super::{
    Line,
    answer::{Answer, Said},
    choices, visuals,
};
use super::board::Board;
use crate::learning::{CheckedItem, Skill, is_grade, is_slug};

#[derive(Deserialize)]
pub struct Manifest {
    path: String,
    grades: Vec<String>,
    program: Option<String>,
}

#[derive(Deserialize)]
struct File {
    grado: String,
    tareas: Vec<Task>,
    #[serde(default)]
    rutas: Vec<Guide>,
}

#[derive(Deserialize, Serialize)]
pub(super) struct Task {
    pub id: String,
    pub habilidad: String,
    pub enunciado: String,
    pub respuesta: String,
    #[serde(default)]
    pub opciones: Vec<String>,
    #[serde(default)]
    pub lecturas: Vec<Vec<String>>,
    pub pistas: [String; 2],
    pub solucion: Option<String>,
    #[serde(default)]
    pub reto: bool,
    #[serde(default)]
    abierta: bool,
    criterio: Option<String>,
    #[serde(default)]
    en_casa: bool,
    pub unidad: Option<String>,
    pub en_pantalla: Option<String>,
}

#[derive(Deserialize)]
struct Guide {
    habilidad: String,
    #[serde(default)]
    alias: Vec<String>,
    ejemplo: String,
    error: String,
    pizarra: Board,
}

pub(super) struct Route {
    pub grade: String,
    pub name: String,
    pub aliases: Vec<String>,
    pub example: String,
    pub mistake: String,
    pub board: Value,
    pub tasks: Vec<Task>,
}

#[derive(Deserialize)]
pub(super) struct Program {
    formato: u8,
    idioma: String,
    pub lineas: BTreeMap<String, String>,
    pub lectores: BTreeMap<String, Vec<String>>,
}

#[derive(Default)]
pub struct Bank {
    pub(super) program: Option<Program>,
    pub(super) routes: BTreeMap<String, Route>,
    total: usize,
    eligible: usize,
}

pub(super) fn fits(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control)
}

fn read<T: serde::de::DeserializeOwned>(root: &Path, path: &Path) -> Result<T, String> {
    if path.as_os_str().is_empty() || !path.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err("task path must stay in the package".into());
    }
    let file = root.join(path).canonicalize().map_err(|e| format!("{}: {e}", path.display()))?;
    if !file.starts_with(root) {
        return Err("task path leaves the package".into());
    }
    let bytes = std::fs::read(&file).map_err(|e| format!("{}: {e}", file.display()))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("{}: {e}", file.display()))
}

impl Program {
    pub(super) fn matches(&self, key: &str, normalized: &str) -> bool {
        self.lectores[key].iter().any(|w| normalizar(w) == normalized)
    }

    fn check(&self) -> Result<(), String> {
        if self.formato != 1 || self.idioma != "es-PE" {
            return Err("unsupported practice program".into());
        }
        for key in [
            "offer", "ready", "check", "right", "assisted", "retry", "help", "unsure", "decline", "finish",
            "revisit", "stop", "skip", "confirm",
        ] {
            let slot = match key {
                "offer" => "{skill}",
                "confirm" => "{answer}",
                _ => "",
            };
            // Programs written before the engine could ask back have no such line.
            let valid = self.lineas.get(key).map_or(key == "confirm", |s| {
                fits(s, 220) && s.contains(slot) && !s.replace(slot, "").contains(['{', '}'])
            });
            if !valid {
                return Err(format!("invalid practice line {key}"));
            }
        }
        let mut used = BTreeSet::new();
        for key in [
            "yes",
            "no",
            "next",
            "help",
            "skip",
            "repeat",
            "stop",
            "change",
            "posicion_1",
            "posicion_2",
            "posicion_3",
            "posicion_4",
            "opcion",
            "excluye",
        ] {
            let Some(forms) = self.lectores.get(key) else {
                return Err(format!("missing practice reader {key}"));
            };
            if forms.is_empty()
                || forms.iter().any(|w| {
                    !fits(w, 100)
                        || normalizar(w).is_empty()
                        || (!matches!(key, "opcion" | "excluye") && !used.insert(normalizar(w)))
                })
            {
                return Err(format!("empty or ambiguous practice reader {key}"));
            }
        }
        for keys in [["yes", "no"], ["next", "repeat"]] {
            if choices(&keys.map(|k| self.lectores[k][0].clone())).is_none() {
                return Err("invalid practice buttons".into());
            }
        }
        Ok(())
    }
}

// Match the entire unit, including internal words that can also be
// arithmetic operators. Leave the numeric literal and its sign untouched.
fn without_unit<'a>(words: &'a str, unit: &str) -> &'a str {
    let mut body = words.trim_end_matches(['.', ',', '!']).trim_end();
    for part in unit.split_whitespace().rev() {
        let Some((prefix, last)) = body.rsplit_once(char::is_whitespace) else { return words };
        if !last.eq_ignore_ascii_case(part) && last.to_lowercase() != part.to_lowercase() {
            return words;
        }
        body = prefix.trim_end();
    }
    body
}

impl Task {
    pub fn key(&self) -> String {
        format!("task.{}", self.id.replace('/', "."))
    }

    fn eligible(&self) -> bool {
        !self.abierta && !self.en_casa
    }

    fn canonical(&self) -> &str {
        if self.opciones.is_empty() {
            self.respuesta.strip_prefix("S/").unwrap_or(&self.respuesta).trim()
        } else {
            &self.respuesta
        }
    }

    fn answer(&self) -> Answer<'_> {
        Answer {
            respuesta: self.canonical(),
            opciones: &self.opciones,
            lecturas: &self.lecturas,
            acepta: &[],
        }
    }

    /// The part the unit names, if it does: 8 for "octavos".
    fn part(&self) -> Option<String> {
        let unit = self.unidad.as_ref().filter(|_| self.opciones.is_empty())?;
        let key = self.canonical();
        match math_check::hear_result(&format!("{key} {unit}"), crate::exercise::notation("es")) {
            Heard::Number { text, .. } if !key.contains('/') => Some(text.split_once('/')?.1.to_owned()),
            _ => None,
        }
    }

    /// How many of those parts a number heard is: three for "3/8". Its value
    /// says nothing of them, as "8 cuartos" are not the 2 of a key in "cuartos".
    fn parts<'t>(&self, heard: &'t str) -> Option<&'t str> {
        let (count, part) = heard.split_once('/')?;
        (count.bytes().all(|b| b.is_ascii_digit()) && self.part()? == part).then_some(count)
    }

    fn words<'t>(&self, text: &'t str) -> &'t str {
        let mut words = text.trim();
        if self.opciones.is_empty() {
            words = words.strip_prefix("S/").unwrap_or(words).trim();
            if let Some(unit) = self.unidad.as_ref().filter(|_| self.part().is_none()) {
                words = without_unit(words, unit);
            }
        }
        words
    }

    /// Grades what the rules alone can tell is the answer.
    pub fn grade(&self, text: &str, program: &Program) -> Option<bool> {
        if !self.eligible() {
            return None;
        }
        let (answer, words) = (self.answer(), self.words(text));
        let normalized = normalizar(words);
        let whole = words.split_whitespace().nth(1).is_none()
            || self.opciones.iter().any(|o| o == words)
            || (!self.opciones.is_empty()
                && (self.lecturas.iter().flatten().any(|form| normalizar(form) == normalized)
                    || (1..=4).any(|n| program.matches(&format!("posicion_{n}"), &normalized))));
        // During a conversation a number can be the source of confusion.
        // Require a result before accepting evidence.
        let said = answer.said(words, &program.lectores);
        if !whole && !said.clear {
            None
        } else if let Some(count) = said.result.as_deref().and_then(|heard| self.parts(heard)) {
            answer.right(count)
        } else if whole || self.opciones.is_empty() {
            answer.grade(words, &program.lectores)
        } else {
            answer.right(&said.result?)
        }
    }

    /// The answers a turn may be giving, for when `grade` cannot tell.
    pub fn said(&self, text: &str, program: &Program) -> Said {
        self.answer().said(self.words(text), &program.lectores)
    }

    /// Whether an answer `said` names is right.
    pub fn right(&self, named: &str) -> Option<bool> {
        self.answer().right(self.parts(named).unwrap_or(named))
    }

    /// An answer `said` names, for the voice. It gets every line as written,
    /// and may take "3/8" for a date or "1,250" for thousands. An answer with
    /// marks is said in the option's authored words, or as a number in words.
    pub fn aloud(&self, named: &str) -> String {
        if named.chars().all(|c| c.is_alphabetic() || c.is_ascii_digit() || c == ' ') {
            return named.to_owned();
        }
        let option = self.opciones.iter().position(|o| o == named);
        let authored = option.and_then(|i| self.lecturas.get(i)?.first().cloned());
        authored
            .or_else(|| math_check::say::spanish_number(&named.replace(',', ".")))
            .unwrap_or_else(|| named.to_owned())
    }

    pub fn checked(&self, hints: u8) -> CheckedItem {
        CheckedItem::new(
            &serde_json::to_vec(self).expect("serializable task"),
            "practice-v3",
            i32::from(hints),
        )
    }

    pub fn display(&self) -> &str {
        self.en_pantalla.as_deref().unwrap_or(&self.enunciado)
    }

    pub fn question(&self) -> Line {
        let mut line = Line::fixed(&self.enunciado, visuals::statement(None, self.display()));
        line.choices = choices(&self.opciones);
        line
    }

    fn validate(&self, program: Option<&Program>) -> Result<(), String> {
        let invalid = || format!("invalid practice item {}", self.id);
        if !self.id.split_once('/').is_some_and(|(skill, n)| {
            skill == self.habilidad && n.parse::<u16>().is_ok_and(|i| i > 0 && i.to_string() == n)
        }) || !is_slug(&self.key())
            || !fits(&self.enunciado, 350)
            || !fits(&self.respuesta, 250)
            || self.pistas.iter().any(|s| !fits(s, 250))
            || self.pistas[0] == self.pistas[1]
            || self.abierta && !self.criterio.as_deref().is_some_and(|s| fits(s, 350))
            || self.reto && !self.eligible()
        {
            return Err(invalid());
        }
        if !self.eligible() {
            return Ok(());
        }
        if self.opciones.is_empty() {
            if math_check::parse_rational(&self.canonical().replace(',', ".")).is_none() {
                return Err(format!("non-numeric practice key {}", self.id));
            }
        } else if !(2..=4).contains(&self.opciones.len())
            || !self.opciones.contains(&self.respuesta)
            || self.opciones.iter().collect::<BTreeSet<_>>().len() != self.opciones.len()
        {
            return Err(format!("invalid practice alternatives {}", self.id));
        }
        let Some(program) = program else { return Ok(()) };
        if !self.solucion.as_deref().is_some_and(|s| fits(s, 320))
            || self.question().show.is_none()
            || (!self.opciones.is_empty() && choices(&self.opciones).is_none())
            || (!self.lecturas.is_empty() && self.lecturas.len() != self.opciones.len())
            || self.grade(&self.respuesta, program) != Some(true)
            || (self.opciones.is_empty()
                && self.unidad.as_ref().is_some_and(|unit| {
                    !fits(unit, 100)
                        || self.grade(&format!("{} {unit}", self.respuesta), program) != Some(true)
                }))
        {
            return Err(format!("unplayable practice item {}", self.id));
        }
        let mut readings = BTreeSet::new();
        for (i, forms) in self.lecturas.iter().enumerate() {
            if forms.is_empty()
                || forms.iter().any(|w| {
                    !fits(w, 100)
                        || normalizar(w).is_empty()
                        || !readings.insert(normalizar(w))
                        || self.grade(w, program) != Some(self.opciones[i] == self.respuesta)
                })
            {
                return Err(format!("ambiguous practice reading {}", self.id));
            }
        }
        Ok(())
    }
}

impl Bank {
    pub fn active(&self) -> bool {
        self.program.is_some()
    }

    pub fn counts(&self) -> (usize, usize, usize) {
        (self.total, self.eligible, self.routes.len())
    }

    pub fn load(root: &Path, section: &Manifest, catalog: &[Skill]) -> Result<Self, String> {
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        let dir = Path::new(&section.path);
        if section.path.is_empty()
            || section.grades.is_empty()
            || section.grades.iter().any(|g| !is_grade(g))
            || section.grades.iter().collect::<BTreeSet<_>>().len() != section.grades.len()
        {
            return Err("expected distinct task grades and a path".into());
        }
        let program = section.program.as_ref().map(|p| read::<Program>(&root, &dir.join(p))).transpose()?;
        if let Some(p) = &program {
            p.check()?;
        }
        let mut bank = Self { program, ..Self::default() };
        let mut ids = BTreeSet::new();
        for grade in &section.grades {
            let file: File = read(&root, &dir.join(format!("{}.json", grade.to_ascii_lowercase())))?;
            if file.grado != *grade
                || file.tareas.is_empty()
                || bank.program.is_none() && !file.rutas.is_empty()
            {
                return Err(format!("wrong or empty task file for {grade}, or routes without a program"));
            }
            let mut expected: BTreeMap<_, _> = catalog
                .iter()
                .filter(|s| s.subject == "math" && s.grade.as_ref() == Some(grade))
                .map(|s| (s.id.as_str(), s.name.as_str()))
                .collect();
            let mut grouped = BTreeMap::<String, Vec<Task>>::new();
            for task in file.tareas {
                if !expected.contains_key(task.habilidad.as_str()) || !ids.insert(task.id.clone()) {
                    return Err(format!("duplicate or misplaced task {} in {grade}", task.id));
                }
                task.validate(bank.program.as_ref())?;
                bank.total += 1;
                let items = grouped.entry(task.habilidad.clone()).or_default();
                if task.eligible() {
                    bank.eligible += 1;
                    items.push(task);
                }
            }
            if let Some(id) = expected.keys().find(|id| grouped.get(**id).is_none_or(Vec::is_empty)) {
                return Err(format!("no independent practice for {id}"));
            }
            if bank.program.is_none() {
                continue;
            }
            for guide in file.rutas {
                let id = guide.habilidad;
                let Some(name) = expected.remove(id.as_str()) else {
                    return Err(format!("duplicate or misplaced practice route {id}"));
                };
                let tasks = grouped.remove(&id).unwrap_or_default();
                let exits = tasks.iter().filter(|t| t.reto).count();
                if exits < 2
                    || tasks.len() - exits < 2
                    || tasks
                        .iter()
                        .map(|t| t.display().split_whitespace().collect::<Vec<_>>())
                        .collect::<BTreeSet<_>>()
                        .len()
                        != tasks.len()
                    || tasks
                        .iter()
                        .map(|t| t.enunciado.split_whitespace().collect::<Vec<_>>())
                        .collect::<BTreeSet<_>>()
                        .len()
                        != tasks.len()
                    || !fits(name, 160)
                    || !fits(&guide.ejemplo, 450)
                    || !fits(&guide.error, 280)
                    || guide.alias.iter().any(|s| !fits(s, 100))
                {
                    return Err(format!("incomplete practice route {id}"));
                }
                let board =
                    guide.pizarra.visual().ok_or_else(|| format!("invalid worked example visual {id}"))?;
                // Family topics already went through the typed-text cleaner.
                // Match using the same compatibility forms, keep the original display text.
                let aliases: Vec<_> = guide
                    .alias
                    .iter()
                    .map(String::as_str)
                    .chain([id.as_str(), name])
                    .map(|s| normalizar(&crate::typed::clean(s)))
                    .collect();
                if aliases.iter().any(String::is_empty) {
                    return Err(format!("empty practice topic in {id}"));
                }
                bank.routes.insert(
                    id,
                    Route {
                        grade: grade.clone(),
                        name: name.into(),
                        aliases,
                        example: guide.ejemplo,
                        mistake: guide.error,
                        board,
                        tasks,
                    },
                );
            }
            if let Some(id) = expected.keys().next() {
                return Err(format!("missing practice route {id}"));
            }
        }
        Ok(bank)
    }
}
