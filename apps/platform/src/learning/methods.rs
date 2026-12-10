//! How each school's method teaches each skill (AUL-19). Families want the
//! tutor to teach a topic the way their child's school does. Nobody will ever
//! have every method, topic and grade written down, so what is curated is
//! looked up most specific first, and what is missing is counted
//! (`method_gaps`) for the team to know what to write next.
//!
//! aule-content writes the methods in `methods/metodos.json`: each method with
//! its name, a line for families, a summary and the words its classes use, and
//! guides that say how a method teaches some skills or whole strands, what to
//! draw on the board and what to avoid. The manifest's `metodos.path` points
//! to the file and its `subject` says which subject the methods teach. A
//! package without it loads as before: no method to choose, nothing added to
//! a plan and no gap counted.
//!
//! The tutor reads a method's summary with the student's profile, and a guide
//! under the skill its plan works on (`supervisor::Brief::taught`). The
//! sources and the state of each entry stay with the team, in aule-content.

use std::collections::{BTreeMap, HashSet};
use std::path::{Component, Path};

use serde::Deserialize;

use super::explanations::Explanations;
use super::is_grade;

/// The national curriculum: the method every package has, and the root the
/// others fall back to.
pub const NATIONAL: &str = "minedu";
/// What a gap is counted under for a child whose guardian chose no method.
pub const UNKNOWN: &str = "desconocido";

/// The longest texts aule-content writes (`scripts/check-methods.py`).
pub const MAX_NAME_CHARS: usize = 60;
pub const MAX_FOR_FAMILIES_CHARS: usize = 160;
pub const MAX_SUMMARY_CHARS: usize = 400;
pub const MAX_TEXT_CHARS: usize = 500;
pub const MAX_BOARD_CHARS: usize = 200;
pub const MAX_AVOID_CHARS: usize = 200;
/// The most pairs of words a method has, and the longest word of one.
pub const MAX_VOCABULARY: usize = 20;
pub const MAX_WORD_CHARS: usize = 30;
const STATES: [&str; 2] = ["curado", "borrador"];

/// A way of teaching a subject that schools follow.
#[derive(Clone, Debug, PartialEq)]
pub struct Method {
    pub id: String,
    /// Its name, as a family reads it in the list and the tutor is told it.
    pub name: String,
    /// One line with which a guardian recognises their child's school.
    pub for_families: String,
    /// The method it builds on: a skill it has no guide for is taught as that
    /// one teaches it.
    pub base: Option<String>,
    /// How it teaches, in a few sentences, for the tutor and the planner.
    pub summary: String,
    /// The words of its classes: an everyday word, and what the method says.
    pub vocabulary: BTreeMap<String, String>,
}

impl Method {
    /// The method as the tutor reads it with the student's profile: its name,
    /// how it teaches and the words of the class. Quoted, as the data it is.
    pub fn as_instructions(&self, subject: &str) -> String {
        let mut told =
            format!("Their school teaches {subject} with the method «{}»: «{}»", self.name, self.summary);
        if !self.vocabulary.is_empty() {
            let words: Vec<String> =
                self.vocabulary.iter().map(|(common, theirs)| format!("«{theirs}» for «{common}»")).collect();
            told.push_str(&format!(" Use the words of their class: {}.", words.join(", ")));
        }
        told
    }
}

/// How one method teaches one topic.
#[derive(Clone, Debug, PartialEq)]
pub struct Guide {
    pub method: String,
    /// Its key within the method (`reloj`, say), shared by the skills it is for.
    pub topic: String,
    pub text: String,
    /// What to draw on the board, in the kinds the board has.
    pub board: String,
    pub avoid: String,
    /// The grade in which the method starts these skills, where that is not
    /// the catalog's. Kept for the learner model; nothing reads it yet.
    pub from_grade: Option<String>,
}

/// Which guide of a method is for each skill and for each strand it names.
#[derive(Clone, Debug, Default)]
struct Index {
    skills: BTreeMap<String, usize>,
    strands: BTreeMap<String, usize>,
}

/// The methods of a content package, for its subject, and their guides.
#[derive(Clone, Debug, Default)]
pub struct Methods {
    subject: String,
    methods: BTreeMap<String, Method>,
    guides: Vec<Guide>,
    index: BTreeMap<String, Index>,
}

/// A child's school as a plan reads it: the method their guardian chose, among
/// its package's.
#[derive(Clone, Copy, Debug)]
pub struct School<'a> {
    methods: &'a Methods,
    pub method: &'a Method,
}

