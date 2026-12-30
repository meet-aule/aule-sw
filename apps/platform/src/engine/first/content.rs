//! The private package supplies all wording, the branches of both interviews,
//! and the two forms of the assessment. Validate the whole program before a
//! session can select it. The same reader runs in check-content.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::{Component, Path};

use serde::Deserialize;
use serde::de::DeserializeOwned;

use super::assessment::{Bank, Test};
use super::exam::Exam;
use crate::learning::is_slug;

pub(super) type Map<T> = BTreeMap<String, T>;
pub(super) type Lines = Map<Vec<String>>;
pub(super) const BANDS: [&str; 3] = ["6_8", "9_12", "13_17"];

pub(super) fn for_age<'a, T>(map: &'a Map<T>, band: &str) -> Option<&'a T> {
    map.get(band)
        .or_else(|| (band != "13_17").then(|| map.get("6_12")).flatten())
        .or_else(|| (band != "6_8").then(|| map.get("9_17")).flatten())
        .or_else(|| map.get("6_17"))
}

pub struct Program {
    pub(super) common: Common,
    pub(super) rapport: Tree,
    pub(super) t1: Tree,
    pub(super) test: Test,
    pub(super) bank: Bank,
    /// The diagnosis as an exam on the screen, when the package brings one.
    pub(super) exam: Option<Exam>,
    /// Where the questions' recordings are, by the item's id.
    pub(super) recordings: std::path::PathBuf,
}

#[derive(Deserialize)]
pub(super) struct Common {
    formato: u8,
    fases: Vec<String>,
    pub reloj: Map<Clock>,
    pub apertura: Lines,
    pub encuadre: Lines,
    pub puentes: Map<Lines>,
    pub despedida: Lines,
    pub acuses: Map<Lines>,
    pub lectores: Map<Vec<String>>,
    pub situaciones: Map<Lines>,
    /// What a meeting says in place of its usual lines when the exam on the
    /// screen took the place of its challenges, by the line's name.
    #[serde(default)]
    pub sin_retos: Map<Lines>,
    pub pregunta_al_tutor: Vec<Question>,
    /// Asked once the challenges are over, before the goodbye.
    #[serde(default)]
    pub cierre: Option<Parting>,
    #[serde(default)]
    comprobaciones: Vec<IntentExample>,
    pub resumen: Map<Summary>,
    pub calendario: Vec<Period>,
}

#[derive(Deserialize)]
pub(super) struct Clock {
    pub rapport: Limit,
    pub t1: Limit,
    pub t2: Limit,
    pub sesion: Limit,
    pub items_por_competencia: usize,
}

#[derive(Deserialize)]
pub(super) struct Limit {
    #[serde(default)]
    pub referencia: u32,
    pub tope: u32,
}

#[derive(Deserialize)]
pub(super) struct Period {
    pub id: String,
    pub desde: u16,
    pub hasta: u16,
}

#[derive(Deserialize)]
pub(super) struct Summary {
    pub inicio: String,
    pub seguimiento: String,
    pub nivel: String,
    pub pendiente: String,
    pub siguiente: String,
    /// What the family reads of a meeting that closed before any challenge
    /// was answered, in place of the lines about its results.
    #[serde(default)]
    pub sin_retos: Option<String>,
    /// For a meeting that was a conversation alone, its challenges on the
    /// exam's sheet instead.
    #[serde(default)]
    pub conversacion: Option<String>,
}

#[derive(Deserialize)]
struct IntentExample {
    texto: String,
    intencion: String,
}

#[derive(Deserialize)]
pub(super) struct Question {
    pub palabras: Vec<String>,
    pub decir: Lines,
    /// The reply of a meeting without challenges, where the usual one names them.
    #[serde(default)]
    sin_retos: Option<Lines>,
    /// Small talk ("¿y tú?") gets its line once in a meeting; then what the
    /// answer tells is heard with no line.
    #[serde(default)]
    pub una_vez: bool,
}

