//! What MINEDU's teacher guides anticipate about each primary skill (AUL-15):
//! the doubts a child typically has with it and how the guides explain them.
//! aule-content writes them in `sources/minedu-primaria.json`, one text per
//! group of skills, in spoken Peruvian Spanish and with the pages they come
//! from; the manifest's `minedu.path` points to it. A package without it
//! loads as before, with nothing to add to a plan.
//!
//! The tutor reads the text next to the skill its plan works on
//! (`supervisor::Brief::as_instructions`), to use while teaching. The sources
//! stay here, for the team; they are not the tutor's business.

use std::collections::{BTreeMap, HashSet};
use std::path::{Component, Path};

use serde::Deserialize;

use super::is_slug;

/// The longest text aule-content writes (`scripts/check-sources.py`).
pub const MAX_CHARS: usize = 400;

/// One explanation, shared by the skills that name it.
#[derive(Clone, Debug, PartialEq)]
pub struct Explanation {
    /// Its key in the file (`conteo`, say), shared by every skill that uses it.
    pub key: String,
    pub text: String,
    /// The guides it comes from, as `fuente p. páginas`.
    pub sources: Vec<String>,
}

/// Each skill's explanation, by skill id.
#[derive(Clone, Debug, Default)]
pub struct Explanations {
    by_skill: BTreeMap<String, Explanation>,
}

#[derive(Deserialize)]
struct File {
    formato: u32,
    #[serde(default)]
    explicaciones: BTreeMap<String, Entry>,
    #[serde(default)]
    habilidades: Vec<Skill>,
}

#[derive(Deserialize)]
struct Entry {
    texto: String,
    #[serde(default)]
    fuentes: Vec<Cited>,
}

#[derive(Deserialize)]
struct Cited {
    fuente: String,
    #[serde(default)]
    paginas: String,
}

#[derive(Deserialize)]
struct Skill {
    id: String,
    #[serde(default)]
    explicacion: Option<String>,
}

impl Explanations {
    /// The explanations of the package in `directory`, at the manifest's
    /// `minedu.path`; none when the manifest names no file.
    pub fn from_package(directory: &Path, path: Option<&str>) -> Result<Self, String> {
        let Some(path) = path else { return Ok(Self::default()) };
        let relative = Path::new(path);
        if relative.components().any(|part| !matches!(part, Component::Normal(_))) {
            return Err(format!("minedu.path {path:?} must stay inside the package"));
        }
        let file = directory.join(relative);
        let bytes = std::fs::read(&file).map_err(|error| format!("{}: {error}", file.display()))?;
        Self::parse(&bytes).map_err(|error| format!("{}: {error}", file.display()))
    }

    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        let file: File = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
        if file.formato != 1 {
            return Err("expected formato 1".into());
        }
        for (key, entry) in &file.explicaciones {
            let text = entry.texto.trim();
            if text.is_empty() || text.chars().count() > MAX_CHARS {
                return Err(format!("explicacion {key}: texto must have 1 to {MAX_CHARS} characters"));
            }
        }
        let mut by_skill = BTreeMap::new();
        for skill in file.habilidades {
            if !is_slug(&skill.id) {
                return Err(format!("skill id {:?} is not valid", skill.id));
            }
            let Some(key) = skill.explicacion else { continue };
            let entry = file
                .explicaciones
                .get(&key)
                .ok_or_else(|| format!("{}: unknown explicacion {key}", skill.id))?;
            let explanation = Explanation {
                key: key.clone(),
                text: entry.texto.trim().to_string(),
                sources: entry
                    .fuentes
                    .iter()
                    .map(|cited| format!("{} p. {}", cited.fuente, cited.paginas))
                    .collect(),
            };
            if by_skill.insert(skill.id.clone(), explanation).is_some() {
                return Err(format!("{}: listed twice", skill.id));
            }
        }
        Ok(Self { by_skill })
    }

    pub fn get(&self, skill_id: &str) -> Option<&Explanation> {
        self.by_skill.get(skill_id)
    }

    /// How many skills have one.
    pub fn len(&self) -> usize {
        self.by_skill.len()
    }

    pub fn is_empty(&self) -> bool {
        self.by_skill.is_empty()
    }

    /// How many different texts there are.
    pub fn texts(&self) -> usize {
        self.by_skill.values().map(|explanation| explanation.key.as_str()).collect::<HashSet<_>>().len()
    }

    /// The skills that have one.
    pub fn skill_ids(&self) -> impl Iterator<Item = &str> {
        self.by_skill.keys().map(String::as_str)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A synthetic file in the format aule-content writes: every text and source
    /// in it is invented. The public test snapshot of the package
    /// (`scripts/prepare-test-content.sh`) predates the format.
    fn fixture() -> &'static Path {
        Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/content"))
    }

    #[test]
    fn a_package_gives_each_skill_its_teacher_guide_explanation() {
        let explanations =
            Explanations::from_package(fixture(), Some("sources/minedu-primaria.json")).unwrap();
        assert_eq!(explanations.len(), 4);
        assert_eq!(explanations.texts(), 2);
        let counting = explanations.get("numeros.contar-hasta-10").unwrap();
        assert_eq!(counting.key, "ejemplo-uno");
        assert!(counting.text.starts_with("Explicación inventada número uno."), "{}", counting.text);
        assert_eq!(counting.sources, ["guia-b p. 12", "guia-c p. 3-4"]);
        // Skills of one group share its text.
        assert_eq!(explanations.get("numeros.contar-hasta-20"), Some(counting));
        assert_eq!(explanations.get("fractions.add").unwrap().key, "ejemplo-dos");
        assert!(explanations.get("algebra.ecuaciones").is_none());
    }

    #[test]
    fn a_package_without_the_file_still_loads() {
        // The manifest names none: nothing to add.
        assert!(Explanations::from_package(fixture(), None).unwrap().is_empty());
        // It names one that is not there, or outside the package: the package is broken.
        assert!(Explanations::from_package(fixture(), Some("sources/missing.json")).is_err());
        assert!(
            Explanations::from_package(fixture(), Some("../fixtures/content/sources/minedu-primaria.json"))
                .is_err()
        );
        assert!(Explanations::from_package(fixture(), Some("/etc/passwd")).is_err());
    }

    #[test]
    fn a_file_that_would_mislead_the_tutor_is_refused() {
        let file = |explanation: &str, text: &str| {
            serde_json::json!({
                "formato": 1,
                "explicaciones": { "conteo": { "texto": text, "fuentes": [] } },
                "habilidades": [{ "id": "numeros.contar-hasta-10", "explicacion": explanation }]
            })
            .to_string()
        };
        assert!(Explanations::parse(file("conteo", "Un texto inventado.").as_bytes()).is_ok());
        assert!(Explanations::parse(file("otra", "Un texto inventado.").as_bytes()).is_err());
        assert!(Explanations::parse(file("conteo", "  ").as_bytes()).is_err());
        assert!(Explanations::parse(file("conteo", &"a".repeat(MAX_CHARS + 1)).as_bytes()).is_err());
        assert!(Explanations::parse(br#"{"formato": 2}"#).is_err());
    }
}