impl<'a> School<'a> {
    /// How the school teaches a skill, if its method or one it builds on says.
    pub fn guide(self, skill_id: &str) -> Option<&'a Guide> {
        self.methods.guide(&self.method.id, skill_id)
    }
}

#[derive(Deserialize)]
struct File {
    formato: u32,
    #[serde(default)]
    metodos: BTreeMap<String, MethodEntry>,
    #[serde(default)]
    guias: Vec<GuideEntry>,
}

#[derive(Deserialize)]
struct MethodEntry {
    nombre: String,
    para_familias: String,
    #[serde(default)]
    base: Option<String>,
    resumen: String,
    #[serde(default)]
    vocabulario: BTreeMap<String, String>,
    estado: String,
}

#[derive(Deserialize)]
struct GuideEntry {
    metodo: String,
    tema: String,
    #[serde(default)]
    habilidades: Vec<String>,
    #[serde(default)]
    ramas: Vec<String>,
    texto: String,
    pizarra: String,
    evitar: String,
    #[serde(default)]
    desde_grado: Option<String>,
    estado: String,
}

/// The strand of a skill: what comes before the dot of its id.
fn strand_of(skill_id: &str) -> &str {
    skill_id.split_once('.').map_or(skill_id, |(strand, _)| strand)
}

/// An id as aule-content writes a method's and a guide's: lower-case letters,
/// digits and hyphens.
fn is_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn state(at: &str, state: &str) -> Result<(), String> {
    if STATES.contains(&state) { Ok(()) } else { Err(format!("{at}: estado must be curado or borrador")) }
}

/// A text of the file as it is kept: on one line, its spaces single. Refused
/// when it is empty or too long, or carries an address: those go in `fuentes`.
fn text(at: &str, field: &str, value: &str, most: usize) -> Result<String, String> {
    let kept = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if kept.is_empty() || value.trim().chars().count() > most {
        return Err(format!("{at}: {field} must have 1 to {most} characters"));
    }
    let lower = kept.to_lowercase();
    if ["http://", "https://", "www."].iter().any(|address| lower.contains(address)) {
        return Err(format!("{at}: {field} must not carry a URL; put it in fuentes"));
    }
    Ok(kept)
}

impl Methods {
    /// The methods of the package in `directory`, at the manifest's
    /// `metodos.path` and for its `subject`; none when the manifest names no
    /// file.
    pub fn from_package(directory: &Path, path: Option<&str>, subject: Option<&str>) -> Result<Self, String> {
        let Some(path) = path else { return Ok(Self::default()) };
        let Some(subject) = subject else {
            return Err("metodos needs the manifest's subject: the one its methods teach".into());
        };
        let relative = Path::new(path);
        if relative.components().any(|part| !matches!(part, Component::Normal(_))) {
            return Err(format!("metodos.path {path:?} must stay inside the package"));
        }
        let file = directory.join(relative);
        let bytes = std::fs::read(&file).map_err(|error| format!("{}: {error}", file.display()))?;
        Self::parse(&bytes, subject).map_err(|error| format!("{}: {error}", file.display()))
    }