impl Question {
    /// The reply, as a meeting beside the exam says it or not.
    pub fn says(&self, exam: bool) -> &Lines {
        self.sin_retos.as_ref().filter(|_| exam).unwrap_or(&self.decir)
    }
}

/// How the challenges felt, asked as a friend would after an exam, and what
/// is said back before the goodbye. It is no question of the interview:
/// nothing is kept of the answer.
#[derive(Deserialize)]
pub(super) struct Parting {
    pub pregunta: Lines,
    /// What the screen offers to tap.
    #[serde(default)]
    pub opciones: Vec<String>,
    /// Said back to the first of these that the answer names.
    pub respuestas: Vec<Question>,
    /// Said back to any other answer.
    pub otro: Lines,
}

#[derive(Deserialize)]
pub(super) struct Tree {
    pub casillas: Vec<Slot>,
    pub nodos: Vec<Node>,
    pub memorias: Vec<Memory>,
}

#[derive(Deserialize)]
pub(super) struct Memory {
    pub tipo: String,
    pub cuando: Condition,
    pub texto: String,
}

#[derive(Deserialize)]
pub(super) struct Slot {
    pub id: String,
    pub tipo: Kind,
    #[serde(default)]
    pub requerida: bool,
    #[serde(default)]
    pub indirecta: bool,
    #[serde(default)]
    pub modelo: bool,
    #[serde(default)]
    pub valores: Vec<OptionValue>,
    #[serde(default)]
    pub max: usize,
    #[serde(default)]
    pub otro: String,
    /// The question asked next when an answer to another one told this slot
    /// in passing: "juego con mi perro" is asked the dog's name.
    pub sigue: Option<String>,
    /// Words that only grade what tells this slot in passing: "me cuesta un
    /// poquito las divisiones" tells the divisions as "me cuestan las
    /// divisiones" does.
    #[serde(default)]
    pub relleno: Vec<String>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(super) enum Kind {
    Opcion,
    Lista,
    /// A name the student says: only the pet's (`mascota_nombre`), read by
    /// rules (`dialogue::name_in`) and said once the platform's readers of
    /// names find it fine. It has no values; a node that fills it answers
    /// `SAID` when a name was heard.
    Nombre,
}

/// What a name slot holds once a name was heard. The name itself is kept
/// apart from the slots (`Dialogue::pet_name`).
pub(super) const SAID: &str = "dicho";

#[derive(Deserialize)]
pub(super) struct OptionValue {
    pub id: String,
    pub dice: String,
    pub significa: String,
    pub palabras: Vec<String>,
    #[serde(default)]
    pub palabras_indirectas: Vec<String>,
    pub competencia: Option<String>,
    /// What the tutor says on learning this value, when the question that
    /// learned it has no line of its own for it (`Branch::decir`), or when
    /// another answer told it in passing.
    #[serde(default)]
    pub eco: Option<Lines>,
    /// The same of a meeting without challenges, where `eco` names them.
    #[serde(default)]
    sin_retos: Option<Lines>,
    /// The value an answer that names several of the others has: "los dos"
    /// for "el mar, y un bosque cerca". One in a slot at most.
    #[serde(default)]
    pub varios: bool,
}

impl OptionValue {
    /// What is said on learning this value, in a meeting beside the exam or not.
    pub fn echo(&self, exam: bool) -> Option<&Lines> {
        self.sin_retos.as_ref().filter(|_| exam).or(self.eco.as_ref())
    }
}

#[derive(Deserialize)]
pub(super) struct Node {
    pub id: String,
    pub llena: String,
    #[serde(default)]
    pub tambien: Vec<String>,
    pub cuando: Condition,
    pub prioridad: u16,
    pub pregunta: Lines,
    #[serde(default)]
    pub opciones: Map<Vec<Button>>,
    pub repregunta: Option<Lines>,
    /// The question in other words, with what it is about, for a student who
    /// says they did not understand it. It keeps the question's options.
    #[serde(default)]
    pub aclaracion: Option<Lines>,
    #[serde(default)]
    pub ramas: Map<Branch>,
    pub acuse: Option<String>,
    /// A rapport question that invites a story: a long answer to it may get
    /// one question in the model's words about what was told.
    #[serde(default)]
    pub conversa: bool,
    /// The program's own question about what the answer to this one told:
    /// said where the model's is late or not one to say, in place of the
    /// common one (`situaciones.cuentame`), which knows nothing of the subject.
    #[serde(default)]
    pub cuentame: Option<Lines>,
    /// A light rapport question, asked first of a student who passes them.
    #[serde(default)]
    pub facil: bool,
    /// A question about the challenges that follow: a meeting without them
    /// leaves it unasked, also when its slot is required.
    #[serde(default)]
    pub retos: bool,
}

impl Node {
    /// Whether the question says the pet's name in some words (`{mascota}`).
    pub fn names_pet(&self) -> bool {
        self.pregunta.values().flatten().any(|line| holes(line).any(|key| key == "mascota"))
    }
}

#[derive(Deserialize)]
pub(super) struct Button {
    pub valor: String,
    pub texto: String,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub(super) struct Branch {
    pub decir: Option<Lines>,
    pub sigue: Option<String>,
    #[serde(default)]
    pub fija: Map<String>,
    #[serde(default)]
    pub cierra: Vec<String>,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub(super) enum Condition {
    All { todas: Vec<Condition> },
    Any { alguna: Vec<Condition> },
    Not { no: Box<Condition> },
    Equals { casilla: String, es: String },
    Includes { casilla: String, contiene: String },
    Count { casilla: String, cuenta_min: usize },
    Status { casilla: String, estado: String },
    Band { banda: Vec<String> },
    Period { periodo: Vec<String> },
    From { reloj_min: u32 },
    Until { reloj_max: u32 },
    Mode { modo: String },
    Signal { senal: String },
    Ran { corrio: String },
}

impl Condition {
    /// The slot values a question rests on: each (`casilla`, `es`) it
    /// requires outright, not those of an alternative or a denial.
    pub fn premises(&self) -> Vec<(&str, &str)> {
        match self {
            Condition::All { todas } => todas.iter().flat_map(Condition::premises).collect(),
            Condition::Equals { casilla, es } => vec![(casilla.as_str(), es.as_str())],
            _ => Vec::new(),
        }
    }

    /// Whether the question is about something a slot holds: one of
    /// `values` of `slot`, required outright or as an alternative, never
    /// under a denial ("¿qué te gusta dibujar?" rests on drawing).
    pub fn rests_on(&self, slot: &str, values: &[String]) -> bool {
        match self {
            Condition::All { todas: parts } | Condition::Any { alguna: parts } => {
                parts.iter().any(|part| part.rests_on(slot, values))
            }
            Condition::Equals { casilla, es: value } | Condition::Includes { casilla, contiene: value } => {
                casilla == slot && values.contains(value)
            }
            _ => false,
        }
    }
}

pub(super) fn read<T: DeserializeOwned>(path: &Path) -> Result<T, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("{}: {e}", path.display()))
}

impl Program {
    pub fn load(root: &Path, path: &str, skills: &HashSet<&str>) -> Result<Self, String> {
        if path.is_empty() || !Path::new(path).components().all(|c| matches!(c, Component::Normal(_))) {
            return Err("sesion_cero.path must stay in the package".into());
        }
        let directory = root.join(path);
        let common: Common = read(&directory.join("programa.json"))?;
        let rapport: Tree = read(&directory.join("rapport.json"))?;
        let t1: Tree = read(&directory.join("t1.json"))?;
        let test: Test = read(&directory.join("t2/pruebas.json"))?;
        let bank = Bank::load(&directory.join("t2/items"), &test, skills)?;
        let sheet = directory.join("t2/examen.json");
        let exam = if sheet.is_file() { Some(read(&sheet)?) } else { None };
        let recordings = directory.join("t2/audio");
        let program = Self { common, rapport, t1, test, bank, exam, recordings };
        program.check()?;
        Ok(program)
    }

