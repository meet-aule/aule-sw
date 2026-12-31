//! A first meeting and a later measurement on the ordinary scripted
//! session protocol. The private program owns the wording. Only a question
//! outside it can open a single interview turn, independent of the course.

mod assessment;
mod check;
mod content;
mod dialogue;
mod exam;
pub(crate) mod sheets;
mod store;
mod written;

pub use content::Program;
pub(crate) use sheets::{
    diagnosis, is_review, mark_mistakes, next_topics, review_notes, review_objective, review_opening,
};
pub(crate) use store::{
    Worker, care, conclude, finished_in, forget_kept, levels, open, pick, said, status, step,
};

use aule_core::texto::normalizar;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use super::{Line, Turn, choices, visuals};
use assessment::{Assessment, Form, Item};
use content::{Kind, Lines, Node, SAID, Tree, for_age, holes};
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
    /// The challenges are the exam on the screen (`exam`), not this meeting's:
    /// it is its two interviews and the goodbye.
    #[serde(default)]
    exam: bool,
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
            exam: false,
            assessment: Assessment::new(form, &program.test),
            forget: false,
            resumed: None,
            interview: Carried::default(),
        }
    }

    fn report(&self, program: &Program, language: &str) -> String {
        let common = &program.common;
        let labels = common.resumen.get(language).unwrap_or(&common.resumen["es"]);
        let start = if self.assessment.form == Form::A { &labels.inicio } else { &labels.seguimiento };
        if self.exam {
            return labels.conversacion.as_ref().unwrap_or(start).clone();
        }
        // A meeting that closed before any challenge was answered has no
        // result to speak of: the family is told so, where the program has the words.
        if self.assessment.evidence.is_empty()
            && self.assessment.levels.is_empty()
            && let Some(none) = &labels.sin_retos
        {
            return format!("{start} {none}");
        }
        let mut report = vec![start.clone()];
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
    /// What the family asked to be careful with, in their own words: only to
    /// tell what comes near it (`dialogue::near`). Never said, logged or kept
    /// with the meeting.
    family_care: Option<&'a str>,
    now: OffsetDateTime,
    elapsed: u32,
}

