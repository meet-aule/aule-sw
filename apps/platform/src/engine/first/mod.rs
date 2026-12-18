//! A first meeting and a later measurement on the ordinary scripted
//! session protocol. The private program owns the wording. Only a question
//! outside it can open a single interview turn, independent of the course.

mod assessment;
mod check;
mod content;
mod dialogue;
mod store;

pub use content::Program;
pub(crate) use store::{care, conclude, forget_kept, levels, open, pick, said, status, step};

use aule_core::texto::normalizar;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use super::{Line, Turn, choices, visuals};
use assessment::{Assessment, Form, Item};
use content::{Kind, Lines, Node, SAID, Tree, for_age};
use dialogue::{Carried, Context, Dialogue};

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Rapport,
    T1,
    Ready,
    T2,
    Finished,
    Declined,
}

/// What remains independent of memory and transcript permissions. No
/// profile, interview answers, prompt text or names go into this record.
#[derive(Clone, Serialize, Deserialize)]
struct Progress {
    grade: String,
    band: String,
    period: String,
    phase: Phase,
    #[serde(default)]
    rapport_request: Option<Uuid>,
    assessment: Assessment,
    /// The student asked to keep nothing (`olvidar`): it holds for the rest
    /// of the meeting, in a later room too, and no memory is kept.
    #[serde(default)]
    forget: bool,
    /// The phase where this room took up a meeting an earlier room left
    /// unfinished (`store::pick`): it says so (`retoma`) and goes on there.
    #[serde(default)]
    resumed: Option<Phase>,
    /// Where the interviews stand, for a later room (`Dialogue::carried`).
    #[serde(default)]
    interview: Carried,
}

impl Progress {
    fn new(program: &Program, grade: &str, age: Option<i32>, day: u16, form: Form) -> Self {
        let band = match age {
            Some(..=8) => "6_8",
            Some(9..=12) => "9_12",
            Some(_) => "13_17",
            None if matches!(grade, "P1" | "P2" | "P3") => "6_8",
            None if matches!(grade, "S2" | "S3" | "S4" | "S5") => "13_17",
            None => "9_12",
        };
        let period = program
            .common
            .calendario
            .iter()
            .find(|p| (p.desde..=p.hasta).contains(&day))
            .map_or("clases", |p| p.id.as_str());
        Self {
            grade: grade.into(),
            band: band.into(),
            period: period.into(),
            phase: if form == Form::A { Phase::Rapport } else { Phase::Ready },
            rapport_request: None,
            assessment: Assessment::new(form, &program.test),
            forget: false,
            resumed: None,
            interview: Carried::default(),
        }
    }

    fn report(&self, program: &Program, language: &str) -> String {
        let common = &program.common;
        let labels = common.resumen.get(language).unwrap_or(&common.resumen["es"]);
        let mut report = vec![if self.assessment.form == Form::A {
            labels.inicio.clone()
        } else {
            labels.seguimiento.clone()
        }];
        for d in &program.test.competencias {
            if let Some(level) = self.assessment.levels.get(&d.id) {
                let domain = if language == "en" { &d.en } else { &d.nombre };
                let (correct, attempts) = self.assessment.counts(&d.id);
                report.push(
                    labels
                        .nivel
                        .replace("{competencia}", domain)
                        .replace("{nivel}", &level.to_string())
                        .replace("{aciertos}", &correct.to_string())
                        .replace("{intentos}", &attempts.to_string()),
                );
            }
        }
        if self.assessment.levels.len() < program.test.competencias.len() {
            report.push(labels.pendiente.clone());
        }
        report.push(labels.siguiente.clone());
        report.join(" ")
    }
}

struct Runner<'a> {
    program: &'a Program,
    progress: Progress,
    dialogue: Dialogue,
    name: &'a str,
    now: OffsetDateTime,
    elapsed: u32,
}

fn turn() -> Turn {
    Turn { lines: vec![], converse: None, board_help: None, closed: false, awaits: None, right: false }
}