    fn check(&self) -> Result<(), String> {
        let common = &self.common;
        if common.formato != 1 || common.fases != ["rapport", "t1", "t2", "despedida"] {
            return Err("unknown first session format or phase order".into());
        }
        for band in BANDS {
            let clock = common.reloj.get(band).ok_or("missing clock")?;
            if [&clock.rapport, &clock.t1, &clock.t2, &clock.sesion]
                .iter()
                .any(|limit| limit.tope == 0 || limit.tope > 60 || limit.referencia > limit.tope)
                || clock.rapport.referencia == 0
                || clock.t1.referencia == 0
                || !(3..=4).contains(&clock.items_por_competencia)
            {
                return Err("invalid first session timing".into());
            }
        }
        for language in ["es", "en"] {
            let report = common.resumen.get(language).ok_or("missing family summary")?;
            if [&report.inicio, &report.seguimiento, &report.pendiente, &report.siguiente, &report.nivel]
                .iter()
                .any(|s| s.trim().is_empty())
                || [&report.sin_retos, &report.conversacion]
                    .into_iter()
                    .flatten()
                    .any(|s| s.trim().is_empty())
                || holes(&report.nivel)
                    .any(|s| !matches!(s, "competencia" | "nivel" | "aciertos" | "intentos"))
                || !(report.nivel.contains("{nivel}")
                    || (report.nivel.contains("{intentos}") && report.nivel.contains("{aciertos}")))
                || !report.nivel.contains("{competencia}")
            {
                return Err("invalid family summary".into());
            }
        }
        for lines in [&common.apertura, &common.encuadre, &common.despedida] {
            self.check_lines(lines)?;
        }
        for (groups, required) in [
            (&common.puentes, &["rapport_a_t1", "t1_a_t2", "a_despedida"][..]),
            (&common.acuses, &["neutro", "no_importa"][..]),
            (
                &common.situaciones,
                &[
                    "parar",
                    "pausa",
                    "repite",
                    "por_que",
                    "silencio",
                    "broma",
                    "no_claro",
                    "tarea_propia",
                    "empezar_ya",
                    "vuelve",
                    "turno_libre",
                    "continuar",
                    "fin_tiempo",
                    "olvidar",
                    "sin_mascota",
                    "sin_apodo",
                ][..],
            ),
            (&self.test.lineas, &["entrada", "acuse", "no_sabe", "repregunta", "cambio", "cierre"][..]),
        ] {
            if !required.iter().all(|k| groups.contains_key(*k)) {
                return Err("incomplete group of first session lines".into());
            }
            for lines in groups.values() {
                self.check_lines(lines)?;
            }
        }
        for (name, lines) in &common.sin_retos {
            let known = ["apertura", "encuadre", "despedida"].contains(&name.as_str())
                || common.situaciones.contains_key(name)
                || common.puentes.contains_key(name);
            if !known {
                return Err(format!("sin_retos has no line called {name}"));
            }
            self.check_lines(lines)?;
        }
        self.check_exam()?;
        for question in &common.pregunta_al_tutor {
            for exam in [false, true] {
                self.check_lines(question.says(exam))?;
            }
        }
        if let Some(parting) = &common.cierre {
            let said = parting.respuestas.iter().map(|reply| &reply.decir);
            for lines in [&parting.pregunta, &parting.otro].into_iter().chain(said) {
                self.check_lines(lines)?;
            }
            if !parting.opciones.is_empty() && crate::engine::choices(&parting.opciones).is_none() {
                return Err("the choices of the closing question do not fit a screen".into());
            }
        }
        for key in [
            "parar",
            "paso",
            "no_sabe",
            "repite",
            "por_que",
            "incomodo",
            "empezar_ya",
            "tarea_propia",
            "si",
            "no",
            "olvidar",
            "sin_apodo",
            "sin_mascota",
            "malestar",
            // Words the platform used to keep in its code, now in the program's language.
            "sensible",
            "negacion",
            "posicion_1",
            "posicion_2",
            "posicion_3",
            "posicion_4",
            "opcion",
            "excluye",
        ] {
            if !common
                .lectores
                .get(key)
                .is_some_and(|words| !words.is_empty() && words.iter().all(|word| !word.trim().is_empty()))
            {
                return Err(format!("missing first session reader {key}"));
            }
        }
        // A reader is words to find, never a slot to fill, except the pet's
        // name in a request to leave it out ("no digas {mascota}").
        for (key, words) in &common.lectores {
            if words.iter().any(|w| holes(w).any(|hole| key != "sin_apodo" || hole != "mascota")) {
                return Err(format!("first session reader {key} has a hole it cannot fill"));
            }
        }
        let trees = [&self.rapport, &self.t1];
        let asks_memory = trees.iter().any(|t| t.nodos.iter().any(|n| n.llena == "permiso_memoria"));
        if trees.iter().any(|t| !t.memorias.is_empty())
            && !asks_memory
            && !common.situaciones.contains_key("recuerdo")
        {
            return Err("a program that remembers without asking the student tells them (recuerdo)".into());
        }
        for (index, case) in common.comprobaciones.iter().enumerate() {
            if common.intent(&aule_core::texto::normalizar(&case.texto)) != Some(case.intencion.as_str()) {
                return Err(format!("first session intent example {} changed", index + 1));
            }
        }
        if common.lectores.contains_key("cuanto_falta")
            && !["cuanto_falta", "cuanto_falta_t1", "cuanto_falta_t2"]
                .iter()
                .all(|key| common.situaciones.contains_key(*key))
        {
            return Err("a program that hears how long is left answers it in every phase".into());
        }
        // The model's follow-up is the rapport's: the T1 asks about classes.
        if self.t1.nodos.iter().any(|node| node.conversa) {
            return Err("only rapport questions invite a story".into());
        }
        let mut slots = BTreeSet::new();
        let mut nodes = BTreeSet::new();
        for tree in [&self.rapport, &self.t1] {
            if tree.nodos.is_empty() {
                return Err("empty interview".into());
            }
            for slot in &tree.casillas {
                let mut ids = BTreeSet::new();
                if !is_slug(&slot.id)
                    || !slots.insert(&slot.id)
                    || (slot.permission()
                        && (slot.indirecta
                            || slot.modelo
                            || slot.tipo != Kind::Opcion
                            || !["si", "no"].iter().all(|k| slot.valores.iter().any(|v| &v.id == k))))
                    || ((slot.id == "mascota_nombre") != (slot.tipo == Kind::Nombre))
                    || (slot.tipo == Kind::Nombre
                        && (slot.indirecta || slot.modelo || !slot.valores.is_empty()))
                    || (slot.modelo
                        && (slot.id.starts_with("mascota_")
                            || slot.valores.iter().any(|v| matches!(v.id.as_str(), "si" | "no"))))
                    || (slot.tipo == Kind::Lista && !(1..=3).contains(&slot.max))
                    || slot.valores.iter().filter(|v| v.varios).count()
                        > usize::from(slot.tipo == Kind::Opcion)
                    || (slot.tipo != Kind::Nombre && slot.valores.is_empty())
                    || slot.sigue.as_ref().is_some_and(|n| tree.node(n).is_none())
                    || slot.valores.iter().any(|v| {
                        !is_slug(&v.id)
                            || matches!(
                                v.id.as_str(),
                                "none" | "parar" | "paso" | "otro" | "no_claro" | "no_sabe"
                            )
                            || !ids.insert(&v.id)
                            || v.dice.trim().is_empty()
                            || v.significa.trim().is_empty()
                            || v.competencia
                                .as_ref()
                                .is_some_and(|id| !self.test.competencias.iter().any(|d| &d.id == id))
                    })
                {
                    return Err(format!("invalid first session slot {}", slot.id));
                }
                for lines in slot.valores.iter().flat_map(|v| [v.echo(false), v.echo(true)]).flatten() {
                    self.check_lines(lines)?;
                }
            }
            for node in &tree.nodos {
                let slot = tree.slot(&node.llena).ok_or("unknown interview slot")?;
                if !is_slug(&node.id)
                    || !nodes.insert(&node.id)
                    || !node.cuando.valid(self)
                    || node
                        .tambien
                        .iter()
                        .any(|s| tree.slot(s).is_none_or(|v| v.permission() || v.tipo == Kind::Nombre))
                {
                    return Err(format!("invalid interview node {}", node.id));
                }
                for lines in [
                    Some(&node.pregunta),
                    node.repregunta.as_ref(),
                    node.aclaracion.as_ref(),
                    node.cuentame.as_ref(),
                ]
                .into_iter()
                .flatten()
                {
                    self.check_lines(lines)?;
                }
                for options in node.opciones.values() {
                    let labels: Vec<_> = options.iter().map(|o| o.texto.clone()).collect();
                    if labels.len() < 2
                        || super::super::choices(&labels).is_none()
                        || options.iter().any(|o| {
                            !slot.accepts(&o.valor)
                                || (o.valor == "parar"
                                    && common.intent(&aule_core::texto::normalizar(&o.texto))
                                        != Some("parar"))
                        })
                    {
                        return Err(format!("invalid choices in {}", node.id));
                    }
                }
                for (key, branch) in &node.ramas {
                    if !slot.accepts(key)
                        || branch.sigue.as_ref().is_some_and(|n| tree.node(n).is_none())
                        || branch.cierra.iter().any(|s| tree.slot(s).is_none())
                        || branch.fija.iter().any(|(s, v)| {
                            tree.slot(s).is_none_or(|slot| {
                                slot.permission()
                                    || slot.tipo == Kind::Nombre
                                    || !slot.valores.iter().any(|o| &o.id == v)
                            })
                        })
                    {
                        return Err(format!("invalid branch of {}", node.id));
                    }
                    if let Some(lines) = &branch.decir {
                        self.check_lines(lines)?;
                    }
                }
            }
            for template in &tree.memorias {
                if self.slot("permiso_memoria").is_none()
                    || !template.cuando.valid(self)
                    || holes(&template.texto).count() != 1
                    || template.texto.matches('{').count() != template.texto.matches('}').count()
                    || !["fact", "preference", "success", "struggle"].contains(&template.tipo.as_str())
                    || template.texto.trim().is_empty()
                    || template.texto.chars().count() > 120
                    || holes(&template.texto).any(|s| tree.slot(s).is_none_or(Slot::permission))
                {
                    return Err("invalid first session memory".into());
                }
            }
        }
        Ok(())
    }