fn turn() -> Turn {
    Turn {
        lines: vec![],
        converse: None,
        board_help: None,
        closed: false,
        awaits: None,
        right: false,
        again: false,
    }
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
        self.variant(lines, self.dialogue.revision as usize)
    }

    /// The variant of a line that a count picks: of turns (`line`), or of
    /// times its like was said.
    fn variant(&self, lines: &Lines, at: usize) -> Line {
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
            // A slot the student answered, said as the package says its value.
            for key in holes(original) {
                if let Some(value) =
                    self.program.slot(key).filter(|slot| slot.tipo != Kind::Nombre).and_then(|slot| {
                        // Another interest is never the first one said twice.
                        let first = interest.as_ref().filter(|_| original.contains("{interes}"));
                        self.dialogue.spoken(slot).into_iter().find(|value| Some(value) != first)
                    })
                {
                    text = text.replace(&format!("{{{key}}}"), &value);
                }
            }
            if !text.contains(['{', '}']) {
                // What the student told is said back when it can be: a
                // variant that says more of it goes before a neutral one.
                let told = holes(original).filter(|key| *key != "nombre").count();
                let mut line = Line::fixed(&dialogue::contract(&text), None);
                line.echoes = original.contains("{nombre}") || original.contains("{mascota}");
                variants.push((told, line));
            }
        }
        // A placeholder-free variant in every band is required at load.
        let most = variants.iter().map(|(told, _)| *told).max().unwrap_or_default();
        let mut variants: Vec<Line> =
            variants.into_iter().filter(|(told, _)| *told == most).map(|(_, line)| line).collect();
        variants.swap_remove(at % variants.len())
    }

    fn question(&self) -> Option<Line> {
        if self.dialogue.closed {
            return None;
        }
        if self.dialogue.parting {
            let parting = self.program.common.cierre.as_ref()?;
            let mut line = self.line(&parting.pregunta);
            line.choices = choices(&parting.opciones);
            return Some(line);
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
                Some(self.asking(node, lines))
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

    /// An interview question in some words, with its options. The one that
    /// skips the question goes with its place among them: it is not an answer,
    /// and a screen draws it apart (`contracts/choices`).
    fn asking(&self, node: &Node, lines: &Lines) -> Line {
        let mut line = self.line(lines);
        if let Some(buttons) = for_age(&node.opciones, &self.progress.band) {
            line.choices = choices(&buttons.iter().map(|b| b.texto.clone()).collect::<Vec<_>>());
            if let Some(offered) = &mut line.choices {
                offered.skip = buttons.iter().position(|b| b.valor == "paso");
            }
        }
        line
    }

    /// Asks the pending question once more, after an answer about something
    /// else. One asked again already is left unanswered, and the interview
    /// goes on: no question is asked a third time.
    fn again(&mut self, out: &mut Turn) {
        if self.node().is_some() {
            if self.dialogue.repeats > 0 {
                self.leave(out);
                return;
            }
            self.dialogue.repeats += 1;
        }
        out.lines.extend(self.question());
    }

    /// After a loss the talk moves on: the question it was told at is not
    /// asked again. What the other sentences of the answer told it is kept
    /// ("videojuegos… mi perrito se murió… y la música"), never the
    /// sentence of the loss. A name and a permission are still asked.
    fn kept_beside_a_loss(&mut self, raw: &str, text: &str) -> bool {
        let common = &self.program.common;
        let (Some(node), Some(tree)) = (self.node(), self.tree()) else { return false };
        let Some(slot) =
            tree.slot(&node.llena).filter(|slot| slot.tipo != Kind::Nombre && !slot.permission())
        else {
            return false;
        };
        // Only a loss: "olvídalo" beside it keeps nothing.
        if !common.recognizes(text, "perdida")
            || self.withdrawals(text).iter().any(|key| *key != "sin_mascota")
        {
            return false;
        }
        let told: Vec<&str> = dialogue::sentences(raw)
            .filter(|sentence| !common.recognizes(&normalizar(sentence), "perdida"))
            .collect();
        let values = slot.read(node, &self.progress.band, &told.join(". "), common);
        self.dialogue.slots.insert(slot.id.clone(), values);
        true
    }

    /// Leaves the pending question unanswered and goes on.
    fn leave(&mut self, out: &mut Turn) {
        if let Some(node) = self.node() {
            self.dialogue.slots.entry(node.llena.clone()).or_default();
        }
        self.next(out, None);
    }

    /// Whether an answer asks what the pending question of an interview, or
    /// a word of it, is ("¿qué es una pista?", "¿y eso qué es?"): a question
    /// that begins with words of the reader `que_es`, optional in a program,
    /// and goes on with words of the question and its options alone. A
    /// question about anything else is a curious one, like any other.
    fn asks_what_it_is(&self, raw: &str) -> bool {
        let Some(node) = self.node().filter(|_| !self.dialogue.paused) else {
            return false;
        };
        let band = &self.progress.band;
        let options = for_age(&node.opciones, band).into_iter().flatten().map(|option| &option.texto);
        let heard: Vec<String> = [Some(&node.pregunta), node.repregunta.as_ref()]
            .into_iter()
            .flatten()
            .filter_map(|lines| for_age(lines, band))
            .flatten()
            .chain(options)
            .flat_map(|line| normalizar(line).split_whitespace().map(str::to_string).collect::<Vec<_>>())
            .collect();
        dialogue::asked(raw).iter().any(|question| {
            let question = normalizar(question);
            let words: Vec<&str> = question.split_whitespace().collect();
            self.program.common.readers("que_es").iter().any(|phrase| {
                let phrase = normalizar(phrase);
                let phrase: Vec<&str> = phrase.split_whitespace().collect();
                !phrase.is_empty()
                    && words.starts_with(&phrase)
                    && words[phrase.len()..].iter().all(|word| heard.iter().any(|said| said == word))
            })
        })
    }

    /// The pending question in other words, with what it is about, for a
    /// student who did not understand it (`aclaracion`); a second time it
    /// is left for later.
    fn clarify(&mut self, out: &mut Turn) {
        let Some(node) = self.node() else {
            out.lines.extend(self.question());
            return;
        };
        let common = &self.program.common;
        if self.dialogue.repeats > 0 {
            out.lines.push(self.line(&common.acuses["no_importa"]));
            self.leave(out);
            return;
        }
        self.dialogue.repeats += 1;
        if let Some(lines) = &node.aclaracion {
            out.lines.push(self.asking(node, lines));
            return;
        }
        if let Some(lines) = common.situaciones.get("aclarar") {
            out.lines.push(self.line(lines));
        }
        out.lines.extend(self.question());
    }

    fn phase(&mut self, phase: Phase) {
        self.progress.phase = phase;
        self.dialogue.active = None;
        self.dialogue.retry = false;
        self.dialogue.repeats = 0;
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

    /// The program's line of this name for a meeting without challenges, when
    /// this is one and the program has it; else its usual line.
    fn told(&self, name: &str, usual: &'a Lines) -> &'a Lines {
        let program = self.program;
        program.common.sin_retos.get(name).filter(|_| self.progress.exam).unwrap_or(usual)
    }

    /// One of the program's situations, as this meeting says it.
    fn situation(&self, name: &str) -> Option<&'a Lines> {
        self.program.common.situaciones.get(name).map(|usual| self.told(name, usual))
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
            let asks = minutes < limit.tope && (!at_target || self.dialogue.signal("comprometido"));
            if asks && let Some(node) = self.dialogue.next(tree, &context, preferred, at_target) {
                if !self.spares(tree, node) {
                    break;
                }
                // Its slot closes unasked, as when the student leaves it out.
                self.dialogue.reopen();
                self.dialogue.slots.insert(node.llena.clone(), Vec::new());
                preferred = None;
                continue;
            }
            if self.progress.phase == Phase::Rapport {
                if self.progress.rapport_request.is_some() {
                    self.phase(Phase::Finished);
                    self.farewell(out);
                    return;
                }
                // Every first meeting has its rapport and its T1: how long
                // each lasts depends on the student, never whether it happens.
                out.lines
                    .push(self.line(self.told("rapport_a_t1", &self.program.common.puentes["rapport_a_t1"])));
                self.phase(Phase::T1);
                preferred = None;
            } else if self.progress.exam {
                self.phase(Phase::Finished);
                self.farewell(out);
                return;
            } else {
                self.ready(out);
            }
        }
        if self.progress.phase == Phase::T2 {
            while self.item().is_none() && !self.progress.assessment.finished() {
                self.progress.assessment.exhausted(&self.program.test);
            }
            if self.progress.assessment.finished() {
                let late = self.expired();
                self.phase(Phase::Finished);
                out.lines.push(self.line(&self.program.test.lineas["cierre"]));
                if self.program.common.cierre.is_some() && !late {
                    // How the challenges felt is asked before the goodbye,
                    // while there is time: the meeting is finished already,
                    // whatever they answer and also if they leave now.
                    self.dialogue.parting = true;
                    out.lines.extend(self.question());
                    return;
                }
                self.farewell(out);
                return;
            }
        }
        out.lines.extend(self.name_said_back());
        out.lines.extend(self.question());
    }

    fn farewell(&mut self, out: &mut Turn) {
        let common = &self.program.common;
        out.lines.push(self.line(self.told("a_despedida", &common.puentes["a_despedida"])));
        out.lines.push(self.line(self.told("despedida", &common.despedida)));
        self.dialogue.closed = true;
        out.closed = true;
    }

    /// The answer to how the challenges felt (`Common::cierre`), then the
    /// goodbye. The meeting ends here whatever is said: a request to stop or
    /// a care alert only leaves the answer without its line.
    fn part(&mut self, out: &mut Turn, raw: &str, text: &str, care: bool) {
        let common = &self.program.common;
        let stops = care || common.intent(text) == Some("parar");
        if std::mem::take(&mut self.dialogue.early) && !stops && !common.uneasy(text) {
            // Said before the question was heard: it is asked again.
            out.lines.extend(self.question());
            out.again = true;
            return;
        }
        self.dialogue.parting = false;
        if stops {
            out.lines.push(self.line(&common.situaciones["parar"]));
            self.dialogue.closed = true;
            out.closed = true;
            return;
        }
        let withdrawn = self.withdraw(text, out);
        if !withdrawn
            && !raw.trim().is_empty()
            && let Some(parting) = &common.cierre
        {
            let reply = parting.respuestas.iter().find(|r| dialogue::matches_phrase(text, &r.palabras));
            out.lines.push(self.line(reply.map_or(&parting.otro, |r| &r.decir)));
        }
        self.farewell(out);
    }

    /// A pet's name told in passing, said back (`nombre_mascota`) before the
    /// first question that names the pet: with the name once it may be said,
    /// in the words without it while its readers still read it.
    fn name_said_back(&mut self) -> Option<Line> {
        let node = self.node()?;
        let lines = self.program.common.situaciones.get("nombre_mascota")?;
        let reading = self.dialogue.pet_name.is_some() && self.dialogue.name_checked.is_none();
        if !self.dialogue.pet_told || !(reading || self.dialogue.pet().is_some()) || !node.names_pet() {
            return None;
        }
        self.dialogue.pet_told = false;
        Some(self.line(lines))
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
            out.lines.push(self.line(self.told("vuelve", &common.situaciones["vuelve"])));
            if self.tree().is_some() && self.node().is_none() && !self.dialogue.paused {
                self.next(&mut out, None);
            } else {
                out.lines.extend(self.question());
            }
        } else {
            if self.progress.rapport_request.is_some() {
                // One line says who Aule is and what the student may say: a notice, as those two are.
                out.lines.push(
                    Line::fixed(
                        "Soy Aule, una inteligencia artificial. Hoy vamos a conversar para conocernos. Puedes pasar una pregunta, pedirme que repita o decir «terminar».",
                        None,
                    )
                    .into_notice(),
                );
            } else {
                out.lines.push(self.line(self.told("apertura", &common.apertura)));
                // Who Aule is and what is kept: a standing notice, not conversation (`Line::notice`).
                out.lines.push(self.line(self.told("encuadre", &common.encuadre)).into_notice());
                // What the student may say, apart from who Aule is: a notice too.
                if let Some(lines) = self.situation("opciones") {
                    out.lines.push(self.line(lines).into_notice());
                }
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
                && let Some(lines) = self.situation("retoma")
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
    /// The withdrawals an answer asks for: to forget, to leave the pet out,
    /// to leave its name out.
    fn withdrawals(&self, text: &str) -> Vec<&'static str> {
        let common = &self.program.common;
        // "Después se me olvida todo" tells of the student's own memory.
        let text = &common.readers("olvido").iter().fold(format!(" {text} "), |text, phrase| {
            text.replace(&format!(" {} ", normalizar(phrase)), " | ")
        });
        let text = text.trim();
        let pet = self.dialogue.pet_name.as_deref().map(normalizar);
        ["olvidar", "sin_mascota", "sin_apodo"]
            .into_iter()
            .filter(|key| {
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
                common.recognizes(text, key)
                    || named
                    || (*key == "olvidar" && common.exact(text, "olvidar_exacto"))
            })
            .collect()
    }

    fn withdraw(&mut self, text: &str, out: &mut Turn) -> bool {
        let common = &self.program.common;
        let mut withdrawn = false;
        for key in self.withdrawals(text) {
            // A loss is met with its own line, once: told again, what the
            // answer tells of it is heard.
            let loss = key == "sin_mascota" && common.recognizes(text, "perdida");
            if loss && self.dialogue.slots.get("mascota_tiene").is_some_and(Vec::is_empty) {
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
            let lines = common.situaciones.get("perdida").filter(|_| loss);
            out.lines.push(self.line(lines.unwrap_or(&common.situaciones[key])));
            withdrawn = true;
        }
        withdrawn
    }

    /// An answer that, in place of answering the pending question, tells in
    /// full another value of what that question rests on ("¿qué animal es?",
    /// "no tengo mascota"): the value read before is corrected, the question
    /// is left unasked, and the talk goes on from what is true. The student
    /// is told they were heard: that they had said it (`ya_dicho`), or that
    /// it was misread (`entendi_mal`, when the program brings it).
    fn corrects(&mut self, raw: &str, intent: Option<&str>, out: &mut Turn) -> bool {
        if self.dialogue.paused {
            return false;
        }
        let (Some(node), Some(tree)) = (self.node(), self.tree()) else {
            return false;
        };
        let common = &self.program.common;
        let answered = tree
            .slot(&node.llena)
            .is_some_and(|slot| !slot.read(node, &self.progress.band, raw, common).is_empty());
        if answered {
            return false;
        }
        // A correction is told, not asked: a question that names a dog ("¿le
        // pongo el nombre del perro de mi vecino?") says nothing of having one.
        let told = dialogue::statement(raw);
        let Some((slot, value)) = node.cuando.premises().into_iter().find_map(|(id, held)| {
            let slot = tree.slot(id)?;
            Some((slot, slot.corrects(held, &told, common)?))
        }) else {
            return false;
        };
        let follows = tree
            .nodos
            .iter()
            .find(|asks| asks.llena == slot.id)
            .and_then(|asks| asks.ramas.get(&value))
            .and_then(|branch| branch.sigue.as_deref());
        self.dialogue.slots.insert(slot.id.clone(), vec![value]);
        // Never answered: it may be asked if what it rests on turns true.
        self.dialogue.reopen();
        // What else the answer tells in passing is kept, as of any answer.
        self.dialogue.other_slots(tree, node, false, raw, common);
        let key = if intent == Some("ya_dicho") { "ya_dicho" } else { "entendi_mal" };
        if let Some(lines) = common.situaciones.get(key).or_else(|| common.situaciones.get("ya_dicho")) {
            out.lines.push(self.line(lines));
        }
        self.next(out, follows);
        true
    }

    /// `leaving`: the answer asks to leave the meeting now, inside a longer
    /// answer (`store::leaving`). It is offered the choice to stop.
    fn answer(
        &mut self,
        raw: &str,
        interpretation: Option<String>,
        care: bool,
        followup: bool,
        leaving: bool,
    ) -> Turn {
        // An answer the worker offered the model's sentence for, and that
        // tells enough for one, says in the log why it got none: a reason,
        // how many words and at which question, never what was said.
        let offered = self.dialogue.bridge;
        let (before, story) = (self.position(), self.dialogue.following_up);
        let out = self.turn_for(raw, interpretation, care, followup, leaving);
        let found = self.dialogue.unbridged.take();
        let words = normalizar(raw).split_whitespace().count();
        let granted = out.converse.as_deref() == Some("rapport_bridge");
        if offered && !granted && words >= dialogue::BRIDGE_WORDS {
            // The answer to the model's question is given at the question
            // that waited, which is then asked for the first time.
            let stayed = !story && self.position() == before;
            tracing::info!(
                reason = self.unbridged(raw, before.0, &out, found, stayed),
                question = before.2.as_deref().unwrap_or_default(),
                words,
                after_followup = story,
                "rapport bridge not granted"
            );
        }
        out
    }

    /// Why an answer that tells enough for a sentence of the model's
    /// (`dialogue::BRIDGE_WORDS`) got none, for the logs. The first of these
    /// that holds:
    /// - `not_interview`: it was said outside the two interviews;
    /// - `disclosure`, `family_care`: the model is not given these words
    ///   (`dialogue::sensitive`, `near_family_care`);
    /// - `closed`: the turn is the goodbye;
    /// - `followup`, `aside`: the model's one request of the turn is its
    ///   question about the story, or its answer to a question of theirs;
    /// - what the turn `found` (`no_bridge`): `declined` (the answer has the
    ///   words of a skip), `intent` (it is a skip, a "no sé" or a request the
    ///   program answers), `name` (the question asks for a name), `spent`
    ///   (the meeting has no sentence left, `bridges`) or `little_told`
    ///   (without what it asks, it tells fewer words than that);
    /// - `early`: it was said before the question was heard;
    /// - `asked_again`: the turn left the student at the same question
    ///   (`stayed`);
    /// - `no_acknowledgement`: the turn says no acknowledgement for the model
    ///   to word: another line of the program's stands for it, or none does.
    fn unbridged(
        &self,
        raw: &str,
        phase: Phase,
        out: &Turn,
        found: Option<&'static str>,
        stayed: bool,
    ) -> &'static str {
        if !matches!(phase, Phase::Rapport | Phase::T1) {
            "not_interview"
        } else if dialogue::sensitive(raw, &self.program.common) {
            "disclosure"
        } else if self.near_family_care(raw) {
            "family_care"
        } else if out.closed {
            "closed"
        } else if out.converse.as_deref() == Some("rapport_followup") {
            "followup"
        } else if out.converse.is_some() {
            "aside"
        } else if let Some(reason) = found {
            reason
        } else if out.again {
            "early"
        } else if stayed {
            "asked_again"
        } else {
            "no_acknowledgement"
        }
    }

    /// Keeps the first reason this turn finds to say no sentence of the
    /// model's about the answer (`unbridged`).
    fn no_bridge(&mut self, why: &'static str) {
        self.dialogue.unbridged = self.dialogue.unbridged.or(Some(why));
    }

    /// The turn for what the student said (`answer`).
    fn turn_for(
        &mut self,
        raw: &str,
        interpretation: Option<String>,
        care: bool,
        followup: bool,
        leaving: bool,
    ) -> Turn {
        let withdrawing = !self.withdrawals(&normalizar(raw)).is_empty();
        let before = self.position();
        let mut out = self.reply(raw, interpretation, care, followup, leaving);
        if out.closed && out.converse.take().is_some() {
            // The worker words nothing in a goodbye.
            out.lines.iter_mut().for_each(|line| line.reword = false);
        }
        // Silence has its own limit, a privacy choice is always confirmed, and
        // the model's aside asks nothing again.
        if out.closed || out.converse.is_some() || raw.trim().is_empty() || withdrawing || out.again {
            if self.position() != before {
                self.dialogue.stuck = 0;
            }
            return out;
        }
        if self.position() != before {
            self.dialogue.stuck = 0;
            return out;
        }
        self.dialogue.stuck += 1;
        if self.dialogue.stuck >= 3 {
            // A question is asked again twice at most, whatever kept it open
            // (an answer not read, a request to repeat, a question back): at
            // the third such answer the meeting takes the question's default
            // and goes on.
            self.dialogue.stuck = 0;
            out.lines.clear();
            self.move_on(&mut out);
        }
        out
    }

    /// The question the student is at.
    fn position(&self) -> (Phase, bool, Option<String>, Option<String>) {
        (
            self.progress.phase,
            self.dialogue.paused,
            self.dialogue.active.clone(),
            self.item().map(|item| item.id.clone()),
        )
    }

    /// The default of a question asked twice to no avail. A student who keeps
    /// answering the offer to go on goes on; a challenge is left unanswered,
    /// as with "paso"; an interview question is left unanswered.
    fn move_on(&mut self, out: &mut Turn) {
        if self.dialogue.paused || self.progress.phase == Phase::Ready {
            self.resume(out, false);
        } else if self.progress.phase == Phase::T2 {
            self.test_answer(out, "", Some("paso"));
        } else if self.tree().is_some() {
            out.lines.push(self.line(&self.program.common.acuses["no_importa"]));
            self.leave(out);
        } else {
            self.next(out, None);
        }
    }

    fn reply(
        &mut self,
        raw: &str,
        interpretation: Option<String>,
        care: bool,
        followup: bool,
        leaving: bool,
    ) -> Turn {
        let mut out = turn();
        let common = &self.program.common;
        let text = normalizar(raw);
        // The model is given the student's words as said: never with a
        // disclosure, nor near what the family asked to be careful with. Told
        // to name a detail of them, it names that one ("¡y tu abuela…!").
        self.dialogue.bridge &= !dialogue::sensitive(raw, common) && !self.near_family_care(raw);
        self.dialogue.asks = raw.contains(['?', '¿']);
        // A request to repeat or a why inside a longer answer is part of what
        // it tells ("…me ayuda más que intentarlo otra vez", "para que…"),
        // unless the answer asks it ("¿por qué me preguntas eso?").
        let intent = match self.intent(raw, &text) {
            Some(key @ ("repite" | "por_que"))
                if text.split_whitespace().count() > dialogue::ASIDE_WORDS
                    && !dialogue::asked(raw).iter().any(|q| common.recognizes(&normalizar(q), key)) =>
            {
                None
            }
            // "¿por qué ronronean los gatos?" and "se sube a la mesa, ¿por
            // qué será?" ask about the world, not why the tutor asks: a
            // curious question like any other.
            Some("por_que")
                if !common.asks_why(&text)
                    && !dialogue::asked(raw).iter().any(|q| common.asks_why(&normalizar(q))) =>
            {
                None
            }
            intent => intent,
        };
        // "No entendí tu pregunta, ¿qué quieres saber?" asks for the question
        // in other words: what it tells says so, whatever it asks.
        let intent = intent.or_else(|| {
            (raw.contains(['?', '¿']) && common.whole(&normalizar(&dialogue::statement(raw)), "aclarar"))
                .then_some("aclarar")
        });
        // So does a question about a word of the pending question ("no sé
        // cuál es una pista, ¿qué es?"): naming an option on the way chooses none.
        let intent = intent.or_else(|| self.asks_what_it_is(raw).then_some("aclarar"));
        // "Paso, prefiero no elegir de esa lista": a skip said first, in a
        // clause of its own, is the skip, and what follows says why: there is
        // no story in it to ask about. What follows may be the answer after
        // all ("paso… bueno, el cuarzo"): then it is the answer.
        let intent = intent.or_else(|| {
            let (first, rest) = raw.split_once([',', '.', ';', '!']).unwrap_or((raw, ""));
            (common.alone(&normalizar(first), "paso") && !self.reads(rest, None)).then_some("paso")
        });
        // An answer to the model's question about a story, when it is one.
        let story = std::mem::take(&mut self.dialogue.following_up);
        if self.dialogue.closed {
            out.closed = true;
            return out;
        }
        if self.dialogue.parting {
            self.part(&mut out, raw, &text, care);
            return out;
        }
        // Only an answer that as a whole asks to stop (`stops`), a care alert
        // or the clock close a meeting: never a misread.
        if care || self.stops(raw) {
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
        // Said before the pending question was heard (`Dialogue::early`): it
        // is no answer to it, and no sign that the student is back either.
        let early = std::mem::take(&mut self.dialogue.early);
        let audio_check = !early && std::mem::take(&mut self.dialogue.silences) > 0;
        let refusal = common.exact(&text, "no");
        let declining_permission =
            refusal && self.node().and_then(|n| self.program.slot(&n.llena)).is_some_and(|s| s.permission());
        // Asking to leave inside a longer answer is offered the choice to
        // stop, as discomfort is: it closes nothing by itself.
        let distress =
            leaving || common.uneasy(&text) || (intent == Some("incomodo") && !declining_permission);
        let missing = self.tree().is_some() && self.node().is_none() && !self.dialogue.paused;
        // The answer to the pet's name says "se llama", which elsewhere marks
        // a disclosure: here only `dialogue::name_in` reads it.
        let naming =
            self.node().and_then(|n| self.program.slot(&n.llena)).is_some_and(|s| s.tipo == Kind::Nombre);
        // A disclosure stays one, also at the name's question, unless the
        // answer is a name: "se llama Galleta" says "se llama".
        let named = naming && self.heard_name(raw, interpretation.as_deref()).is_some();
        if !(audio_check || withdrawn || missing || early || distress || named)
            && self.corrects(raw, intent, &mut out)
        {
            return out;
        }
        if (audio_check || withdrawn || missing || early) && !distress {
            // Silence probes, privacy choices and words said before the
            // question never grant assent, fill another slot or count as
            // assessment evidence. After a loss the pending question is not
            // asked again: it keeps what the answer's other sentences told it.
            if missing || (withdrawn && self.kept_beside_a_loss(raw, &text)) {
                self.next(&mut out, None);
            } else {
                out.lines.extend(self.question());
            }
            if early && !withdrawn && !missing {
                // The worker says again what it had left unsaid: a question
                // of the model's about a story still waits for its answer.
                out.again = true;
                self.dialogue.following_up = story;
            }
            return out;
        }
        let to_tutor = common
            .pregunta_al_tutor
            .iter()
            .find(|r| dialogue::matches_phrase(&text, &r.palabras))
            .filter(|_| !distress && intent != Some("paso"));
        if self.dialogue.paused || self.progress.phase == Phase::Ready {
            if leaving && self.dialogue.paused {
                // Offered the choice, the student asks again to leave.
                self.stop(&mut out, "parar");
            } else if leaving {
                self.dialogue.paused = true;
                self.dialogue.pause_asks = 0;
                out.lines.extend(self.question());
            } else if let Some(reply) = to_tutor {
                out.lines.push(self.line(reply.says(self.progress.exam)));
                if common.agrees_plainly(raw, &text) || common.goes_on(&text) {
                    // "Sí quiero, ¿y si me sale mal no pasa nada?": answered,
                    // and its yes goes on.
                    self.resume(&mut out, false);
                } else {
                    out.lines.extend(self.question());
                }
            } else {
                self.go_on(&mut out, raw, &text, intent);
            }
            return out;
        }
        if distress {
            if distress {
                self.dialogue.remember_signal(&text, "incomodo");
            }
            if self.progress.phase == Phase::T2 && self.progress.assessment.two_misses() {
                self.progress.assessment.exhausted(&self.program.test);
                self.dialogue.retry = false;
                if self.progress.assessment.finished() {
                    self.next(&mut out, None);
                    return out;
                }
            }
            // What the answer tells besides is kept for when the meeting
            // goes on: its question is not asked again (`resume`).
            self.dialogue.aside = if leaving { self.told_beside(raw) } else { None };
            self.dialogue.paused = true;
            self.dialogue.pause_asks = 0;
            // "¿Cuánto falta? Quiero salir a jugar": told how long is left,
            // the student chooses knowing it.
            if common.recognizes(&text, "cuanto_falta") {
                out.lines.extend(self.how_long());
            }
            out.lines.extend(self.question());
            return out;
        }
        if intent == Some("empezar_ya") && self.tree().is_some() {
            // The interviews are not skipped: what is left of them is cut to
            // the questions they need (`short`), and the challenges follow.
            if self.progress.rapport_request.is_some() {
                out.lines
                    .push(Line::fixed("Hoy estamos conversando. Si quieres acabar, di «terminar».", None));
                out.lines.extend(self.question());
                return out;
            }
            self.dialogue.short = true;
            self.dialogue.hurries = self.dialogue.hurries.saturating_add(1);
            if self.dialogue.hurries > 1 && self.progress.phase == Phase::Rapport {
                // Asked again, the rapport is over.
                out.lines.push(self.line(self.told("rapport_a_t1", &common.puentes["rapport_a_t1"])));
                self.phase(Phase::T1);
            } else {
                out.lines.push(self.line(self.told("empezar_ya", &common.situaciones["empezar_ya"])));
                // What the answer tells besides its hurry is still its
                // answer ("me quedo con el mar, ¿y cuándo empezamos?").
                let told = dialogue::statement(raw);
                if self.reads(&told, None) {
                    self.interview_answer(&mut out, &told, &normalizar(&told), None, None, false);
                    return out;
                }
            }
            self.dialogue.active = None;
            self.next(&mut out, None);
            return out;
        }
        if self.progress.phase == Phase::T2 {
            let told = dialogue::statement(raw);
            if intent == Some("cuanto_falta") {
                out.lines.extend(self.how_long());
                if self.item().is_some_and(|item| item.grade(&told, common).is_some()) {
                    self.test_answer(&mut out, &told, None);
                } else {
                    out.lines.extend(self.question());
                }
            } else if let Some(reply) = to_tutor {
                out.lines.push(self.line(reply.says(self.progress.exam)));
                out.lines.extend(self.question());
            } else if let Some(key @ ("por_que" | "tarea_propia" | "repite")) = intent {
                // The choice to stop is offered for whys once in a meeting.
                if key == "por_que"
                    && self.dialogue.signal("por_ques")
                    && !std::mem::replace(&mut self.dialogue.why_offered, true)
                {
                    self.dialogue.paused = true;
                    self.dialogue.pause_asks = 0;
                } else {
                    self.dialogue.remember_signal(&text, key);
                    out.lines.push(self.line(self.told(key, &common.situaciones[key])));
                }
                out.lines.extend(self.question());
            } else {
                self.test_answer(&mut out, raw, intent);
            }
            return out;
        }
        if self.tree().is_none() {
            self.next(&mut out, None);
            return out;
        }
        // What may be read: never a clause with a disclosure, and the pet's
        // name when one is told in passing. Once the name is known, a clause
        // that names the pet again ("sí, tengo un perro que se llama Toby") is
        // read the same way, up to the name, and the name it gives is not kept.
        // Nor is one told near what the family asked to be careful with: the
        // challenges would name the pet.
        let near = self.near_family_care(raw);
        let keeps = !naming && !near && self.pets().is_some();
        let pets = (!naming && self.progress.phase == Phase::Rapport)
            .then(|| self.program.pet_words())
            .filter(|words| !words.is_empty());
        // A name the answer begins by giving is the pet's when the answer
        // before told of the pet, or the question is about it.
        let after_pet = std::mem::take(&mut self.dialogue.pet_recent)
            || self.node().is_some_and(|n| n.llena.starts_with("mascota_"));
        let (screened, pet) = if naming {
            (raw.to_string(), None)
        } else {
            dialogue::screened_after(raw, pets.as_deref(), after_pet, common)
        };
        // Where no rule found the name, Jev's reading of this answer.
        let heard = self.dialogue.pet_heard.take();
        let pet = pet.or(heard).filter(|_| keeps);
        // The pet's name is all the answer tells: no disclosure to pass over.
        let only_pet = pet.is_some() && !screened.chars().any(char::is_alphanumeric);
        if let Some(name) = pet {
            self.keep_pet_name(name);
        } else {
            self.dialogue.pet_recent = keeps
                && self.dialogue.value("mascota_tiene") != Some("no")
                && pets.as_deref().is_some_and(|pets| dialogue::tells_of_pet(raw, pets, common));
        }
        if story {
            // A question to the tutor asked with the answer ("…¿eso está
            // mal?") gets its line here too, in place of the plain
            // acknowledgement: small talk already answered is not again.
            let reply = to_tutor.filter(|reply| !(reply.una_vez && self.dialogue.small_talk));
            let replied = reply.is_some();
            if let Some(reply) = reply {
                self.dialogue.small_talk |= reply.una_vez;
                out.lines.push(self.line(reply.says(self.progress.exam)));
            }
            match intent {
                None => self.after_story(&mut out, &screened, replied),
                Some(key) => {
                    self.no_bridge("intent");
                    let lines = match key {
                        "por_que" | "tarea_propia" => self.situation(key),
                        "cuanto_falta" => {
                            out.lines.extend(self.how_long());
                            None
                        }
                        "paso" | "no_sabe" => common.acuses.get("no_importa"),
                        _ => None,
                    };
                    if let Some(lines) = lines {
                        out.lines.push(self.line(lines));
                    }
                    let pending = self.dialogue.reopen();
                    self.next(&mut out, pending.as_deref());
                }
            }
            return out;
        }
        let marked = raw.contains(['?', '¿']);
        // An answer that declines this question ("no quiero hablar de eso,
        // quiero estudiar") is acknowledged by the program. Of one that asks
        // a question of its own, the worker gives the model what it tells
        // and never what it asks: a sentence about a question tends to
        // invite more of them or to promise what comes next.
        if common.recognizes(&text, "paso") {
            self.dialogue.bridge = false;
            self.no_bridge("declined");
        }
        // What a "no sé" says is not known asks nothing ("no sé cómo se hace"),
        // nor do the words of an option of the question asked: "ver cómo se
        // hace" answers what helps most.
        let spoken = dialogue::readable(raw);
        let wonders = match self.node().and_then(|node| self.program.slot(&node.llena)) {
            Some(slot) => common.wonders(&slot.without_values(&spoken)),
            None => common.wonders(&spoken),
        };
        let asks = marked || wonders;
        // A question to the tutor, not a tag said on the way ("¿sabes?").
        let questioning = dialogue::questions(&screened) || (!marked && wonders);
        // The model is given the student's words as said: never with a
        // disclosure. Nor does it ask about what the family asked to be
        // careful with: the student is heard, and the meeting goes on.
        let followup = followup && !dialogue::sensitive(raw, common) && !near;
        if only_pet && intent.is_none() && !story {
            // Heard, and the question it answered nothing of is asked once more.
            out.lines.push(self.line(&common.acuses["neutro"]));
            self.again(&mut out);
            return out;
        }
        let disclosed = intent.is_none()
            && !named
            && dialogue::sensitive(raw, common)
            && (naming || !screened.chars().any(char::is_alphanumeric));
        if disclosed {
            self.interview_answer(&mut out, "", "", Some("paso"), None, false);
            return out;
        }
        // The pet's name is the answer to its question, also with "ya te dije".
        if named && matches!(intent, Some("ya_dicho" | "repite" | "por_que")) {
            self.interview_answer(&mut out, raw, &text, None, interpretation, false);
            return out;
        }
        // Small talk already answered is not answered again when the answer
        // tells something too.
        let answered = to_tutor.is_some_and(|reply| {
            reply.una_vez
                && self.dialogue.small_talk
                && dialogue::statement(&screened).chars().any(char::is_alphanumeric)
        });
        let to_tutor = to_tutor.filter(|_| !answered);
        if to_tutor.is_some_and(|reply| reply.una_vez) {
            self.dialogue.small_talk = true;
        }
        // What the answer tells is its answer, also when it asks something
        // back, says "no sé", "otra vez" or "ya te dije" on the way.
        let told = dialogue::statement(&screened);
        if !naming
            && matches!(
                intent,
                None | Some(
                    "no_sabe" | "paso" | "por_que" | "ya_dicho" | "tarea_propia" | "repite" | "cuanto_falta"
                )
            )
            && (asks || intent.is_some() || to_tutor.is_some())
            && self.reads(&told, interpretation.as_deref())
        {
            // A question it asks gets a line when it is about the tutor or
            // why; a curious one waits for no line: the answer is heard.
            let before = match (to_tutor, intent) {
                (Some(reply), _) => Some(reply.says(self.progress.exam)),
                (None, Some(key @ ("por_que" | "tarea_propia"))) => self.situation(key),
                _ => None,
            };
            if let Some(lines) = before {
                out.lines.push(self.line(lines));
            } else if intent == Some("cuanto_falta") {
                out.lines.extend(self.how_long());
            }
            self.interview_answer(&mut out, &told, &normalizar(&told), None, interpretation, followup);
            return out;
        }
        if let Some(reply) = to_tutor {
            out.lines.push(self.line(reply.says(self.progress.exam)));
            if named {
                // The pet's name told with a question back ("es Nemo, ¿y tú
                // tienes mascota?") is the answer.
                self.interview_answer(&mut out, &told, &normalizar(&told), None, interpretation, false);
            } else {
                self.hear(&mut out, &told, followup);
            }
            return out;
        }
        // A question about the options ("¿Minecraft cuenta como videojuego?")
        // is answered yes, and is the answer. An option said alone in a
        // question's tone ("eh… ¿nadar?") asks nothing about them: it is the
        // answer, and is acknowledged as when it is said plainly.
        let unasked = screened.replace(['?', '¿'], " ");
        if marked
            && intent.is_none()
            && !naming
            && !common.inquires(&text)
            && dialogue::asked(&screened).iter().map(|q| q.split_whitespace().count()).sum::<usize>()
                <= dialogue::OPTION_QUESTION_WORDS
            && self.node().and_then(|n| self.program.slot(&n.llena)).is_some_and(|s| !s.permission())
            && self.reads(&unasked, None)
        {
            let unsure = self
                .node()
                .and_then(|n| self.program.slot(&n.llena))
                .is_some_and(|slot| slot.only_named(&dialogue::asked(&screened), common));
            if !unsure && let Some(lines) = common.situaciones.get("cuenta") {
                out.lines.push(self.line(lines));
            }
            self.interview_answer(&mut out, &unasked, &normalizar(&unasked), None, None, followup);
            return out;
        }
        match intent {
            Some("por_que") => {
                if self.dialogue.signal("por_ques")
                    && !std::mem::replace(&mut self.dialogue.why_offered, true)
                {
                    self.dialogue.paused = true;
                    self.dialogue.pause_asks = 0;
                    out.lines.extend(self.question());
                    return out;
                }
                self.dialogue.remember_signal(&text, "por_que");
                let line = if self.dialogue.signal("por_ques") { "turno_libre" } else { "por_que" };
                out.lines.push(self.line(self.told(line, &common.situaciones[line])));
                self.hear(&mut out, &told, followup);
            }
            Some("cuanto_falta") => {
                self.dialogue.remember_signal(&text, "cuanto_falta");
                out.lines.extend(self.how_long());
                self.hear(&mut out, &told, followup);
            }
            Some("tarea_propia") => {
                self.dialogue.remember_signal(&text, "tarea_propia");
                // A student who brings a task of their own came to work: what
                // is left of the interviews is cut to the questions they need.
                if self.progress.rapport_request.is_none() {
                    self.dialogue.short = true;
                }
                out.lines.push(self.line(self.told("tarea_propia", &common.situaciones["tarea_propia"])));
                self.again(&mut out);
            }
            // "No entendí la pregunta, ¿me repites?", "no entiendo… ¿ya
            // empezamos?": an answer that says the question was not
            // understood, and tells no answer to it, gets the question in
            // other words, whatever else it asks: the same words again would
            // not be understood either, and it is no curious question.
            Some("repite") | None
                if !naming
                    && (intent.is_some() || questioning)
                    && common.recognizes(&normalizar(&told), "aclarar") =>
            {
                self.clarify(&mut out)
            }
            Some("repite") => {
                self.dialogue.remember_signal(&text, "repite");
                out.lines.push(self.line(&common.situaciones["repite"]));
                out.lines.extend(self.question());
            }
            Some("aclarar") => self.clarify(&mut out),
            Some("ya_dicho") => {
                // "I told you already": it was heard, though not read.
                if let Some(lines) = common.situaciones.get("ya_dicho") {
                    out.lines.push(self.line(lines));
                }
                self.leave(&mut out);
            }
            // Small talk asked once more beside what the answer tells is no
            // curious question: what it tells is heard.
            None if answered && !naming => self.hear(&mut out, &told, followup),
            None if questioning && !naming => {
                if let Some(lines) = common.situaciones.get("curiosidad") {
                    let told = told.chars().any(char::is_alphanumeric).then_some(told);
                    if !self.dialogue.curious {
                        // A curious question is welcome and kept for another
                        // day, once in a meeting: the first meeting answers
                        // no question of knowledge and corrects nothing.
                        // What the answer told with it is heard.
                        self.dialogue.curious = true;
                        out.lines.push(self.line(lines));
                        self.hear(&mut out, told.as_deref().unwrap_or_default(), followup);
                    } else {
                        // Asked again, it is told so in few words, where the
                        // program has them (`curiosidad_otra`).
                        if let Some(lines) = common.situaciones.get("curiosidad_otra") {
                            out.lines.push(self.line(lines));
                        }
                        if let Some(told) = told {
                            // Then what it tells is heard as any answer is.
                            self.interview_answer(&mut out, &told, &normalizar(&told), None, None, followup);
                        } else {
                            self.again(&mut out);
                        }
                    }
                } else if dialogue::sensitive(raw, common) {
                    self.interview_answer(&mut out, "", "", Some("paso"), None, false);
                } else {
                    // In a first session this is a closed policy key. The
                    // agent owns the interview prompts and never receives
                    // teaching instructions.
                    out.converse = match self.progress.phase {
                        Phase::Rapport => Some("rapport".into()),
                        Phase::T1 => Some("t1".into()),
                        _ => None,
                    };
                }
            }
            None if asks => {
                // A tag said on the way ("¿sabes?") makes no answer a question.
                self.interview_answer(&mut out, &told, &normalizar(&told), None, interpretation, followup);
            }
            _ => {
                let text = normalizar(&screened);
                self.interview_answer(&mut out, &screened, &text, intent, interpretation, followup);
            }
        }
        out
    }

    /// How much is left, for a student who asks. The second time what is left
    /// of the interviews is cut to the questions they need, and said so; asked
    /// again, they are told again that the challenges are near.
    fn how_long(&mut self) -> Option<Line> {
        self.dialogue.how_long = self.dialogue.how_long.saturating_add(1);
        let key = match (self.progress.phase, self.dialogue.how_long) {
            (Phase::T2 | Phase::Ready, _) => "cuanto_falta_t2",
            (Phase::Rapport, 1) => "cuanto_falta",
            (Phase::T1, 1) => "cuanto_falta_t1",
            (Phase::Rapport | Phase::T1, _) if self.progress.rapport_request.is_none() => {
                self.dialogue.short = true;
                "empezar_ya"
            }
            _ => return None,
        };
        self.situation(key).map(|lines| self.line(lines))
    }

    /// The intent of an answer. Words to hurry that are an option of the
    /// question asked ("tranquilas y al grano"), or that the end of a
    /// sentence and the start of the next make ("…por dónde empezar. Ya
    /// vi…"), ask for nothing: the answer is read past them.
    fn intent(&self, raw: &str, text: &str) -> Option<&'static str> {
        let common = &self.program.common;
        let intent = common.intent(text);
        // "Nada, solo estudio. Paso": a skip said as the last sentence of an
        // answer to an interview's question is the request, whatever the
        // sentences before it told.
        if intent.is_none()
            && self.node().is_some()
            && dialogue::sentences(raw).last().is_some_and(|last| common.exact(&normalizar(last), "paso"))
        {
            return Some("paso");
        }
        if intent != Some("empezar_ya") {
            return intent;
        }
        let slot = self.node().and_then(|node| self.program.slot(&node.llena));
        let hurries = dialogue::sentences(raw).any(|sentence| {
            let said = normalizar(sentence);
            let said = match slot {
                Some(slot) => slot.without_values(&said),
                None => said,
            };
            common.recognizes(&said, "empezar_ya")
        });
        if hurries { intent } else { common.intent_past(text, intent) }
    }

    /// Hears what an answer told besides the question it asked, once that
    /// question got its line. When it tells something (`dialogue::TOLD_WORDS`)
    /// it is the answer to the pending question, though no word of the
    /// program reads it; "no sé" or "paso" skip it. Else, and for a
    /// permission, which must be explicit, the question is asked again.
    fn hear(&mut self, out: &mut Turn, told: &str, followup: bool) {
        let common = &self.program.common;
        let text = normalizar(told);
        let open = self
            .node()
            .and_then(|node| self.program.slot(&node.llena))
            .is_some_and(|slot| slot.tipo != Kind::Nombre && !slot.permission());
        match common.intent(&text) {
            Some(skip @ ("no_sabe" | "paso")) if open => {
                self.interview_answer(out, told, &text, Some(skip), None, false);
            }
            None if open
                && common.tells(&text, dialogue::TOLD_WORDS)
                && !common.recognizes(&text, "aclarar") =>
            {
                self.interview_answer(out, told, &text, None, None, followup);
            }
            _ => {
                self.told_in_passing(out, told);
                self.again(out);
            }
        }
    }

    /// What an answer that answers nothing asked told in passing ("¿y tú
    /// tienes mascota? yo tengo un gato"): the slots it fills, said back once.
    fn told_in_passing(&mut self, out: &mut Turn, told: &str) {
        let (Some(tree), Some(node)) = (self.tree(), self.node()) else { return };
        let known = self.dialogue.slots.clone();
        self.dialogue.other_slots(tree, node, true, told, &self.program.common);
        let exam = self.progress.exam;
        if let Some(lines) = self.dialogue.learned(tree, &known, &node.llena).and_then(|v| v.echo(exam)) {
            out.lines.push(self.line(lines));
        }
    }

    /// The value an answer gives the pending question, with the question's
    /// id, when the answer also asks to leave ("juego de delantero… ¿falta
    /// mucho? quiero salir ya"): never a name nor a permission.
    fn told_beside(&self, raw: &str) -> Option<(String, String)> {
        let (node, tree) = (self.node()?, self.tree()?);
        let slot = tree.slot(&node.llena).filter(|slot| slot.tipo != Kind::Nombre && !slot.permission())?;
        let told = dialogue::statement(raw);
        let value = slot.read(node, &self.progress.band, &told, &self.program.common).into_iter().next()?;
        Some((node.id.clone(), value))
    }

    /// Whether the student asks to stop: the whole answer says so
    /// (`Common::whole`), and it does not answer the question asked ("salir
    /// a jugar" is what they like doing). Offered the choice, an answer with
    /// a part that goes on by itself ("no, quiero seguir") is asked once more.
    fn stops(&self, raw: &str) -> bool {
        let common = &self.program.common;
        common.intent(&normalizar(raw)) == Some("parar")
            && !(self.dialogue.paused && common.goes_on_apart(raw))
            && !self.reads(&dialogue::statement(raw), None)
    }

    /// Whether `told` answers the pending question: by the program's words,
    /// or by Jev's reading of it.
    fn reads(&self, told: &str, interpretation: Option<&str>) -> bool {
        let (Some(node), Some(tree)) = (self.node(), self.tree()) else { return false };
        let own = self.dialogue.own.as_ref().is_some_and(|(asked, own)| *asked == node.id && !own.is_empty());
        tree.slot(&node.llena).is_some_and(|slot| {
            slot.tipo != Kind::Nombre
                && (interpretation.is_some()
                    || own
                    || !slot.read(node, &self.progress.band, told, &self.program.common).is_empty())
        })
    }

    /// The answer to "shall we go on?" (`pausa`) or "shall we start the
    /// challenges?" (`continuar`). A short no, one that begins an answer
    /// about something else ("no quiero, quiero jugar con mi gatita") or
    /// discomfort ends the meeting. A yes goes on, also one that keeps
    /// talking ("sí, dale, pero rápido") or says it in the question's words
    /// ("quiero continuar, pero ¿cuánto falta?"). An answer that is neither
    /// is asked once more, and then the meeting goes on: a misread never
    /// closes it.
    fn go_on(&mut self, out: &mut Turn, raw: &str, text: &str, intent: Option<&str>) {
        let common = &self.program.common;
        let clarifying = matches!(intent, Some("por_que" | "repite" | "aclarar" | "cuanto_falta"));
        // "Sí quiero continuar, mañana nomás" goes on another day: said and
        // not asked, it is a no for now.
        let later = !raw.contains(['?', '¿']) && common.recognizes(text, "otro_dia");
        // "Ya me cansé", said again to the choice it was offered: its "ya" is
        // no yes, and what it says is the answer. "Sí, pero estoy cansada"
        // goes on.
        let weary = common.uneasy(text) && !raw.contains(['?', '¿']) && !common.agrees_plainly(raw, text);
        let yes = !later && !weary && (common.agrees(raw, text) || common.goes_on(text));
        // "No, quiero seguir" is neither: its no may answer "shall we stop?".
        let no = later
            || weary
            || (!yes
                && !(self.dialogue.paused && common.goes_on_apart(raw))
                && (common.exact(text, "no")
                    || common.uneasy(text)
                    || (!clarifying
                        && !matches!(intent, Some("paso" | "no_sabe"))
                        && (common.whole(text, "no") || common.declines(raw, text)))));
        if no {
            self.stop(out, "parar");
        } else if yes || (self.dialogue.pause_asks > 0 && !clarifying) {
            if yes && intent == Some("cuanto_falta") {
                // A yes that asks how long is told so before going on.
                out.lines.extend(self.how_long());
            }
            self.resume(out, intent == Some("ya_dicho"));
        } else {
            match intent {
                Some(key @ ("por_que" | "repite")) => {
                    out.lines.push(self.line(self.told(key, &common.situaciones[key])));
                }
                Some("cuanto_falta") => out.lines.extend(self.how_long()),
                Some("aclarar") => {
                    let lines = common.situaciones.get("aclarar").unwrap_or(&common.situaciones["repite"]);
                    out.lines.push(self.line(lines));
                }
                _ => self.dialogue.pause_asks += 1,
            }
            let mut line = self.question();
            // Asked again in other words, when the program has them.
            let prompt = if self.dialogue.paused { "pausa_otra" } else { "continuar_otra" };
            if self.dialogue.pause_asks > 0
                && let Some(lines) = common.situaciones.get(prompt)
                && let Some(line) = line.as_mut()
            {
                line.say = self.line(lines).say;
            }
            out.lines.extend(line);
        }
    }

    fn resume(&mut self, out: &mut Turn, complaint: bool) {
        self.dialogue.paused = false;
        self.dialogue.pause_asks = 0;
        // What the answer that asked to leave told its question, if that
        // question is still the one pending.
        let told =
            self.dialogue.aside.take().filter(|(asked, _)| self.node().is_some_and(|n| n.id == *asked));
        if self.progress.phase == Phase::Ready {
            self.phase(Phase::T2);
            self.next(out, None);
        } else if self.tree().is_some() && self.node().is_none() {
            self.next(out, None);
        } else if let Some((_, value)) = told {
            self.interview_answer(out, "", "", None, Some(value), false);
        } else if self.tree().is_some() && (complaint || self.dialogue.repeats > 0) {
            self.leave(out);
        } else {
            if self.tree().is_some() {
                self.dialogue.repeats += 1;
            }
            out.lines.extend(self.question());
        }
    }

    /// Whether what is said comes near what the family asked to be careful with.
    fn near_family_care(&self, said: &str) -> bool {
        self.family_care.is_some_and(|care| dialogue::near(said, care, &self.program.common))
    }

    /// The program's thanks for an answer that comes near what the family
    /// asked to be careful with, said as written: never the cheer another
    /// answer gets ("¡Chévere!", or in the rapport "¡Un gato! Qué buena
    /// compañía"), nor a sentence of the model's (`reply`). None for any
    /// other answer.
    fn thanks(&self, raw: &str) -> Option<&'a Lines> {
        let acuses = &self.program.common.acuses;
        self.near_family_care(raw).then(|| acuses.get("otro").unwrap_or(&acuses["neutro"]))
    }

    /// Whether the program leaves a question of its own unasked: one about
    /// the challenges of a meeting that has none, and in the rapport one that
    /// comes near what the family asked to be careful with and whose answer
    /// the meeting can do without.
    fn spares(&self, tree: &Tree, node: &Node) -> bool {
        node.retos && self.progress.exam
            || self.progress.phase == Phase::Rapport
                && tree.slot(&node.llena).is_some_and(|slot| !slot.requerida)
                && node.pregunta.values().flatten().any(|line| self.near_family_care(line))
    }

    /// Whether the model may ask about what the student told: in the
    /// rapport, about a story in their own words with nothing a model must
    /// not read, a few times in a meeting (`dialogue::MAX_FOLLOWUPS`), and a
    /// couple more while the student is ahead of the clock
    /// (`dialogue::followups_for`). What the question's own slot read
    /// (`named`) is worth asking about in a word or two as well ("Playa"):
    /// a student of few words is not left with the script alone, unless in
    /// a hurry or asking something in the same turn. Else why not, for the
    /// logs: a reason, never what was said.
    fn may_follow_up(&self, raw: &str, named: bool) -> Result<(), &'static str> {
        let common = &self.program.common;
        let reference = common.reloj[&self.progress.band].rapport.referencia;
        if self.progress.phase != Phase::Rapport {
            Err("not_rapport")
        } else if self.dialogue.paused || self.dialogue.closed {
            Err("paused")
        } else if self.dialogue.followups >= dialogue::followups_for(self.context().minutes, reference) {
            Err("spent")
        } else if !common.situaciones.contains_key("cuentame") {
            Err("no_fallback_line")
        } else if (!named || self.dialogue.short || self.dialogue.asks) && dialogue::brief(raw) {
            Err("short")
        } else if raw.contains(['?', '¿']) {
            Err("asks")
        } else if dialogue::sensitive(raw, common) {
            Err("disclosure")
        } else {
            Ok(())
        }
    }

    /// An acknowledgement of what the student told in an interview. When it
    /// has details of its own the worker may say one sentence of the model's
    /// about them in its place (`rapport_bridge`), a few times in a meeting.
    fn acknowledge(&mut self, out: &mut Turn, mut line: Line, raw: &str) {
        if std::mem::take(&mut self.dialogue.bridge) && self.bridges(raw) {
            line.reword = true;
            out.converse = Some("rapport_bridge".into());
        }
        out.lines.push(line);
    }

    /// Whether the meeting has a sentence of the model's left for an answer
    /// that tells this much: counted when it has.
    fn bridges(&mut self, raw: &str) -> bool {
        let words = normalizar(raw).split_whitespace().count();
        let most = match self.progress.phase {
            Phase::Rapport => dialogue::MAX_BRIDGES,
            Phase::T1 => dialogue::MAX_BRIDGES + dialogue::MAX_T1_BRIDGES,
            _ => 0,
        };
        let left = self.dialogue.bridges < most && words >= dialogue::BRIDGE_WORDS;
        if left {
            self.dialogue.bridges += 1;
        } else {
            self.no_bridge(if words < dialogue::BRIDGE_WORDS { "little_told" } else { "spent" });
        }
        left
    }

    /// The model asks one question about the story, and the next question
    /// waits. The program's own line is its fallback: the agent says it when
    /// the model's question is late or not one to say. A story is asked to
    /// go on (`cuentame`). Of a value `named` alone there is no more to
    /// tell: a program may have a line that asks about it (`cuentame_breve`).
    /// The question just answered may have `its` own line, which asks about
    /// its subject (`Node::cuentame`): it goes before both.
    fn follow_up(&mut self, out: &mut Turn, named: bool, its: Option<&Lines>) {
        self.dialogue.followups += 1;
        self.dialogue.following_up = true;
        let lines = &self.program.common.situaciones;
        let common = lines.get("cuentame_breve").filter(|_| named).unwrap_or(&lines["cuentame"]);
        let mut fallback = self.line(its.unwrap_or(common));
        fallback.reword = true;
        out.lines.push(fallback);
        out.converse = Some("rapport_followup".into());
    }

    /// The answer to the model's question about a story. What it tells fills
    /// what it can; the question that waited is asked next, unless it was
    /// asked before the story and the story answered it. A question not yet
    /// heard is answered only by what is told in passing: "my dog runs fast"
    /// names no power of the student's. `replied` says that a question to the
    /// tutor in the answer already got its line.
    fn after_story(&mut self, out: &mut Turn, raw: &str, replied: bool) {
        let (Some(tree), Some(node)) = (self.tree(), self.node()) else {
            self.next(out, None);
            return;
        };
        let common = &self.program.common;
        let text = normalizar(raw);
        // Whether the question that waits was asked before the story.
        let asked = self.dialogue.retry;
        if asked
            && let Some(slot) = tree.slot(&node.llena)
            && slot.tipo != Kind::Nombre
            && !slot.permission()
            && !slot.read(node, &self.progress.band, raw, common).is_empty()
        {
            self.interview_answer(out, raw, &text, None, None, false);
            return;
        }
        let known = self.dialogue.slots.clone();
        self.dialogue.other_slots(tree, node, asked, raw, common);
        if self.progress.phase == Phase::Rapport {
            self.dialogue.told_ahead(&self.program.t1, raw, common);
        }
        let besides = if asked { node.llena.as_str() } else { "" };
        // The line a question to the tutor got (`replied`) stands for the
        // plain acknowledgement; what the answer taught is still said back.
        let thanks = self.thanks(raw);
        let learned = self
            .dialogue
            .learned(tree, &known, besides)
            .and_then(|v| v.echo(self.progress.exam))
            .filter(|_| thanks.is_none());
        if learned.is_some() || !replied {
            let ack = match learned.or(thanks) {
                Some(lines) => self.line(lines),
                // Each answer to a question of the model's comes as many
                // turns after the last: picked by the turn, this line would
                // be the same words every time. Its variants are said in turn.
                None => self.variant(
                    common.acuses.get("seguimiento").unwrap_or(&common.acuses["neutro"]),
                    usize::from(self.dialogue.followups),
                ),
            };
            self.acknowledge(out, ack, raw);
        }
        // A question the student could not answer before is not asked a third time.
        let pending = self.dialogue.reopen();
        self.next(out, pending.as_deref());
        if asked && self.dialogue.active == pending {
            self.dialogue.repeats = 1;
        }
    }

    /// The words for a pet, when a name told in passing may be kept: in the
    /// rapport, while the pet's name is unknown and its question not open.
    fn pets(&self) -> Option<Vec<String>> {
        if self.progress.phase != Phase::Rapport || !self.dialogue.pet_unknown() {
            return None;
        }
        let words = self.program.pet_words();
        (!words.is_empty()).then_some(words)
    }

    /// Keeps the pet's name apart from the slots: said only once the
    /// readers of names find it fine (`store::check_pet_name`).
    fn keep_pet_name(&mut self, name: String) {
        if self.dialogue.pet_name.as_deref() != Some(name.as_str()) {
            self.dialogue.name_checked = None;
        }
        self.dialogue.pet_name = Some(name);
        self.dialogue.pet_told = true;
        self.dialogue.slots.insert("mascota_nombre".into(), vec![SAID.into()]);
    }

    /// The pet's name in an answer: Jev's reading when it gave one (`heard`,
    /// empty for "no name"), else the program's own words; written as a name
    /// is, or nothing (`dialogue::as_name`).
    fn heard_name(&self, raw: &str, heard: Option<&str>) -> Option<String> {
        let common = &self.program.common;
        let told;
        let words: Vec<&str> = match heard {
            Some(heard) => heard.split_whitespace().collect(),
            None => {
                // Of an answer that also asks something, what it tells.
                told = dialogue::told_name(raw)?;
                dialogue::name_in(
                    &told,
                    common.readers("nombre_antes"),
                    common.readers("muletillas"),
                    common.readers("no_es_nombre"),
                )?
            }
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
        followup: bool,
    ) {
        let (Some(node), Some(tree)) = (self.node(), self.tree()) else {
            self.next(out, None);
            return;
        };
        let Some(slot) = tree.slot(&node.llena) else {
            return;
        };
        let common = &self.program.common;
        // Whether the turn already says something: the answer to what the
        // student asked ("¿y tú juegas?", "¿eso cuenta?", "¿cuánto falta?").
        let answered = !out.lines.is_empty();
        let mut values = slot.read(node, &self.progress.band, raw, common);
        // Of what an answer that denies something or speaks of someone else
        // names, Jev's reading of what is the student's own.
        if let Some((asked, own)) = self.dialogue.own.take()
            && asked == node.id
            && slot.tipo != Kind::Nombre
            && !slot.permission()
        {
            values = own;
        }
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
        // "Paso" typed where it is an option under the question is read as
        // that option, with no intent beside it: the same skip.
        let skipped = matches!(key.as_str(), "paso" | "no_sabe");
        // A story the student tells in their own words: the model may ask
        // about it before the next question (`follow_up`). A skip tells none.
        let denied = if intent.is_some() || skipped {
            Err("intent")
        } else if slot.tipo == Kind::Nombre || slot.permission() {
            Err("slot")
        } else if !(node.conversa || matches!(key.as_str(), "otro" | "no_claro")) {
            Err("no_story_question")
        } else {
            // Not in a turn that already answers what they asked ("cuánto
            // falta"): there the next question follows.
            self.may_follow_up(raw, !values.is_empty() && !answered)
        };
        // Only a question that invites a story is logged when it is denied.
        if followup
            && let Err(reason) = denied
            && !matches!(reason, "slot" | "no_story_question")
        {
            tracing::info!(reason, question = %node.id, "rapport follow-up not granted");
        }
        let story = followup && denied.is_ok();
        // A pass of the worker's is no sign of a student who skips or is quiet.
        let unheard = self.dialogue.unheard;
        if !unheard {
            self.dialogue.remember_signal(text, if story && key == "no_claro" { "historia" } else { &key });
        }
        let thanks = self.thanks(raw);
        // What the tutor says back of an answer in the rapport is a cheer; in
        // the T1 it speaks of their classes.
        let cheerless = thanks.is_some() && !skipped && self.progress.phase == Phase::Rapport;
        // What the answer told in passing ("juego con mi gato"), also when it
        // answers nothing asked, said back once.
        let known = self.dialogue.slots.clone();
        if !skipped {
            self.dialogue.other_slots(tree, node, true, raw, common);
            // While getting to know each other, also what the talk about
            // their classes will ask.
            if self.progress.phase == Phase::Rapport {
                self.dialogue.told_ahead(&self.program.t1, raw, common);
            }
        }
        let passing = self
            .dialogue
            .learned(tree, &known, &node.llena)
            .and_then(|v| v.echo(self.progress.exam))
            .filter(|_| !cheerless);
        if key == "no_claro" && story {
            // It answers nothing asked: the question waits for the story.
            if let Some(lines) = passing {
                out.lines.push(self.line(lines));
            }
            self.dialogue.retry = true;
            self.follow_up(out, false, None);
            return;
        }
        // A "no sé" to a question the meeting needs is asked once more in
        // its easier words, as an answer that was not understood is, after a
        // line that takes the weight off: with options to choose from, a
        // quiet student often answers. A "paso" skips it, as anywhere.
        let unsure = key == "no_sabe" && slot.requerida && !unheard;
        if (key == "no_claro" || unsure)
            && !self.dialogue.retry
            && self.dialogue.repeats == 0
            && node.repregunta.is_some()
            && !self.dialogue.short
        {
            if let Some(lines) = passing {
                out.lines.push(self.line(lines));
            } else if let Some(lines) = thanks {
                // The question alone would turn from it coldly.
                let ack = self.line(lines);
                self.acknowledge(out, ack, raw);
            }
            if unsure {
                out.lines.push(self.line(&common.acuses["no_importa"]));
            }
            self.dialogue.retry = true;
            self.dialogue.repeats += 1;
            out.lines.extend(self.question());
            return;
        }
        if skipped || matches!(key.as_str(), "otro" | "no_claro") {
            values.clear();
        }
        // An answer that names its value and tells more in passing has the
        // tutor say one line back (the value's own, else that of what was
        // told in passing): a question of the model's about the story tends
        // to ask for it again ("juego de delantero", "¿qué posición?").
        if story && !values.is_empty() && passing.is_some() {
            tracing::info!(reason = "said_back", question = %node.id, "rapport follow-up not granted");
        }
        let story = story && (values.is_empty() || passing.is_none());
        // The model's one request of this turn is its question about the
        // story. Where that question is not asked after all, the request is
        // free for the acknowledgement (`deferred`).
        let bridge = self.dialogue.bridge && !skipped && intent.is_none() && slot.tipo != Kind::Nombre;
        self.dialogue.bridge = bridge && !story;
        let deferred = bridge && story && passing.is_none();
        if skipped || intent.is_some() {
            self.no_bridge("intent");
        } else if slot.tipo == Kind::Nombre {
            self.no_bridge("name");
        }
        if skipped && !unheard && self.progress.phase == Phase::Rapport {
            self.dialogue.skips = self.dialogue.skips.saturating_add(1);
        }
        let eases = skipped && !self.dialogue.easy && self.dialogue.skips >= dialogue::EASY_AFTER;
        self.dialogue.easy |= eases;
        // Whether the answer names a value of what the question asks for.
        let names = !values.is_empty();
        self.dialogue.slots.insert(slot.id.clone(), values);
        let branch = node.ramas.get(&key);
        if let Some(branch) = branch {
            for (id, v) in &branch.fija {
                self.dialogue.slots.entry(id.clone()).or_insert_with(|| vec![v.clone()]);
            }
            for id in &branch.cierra {
                self.dialogue.slots.entry(id.clone()).or_default();
            }
        }
        let echo = slot.valores.iter().find(|v| v.id == key).and_then(|v| v.echo(self.progress.exam));
        // Where this turn says a stock acknowledgement, one that names
        // nothing of what the student told.
        let mut stock = None;
        // Where this turn acknowledges the answer.
        let mut acknowledged = None;
        // Where it says that an easier question comes (`facil`).
        let mut promised = None;
        // Where it does so with the line of the value read ("¡Jugar! Para eso
        // están las vacaciones."): one word of all a story tells.
        let mut echoed = None;
        let said = branch.and_then(|b| b.decir.as_ref());
        let own = said.or(echo).filter(|_| !cheerless);
        if let Some(lines) = own {
            let ack = self.line(lines);
            acknowledged = Some(out.lines.len());
            if said.is_none() {
                echoed = acknowledged;
            }
            self.acknowledge(out, ack, raw);
        } else if self.dialogue.signal("inquieto") && matches!(key.as_str(), "otro" | "no_claro") {
            out.lines.push(self.line(&common.situaciones["broma"]));
        } else if eases || cheerless || node.acuse.as_deref() != Some("ninguno") {
            let lines = match key.as_str() {
                "otro" => common.acuses.get("otro").unwrap_or(&common.acuses["no_importa"]),
                "paso" | "no_sabe" if eases => {
                    common.acuses.get("facil").unwrap_or(&common.acuses["no_importa"])
                }
                "paso" | "no_sabe" | "no_claro" => &common.acuses["no_importa"],
                _ => &common.acuses["neutro"],
            };
            let ack = self.line(thanks.filter(|_| !skipped).unwrap_or(lines));
            let said = out.lines.len();
            if eases && skipped {
                promised = Some(said);
            }
            self.acknowledge(out, ack, raw);
            // After the answer to what the student asked, a stock "thanks
            // for telling me" adds nothing: there only the model's sentence
            // about what they told is said, when it may say one.
            if answered && !skipped && out.converse.is_none() {
                out.lines.truncate(said);
            }
            if !skipped && out.converse.is_none() && out.lines.len() > said {
                stock = Some(said);
                acknowledged = stock;
            }
        }
        // Of the values an answer names, one is said back. Where the one
        // asked for has a line (`own`), that is the one, as it is when a
        // sentence of the model's is granted and comes late. What was told in
        // passing is kept all the same: its line after the other would be two
        // of the program's in a row, and two of a kind where the tutor says
        // both values the same way. After a line that names nothing of the
        // answer (a stock one, or the branch of an answer that names no
        // value), what was told in passing is still said back.
        if out.converse.is_none()
            && (!names || own.is_none())
            && let Some(lines) = passing
        {
            out.lines.push(self.line(lines));
        }
        let pet_told = self.dialogue.pet_told;
        let follows = branch
            .and_then(|b| b.sigue.as_deref())
            .or_else(|| self.dialogue.follows(tree, &known, &node.llena));
        let phase = self.progress.phase;
        self.next(out, follows);
        // "Va una más fácil" is said where one of the easy questions of this
        // conversation follows (`Node::facil`): where it is over, or the next
        // is as open as the one skipped, the line would promise what does
        // not come.
        if let Some(at) = promised.filter(|&at| at < out.lines.len())
            && (self.progress.phase != phase || !self.node().is_some_and(|next| next.facil))
        {
            out.lines[at] = self.line(&common.acuses["no_importa"]);
        }
        // A question of the program's about what the answer just told is its
        // follow-up: the model's would ask the same ("¿qué te gusta
        // dibujar?", twice), and is kept for a story the program asks no more about.
        let scripted = story
            && self.node().is_some_and(|next| {
                self.dialogue.slots.get(&slot.id).is_some_and(|told| next.cuando.rests_on(&slot.id, told))
            });
        if scripted {
            tracing::info!(reason = "scripted", question = %node.id, "rapport follow-up not granted");
        }
        let story = story && !scripted;
        if story && self.progress.phase == Phase::Rapport && self.node().is_some() && !self.dialogue.closed {
            // The next question waits for the model's one about the story,
            // and so does the pet's name said back before it.
            out.lines.pop();
            if pet_told && !self.dialogue.pet_told {
                out.lines.pop();
                self.dialogue.pet_told = true;
            }
            // The model's question about the story shows it was heard: a
            // stock "thanks for telling me" before it only sounds scripted,
            // and the line of one value says back one word of the story.
            // Of an answer that is the value alone, its line is what was
            // heard: it stays, said as written.
            let named = dialogue::brief(raw);
            if let Some(line) = echoed.filter(|_| named).and_then(|at| out.lines.get_mut(at)) {
                line.reword = false;
            } else if let Some(at) = stock.or(echoed).filter(|&at| at < out.lines.len()) {
                out.lines.remove(at);
            }
            self.follow_up(out, named, node.cuentame.as_ref());
            return;
        }
        if story {
            tracing::info!(reason = "rapport_over", question = %node.id, "rapport follow-up not granted");
        }
        // The model asked nothing about the story, the program's own
        // question did: its sentence may word the acknowledgement, as after
        // any other answer with details.
        if deferred
            && out.converse.is_none()
            && let Some(at) = acknowledged.filter(|&at| at < out.lines.len())
            && self.bridges(raw)
        {
            out.lines[at].reword = true;
            out.converse = Some("rapport_bridge".into());
        }
    }

    fn test_answer(&mut self, out: &mut Turn, raw: &str, intent: Option<&str>) {
        let Some(item) = self.item() else {
            self.next(out, None);
            return;
        };
        let test = &self.program.test;
        let common = &self.program.common;
        // An answer said in a question's tone ("son 12 más 5... ¿es 17?") is
        // the student's answer, when it reads as one and asks nothing about
        // the words of the challenge.
        let marked = raw.contains(['?', '¿']);
        // More words ask about a challenge than about the interviews
        // (`duda_reto`): "¿cuánto era?", "qué hay que hacer".
        let text = normalizar(raw);
        let inquires = common.inquires(&text) || common.recognizes(&text, "duda_reto");
        let tentative = (intent.is_none() && marked && !item.chooses() && !inquires)
            .then(|| item.grade(&raw.replace(['?', '¿'], " "), common))
            .flatten()
            .or_else(|| {
                // The answer among other words ("tiene 14 años... creo que es
                // 32"), or beside a check ("moda, ¿está bien?").
                let told = dialogue::statement(raw);
                let checks =
                    dialogue::asked(raw).iter().all(|q| common.recognizes(&normalizar(q), "comprueba"));
                (intent.is_none() && checks)
                    .then(|| {
                        let given = common.given(&told).and_then(|given| item.grade(&given, common));
                        given.or_else(|| marked.then(|| item.grade(&told, common)).flatten())
                    })
                    .flatten()
            });
        // A question about a challenge is heard, and not answered: nothing is
        // explained during the challenges, and "no sé" or "paso" are answers.
        let asks =
            tentative.is_none() && (intent == Some("aclarar") || (intent.is_none() && (marked || inquires)));
        if asks
            && self.dialogue.repeats < 2
            && let Some(lines) = test.lineas.get("pregunta")
        {
            // A second question about the same challenge has its own words,
            // when the program has them: the first is read again, the second
            // is told why nothing is explained.
            let again = test.lineas.get("pregunta_otra").filter(|_| self.dialogue.repeats > 0);
            let lines = again.unwrap_or(lines);
            self.dialogue.repeats += 1;
            out.lines.push(self.line(lines));
            out.lines.extend(self.question());
            return;
        }
        let answer = match intent {
            Some("paso" | "no_sabe") => None,
            _ if tentative.is_some() => tentative,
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
        self.dialogue.repeats = 0;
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
        // While the model asks about a story, the question that waits is
        // not on the screen yet, and neither are its answers to tap.
        if started
            && self.dialogue.silences == 0
            && !self.dialogue.following_up
            && let Some(offered) = self.question().and_then(|q| q.choices)
        {
            step["choices"] = json!(offered);
        }
        step
    }
}
