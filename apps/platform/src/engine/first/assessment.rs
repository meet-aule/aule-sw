//! A grade selects six difficulty bands in a shared bank. The grade and
//! form stay fixed across interruptions. A skipped or unreadable answer is
//! never evidence. In particular, a prior alone cannot place a student.

use std::collections::{BTreeSet, HashSet};
use std::path::Path;

use aule_core::texto;
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;

use super::super::{Line, choices, visuals};
use super::content::{Common, Lines, Map, read};
use crate::learning::{CheckedItem, NewAttempt, is_grade, is_slug};

const LEVELS: [&str; 6] = ["L1", "L2", "L3", "L4", "L5", "L6"];
const START: u8 = 3;

#[derive(Deserialize)]
pub(super) struct Test {
    pub competencias: Vec<Domain>,
    pub lineas: Map<Lines>,
    puntos_del_banco: Vec<String>,
    pub tabla_por_grado: Map<Map<String>>,
    modelo: Model,
}

#[derive(Deserialize)]
pub(super) struct Domain {
    pub id: String,
    pub nombre: String,
    pub en: String,
}

#[derive(Deserialize)]
struct Model {
    dificultad_semilla: Map<f64>,
    confianza: f64,
}

#[derive(Deserialize)]
struct Point {
    punto: String,
    items: Vec<Item>,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Item {
    pub id: String,
    punto: String,
    competencia: String,
    tramo: String,
    forma: Form,
    paralelo_de: Option<String>,
    habilidad: Option<String>,
    enunciado: String,
    neutro: Option<String>,
    en_pantalla: Option<String>,
    pub respuesta: String,
    #[serde(default)]
    opciones: Vec<String>,
    #[serde(default)]
    acepta: Vec<String>,
    #[serde(default)]
    lecturas: Vec<Vec<String>>,
    tiempo_s: u32,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq, Debug)]
pub(super) enum Form {
    A,
    B,
}

pub(super) struct Bank(Map<Item>);

impl Bank {
    pub fn load(directory: &Path, test: &Test, skills: &HashSet<&str>) -> Result<Self, String> {
        let mut items = Map::new();
        let mut pairs = BTreeSet::new();
        let ids: BTreeSet<_> = test.competencias.iter().map(|d| &d.id).collect();
        let model = &test.modelo;
        if test.competencias.len() != 4
            || ids.len() != 4
            || ids.iter().any(|id| !is_slug(id))
            || !(0.8..1.0).contains(&model.confianza)
            || !LEVELS
                .iter()
                .all(|k| model.dificultad_semilla.get(*k).is_some_and(|b| (-4.0..=4.0).contains(b)))
            || !LEVELS.windows(2).all(|w| model.dificultad_semilla[w[0]] < model.dificultad_semilla[w[1]])
        {
            return Err("invalid assessment domains or scale".into());
        }
        for point in &test.puntos_del_banco {
            if !is_grade(point) && !matches!(point.as_str(), "inicial" | "destacado") {
                return Err("invalid bank point".into());
            }
            let data: Point = read(&directory.join(format!("{}.json", point.to_lowercase())))?;
            if &data.punto != point {
                return Err(format!("wrong bank point {point}"));
            }
            for item in data.items {
                if !ids.contains(&item.competencia) || &item.punto != point || !item.valid(skills) {
                    return Err(format!("invalid assessment item {}", item.id));
                }
                if items.insert(item.id.clone(), item).is_some() {
                    return Err("duplicate assessment item".into());
                }
            }
        }
        for item in items.values().filter(|i| i.forma == Form::B) {
            let a = item.paralelo_de.as_ref().and_then(|id| items.get(id)).ok_or("missing paired item")?;
            if a.forma != Form::A
                || a.cell() != item.cell()
                || a.competencia != item.competencia
                || a.habilidad != item.habilidad
                || a.opciones.len() != item.opciones.len()
                || a.statement(None) == item.statement(None)
                || !pairs.insert(&a.id)
            {
                return Err(format!("invalid pair for {}", item.id));
            }
        }
        if pairs.len() * 2 != items.len() || test.tabla_por_grado.len() != 11 {
            return Err("incomplete assessment forms or grade table".into());
        }
        for (grade, table) in &test.tabla_por_grado {
            if !is_grade(grade) || table.len() != 6 || table.get("L3") != Some(&format!("{grade}:nucleo")) {
                return Err(format!("invalid grade row {grade}"));
            }
            for level in LEVELS {
                let cell = table.get(level).ok_or("missing assessment level")?;
                for domain in &test.competencias {
                    let count = items
                        .values()
                        .filter(|i| i.forma == Form::A && i.competencia == domain.id && i.cell() == *cell)
                        .count();
                    if count
                        < if level == "L3" || table.values().filter(|c| *c == cell).count() > 1 {
                            3
                        } else {
                            2
                        }
                    {
                        return Err(format!("insufficient bank for {grade} {level} {}", domain.id));
                    }
                }
            }
        }
        Ok(Self(items))
    }
}