    pub(super) fn slot(&self, id: &str) -> Option<&Slot> {
        self.rapport.slot(id).or_else(|| self.t1.slot(id))
    }

    /// The words for a pet, each one word: the kinds of pet the rapport asks
    /// about and the program's own (`mascotas`). None when the rapport asks
    /// no pet's name, so none is kept.
    pub(super) fn pet_words(&self) -> Vec<String> {
        let tree = &self.rapport;
        if tree.slot("mascota_nombre").is_none() {
            return Vec::new();
        }
        let species =
            tree.slot("mascota_especie").into_iter().flat_map(|s| &s.valores).flat_map(|v| &v.palabras);
        species
            .chain(self.common.readers("mascotas"))
            .map(|word| aule_core::texto::normalizar(word))
            .filter(|word| !word.is_empty() && !word.contains(' '))
            .collect()
    }
}

impl Tree {
    pub fn slot(&self, id: &str) -> Option<&Slot> {
        self.casillas.iter().find(|s| s.id == id)
    }
    pub fn node(&self, id: &str) -> Option<&Node> {
        self.nodos.iter().find(|n| n.id == id)
    }
}

impl Slot {
    pub fn permission(&self) -> bool {
        matches!(self.id.as_str(), "mascota_en_enunciados" | "permiso_memoria")
    }

