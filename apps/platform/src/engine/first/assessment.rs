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
use super::exam::OnSheet;
use crate::learning::{CheckedItem, NewAttempt, is_grade, is_slug};

const LEVELS: [&str; 6] = ["L1", "L2", "L3", "L4", "L5", "L6"];
const START: u8 = 3;

#[derive(Deserialize)]
pub(super) struct Test {
    pub competencias: Vec<Domain>,
    pub lineas: Map<Lines>,
    puntos_del_banco: Vec<String>,
    pub tabla_por_grado: Map<Map<String>>,
    pub modelo: Model,
}

#[derive(Deserialize)]
pub(super) struct Domain {
    pub id: String,
    pub nombre: String,
    pub en: String,
}

#[derive(Deserialize)]
pub(super) struct Model {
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
    pub punto: String,
    pub competencia: String,
    pub tramo: String,
    pub forma: Form,
    paralelo_de: Option<String>,
    pub habilidad: Option<String>,
    enunciado: String,
    neutro: Option<String>,
    pub en_pantalla: Option<String>,
    pub respuesta: String,
    #[serde(default)]
    pub opciones: Vec<String>,
    #[serde(default)]
    acepta: Vec<String>,
    #[serde(default)]
    lecturas: Vec<Vec<String>>,
    tiempo_s: u32,
    /// How the exam puts the question. Left out of the item's revision
    /// (`Observation::checked`): the conversation asks it as before.
    #[serde(default, skip_serializing)]
    pub examen: Option<OnSheet>,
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

    pub fn items(&self) -> impl Iterator<Item = &Item> {
        self.0.values()
    }

    pub fn item(&self, id: &str) -> Option<&Item> {
        self.0.get(id)
    }
}

impl Item {
    /// The skill an answer is evidence of. A question without a catalog link
    /// still has evidence: its separate namespace must never imply mastery of
    /// a taught skill.
    pub fn evidence_of(&self) -> String {
        self.habilidad
            .clone()
            .unwrap_or_else(|| format!("t2.{}.{}", self.punto.to_lowercase(), self.competencia))
    }

    pub fn pair_id(&self) -> &str {
        self.paralelo_de.as_deref().unwrap_or(&self.id)
    }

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

    pub fn statement(&self, pet: Option<&str>) -> String {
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
    /// Whether the student answers by choosing one of the options.
    pub fn chooses(&self) -> bool {
        !self.opciones.is_empty()
    }

    pub fn grade(&self, text: &str, common: &Common) -> Option<bool> {
        super::super::answer::Answer {
            respuesta: &self.respuesta,
            opciones: &self.opciones,
            acepta: &self.acepta,
            lecturas: &self.lecturas,
        }
        .grade(text, &common.lectores)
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
    // Applications already in progress must keep the selection order
    // that produced their baseline, even after reconnecting or starting B.
    #[serde(default)]
    paired_order: bool,
    // Keep the previous order for a baseline that only paired upper pools.
    #[serde(default)]
    paired_lower: bool,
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
            paired_order: true,
            paired_lower: true,
            levels: Map::new(),
            domain_index: 0,
            level: START,
            presented: 0,
            seen: Vec::new(),
            evidence: Vec::new(),
            carried: 0,
        }
    }

    pub fn follow_baseline(&mut self, earlier: Self) {
        self.order = earlier.order;
        self.paired_order = earlier.paired_order;
        self.paired_lower = earlier.paired_lower;
    }