    pub fn parse(bytes: &[u8], subject: &str) -> Result<Self, String> {
        let file: File = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
        if file.formato != 1 {
            return Err("expected formato 1".into());
        }
        if !file.metodos.contains_key(NATIONAL) {
            return Err(format!("metodos: {NATIONAL} must exist, every other method falls back to it"));
        }
        let mut methods = BTreeMap::new();
        for (id, entry) in &file.metodos {
            let at = format!("metodo {id}");
            if !is_id(id) {
                return Err(format!("{at}: the id must have only lower-case letters, digits and hyphens"));
            }
            if let Some(base) = &entry.base
                && (base == id || !file.metodos.contains_key(base))
            {
                return Err(format!("{at}: base {base:?} must name another method, or be null"));
            }
            if id == NATIONAL && entry.base.is_some() {
                return Err(format!("{at}: it is the root, so its base must be null"));
            }
            if entry.vocabulario.len() > MAX_VOCABULARY {
                return Err(format!("{at}: vocabulario has at most {MAX_VOCABULARY} pairs"));
            }
            let mut vocabulary = BTreeMap::new();
            for (common, theirs) in &entry.vocabulario {
                let word = |side: &str| {
                    let side = side.trim();
                    (!side.is_empty() && side.chars().count() <= MAX_WORD_CHARS).then(|| side.to_string())
                };
                let (Some(common), Some(theirs)) = (word(common), word(theirs)) else {
                    return Err(format!(
                        "{at}: each side of a vocabulario pair has 1 to {MAX_WORD_CHARS} characters"
                    ));
                };
                vocabulary.insert(common, theirs);
            }
            state(&at, &entry.estado)?;
            let method = Method {
                id: id.clone(),
                name: text(&at, "nombre", &entry.nombre, MAX_NAME_CHARS)?,
                for_families: text(&at, "para_familias", &entry.para_familias, MAX_FOR_FAMILIES_CHARS)?,
                base: entry.base.clone(),
                summary: text(&at, "resumen", &entry.resumen, MAX_SUMMARY_CHARS)?,
                vocabulary,
            };
            methods.insert(id.clone(), method);
        }
        for (id, method) in &methods {
            let mut seen = vec![id.as_str()];
            let mut base = method.base.as_deref();
            while let Some(next) = base {
                if seen.contains(&next) {
                    return Err(format!("metodo {id}: its bases form a cycle"));
                }
                seen.push(next);
                base = methods.get(next).and_then(|found| found.base.as_deref());
            }
        }

        let mut guides = Vec::new();
        let mut index: BTreeMap<String, Index> = BTreeMap::new();
        let mut topics = HashSet::new();
        for entry in file.guias {
            let at = format!("guia {}/{}", entry.metodo, entry.tema);
            if !methods.contains_key(&entry.metodo) {
                return Err(format!("{at}: metodo must name one of the methods"));
            }
            if !is_id(&entry.tema) {
                return Err(format!("{at}: tema must have only lower-case letters, digits and hyphens"));
            }
            if !topics.insert((entry.metodo.clone(), entry.tema.clone())) {
                return Err(format!("{at}: the method already has a guide for this tema"));
            }
            if entry.habilidades.is_empty() && entry.ramas.is_empty() {
                return Err(format!("{at}: needs at least one habilidad or rama"));
            }
            if entry.desde_grado.as_deref().is_some_and(|grade| !is_grade(grade)) {
                return Err(format!("{at}: desde_grado must be a grade, P1 to P6 or S1 to S5"));
            }
            state(&at, &entry.estado)?;
            let of_method = index.entry(entry.metodo.clone()).or_default();
            for skill in &entry.habilidades {
                if of_method.skills.insert(skill.clone(), guides.len()).is_some() {
                    return Err(format!("{at}: habilidad {skill} is already in a guide of this method"));
                }
            }
            for strand in &entry.ramas {
                if of_method.strands.insert(strand.clone(), guides.len()).is_some() {
                    return Err(format!("{at}: rama {strand} is already in a guide of this method"));
                }
            }
            guides.push(Guide {
                text: text(&at, "texto", &entry.texto, MAX_TEXT_CHARS)?,
                board: text(&at, "pizarra", &entry.pizarra, MAX_BOARD_CHARS)?,
                avoid: text(&at, "evitar", &entry.evitar, MAX_AVOID_CHARS)?,
                method: entry.metodo,
                topic: entry.tema,
                from_grade: entry.desde_grado,
            });
        }
        Ok(Self { subject: subject.to_string(), methods, guides, index })
    }

    /// Refuses a guide for a skill the catalogs do not have, and one for a
    /// strand that is no catalog skill's. `skill_ids` are the package's.
    pub fn check_catalog(&self, skill_ids: &HashSet<&str>) -> Result<(), String> {
        let strands: HashSet<&str> = skill_ids.iter().copied().map(strand_of).collect();
        let topic = |guide: &usize| self.guides.get(*guide).map_or("", |guide| guide.topic.as_str());
        for (method, index) in &self.index {
            for (skill, guide) in &index.skills {
                if !skill_ids.contains(skill.as_str()) {
                    return Err(format!(
                        "guia {method}/{}: habilidad {skill} is not in the catalogs",
                        topic(guide)
                    ));
                }
            }
            for (strand, guide) in &index.strands {
                if !strands.contains(strand.as_str()) {
                    return Err(format!(
                        "guia {method}/{}: rama {strand} is not the strand of any catalog skill",
                        topic(guide)
                    ));
                }
            }
        }
        Ok(())
    }

    /// The subject the methods teach, as the skills catalog names it (`math`).
    pub fn subject(&self) -> &str {
        &self.subject
    }

    /// How many methods there are.
    pub fn len(&self) -> usize {
        self.methods.len()
    }

    pub fn is_empty(&self) -> bool {
        self.methods.is_empty()
    }