    fn accepts(&self, id: &str) -> bool {
        ["paso", "no_sabe", "otro", "no_claro", "parar"].contains(&id)
            || self.valores.iter().any(|v| v.id == id)
            || (self.tipo == Kind::Nombre && id == SAID)
    }
}

impl Condition {
    fn valid(&self, program: &Program) -> bool {
        match self {
            Self::All { todas: list } | Self::Any { alguna: list } => list.iter().all(|c| c.valid(program)),
            Self::Not { no } => no.valid(program),
            Self::Equals { casilla, es: value } | Self::Includes { casilla, contiene: value } => {
                program.slot(casilla).is_some_and(|slot| slot.valores.iter().any(|v| v.id == *value))
            }
            Self::Count { casilla, .. } => program.slot(casilla).is_some(),
            Self::Status { casilla, estado } => {
                program.slot(casilla).is_some()
                    && matches!(estado.as_str(), "desconocida" | "llena" | "cerrada")
            }
            Self::Ran { corrio } => {
                program.rapport.node(corrio).is_some() || program.t1.node(corrio).is_some()
            }
            Self::Mode { modo } => matches!(modo.as_str(), "normal" | "corto"),
            Self::Band { banda } => banda.iter().all(|b| BANDS.contains(&b.as_str())),
            Self::Signal { senal } => {
                matches!(
                    senal.as_str(),
                    "callado" | "comprometido" | "esquivo" | "por_ques" | "inquieto" | "incomodo"
                )
            }
            Self::Period { periodo } => {
                periodo.iter().all(|p| p == "clases" || program.common.calendario.iter().any(|c| &c.id == p))
            }
            _ => true,
        }
    }
}

pub(super) fn holes(text: &str) -> impl Iterator<Item = &str> {
    text.split('{').skip(1).map(|part| part.split_once('}').map_or("", |(key, _)| key))
}

impl Program {
    /// A hole a line may have: the student's name, the pet's name, the first
    /// interest, or a slot the student answers with one of its values, said
    /// as the package says it (`{mascota_especie}`).
    fn hole(&self, key: &str) -> bool {
        matches!(key, "nombre" | "interes" | "mascota")
            || self.slot(key).is_some_and(|slot| slot.tipo != Kind::Nombre && !slot.permission())
    }

    fn check_lines(&self, lines: &Lines) -> Result<(), String> {
        check_lines(lines, |key| self.hole(key))
    }
}

fn check_lines(lines: &Lines, hole: impl Fn(&str) -> bool) -> Result<(), String> {
    let mut coverage = [0; 3];
    for (range, alternatives) in lines {
        let bands: &[usize] = match range.as_str() {
            "6_8" => &[0],
            "9_12" => &[1],
            "13_17" => &[2],
            "6_12" => &[0, 1],
            "9_17" => &[1, 2],
            "6_17" => &[0, 1, 2],
            _ => return Err("unknown age range".into()),
        };
        for &i in bands {
            coverage[i] += 1;
        }
        if alternatives.is_empty()
            || !alternatives.iter().any(|s| !s.contains('{'))
            || alternatives.iter().any(|line| {
                line.trim().is_empty()
                    || line.chars().count() > 160
                    || line.matches('{').count() != line.matches('}').count()
                    || holes(line).any(|key| !hole(key))
            })
        {
            return Err("invalid spoken line or missing neutral variant".into());
        }
    }
    if coverage != [1; 3] {
        return Err("age ranges must cover each band once".into());
    }
    Ok(())
}