    pub fn current<'a>(&self, grade: &str, test: &Test, bank: &'a Bank) -> Option<&'a Item> {
        let domain = self.order.get(self.domain_index)?;
        let table = test.tabla_por_grado.get(grade)?;
        let index = usize::from(self.level.checked_sub(1)?);
        let cell = table.get(*LEVELS.get(index)?)?;
        let mut available = bank.0.values().filter(|i| {
            i.forma == self.form
                && &i.competencia == domain
                && !self.seen.contains(&i.id)
                && &i.cell() == cell
        });
        if !self.paired_order {
            return available.next();
        }
        // At either edge, moving farther from the starting band in a
        // shared pool must take a different pair from staying in place.
        let shared_above = self.level > START && table.get(LEVELS[index - 1]) == Some(cell);
        let shared_below =
            self.paired_lower && self.level < START && table.get(LEVELS[index + 1]) == Some(cell);
        if shared_above || shared_below {
            available.max_by_key(|item| item.pair_id())
        } else {
            available.min_by_key(|item| item.pair_id())
        }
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
            self.evidence.push(Observation {
                item: item.id.clone(),
                domain: item.competencia.clone(),
                skill: item.evidence_of(),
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
        let answers: Vec<_> = observations.iter().map(|o| (o.level, o.options, o.correct)).collect();
        self.place(&answers)
    }

    /// The same, from each answer's band, how many options it had and whether
    /// it was right.
    pub fn place(&self, answers: &[(u8, usize, bool)]) -> Option<u8> {
        if answers.len() < 3 {
            return None;
        }
        let mut above = [0.0; 6];
        let mut total = 0.0;
        for step in -40..=40 {
            let theta = f64::from(step) / 10.0;
            let mut mass = (-0.5 * theta * theta).exp();
            for (level, options, correct) in answers {
                let label = LEVELS.get(usize::from(level.checked_sub(1)?))?;
                let b = self.dificultad_semilla.get(*label)?;
                let floor = if *options == 0 { 0.0 } else { 1.0 / *options as f64 };
                let probability = floor + (1.0 - floor) / (1.0 + (b - theta).exp());
                mass *= if *correct { probability } else { 1.0 - probability };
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

    // Synthetic paired pool. B deliberately reverses the lexical order.
    fn paired_pool() -> (Test, Bank) {
        let test: Test = serde_json::from_value(json!({
            "competencias":[{"id":"mock","nombre":"Mock","en":"Mock"}],
            "lineas":{},"puntos_del_banco":["P1"],
            "tabla_por_grado":{"P1":{
                "L1":"P1:nucleo","L2":"P1:nucleo","L3":"P1:completo",
                "L4":"P1:completo","L5":"P1:nucleo","L6":"P1:nucleo"
            }},
            "modelo":{"dificultad_semilla":{},"confianza":0.8}
        }))
        .unwrap();
        let mut bank = Bank(Map::new());
        for form in [Form::A, Form::B] {
            for i in 0..3 {
                let mut candidate = item(&["1", "2"], &[]);
                candidate.forma = form;
                // Deliberately reverse the lexical order in B.
                candidate.id = if form == Form::A { format!("a{i}") } else { format!("b{}", 2 - i) };
                candidate.paralelo_de = (form == Form::B).then(|| format!("a{i}"));
                bank.0.insert(candidate.id.clone(), candidate);
            }
        }
        (test, bank)
    }

    #[test]
    fn a_saved_upper_only_baseline_keeps_its_lower_order_in_both_forms() {
        let (test, bank) = paired_pool();
        let mut serialized = serde_json::to_value(Assessment::new(Form::A, &test)).unwrap();
        serialized.as_object_mut().unwrap().remove("paired_lower");
        let mut earlier: Assessment = serde_json::from_value(serialized).unwrap();
        earlier.level = 1;
        earlier.seen.push("a0".into());
        assert_eq!(earlier.current("P1", &test, &bank).unwrap().id, "a1");
        let mut follow_up = Assessment::new(Form::B, &test);
        follow_up.follow_baseline(earlier);
        follow_up.level = 1;
        follow_up.seen.push("b2".into());
        assert_eq!(follow_up.current("P1", &test, &bank).unwrap().id, "b1");
        follow_up.level = 6;
        assert_eq!(follow_up.current("P1", &test, &bank).unwrap().id, "b0");
    }

    // Regression after #702. A short assessment can have only two turns
    // left when entering a shared lower pool. Asking for an easier item
    // must take a different path from passing at the same level.
    #[test]
    fn descending_and_staying_use_distinct_pairs_in_a_shared_lower_pool() {
        let (test, bank) = paired_pool();
        for (form, ids) in [(Form::A, ["a0", "a1", "a2"]), (Form::B, ["b2", "b1", "b0"])] {
            let mut state = Assessment::new(form, &test);
            state.level = START - 1;
            state.presented = 1;
            let current = |s: &Assessment| s.current("P1", &test, &bank).unwrap();
            let first = current(&state);
            assert_eq!(first.id, ids[0]);
            for (answer, easier, expected) in
                [(None, false, ids[1]), (None, true, ids[2]), (Some(false), false, ids[2])]
            {
                let mut next = state.clone();
                next.observe(first, answer, easier, &test, 3, crate::when::now());
                assert_eq!(current(&next).id, expected);
                assert_eq!(next.evidence.len(), usize::from(answer.is_some()));
                let saved = serde_json::to_value(&next).unwrap();
                let mut restored: Assessment = serde_json::from_value(saved).unwrap();
                let last = current(&restored);
                assert_eq!(last.id, expected);
                restored.observe(last, None, false, &test, 3, crate::when::now());
                assert!(restored.finished());
            }
        }
    }

    // Regression after #702. Only two turns can remain when a pupil first
    // reaches L5. The third candidate used to be unreachable.
    #[test]
    fn advancing_and_staying_use_distinct_pairs_in_a_shared_upper_pool() {
        let (test, bank) = paired_pool();
        for (form, ids) in [(Form::A, ["a0", "a1", "a2"]), (Form::B, ["b2", "b1", "b0"])] {
            let mut state = Assessment::new(form, &test);
            state.level = 5;
            state.presented = 2;
            let current = |s: &Assessment| s.current("P1", &test, &bank).unwrap().id.clone();
            assert_eq!(current(&state), ids[0]);
            let mut skipped = state.clone();
            let next = state.current("P1", &test, &bank).unwrap();
            skipped.observe(next, None, false, &test, 4, crate::when::now());
            state.observe(next, Some(true), false, &test, 4, crate::when::now());
            assert_eq!(current(&skipped), ids[1]);
            assert_eq!(current(&state), ids[2]);
            let mut saved = serde_json::to_value(&state).unwrap();
            saved.as_object_mut().unwrap().remove("paired_order");
            saved.as_object_mut().unwrap().remove("paired_lower");
            let legacy: Assessment = serde_json::from_value(saved).unwrap();
            assert!(!legacy.paired_order);
            if form == Form::A {
                assert_eq!(current(&legacy), "a1");
                let mut follow_up = Assessment::new(Form::B, &test);
                follow_up.follow_baseline(legacy);
                follow_up.level = 5;
                assert_eq!(current(&follow_up), "b0");
            }
            assert_eq!(
                current(&serde_json::from_value(serde_json::to_value(&state).unwrap()).unwrap()),
                ids[2]
            );
        }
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