impl Item {
    fn cell(&self) -> String {
        format!("{}:{}", self.punto, self.tramo)
    }

    fn valid(&self, skills: &HashSet<&str>) -> bool {
        let canonical = self.respuesta.replace(',', ".");
        let answerable = if self.opciones.is_empty() {
            math_check::parse_rational(&canonical).is_some()
        } else {
            self.opciones.len() >= 2
                && choices(&self.opciones).is_some()
                && self.opciones.contains(&self.respuesta)
        };
        let mut aliases = BTreeSet::new();
        let readable = self.lecturas.is_empty()
            || (self.lecturas.len() == self.opciones.len()
                && self.lecturas.iter().all(|forms| {
                    !forms.is_empty()
                        && forms.iter().all(|phrase| {
                            let words = texto::normalizar(phrase);
                            !words.is_empty()
                                && phrase.chars().count() <= 100
                                && phrase.chars().all(|c| c.is_alphanumeric() || c == ' ')
                                && aliases.insert(words)
                        })
                }));
        is_slug(&self.id)
            && readable
            && self.id.starts_with("t2-")
            && matches!(self.tramo.as_str(), "nucleo" | "completo")
            && (self.forma == Form::B) == self.paralelo_de.is_some()
            && self.habilidad.as_deref().is_none_or(|s| skills.contains(s))
            && (20..=120).contains(&self.tiempo_s)
            && answerable
            && !self.enunciado.trim().is_empty()
            && self.enunciado.chars().count() <= 300
            && !self.enunciado.replace("{mascota}", "").contains(['{', '}'])
            && self.enunciado.contains("{mascota}") == self.neutro.is_some()
            && self.neutro.as_ref().is_none_or(|s| !s.contains(['{', '}']) && s.chars().count() <= 300)
            && visuals::statement(None, &self.display(None)).is_some()
    }

    fn statement(&self, pet: Option<&str>) -> String {
        match pet {
            Some(name) => self.enunciado.replace("{mascota}", name),
            None => self.neutro.as_ref().unwrap_or(&self.enunciado).clone(),
        }
    }

    // Without a separate math display use the same authored version on
    // screen and in speech. A game alias can only come from a closed list.
    pub fn display(&self, pet: Option<&str>) -> String {
        self.en_pantalla.clone().unwrap_or_else(|| self.statement(pet))
    }

    pub fn line(&self, pet: Option<&str>) -> Line {
        let mut line = Line::fixed(&self.statement(pet), visuals::statement(None, &self.display(pet)));
        line.echoes = pet.is_some() && self.neutro.is_some();
        line.choices = choices(&self.opciones);
        line
    }