    /// How many guides the methods have between them.
    pub fn guides(&self) -> usize {
        self.guides.len()
    }

    pub fn get(&self, id: &str) -> Option<&Method> {
        self.methods.get(id)
    }

    /// The methods as a family is offered them: the national curriculum
    /// first, then the others by name.
    pub fn offered(&self) -> Vec<&Method> {
        let mut offered: Vec<&Method> = self.methods.values().collect();
        offered.sort_by_key(|method| (method.id != NATIONAL, method.name.to_lowercase()));
        offered
    }

    // The package loader rejects cycles before a method is offered to families.
    fn lineage(&self, method: &str) -> impl Iterator<Item = &Method> {
        std::iter::successors(self.get(method), |m| m.base.as_deref().and_then(|id| self.get(id)))
    }

    /// The order an engine session looks for curated hints, fixed at opening.
    pub fn hint_method_ids(&self, chosen: Option<&BTreeMap<String, String>>) -> Vec<String> {
        let id = self.school(chosen).map_or(NATIONAL, |school| school.method.id.as_str());
        self.lineage(id).map(|method| method.id.clone()).collect()
    }

    /// The guide a method gives for a skill: one that names the skill, else
    /// one that names its strand, else what its base gives, down to the root.
    pub fn guide(&self, method: &str, skill_id: &str) -> Option<&Guide> {
        let strand = strand_of(skill_id);
        self.lineage(method).find_map(|method| {
            let index = self.index.get(&method.id)?;
            self.guides.get(*index.skills.get(skill_id).or_else(|| index.strands.get(strand))?)
        })
    }

    /// What a guardian chose, as it is kept: each subject with one of its
    /// methods. A subject left empty is «No lo sé» and is not kept. Refuses a
    /// subject this package has no methods for and a method it does not have.
    pub fn chosen(
        &self,
        asked: &BTreeMap<String, Option<String>>,
    ) -> Result<BTreeMap<String, String>, String> {
        let mut kept = BTreeMap::new();
        for (subject, method) in asked {
            if self.is_empty() {
                return Err("school_methods: no methods are kept here".into());
            }
            if *subject != self.subject {
                return Err(format!("school_methods: methods are kept for {} only", self.subject));
            }
            let Some(method) = method.as_deref().map(str::trim).filter(|method| !method.is_empty()) else {
                continue;
            };
            if !self.methods.contains_key(method) {
                let known: Vec<&str> = self.methods.keys().map(String::as_str).collect();
                return Err(format!("school_methods.{} must be one of: {}", self.subject, known.join(", ")));
            }
            kept.insert(subject.clone(), method.to_string());
        }
        Ok(kept)
    }

    /// The school of a child whose guardian chose one of these methods for
    /// this subject. A method the package no longer has is no method.
    pub fn school(&self, chosen: Option<&BTreeMap<String, String>>) -> Option<School<'_>> {
        let method = self.methods.get(chosen?.get(&self.subject)?)?;
        Some(School { methods: self, method })
    }
}