impl<'a> Runner<'a> {
    fn context(&self) -> Context<'_> {
        Context {
            band: &self.progress.band,
            period: &self.progress.period,
            minutes: self.elapsed.saturating_sub(self.dialogue.phase_start) / 60,
        }
    }

    fn tree(&self) -> Option<&'a Tree> {
        match self.progress.phase {
            Phase::Rapport => Some(&self.program.rapport),
            Phase::T1 => Some(&self.program.t1),
            _ => None,
        }
    }

    fn node(&self) -> Option<&'a Node> {
        self.tree()?.node(self.dialogue.active.as_deref()?)
    }

    fn item(&self) -> Option<&'a Item> {
        (self.progress.phase == Phase::T2)
            .then(|| {
                self.progress.assessment.current(&self.progress.grade, &self.program.test, &self.program.bank)
            })
            .flatten()
    }

    fn line(&self, lines: &Lines) -> Line {
        let interest =
            self.program.slot("intereses").and_then(|s| self.dialogue.spoken(s).into_iter().next());
        let mut variants = Vec::new();
        for original in for_age(lines, &self.progress.band).into_iter().flatten() {
            let mut text = original.clone();
            for (key, value) in [
                ("{nombre}", Some(self.name)),
                ("{mascota}", self.dialogue.pet()),
                ("{interes}", interest.as_deref()),
            ] {
                if let Some(value) = value.filter(|v| !v.is_empty()) {
                    text = text.replace(key, value);
                }
            }
            if !text.contains(['{', '}']) {
                let mut line = Line::fixed(&text, None);
                line.echoes = original.contains("{nombre}") || original.contains("{mascota}");
                variants.push(line);
            }
        }
        // A placeholder-free variant in every band is required at load.
        variants.swap_remove(self.dialogue.revision as usize % variants.len())
    }

    fn question(&self) -> Option<Line> {
        if self.dialogue.closed {
            return None;
        }
        if self.dialogue.paused || self.progress.phase == Phase::Ready {
            let common = &self.program.common;
            let prompt = if self.dialogue.paused {
                &common.situaciones["pausa"]
            } else if self.takes_up_challenges() {
                &self.program.test.lineas["retoma"]
            } else {
                &common.situaciones["continuar"]
            };
            let mut line = self.line(prompt);
            line.choices = choices(&[common.lectores["si"][0].clone(), common.lectores["no"][0].clone()]);
            return Some(line);
        }
        match self.progress.phase {
            Phase::T2 => Some(self.item()?.line(self.dialogue.pet())),
            Phase::Rapport | Phase::T1 => {
                let node = self.node()?;
                let lines = if self.dialogue.retry {
                    node.repregunta.as_ref().unwrap_or(&node.pregunta)
                } else {
                    &node.pregunta
                };
                let mut line = self.line(lines);
                if let Some(buttons) = for_age(&node.opciones, &self.progress.band) {
                    line.choices = choices(&buttons.iter().map(|b| b.texto.clone()).collect::<Vec<_>>());
                }
                Some(line)
            }
            _ => None,
        }
    }

    /// A room that takes up the challenges of an earlier one asks to go on
    /// with them (the challenges' `retoma`, optional in the program) instead
    /// of introducing them again: the options were just said in the
    /// `encuadre`. Without that line the room introduces them as before.
    fn takes_up_challenges(&self) -> bool {
        self.progress.resumed == Some(Phase::Ready)
            && self.progress.phase == Phase::Ready
            && self.program.test.lineas.contains_key("retoma")
    }

    fn phase(&mut self, phase: Phase) {
        self.progress.phase = phase;
        self.dialogue.active = None;
        self.dialogue.retry = false;
        self.dialogue.phase_start = self.elapsed;
    }

    fn stop(&mut self, out: &mut Turn, key: &str) {
        self.dialogue.closed = true;
        if key != "fin_tiempo" {
            self.dialogue.slots.clear();
            self.dialogue.forget_pet_name();
            self.phase(Phase::Declined);
        }
        out.lines.push(self.line(&self.program.common.situaciones[key]));
        out.closed = true;
    }

    fn ready(&mut self, out: &mut Turn) {
        // A domain the student chose to start with only changes order.
        let first = self
            .program
            .t1
            .casillas
            .iter()
            .filter_map(|slot| {
                let value = self.dialogue.value(&slot.id)?;
                slot.valores.iter().find(|v| v.id == value)?.competencia.as_deref()
            })
            .next();
        if let Some(id) = first {
            self.progress.assessment.order.sort_by_key(|d| d != id);
        }
        self.phase(Phase::Ready);
        out.lines.push(self.line(&self.program.common.puentes["t1_a_t2"]));
        out.lines.push(self.line(&self.program.test.lineas["entrada"]));
    }

    /// The only automatic transitions are forward. A tree skips answered
    /// slots, even when they were filled by a different question.
    fn next(&mut self, out: &mut Turn, preferred: Option<&str>) {
        let clock = &self.program.common.reloj[&self.progress.band];
        let mut preferred = preferred;
        while let Some(tree) = self.tree() {
            let minutes = self.context().minutes;
            let limit = if self.progress.phase == Phase::Rapport { &clock.rapport } else { &clock.t1 };
            let context = Context { band: &self.progress.band, period: &self.progress.period, minutes };
            let at_target = minutes >= limit.referencia;
            if minutes < limit.tope
                && (!at_target || self.dialogue.signal("comprometido"))
                && self.dialogue.next(tree, &context, preferred, at_target).is_some()
            {
                break;
            }
            if self.progress.phase == Phase::Rapport {
                if self.progress.rapport_request.is_some() {
                    self.phase(Phase::Finished);
                    out.lines.push(self.line(&self.program.common.puentes["a_despedida"]));
                    out.lines.push(self.line(&self.program.common.despedida));
                    self.dialogue.closed = true;
                    out.closed = true;
                    return;
                }
                // Every first meeting has its rapport and its T1: how long
                // each lasts depends on the student, never whether it happens.
                out.lines.push(self.line(&self.program.common.puentes["rapport_a_t1"]));
                self.phase(Phase::T1);
                preferred = None;
            } else {
                self.ready(out);
            }
        }
        if self.progress.phase == Phase::T2 {
            while self.item().is_none() && !self.progress.assessment.finished() {
                self.progress.assessment.exhausted(&self.program.test);
            }
            if self.progress.assessment.finished() {
                self.phase(Phase::Finished);
                out.lines.push(self.line(&self.program.test.lineas["cierre"]));
                out.lines.push(self.line(&self.program.common.puentes["a_despedida"]));
                out.lines.push(self.line(&self.program.common.despedida));
                self.dialogue.closed = true;
                out.closed = true;
                return;
            }
        }
        out.lines.extend(self.question());
    }

    fn without_memory(&mut self) {
        self.dialogue.slots.insert("permiso_memoria".into(), vec![]);
        if self.node().is_some_and(|node| node.llena == "permiso_memoria") {
            self.dialogue.active = None;
        }
    }

    fn expired(&self) -> bool {
        let clock = &self.program.common.reloj[&self.progress.band];
        self.elapsed >= clock.sesion.tope * 60
            || (self.progress.phase == Phase::T2 && self.context().minutes >= clock.t2.tope)
    }

    fn opening(&mut self) -> Turn {
        self.dialogue.following_up = false;
        let mut out = turn();
        let common = &self.program.common;
        if self.dialogue.closed {
            out.closed = true;
            out.lines.push(self.line(&common.situaciones["parar"]));
        } else if self.expired() {
            self.stop(&mut out, "fin_tiempo");
        } else if self.dialogue.revision > 0 {
            out.lines.push(self.line(&common.situaciones["vuelve"]));
            if self.tree().is_some() && self.node().is_none() && !self.dialogue.paused {
                self.next(&mut out, None);
            } else {
                out.lines.extend(self.question());
            }
        } else {
            if self.progress.rapport_request.is_some() {
                out.lines.push(Line::fixed(
                    "Soy Aule, una inteligencia artificial. Hoy vamos a conversar para conocernos. Puedes pasar una pregunta, pedirme que repita o decir «terminar».",
                    None,
                ));
            } else {
                out.lines.push(self.line(&common.apertura));
                out.lines.push(self.line(&common.encuadre));
            }
            // With the family's consent to memory the student is told what is
            // kept, and that "olvidar" keeps nothing (`Dialogue::memories`).
            if self.tree().is_some()
                && !self.dialogue.slots.contains_key("permiso_memoria")
                && let Some(lines) = common.situaciones.get("recuerdo")
            {
                out.lines.push(self.line(lines));
            }
            // A room that takes up the meeting says it goes on where the last
            // one stopped, then asks the next question of that phase.
            if self.progress.resumed.is_some()
                && let Some(lines) = common.situaciones.get("retoma")
            {
                out.lines.push(self.line(lines));
            }
            if self.progress.phase == Phase::Ready && !self.takes_up_challenges() {
                out.lines.push(self.line(&self.program.test.lineas["entrada"]));
            }
            self.next(&mut out, None);
        }
        out
    }

    /// Handle every requested withdrawal, even on the last timed turn
    /// and when the same input also asks to pause.
    fn withdraw(&mut self, text: &str, out: &mut Turn) -> bool {
        let common = &self.program.common;
        let mut withdrawn = false;
        let pet = self.dialogue.pet_name.as_deref().map(normalizar);
        for key in ["olvidar", "sin_mascota", "sin_apodo"] {
            // A phrase may name the pet ("no digas {mascota}"): it is read with its name.
            let named = pet.as_ref().is_some_and(|name| {
                let phrases: Vec<String> = common
                    .readers(key)
                    .iter()
                    .filter(|phrase| phrase.contains("{mascota}"))
                    .map(|phrase| phrase.replace("{mascota}", name))
                    .collect();
                dialogue::matches_phrase(text, &phrases)
            });
            let asked = common.recognizes(text, key)
                || named
                || (key == "olvidar" && common.exact(text, "olvidar_exacto"));
            if !asked {
                continue;
            }
            if key == "olvidar" {
                self.progress.forget = true;
            }
            let fields: &[&str] = match key {
                "olvidar" => &["permiso_memoria", "mascota_nombre"],
                "sin_apodo" => &["mascota_nombre", "mascota_en_enunciados"],
                _ => &[
                    "mascota_nombre",
                    "mascota_en_enunciados",
                    "mascota_tiene",
                    "mascota_especie",
                    "mascota_deseada",
                ],
            };
            if key == "sin_mascota"
                && let Some(interests) = self.dialogue.slots.get_mut("intereses")
            {
                interests.retain(|v| v != "animales");
            }
            for field in fields {
                self.dialogue.slots.insert((*field).into(), Vec::new());
            }
            if fields.contains(&"mascota_nombre") {
                self.dialogue.forget_pet_name();
            }
            if self.node().is_some_and(|n| {
                fields.contains(&n.llena.as_str())
                    || (key == "sin_mascota" && matches!(n.llena.as_str(), "intereses" | "permiso_memoria"))
            }) {
                self.dialogue.active = None;
            }
            out.lines.push(self.line(&common.situaciones[key]));
            withdrawn = true;
        }
        withdrawn
    }

    fn answer(&mut self, raw: &str, interpretation: Option<String>, care: bool, followup: bool) -> Turn {
        let mut out = turn();
        let common = &self.program.common;
        let text = normalizar(raw);
        let intent = common.intent(&text);
        if self.dialogue.closed {
            out.closed = true;
            return out;
        }
        if care || intent == Some("parar") {
            self.stop(&mut out, "parar");
            return out;
        }
        let withdrawn = self.withdraw(&text, &mut out);
        if self.expired() {
            self.stop(&mut out, "fin_tiempo");
            return out;
        }
        if raw.trim().is_empty() {
            self.dialogue.silences = self.dialogue.silences.saturating_add(1);
            if self.dialogue.silences >= 3 {
                self.stop(&mut out, "fin_tiempo");
            } else {
                out.lines.push(self.line(&common.situaciones["silencio"]));
            }
            return out;
        }
        let audio_check = std::mem::take(&mut self.dialogue.silences) > 0;
        let refusal = common.exact(&text, "no");
        let declining_permission =
            refusal && self.node().and_then(|n| self.program.slot(&n.llena)).is_some_and(|s| s.permission());
        let distress = common.recognizes(&text, "malestar")
            || common.recognizes(&text, "incomodo")
            || (intent == Some("incomodo") && !declining_permission);
        let missing = self.tree().is_some() && self.node().is_none() && !self.dialogue.paused;
        // The answer to the pet's name says "se llama", which elsewhere marks
        // a disclosure: here only `dialogue::name_in` reads it.
        let naming =
            self.node().and_then(|n| self.program.slot(&n.llena)).is_some_and(|s| s.tipo == Kind::Nombre);
        // A disclosure stays one, also at the name's question, unless the
        // answer is a name: "se llama Galleta" says "se llama".
        let named = naming && self.heard_name(raw, interpretation.as_deref()).is_some();
        if (audio_check || withdrawn || missing) && !distress {
            self.dialogue.following_up = false;
            // Silence probes and privacy choices never grant assent, fill
            // another slot or count as assessment evidence.
            if missing {
                self.next(&mut out, None);
            } else {
                out.lines.extend(self.question());
            }
            return out;
        }
        if let Some(reply) =
            common.pregunta_al_tutor.iter().find(|r| dialogue::matches_phrase(&text, &r.palabras))
            && !distress
            && intent != Some("paso")
        {
            self.dialogue.following_up = false;
            out.lines.push(self.line(&reply.decir));
            out.lines.extend(self.question());
            return out;
        }
        if self.dialogue.paused || self.progress.phase == Phase::Ready {
            // A skip to the assessment still needs the student's assent.
            let clarifying = matches!(intent, Some("por_que" | "repite"));
            if refusal
                || (!clarifying && common.recognizes(&text, "no"))
                || distress
                || matches!(intent, Some("paso" | "no_sabe"))
            {
                self.stop(&mut out, "parar");
            } else if common.exact(&text, "si") && !raw.contains(['?', '¿']) {
                self.dialogue.paused = false;
                if self.progress.phase == Phase::Ready {
                    self.phase(Phase::T2);
                    self.next(&mut out, None);
                } else if self.tree().is_some() && self.node().is_none() {
                    self.next(&mut out, None);
                } else {
                    out.lines.extend(self.question());
                }
            } else {
                if let Some(key @ ("por_que" | "repite")) = intent {
                    out.lines.push(self.line(&common.situaciones[key]));
                }
                out.lines.extend(self.question());
            }
            return out;
        }
        if distress {
            self.dialogue.following_up = false;
            self.dialogue.remember_signal(&text, "incomodo");
            if self.progress.phase == Phase::T2 && self.progress.assessment.two_misses() {
                self.progress.assessment.exhausted(&self.program.test);
                self.dialogue.retry = false;
                if self.progress.assessment.finished() {
                    self.next(&mut out, None);
                    return out;
                }
            }
            self.dialogue.paused = true;
            out.lines.extend(self.question());
            return out;
        }
        if let Some(key @ ("por_que" | "tarea_propia" | "repite")) = intent {
            self.dialogue.following_up = false;
            if key == "por_que" && self.dialogue.signal("por_ques") {
                self.dialogue.paused = true;
                out.lines.extend(self.question());
                return out;
            }
            self.dialogue.remember_signal(&text, key);
            let line =
                if self.dialogue.signal("por_ques") && self.tree().is_some() { "turno_libre" } else { key };
            out.lines.push(self.line(&common.situaciones[line]));
            out.lines.extend(self.question());
            return out;
        }
        if intent == Some("empezar_ya") && self.tree().is_some() {
            self.dialogue.following_up = false;
            // The interviews are not skipped: what is left of them is cut to
            // the questions they need (`short`), and the challenges follow.
            if self.progress.rapport_request.is_some() {
                out.lines
                    .push(Line::fixed("Hoy estamos conversando. Si quieres acabar, di «terminar».", None));
                out.lines.extend(self.question());
                return out;
            }
            out.lines.push(self.line(&common.situaciones["empezar_ya"]));
            self.dialogue.short = true;
            self.dialogue.active = None;
            self.next(&mut out, None);
            return out;
        }
        if std::mem::take(&mut self.dialogue.following_up) {
            if followup && intent.is_none() && self.can_follow_up(raw) {
                self.follow_up(&mut out);
            } else {
                out.lines.extend(self.question());
            }
            return out;
        }
        if self.progress.phase == Phase::T2 {
            self.test_answer(&mut out, raw, intent);
        } else if intent.is_none() && !named && dialogue::sensitive(raw, common) {
            self.interview_answer(&mut out, "", "", Some("paso"), None);
        } else if intent.is_none() && (raw.contains(['?', '¿']) || common.recognizes(&text, "pregunta")) {
            // In a first session this is a closed policy key. The agent owns
            // the interview prompts and never receives teaching instructions.
            out.converse = match self.progress.phase {
                Phase::Rapport => Some("rapport".into()),
                Phase::T1 => Some("t1".into()),
                _ => None,
            };
        } else {
            let rapport = self.progress.phase == Phase::Rapport;
            self.interview_answer(&mut out, raw, &text, intent, interpretation);
            if rapport
                && followup
                && intent.is_none()
                && !naming
                && !self.dialogue.retry
                && self.can_follow_up(raw)
            {
                self.follow_up(&mut out);
            }
        }
        out
    }

    fn can_follow_up(&self, words: &str) -> bool {
        self.progress.phase == Phase::Rapport
            && !self.dialogue.paused
            && !self.dialogue.closed
            && self.node().is_some()
            && self.dialogue.followups < 2
            && words.split_whitespace().take(6).count() == 6
            && !words.contains(['?', '¿'])
            && !dialogue::sensitive(words, &self.program.common)
    }

    fn follow_up(&mut self, out: &mut Turn) {
        self.dialogue.followups += 1;
        self.dialogue.following_up = true;
        out.lines.clear();
        out.converse = Some("rapport_followup".into());
    }

    /// The pet's name in an answer: Jev's reading when it gave one (`heard`,
    /// empty for "no name"), else the program's own words; written as a name
    /// is, or nothing (`dialogue::as_name`).
    fn heard_name(&self, raw: &str, heard: Option<&str>) -> Option<String> {
        let common = &self.program.common;
        let words: Vec<&str> = match heard {
            Some(heard) => heard.split_whitespace().collect(),
            None => dialogue::name_in(
                raw,
                common.readers("nombre_antes"),
                common.readers("muletillas"),
                common.readers("no_es_nombre"),
            )?,
        };
        dialogue::as_name(&words, common.readers("titulos"), common)
    }

    fn interview_answer(
        &mut self,
        out: &mut Turn,
        raw: &str,
        text: &str,
        intent: Option<&str>,
        interpretation: Option<String>,
    ) {
        let (Some(node), Some(tree)) = (self.node(), self.tree()) else {
            self.next(out, None);
            return;
        };
        let Some(slot) = tree.slot(&node.llena) else {
            return;
        };
        let common = &self.program.common;
        let mut values = slot.read(node, &self.progress.band, raw, common);
        // For a name, the reading is Jev's: its words, or empty for none.
        let (interpretation, heard_name) =
            if slot.tipo == Kind::Nombre { (None, interpretation) } else { (interpretation, None) };
        if values.is_empty()
            && let Some(id) = interpretation
        {
            values.push(id);
        }
        let name = if slot.tipo != Kind::Nombre || intent.is_some() || !values.is_empty() {
            None
        } else {
            self.heard_name(raw, heard_name.as_deref())
        };
        if let Some(name) = name {
            // Kept apart from the slots and said only once the readers of
            // names find it fine (`store::check_pet_name`).
            if self.dialogue.pet_name.as_deref() != Some(name.as_str()) {
                self.dialogue.name_checked = None;
            }
            self.dialogue.pet_name = Some(name);
            values.push(SAID.into());
        }
        let key = if let Some(skip @ ("paso" | "no_sabe")) = intent {
            values.clear();
            skip.to_owned()
        } else if let Some(value) = values.first() {
            value.clone()
        } else if slot.otro == "cierra" {
            "otro".into()
        } else {
            "no_claro".into()
        };
        self.dialogue.remember_signal(text, &key);
        if key == "no_claro" && !self.dialogue.retry && node.repregunta.is_some() && !self.dialogue.short {
            self.dialogue.retry = true;
            out.lines.extend(self.question());
            return;
        }
        if matches!(key.as_str(), "paso" | "no_sabe" | "otro" | "no_claro") {
            values.clear();
        }
        self.dialogue.slots.insert(slot.id.clone(), values);
        if !matches!(key.as_str(), "paso" | "no_sabe" | "no_claro") {
            self.dialogue.other_slots(tree, node, text, common);
        }
        let branch = node.ramas.get(&key);
        if let Some(branch) = branch {
            for (id, v) in &branch.fija {
                self.dialogue.slots.entry(id.clone()).or_insert_with(|| vec![v.clone()]);
            }
            for id in &branch.cierra {
                self.dialogue.slots.entry(id.clone()).or_default();
            }
        }
        if let Some(lines) = branch.and_then(|b| b.decir.as_ref()) {
            out.lines.push(self.line(lines));
        } else if self.dialogue.signal("inquieto") && matches!(key.as_str(), "otro" | "no_claro") {
            out.lines.push(self.line(&common.situaciones["broma"]));
        } else if node.acuse.as_deref() != Some("ninguno") {
            let key = if matches!(key.as_str(), "paso" | "no_sabe" | "no_claro" | "otro") {
                "no_importa"
            } else {
                "neutro"
            };
            out.lines.push(self.line(&common.acuses[key]));
        }
        self.next(out, branch.and_then(|b| b.sigue.as_deref()));
    }

    fn test_answer(&mut self, out: &mut Turn, raw: &str, intent: Option<&str>) {
        let Some(item) = self.item() else {
            self.next(out, None);
            return;
        };
        let test = &self.program.test;
        let answer = match intent {
            Some("paso" | "no_sabe") => None,
            _ if raw.contains(['?', '¿']) => None,
            _ => item.grade(raw, &self.program.common),
        };
        if answer.is_none() && !matches!(intent, Some("paso" | "no_sabe")) && !self.dialogue.retry {
            self.dialogue.retry = true;
            out.lines.push(self.line(&test.lineas["repregunta"]));
            out.lines.extend(self.question());
            return;
        }
        self.dialogue.retry = false;
        let maximum = self.program.common.reloj[&self.progress.band].items_por_competencia;
        self.progress.assessment.observe(item, answer, intent == Some("no_sabe"), test, maximum, self.now);
        let key = if self.progress.assessment.changed_domain() {
            "cambio"
        } else if answer.is_none() || intent == Some("no_sabe") {
            "no_sabe"
        } else {
            "acuse"
        };
        out.lines.push(self.line(&test.lineas[key]));
        self.next(out, None);
    }

    /// A tap or typed chat goes through the agent gates. No second answer
    /// box can submit an unmoderated turn. No score or key is sent either.
    fn step(&self) -> Value {
        let closed = self.dialogue.closed || self.expired();
        let started = self.dialogue.revision > 0 && !closed;
        let card = self.item().filter(|_| started && !self.dialogue.paused).map(|item| {
            let display = item.display(self.dialogue.pet());
            json!({
                "mode": "tamizaje", "statement": display,
                "visual": visuals::statement(None, &display),
                "options": [], "asks_answer": false, "asks_explanation": false,
                "is_exercise": false, "hints_allowed": false,
            })
        });
        let mut step = json!({
            "stage": self.progress.phase, "route": [], "progress": null,
            "elapsed_seconds": self.elapsed, "closed": closed, "card": card,
        });
        if started
            && self.dialogue.silences == 0
            && let Some(offered) = self.question().and_then(|q| q.choices)
        {
            step["choices"] = json!(offered);
        }
        step
    }
}