    /// Whether `text` answers the item right, `None` when it cannot be read.
    /// The words that choose an option by its place, name an option or
    /// exclude one are the program's (`posicion_1`..`posicion_4`, `opcion`,
    /// `excluye`), in its language.
    pub fn grade(&self, text: &str, common: &Common) -> Option<bool> {
        let normalized = texto::normalizar(text);
        if text.trim() == self.respuesta || self.acepta.iter().any(|a| a.eq_ignore_ascii_case(text.trim())) {
            return Some(true);
        }
        if !self.opciones.is_empty() {
            if let Some(option) = self.opciones.iter().find(|o| o.as_str() == text.trim()) {
                return Some(option == &self.respuesta);
            }
            // Positions must be explicit, a whole answer. In particular,
            // "two" can be the numerical answer even when it is the first option.
            let position = ["posicion_1", "posicion_2", "posicion_3", "posicion_4"].iter().position(|key| {
                common.readers(key).iter().any(|phrase| texto::normalizar(phrase) == normalized)
            });
            if let Some(index) = position {
                return Some(self.opciones.get(index)? == &self.respuesta);
            }
            if common.has_word(&normalized, "opcion") {
                return None;
            }
            if !text.contains(['+', '-', '−', '^', '(', ')'])
                && let Some(index) = self
                    .lecturas
                    .iter()
                    .position(|forms| forms.iter().any(|form| texto::normalizar(form) == normalized))
            {
                return Some(self.opciones.get(index)? == &self.respuesta);
            }
            if self.opciones.iter().all(|o| math_check::parse_rational(&o.replace(',', ".")).is_some()) {
                let mut found = self.opciones.iter().filter(|o| numeric(o, text) == Some(true));
                let option = found.next()?;
                return found.next().is_none().then_some(option == &self.respuesta);
            }
            // Never discard signs and punctuation to match expressions,
            // points or decimals. The exact choice above is still valid.
            if self.opciones.iter().any(|o| o.contains(['+', '-', '−', '²', '^', '(', ')', ',', '.']))
                || text.contains(['+', '-', '−', '^', '(', ')'])
            {
                return None;
            }
            // A bare number is read as an answer, never an option index.
            let mut matching = self.opciones.iter().filter(|o| texto::normalizar(o) == normalized);
            if let Some(option) = matching.next() {
                return (matching.next().is_none() && !normalized.is_empty())
                    .then_some(option == &self.respuesta);
            }
            if common.has_word(&normalized, "excluye") {
                return None;
            }
            let mut found =
                self.opciones.iter().filter(|o| texto::leer_opcion(text, std::slice::from_ref(o)).is_some());
            let choice = found.next()?;
            return found.next().is_none().then_some(choice == &self.respuesta);
        }
        numeric(&self.respuesta, text)
    }
}