/// The method under which a skill of a plan is a gap, if it is one. With no
/// method chosen every skill is, under `UNKNOWN`: it says which skills are
/// asked for most. With one, a skill is a gap when the method and its bases
/// have no guide for it; the national method is not missing what MINEDU's
/// teacher guides already explain.
pub fn gap<'a>(school: Option<School<'a>>, explanations: &Explanations, skill_id: &str) -> Option<&'a str> {
    let Some(school) = school else { return Some(UNKNOWN) };
    let covered = school.guide(skill_id).is_some()
        || (school.method.id == NATIONAL && explanations.get(skill_id).is_some());
    (!covered).then_some(school.method.id.as_str())
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    /// A synthetic package in the format aule-content writes: every method and
    /// text in it is invented and says nothing of how anything is taught. With
    /// `fractions.add`, the skill the tests' supervisor plans.
    fn fixture() -> &'static Path {
        Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/content"))
    }

    fn methods() -> Methods {
        Methods::from_package(fixture(), Some("methods/metodos.json"), Some("math")).unwrap()
    }

    /// The skills of the fixture's catalog.
    const CATALOG: [&str; 5] = [
        "fractions.add",
        "fracciones.sumar-igual-denominador",
        "numeros.contar-hasta-10",
        "tiempo.leer-horas-en-punto-y-media",
        "tiempo.leer-horas-y-minutos",
    ];

    fn topic<'a>(methods: &'a Methods, method: &str, skill_id: &str) -> Option<&'a str> {
        methods.guide(method, skill_id).map(|guide| guide.topic.as_str())
    }

    #[test]
    fn a_package_gives_each_method_its_guides_most_specific_first() {
        let methods = methods();
        assert_eq!((methods.len(), methods.guides(), methods.subject()), (2, 4, "math"));
        methods.check_catalog(&CATALOG.into_iter().collect()).unwrap();

        // By the skill's id.
        assert_eq!(topic(&methods, "fichas", "fractions.add"), Some("fichas-suma"));
        assert_eq!(topic(&methods, "minedu", "tiempo.leer-horas-y-minutos"), Some("nacional-reloj"));
        // By its strand: the method's own guide for the strand comes before
        // what its base says of the skill itself.
        assert_eq!(topic(&methods, "fichas", "tiempo.leer-horas-y-minutos"), Some("fichas-tiempo"));
        assert_eq!(topic(&methods, "fichas", "tiempo.leer-horas-en-punto-y-media"), Some("fichas-tiempo"));
        // Through its base, when the method itself has nothing.
        let through = methods.guide("fichas", "fracciones.sumar-igual-denominador").unwrap();
        assert_eq!((through.method.as_str(), through.topic.as_str()), ("minedu", "nacional-fracciones"));
        // And none: the method and its bases say nothing of the skill.
        assert_eq!(topic(&methods, "fichas", "numeros.contar-hasta-10"), None);
        assert_eq!(topic(&methods, "minedu", "tiempo.leer-horas-en-punto-y-media"), None);
        assert_eq!(topic(&methods, "minedu", "fractions.add"), None, "the root has no base to ask");
        assert_eq!(topic(&methods, "otro", "fractions.add"), None);

        let clock = methods.guide("fichas", "tiempo.leer-horas-y-minutos").unwrap();
        assert_eq!(clock.text, "Guía inventada B: el paso delta y después el paso épsilon.");
        assert_eq!(clock.board, "clock inventado para la guía B.");
        assert_eq!(clock.avoid, "Aviso inventado B: el paso sigma.");
        // Kept, and read by nothing yet.
        assert_eq!(clock.from_grade.as_deref(), Some("P1"));
        assert_eq!(methods.guide("fichas", "fractions.add").unwrap().from_grade, None);

        // A family is offered the national curriculum first.
        let offered: Vec<&str> = methods.offered().iter().map(|method| method.id.as_str()).collect();
        assert_eq!(offered, ["minedu", "fichas"]);
        let tokens = methods.get("fichas").unwrap();
        assert_eq!(tokens.name, "Método de las fichas (ejemplo)");
        assert_eq!(tokens.base.as_deref(), Some("minedu"));
        assert_eq!(tokens.for_families, "Texto inventado para las familias, número dos.");
        assert_eq!(tokens.vocabulary.get("palabra uno").map(String::as_str), Some("vocablo uno"));
    }

    #[test]
    fn a_package_without_the_file_still_loads() {
        // The manifest names none: no method to choose and nothing to add.
        let none = Methods::from_package(fixture(), None, Some("math")).unwrap();
        assert!(none.is_empty() && none.guides() == 0 && none.offered().is_empty());
        assert_eq!(none.guide("minedu", "fractions.add"), None);
        assert!(none.school(Some(&BTreeMap::from([("math".into(), "fichas".into())]))).is_none());
        // It names one that is not there, or outside the package, or no
        // subject for it: the package is broken.
        let load = |path: &str, subject: Option<&str>| Methods::from_package(fixture(), Some(path), subject);
        assert!(load("methods/missing.json", Some("math")).is_err());
        assert!(load("../fixtures/content/methods/metodos.json", Some("math")).is_err());
        assert!(load("/etc/passwd", Some("math")).is_err());
        assert!(load("methods/metodos.json", None).unwrap_err().contains("subject"));
        assert!(load("methods/metodos.json", Some("math")).is_ok());
    }

    /// The smallest file with two methods and a guide of each kind.
    fn valid() -> Value {
        json!({
            "formato": 1,
            "descripcion": "For the tests.",
            "metodos": {
                "minedu": {
                    "nombre": "Nacional", "para_familias": "Texto inventado uno.", "base": null,
                    "resumen": "Resumen inventado uno.", "vocabulario": {}, "estado": "borrador", "fuentes": []
                },
                "fichas": {
                    "nombre": "Fichas", "para_familias": "Texto inventado dos.", "base": "minedu",
                    "resumen": "Resumen inventado dos.", "vocabulario": { "palabra": "vocablo" },
                    "estado": "curado",
                    "fuentes": [{ "fuente": "Un libro", "url": "https://example.org/libro", "paginas": "3-4" }]
                }
            },
            "guias": [
                {
                    "metodo": "fichas", "tema": "sumar", "habilidades": ["fractions.add"], "ramas": [],
                    "texto": "Guía inventada uno.", "pizarra": "fraction_bars inventado.",
                    "evitar": "Aviso inventado uno.",
                    "estado": "curado", "fuentes": []
                },
                {
                    "metodo": "minedu", "tema": "hora", "habilidades": [], "ramas": ["tiempo"],
                    "texto": "Guía inventada dos.", "pizarra": "clock inventado.",
                    "evitar": "Aviso inventado dos.",
                    "estado": "borrador", "fuentes": []
                }
            ]
        })
    }

    fn parsed(file: &Value) -> Result<Methods, String> {
        Methods::parse(file.to_string().as_bytes(), "math")
    }

    /// What loading says of `valid()` once `change` has been made to it.
    fn broken(change: fn(&mut Value)) -> String {
        let mut file = valid();
        change(&mut file);
        parsed(&file).err().unwrap_or_default()
    }

    #[test]
    fn a_file_that_would_mislead_the_tutor_is_refused() {
        assert!(parsed(&valid()).is_ok());
        assert!(broken(|file| file["formato"] = json!(2)).contains("formato 1"));
        // The methods: the national one is there and is the root, an id is a
        // slug, and every base is another method, with no way round.
        assert!(
            broken(|file| {
                file["metodos"].as_object_mut().unwrap().remove("minedu");
            })
            .contains("minedu")
        );
        assert!(broken(|file| file["metodos"]["minedu"]["base"] = json!("fichas")).contains("base"));
        assert!(broken(|file| file["metodos"]["fichas"]["base"] = json!("nadie")).contains("base"));
        assert!(broken(|file| file["metodos"]["fichas"]["base"] = json!("fichas")).contains("base"));
        assert!(
            broken(|file| {
                file["metodos"]["fichas"]["base"] = json!("torres");
                file["metodos"]["torres"] = file["metodos"]["fichas"].clone();
                file["metodos"]["torres"]["base"] = json!("fichas");
            })
            .contains("cycle")
        );
        assert!(
            broken(|file| file["metodos"]["Con Mayúsculas"] = file["metodos"]["fichas"].clone())
                .contains("the id")
        );
        assert!(broken(|file| file["metodos"]["fichas"]["estado"] = json!("listo")).contains("estado"));
        // Their texts: there, short enough and with no address in them.
        assert!(broken(|file| file["metodos"]["fichas"]["nombre"] = json!("  ")).contains("nombre"));
        assert!(
            broken(|file| file["metodos"]["fichas"]["nombre"] = json!("a".repeat(MAX_NAME_CHARS + 1)))
                .contains("nombre")
        );
        assert!(
            broken(|file| file["metodos"]["fichas"]["para_familias"] =
                json!("a".repeat(MAX_FOR_FAMILIES_CHARS + 1)))
            .contains("para_familias")
        );
        assert!(
            broken(|file| file["metodos"]["fichas"]["resumen"] = json!("a".repeat(MAX_SUMMARY_CHARS + 1)))
                .contains("resumen")
        );
        assert!(
            broken(|file| file["metodos"]["fichas"]["resumen"] = json!("Mira https://example.org"))
                .contains("URL")
        );
        assert!(
            broken(|file| file["metodos"]["fichas"]["nombre"] = json!("www.example.org")).contains("URL")
        );
        assert!(
            broken(|file| file["metodos"]["fichas"]["vocabulario"]["palabra"] =
                json!("a".repeat(MAX_WORD_CHARS + 1)))
            .contains("vocabulario")
        );
        assert!(
            broken(|file| file["metodos"]["fichas"]["vocabulario"][""] = json!("vacío"))
                .contains("vocabulario")
        );
        assert!(
            broken(|file| {
                for pair in 0..=MAX_VOCABULARY {
                    file["metodos"]["fichas"]["vocabulario"][format!("palabra {pair}")] = json!("otra");
                }
            })
            .contains("vocabulario")
        );
        // The guides: of a method that is there, one for each tema, for a
        // skill or a strand, and each skill and strand in one guide of a method.
        assert!(broken(|file| file["guias"][0]["metodo"] = json!("nadie")).contains("metodo"));
        assert!(broken(|file| file["guias"][0]["tema"] = json!("Sumar bien")).contains("tema"));
        assert!(
            broken(|file| {
                file["guias"][1]["metodo"] = json!("fichas");
                file["guias"][1]["tema"] = json!("sumar");
            })
            .contains("already has a guide")
        );
        assert!(broken(|file| file["guias"][0]["habilidades"] = json!([])).contains("at least one"));
        assert!(
            broken(|file| {
                file["guias"][1]["metodo"] = json!("fichas");
                file["guias"][1]["habilidades"] = json!(["fractions.add"]);
            })
            .contains("habilidad fractions.add is already")
        );
        assert!(
            broken(|file| {
                file["guias"][0]["metodo"] = json!("minedu");
                file["guias"][0]["ramas"] = json!(["tiempo"]);
            })
            .contains("rama tiempo is already")
        );
        assert!(broken(|file| file["guias"][0]["estado"] = json!("")).contains("estado"));
        assert!(broken(|file| file["guias"][0]["desde_grado"] = json!("P7")).contains("desde_grado"));
        assert!(
            broken(|file| file["guias"][0]["texto"] = json!("a".repeat(MAX_TEXT_CHARS + 1)))
                .contains("texto")
        );
        assert!(broken(|file| file["guias"][0]["texto"] = json!("")).contains("texto"));
        assert!(
            broken(|file| file["guias"][0]["pizarra"] = json!("a".repeat(MAX_BOARD_CHARS + 1)))
                .contains("pizarra")
        );
        assert!(
            broken(|file| file["guias"][0]["evitar"] = json!("a".repeat(MAX_AVOID_CHARS + 1)))
                .contains("evitar")
        );
        assert!(broken(|file| file["guias"][0]["evitar"] = json!("No HTTP://example.org")).contains("URL"));
        // A text that is missing is not an empty one: the file is not read at all.
        let unread = broken(|file| {
            file["guias"][0].as_object_mut().unwrap().remove("pizarra");
        });
        assert!(unread.contains("pizarra"), "{unread}");

        // Against the catalogs: a guide is for skills and strands they have.
        let methods = parsed(&valid()).unwrap();
        assert!(methods.check_catalog(&["fractions.add", "tiempo.leer-horas-y-minutos"].into()).is_ok());
        let unknown = methods.check_catalog(&["tiempo.leer-horas-y-minutos"].into()).unwrap_err();
        assert!(unknown.contains("guia fichas/sumar: habilidad fractions.add"), "{unknown}");
        let unknown = methods.check_catalog(&["fractions.add"].into()).unwrap_err();
        assert!(unknown.contains("guia minedu/hora: rama tiempo"), "{unknown}");
    }

    #[test]
    fn the_loader_takes_what_the_content_checker_takes() {
        // The longest texts, a field the loader does not know, the sources
        // and a grade to start from: the file loads, on one line each.
        let mut file = valid();
        file["metodos"]["fichas"]["nombre"] = json!("ñ".repeat(MAX_NAME_CHARS));
        file["metodos"]["fichas"]["resumen"] = json!("á".repeat(MAX_SUMMARY_CHARS));
        file["metodos"]["fichas"]["algo_nuevo"] = json!({ "que": "vendrá" });
        file["guias"][0]["texto"] =
            json!(format!("Guía  inventada\nuno.{}", "é".repeat(MAX_TEXT_CHARS - 20)));
        file["guias"][0]["pizarra"] = json!("ó".repeat(MAX_BOARD_CHARS));
        file["guias"][0]["evitar"] = json!("ú".repeat(MAX_AVOID_CHARS));
        file["guias"][0]["desde_grado"] = json!("S5");
        file["guias"][0]["algo_nuevo"] = json!(true);
        file["guias"][1]["habilidades"] = json!(["tiempo.leer-horas-y-minutos"]);
        let methods = parsed(&file).unwrap();
        let guide = methods.guide("fichas", "fractions.add").unwrap();
        assert!(guide.text.starts_with("Guía inventada uno."), "{}", guide.text);
        assert_eq!(guide.from_grade.as_deref(), Some("S5"));
        // A skill named by one guide and its strand by the same one are one guide.
        assert_eq!(topic(&methods, "minedu", "tiempo.leer-horas-y-minutos"), Some("hora"));
        assert_eq!(topic(&methods, "minedu", "tiempo.calendario"), Some("hora"));
    }

    #[test]
    fn a_guardians_choice_is_a_method_of_the_list_and_nothing_else() {
        let methods = methods();
        let asked = |subject: &str, method: Option<&str>| {
            methods.chosen(&BTreeMap::from([(subject.to_string(), method.map(str::to_string))]))
        };
        assert_eq!(
            asked("math", Some("fichas")).unwrap(),
            BTreeMap::from([("math".into(), "fichas".into())])
        );
        // «No lo sé»: nothing is kept for the subject.
        assert!(asked("math", None).unwrap().is_empty());
        assert!(asked("math", Some("  ")).unwrap().is_empty());
        assert!(methods.chosen(&BTreeMap::new()).unwrap().is_empty());
        // A method that is not on the list is refused, a school's name with it.
        assert!(asked("math", Some("otro")).unwrap_err().contains("one of: fichas, minedu"));
        assert!(asked("math", Some("Colegio de Ejemplo")).is_err());
        assert!(asked("ciencia", Some("fichas")).unwrap_err().contains("math only"));
        assert!(asked("ciencia", None).is_err());
        // Without a package's methods there is nothing to choose.
        let none = Methods::default();
        assert!(none.chosen(&BTreeMap::new()).unwrap().is_empty());
        assert!(none.chosen(&BTreeMap::from([("math".into(), Some("fichas".into()))])).is_err());

        // The school of a child is the method kept for this subject, while the package has it.
        let kept = |method: &str| BTreeMap::from([("math".to_string(), method.to_string())]);
        assert_eq!(methods.school(Some(&kept("fichas"))).unwrap().method.id, "fichas");
        assert!(methods.school(Some(&kept("retirado"))).is_none());
        assert!(methods.school(Some(&BTreeMap::from([("ciencia".into(), "fichas".into())]))).is_none());
        assert!(methods.school(None).is_none());
    }

    #[test]
    fn a_gap_is_a_skill_the_childs_method_and_its_bases_have_no_guide_for() {
        let methods = methods();
        let explanations = Explanations::parse(
            json!({
                "formato": 1,
                "explicaciones": {
                    "conteo": { "texto": "Un texto inventado para el conteo.", "fuentes": [] }
                },
                "habilidades": [{ "id": "numeros.contar-hasta-10", "explicacion": "conteo" }]
            })
            .to_string()
            .as_bytes(),
        )
        .unwrap();
        let kept = |method: &str| BTreeMap::from([("math".to_string(), method.to_string())]);
        let (tokens, national) = (kept("fichas"), kept("minedu"));
        let of = |chosen: Option<&BTreeMap<String, String>>, skill_id: &str| {
            gap(methods.school(chosen), &explanations, skill_id)
        };
        // Its own guide, or one of its base's: nothing is missing.
        assert_eq!(of(Some(&tokens), "fractions.add"), None);
        assert_eq!(of(Some(&tokens), "tiempo.leer-horas-y-minutos"), None);
        assert_eq!(of(Some(&tokens), "fracciones.sumar-igual-denominador"), None);
        // No guide in its chain: a gap of the method's, though MINEDU's
        // teacher guides explain the skill.
        assert_eq!(of(Some(&tokens), "numeros.contar-hasta-10"), Some("fichas"));
        // For the national method that explanation is its own way...
        assert_eq!(of(Some(&national), "numeros.contar-hasta-10"), None);
        // ...and a skill with neither is a gap of its own.
        assert_eq!(of(Some(&national), "fractions.add"), Some("minedu"));
        // With no method chosen every planned skill counts.
        assert_eq!(of(None, "fractions.add"), Some(UNKNOWN));
        assert_eq!(of(None, "numeros.contar-hasta-10"), Some(UNKNOWN));
    }

    #[test]
    fn the_tutor_is_told_the_method_with_its_summary_and_the_words_of_the_class() {
        let methods = methods();
        assert_eq!(
            methods.get("fichas").unwrap().as_instructions("math"),
            "Their school teaches math with the method «Método de las fichas (ejemplo)»: «Resumen inventado \
             número dos: el paso gamma, el paso delta y el paso épsilon.» Use the words of their class: \
             «vocablo dos» for «palabra dos», «vocablo uno» for «palabra uno»."
        );
        // A method with no words of its own says none.
        let national = methods.get("minedu").unwrap().as_instructions("math");
        assert!(
            national.starts_with("Their school teaches math with the method «Currículo nacional (ejemplo)»")
        );
        assert!(national.ends_with("el paso alfa y después el paso beta.»"), "{national}");
    }
}