fn numeric(answer: &str, text: &str) -> Option<bool> {
    let expected = math_check::parse_rational(&answer.replace(',', "."))?;
    match math_check::judge(&[math_check::Answer::any(expected)], text, crate::exercise::notation("es"))
        .verdict
    {
        math_check::Verdict::Correct => Some(true),
        math_check::Verdict::Incorrect | math_check::Verdict::WrongForm => Some(false),
        _ => None,
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Observation {
    item: String,
    domain: String,
    skill: String,
    level: u8,
    options: usize,
    correct: bool,
    checked: CheckedItem,
    #[serde(with = "crate::when::rfc3339")]
    at: OffsetDateTime,
}

impl Observation {
    pub fn attempt(&self) -> NewAttempt {
        NewAttempt {
            skill_id: self.skill.clone(),
            question_id: Some(self.item.clone()),
            correct: self.correct,
            credit: None,
            choice: self.options > 0,
            at: Some(self.at),
            checked_item: Some(self.checked.clone()),
            session_exercise_id: None,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Assessment {
    pub form: Form,
    pub order: Vec<String>,
    pub levels: Map<u8>,
    domain_index: usize,
    level: u8,
    presented: usize,
    seen: Vec<String>,
    pub evidence: Vec<Observation>,
    pub carried: usize,
}

impl Assessment {
    pub fn new(form: Form, test: &Test) -> Self {
        Self {
            form,
            order: test.competencias.iter().map(|d| d.id.clone()).collect(),
            levels: Map::new(),
            domain_index: 0,
            level: START,
            presented: 0,
            seen: Vec::new(),
            evidence: Vec::new(),
            carried: 0,
        }
    }

    pub fn current<'a>(&self, grade: &str, test: &Test, bank: &'a Bank) -> Option<&'a Item> {
        let domain = self.order.get(self.domain_index)?;
        let cell =
            test.tabla_por_grado.get(grade)?.get(*LEVELS.get(usize::from(self.level.checked_sub(1)?))?)?;
        bank.0.values().find(|i| {
            i.forma == self.form
                && &i.competencia == domain
                && !self.seen.contains(&i.id)
                && &i.cell() == cell
        })
    }

    pub fn counts(&self, domain: &str) -> (usize, usize) {
        let attempts = self.evidence.iter().filter(|o| o.domain == domain);
        (attempts.clone().filter(|o| o.correct).count(), attempts.count())
    }

    pub fn changed_domain(&self) -> bool {
        self.presented == 0 && !self.finished()
    }

    pub fn two_misses(&self) -> bool {
        let mut last = self.evidence.iter().rev();
        (0..2).all(|_| {
            last.next().is_some_and(|o| !o.correct && Some(&o.domain) == self.order.get(self.domain_index))
        })
    }

    pub fn finished(&self) -> bool {
        self.domain_index >= self.order.len()
    }

    /// Omissions give no evidence. Only a request for an easier problem
    /// lowers the next difficulty without a score.
    pub fn observe(
        &mut self,
        item: &Item,
        answer: Option<bool>,
        easier: bool,
        test: &Test,
        maximum: usize,
        now: OffsetDateTime,
    ) {
        self.presented += 1;
        self.seen.push(item.id.clone());
        let asked = self.level;
        if let Some(correct) = answer {
            // A domain without a catalog link still has evidence. Its
            // separate namespace must never imply mastery of a taught skill.
            let skill = item
                .habilidad
                .clone()
                .unwrap_or_else(|| format!("t2.{}.{}", item.punto.to_lowercase(), item.competencia));
            self.evidence.push(Observation {
                item: item.id.clone(),
                domain: item.competencia.clone(),
                skill,
                level: asked,
                correct,
                at: now,
                options: item.opciones.len(),
                checked: CheckedItem::new(&serde_json::to_vec(item).unwrap_or_default(), "t2-v1", 0),
            });
            self.level = if correct { (asked + 1).min(6) } else { (asked - 1).max(1) };
        } else if easier {
            self.level = asked.saturating_sub(1).max(1);
        }
        let answers: Vec<_> = self.evidence.iter().filter(|o| o.domain == item.competencia).collect();
        let placement = test.modelo.placement(&answers);
        // Check confidence at the band actually tested. A floor crossed by
        // the prior would stop every route after the third response.
        if self.presented >= maximum || placement.is_some_and(|level| level >= asked) {
            self.finish_domain(placement);
        }
    }

    fn finish_domain(&mut self, placement: Option<u8>) {
        if let (Some(domain), Some(level)) = (self.order.get(self.domain_index), placement) {
            self.levels.insert(domain.clone(), level);
        }
        self.domain_index += 1;
        self.level = START;
        self.presented = 0;
    }

    // Several skips can exhaust the same band. A missing question cannot
    // become a repeated one and does not end the rest of the test.
    pub fn exhausted(&mut self, test: &Test) {
        let answers: Vec<_> =
            self.evidence.iter().filter(|o| Some(&o.domain) == self.order.get(self.domain_index)).collect();
        self.finish_domain(test.modelo.placement(&answers));
    }
}

impl Model {
    /// Normal prior on the grade core, unit slope, chance floor only for
    /// choices. A conservative lower bound, never a population percentile.
    fn placement(&self, observations: &[&Observation]) -> Option<u8> {
        if observations.len() < 3 {
            return None;
        }
        let mut above = [0.0; 6];
        let mut total = 0.0;
        for step in -40..=40 {
            let theta = f64::from(step) / 10.0;
            let mut mass = (-0.5 * theta * theta).exp();
            for observation in observations {
                let label = LEVELS.get(usize::from(observation.level.checked_sub(1)?))?;
                let b = self.dificultad_semilla.get(*label)?;
                let floor = if observation.options == 0 { 0.0 } else { 1.0 / observation.options as f64 };
                let probability = floor + (1.0 - floor) / (1.0 + (b - theta).exp());
                mass *= if observation.correct { probability } else { 1.0 - probability };
            }
            for (i, threshold) in LEVELS.iter().enumerate() {
                if theta >= self.dificultad_semilla[*threshold] {
                    above[i] += mass;
                }
            }
            total += mass;
        }
        above.iter().rposition(|mass| mass / total >= self.confianza).map(|index| index as u8 + 1)
    }
}

impl Bank {
    /// Exercise all accepted voice forms, including distractors and items
    /// that the three deterministic paths would otherwise never reach.
    pub fn check_readings(&self, common: &super::content::Common) -> Result<(), String> {
        for item in self.0.values() {
            let check = |reply: &str, correct: bool| {
                if common.intent(&texto::normalizar(reply)).is_some()
                    || item.grade(reply, common) != Some(correct)
                {
                    Err(format!("ambiguous first session response in {}", item.id))
                } else {
                    Ok(())
                }
            };
            check(&item.respuesta, true)?;
            for alias in &item.acepta {
                check(alias, true)?;
            }
            for (i, choice) in item.opciones.iter().enumerate() {
                let correct = choice == &item.respuesta;
                check(choice, correct)?;
                check(&format!("opción {}", i + 1), correct)?;
                for alias in item.lecturas.get(i).into_iter().flatten() {
                    check(alias, correct)?;
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Synthetic readers in Spanish; a program brings its own language's.
    fn words() -> Common {
        serde_json::from_value(json!({
            "formato":1,"fases":[],"reloj":{},"apertura":{},"encuadre":{},"puentes":{},"despedida":{},
            "acuses":{},"situaciones":{},"pregunta_al_tutor":[],"resumen":{},"calendario":[],
            "lectores":{
                "posicion_1":["primera","la primera","opcion a","opcion 1","opcion uno"],
                "posicion_2":["segunda","la segunda","opcion b","opcion 2","opcion dos","la opcion dos"],
                "posicion_3":["tercera","la tercera","opcion c","opcion 3","opcion tres"],
                "posicion_4":["cuarta","la cuarta","opcion d","opcion 4","opcion cuatro"],
                "opcion":["opcion"],"excluye":["no","ni","excepto","menos"]
            }
        }))
        .unwrap()
    }

    fn item(options: &[&str], readings: &[&[&str]]) -> Item {
        serde_json::from_value(json!({
            "id":"t2-test","punto":"P1","competencia":"mock","tramo":"nucleo","forma":"A",
            "enunciado":"Pick one?","opciones":options,"lecturas":readings,
            "respuesta":options[0],"tiempo_s":30
        }))
        .unwrap()
    }

    #[test]
    fn positions_are_explicit_and_numbers_are_mathematical_answers() {
        let common = words();
        let question = item(&["2", "1", "3"], &[]);
        assert_eq!(question.grade("dos", &common), Some(true));
        assert_eq!(question.grade("1", &common), Some(false));
        assert_eq!(question.grade("la primera", &common), Some(true));
        assert_eq!(question.grade("la opción dos", &common), Some(false));
        assert_eq!(question.grade("opción A", &common), Some(true));
        assert_eq!(question.grade("opción cuatro", &common), None);
        assert_eq!(question.grade("opción 1 o 2", &common), None);
    }

    #[test]
    fn algebraic_choices_keep_their_signs_and_grouping_in_speech() {
        let common = words();
        let question = item(&["q − 7", "q + 7"], &[&["cu menos siete"], &["cu más siete"]]);
        assert_eq!(question.grade("q 7", &common), None);
        assert_eq!(question.grade("cu menos siete.", &common), Some(true));
        assert_eq!(question.grade("cu más siete", &common), Some(false));
        assert_eq!(question.grade("la segunda", &common), Some(false));
        assert_eq!(question.grade("no es la primera", &common), None);
        let signed = item(&["-7", "-9"], &[&["menos siete"], &["menos nueve"]]);
        assert_eq!(signed.grade("menos siete", &common), Some(true));
        assert_eq!(signed.grade("siete", &common), None);
        assert_eq!(signed.grade("menos nueve", &common), Some(false));
    }
}
