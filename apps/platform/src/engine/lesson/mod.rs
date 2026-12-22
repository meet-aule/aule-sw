//! A short, optional teaching sequence on the mathematics protocol. The
//! platform chooses and grades authored work. The ordinary tutor takes the
//! room back on a refusal, a change of subject or the end of the sequence.

mod bank;
mod board;
mod check;
mod store;
#[cfg(test)]
mod tests;
mod understand;

pub use bank::{Bank, Manifest};
pub(crate) use store::{open, pick, said, step};

use aule_core::texto::normalizar;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeSet;

use super::{Line, Turn, choices};
use crate::learning::NewAttempt;
use bank::{Program, Route, Task};
use understand::Want;

const QUESTIONS: usize = 3;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Offer,
    Example,
    Question,
    Released,
    Stopped,
}

/// No speech, transcripts, expected answers, family data or generated text.
#[derive(Deserialize, Serialize)]
struct Progress {
    skill: String,
    revision: u64,
    order: [String; QUESTIONS],
    phase: Phase,
    index: usize,
    hints: u8,
    tried: bool,
    quiet: u8,
    #[serde(default)]
    thinking: bool,
    #[serde(default)]
    after_clue: bool,
    unknown: u8,
    declined: bool,
}

impl Progress {
    fn new(skill: &str, route: &Route, latest: &[String]) -> Self {
        // Most recent first. Prefer unseen tasks, then least recently used.
        let mut tasks: Vec<_> = route.tasks.iter().collect();
        tasks.sort_by_key(|t| {
            std::cmp::Reverse(latest.iter().position(|old| *old == t.key()).unwrap_or(usize::MAX))
        });
        let mut practice = tasks.iter().filter(|t| !t.reto);
        let first = practice.next().expect("validated practice pair");
        let second = practice.next().expect("validated practice pair");
        let exit = tasks.iter().find(|t| t.reto).expect("validated exit");
        Self {
            skill: skill.into(),
            revision: 0,
            order: [first.id.clone(), second.id.clone(), exit.id.clone()],
            phase: Phase::Offer,
            index: 0,
            hints: 0,
            tried: false,
            quiet: 0,
            thinking: false,
            after_clue: false,
            unknown: 0,
            declined: false,
        }
    }

    fn valid(&self, route: &Route) -> bool {
        self.index < QUESTIONS
            && self.hints <= 2
            && self.order.iter().collect::<BTreeSet<_>>().len() == QUESTIONS
            && self
                .order
                .iter()
                .enumerate()
                .all(|(i, id)| route.tasks.iter().any(|t| t.id == *id && t.reto == (i == QUESTIONS - 1)))
    }

    fn active(&self) -> bool {
        !matches!(self.phase, Phase::Released | Phase::Stopped)
    }
}

struct Runner<'a> {
    program: &'a Program,
    route: &'a Route,
    progress: Progress,
}

struct Reply {
    turn: Turn,
    evidence: Option<NewAttempt>,
    // Only already-visible content and, when due, the current teaching clue.
    focus: Option<String>,
}

impl Reply {
    fn empty() -> Self {
        Self {
            turn: Turn {
                lines: vec![],
                converse: None,
                board_help: None,
                again: false,
                closed: false,
                awaits: None,
                right: false,
            },
            evidence: None,
            focus: None,
        }
    }

    fn say(&mut self, s: &str) {
        self.turn.lines.push(Line::fixed(s, None));
    }

    fn aside(kind: &str, focus: Option<String>) -> Self {
        let mut out = Self::empty();
        out.turn.converse = Some(kind.to_owned());
        out.focus = focus;
        out
    }

    fn wire(&self, p: &Progress) -> Value {
        let mut value = self.turn.reply();
        value["revision"] = json!(p.revision);
        // A pause in an exercise may invite help. Never prompt over thinking time or a test.
        if p.phase == Phase::Question
            && p.index < QUESTIONS - 1
            && p.hints < 2
            && !p.thinking
            && self.turn.converse.is_none()
            && !self.turn.lines.is_empty()
        {
            value["check_in"] = json!(true);
        }
        if let Some(focus) = &self.focus {
            value["practice_focus"] = json!(focus);
        }
        if p.phase == Phase::Released {
            value["resume"] = json!(true)
        }
        value
    }
}

impl<'a> Runner<'a> {
    fn task(&self) -> &'a Task {
        let key = &self.progress.order[self.progress.index];
        self.route.tasks.iter().find(|t| &t.id == key).expect("validated progress")
    }

    fn prompt(&self, out: &mut Reply) {
        let lines = &self.program.lineas;
        let buttons = |keys: [&str; 2]| choices(&keys.map(|k| self.program.lectores[k][0].clone()));
        let line = match self.progress.phase {
            Phase::Offer => {
                let mut line = Line::fixed(&lines["offer"].replace("{skill}", &self.route.name), None);
                line.choices = buttons(["yes", "no"]);
                line
            }
            Phase::Example => {
                out.turn.lines.push(Line::fixed(&self.route.example, Some(self.route.board.clone())));
                let mut line = Line::fixed(&lines["ready"], None);
                line.choices = buttons(["next", "repeat"]);
                line
            }
            Phase::Question => self.task().question(),
            Phase::Released => return,
            Phase::Stopped => {
                out.turn.closed = true;
                return;
            }
        };
        out.turn.lines.push(line);
    }

    fn opening(&self) -> Reply {
        let mut out = Reply::empty();
        self.prompt(&mut out);
        out
    }

    fn release(&mut self, out: &mut Reply, declined: bool) {
        self.progress.phase = Phase::Released;
        self.progress.declined = declined;
        if declined {
            out.say(&self.program.lineas["decline"])
        }
    }

    fn answer(&mut self, raw: &str, care: bool) -> Reply {
        self.respond(raw, care, Want::Other)
    }

    fn respond(&mut self, raw: &str, care: bool, reading: Want) -> Reply {
        let mut out = Reply::empty();
        let lines = &self.program.lineas;
        let cleaned = normalizar(raw);
        let heard = |key: &str| self.program.matches(key, &cleaned);
        if !self.progress.active() {
            return self.opening();
        }
        self.progress.revision += 1;
        if care || heard("stop") {
            self.progress.phase = Phase::Stopped;
            if !care {
                out.say(&lines["stop"])
            }
            out.turn.closed = true;
            return out;
        }
        if raw.trim().is_empty() {
            self.progress.quiet = self.progress.quiet.saturating_add(1);
            if self.progress.quiet >= 2 {
                self.release(&mut out, true);
            } else {
                self.prompt(&mut out);
            }
            return out;
        }
        self.progress.quiet = 0;
        self.progress.thinking = false;
        // A literal answer takes priority over an instruction. For instance,
        // "no" can be a legitimate alternative on a question.
        let literal =
            self.progress.phase == Phase::Question && self.task().opciones.iter().any(|o| o == raw.trim());
        let result =
            (self.progress.phase == Phase::Question).then(|| self.task().grade(raw, self.program)).flatten();
        // The model never supplies a result, advances a question or ends a session.
        let want = if literal || result.is_some() { Want::Other } else { reading };
        if !literal && (heard("change") || want == Want::Leave) {
            self.release(&mut out, false);
            return out;
        }
        if !literal && (heard("repeat") || want == Want::Again) {
            return self.opening();
        }
        match want {
            Want::Clarify if self.progress.unknown == 0 && self.progress.index < QUESTIONS - 1 => {
                self.progress.unknown = 1;
                return Reply::aside("practice_choose", None);
            }
            Want::Wait => {
                self.progress.thinking = true;
                return Reply::aside("practice_wait", None);
            }
            Want::Ask => return Reply::aside("practice_ask", None),
            Want::Listen if self.progress.phase != Phase::Offer => {
                return if self.progress.phase == Phase::Question && self.task().reto {
                    Reply::aside("practice_wait", None)
                } else {
                    Reply::aside("practice_listen", None)
                };
            }
            _ => {}
        }
        match self.progress.phase {
            Phase::Offer | Phase::Example => {
                if heard("no") || heard("skip") {
                    self.release(&mut out, true);
                } else if self.progress.phase == Phase::Example && (heard("help") || want == Want::Help) {
                    self.progress.unknown += 1;
                    match self.progress.unknown {
                        1 => return Reply::aside("practice_example", Some(self.route.example.clone())),
                        2 => return Reply::aside("practice_locate", None),
                        _ => self.release(&mut out, false),
                    }
                } else if heard("yes") || heard("next") || heard("help") || want == Want::Ready {
                    self.progress.unknown = 0;
                    self.progress.phase =
                        if self.progress.phase == Phase::Offer { Phase::Example } else { Phase::Question };
                    self.prompt(&mut out);
                } else {
                    self.clarify(&mut out);
                }
            }
            Phase::Question => {
                let task = self.task();
                let help = !literal && (heard("help") || want == Want::Help);
                let skip = !literal && heard("skip");
                if skip {
                    out.say(&lines["skip"]);
                    self.advance(&mut out, false);
                } else if help && (task.reto || self.progress.hints == 2) {
                    // Stop measuring. Let the tutor work through the obstacle
                    // with them instead of reading the answer or moving on.
                    self.release(&mut out, false);
                } else if !help && result == Some(false) && self.progress.after_clue {
                    // They may be answering the small step in the clue. Return
                    // to the original question once, without marking it wrong.
                    self.progress.after_clue = false;
                    self.prompt(&mut out);
                } else if !help && result.is_none() {
                    self.clarify(&mut out);
                } else {
                    self.progress.unknown = 0;
                    if !help && result == Some(true) {
                        let independent = self.progress.hints == 0 && !self.progress.tried;
                        out.evidence = Some(self.attempt(true));
                        out.turn.right = true;
                        out.say(&lines[if independent { "right" } else { "assisted" }]);
                        self.advance(&mut out, independent);
                    } else {
                        if !help {
                            self.progress.tried = true
                        }
                        // An exit check measures the first response only.
                        // Teaching resumes after it, never during the check.
                        if task.reto || self.progress.hints == 2 {
                            if self.progress.tried {
                                out.evidence = Some(self.attempt(false))
                            }
                            if let Some(solution) = &task.solucion {
                                out.say(solution)
                            }
                            self.advance(&mut out, false);
                        } else {
                            let index = usize::from(self.progress.hints);
                            self.progress.hints += 1;
                            self.progress.after_clue = true;
                            if want == Want::Help || (help && index == 1) {
                                return Reply::aside(
                                    "practice_clue",
                                    Some(format!("{}\n{}", task.enunciado, task.pistas[index])),
                                );
                            }
                            out.say(&lines[if help { "help" } else { "retry" }]);
                            if index == 1 {
                                out.say(&self.route.mistake)
                            }
                            let mut hint = task.question();
                            hint.say = task.pistas[index].clone();
                            out.turn.lines.push(hint);
                        }
                    }
                }
            }
            _ => unreachable!(),
        }
        out
    }

    fn clarify(&mut self, out: &mut Reply) {
        self.progress.unknown += 1;
        if self.progress.unknown >= 2 {
            self.release(out, false);
        } else {
            out.say(&self.program.lineas["unsure"]);
        }
    }

    fn attempt(&self, solved: bool) -> NewAttempt {
        let task = self.task();
        let independent = solved && self.progress.hints == 0 && !self.progress.tried;
        NewAttempt {
            skill_id: self.progress.skill.clone(),
            question_id: Some(task.key()),
            correct: independent,
            credit: Some(if independent {
                1.0
            } else if solved {
                crate::practice::ASSISTED_CREDIT
            } else {
                0.0
            }),
            choice: !task.opciones.is_empty(),
            at: None,
            checked_item: Some(task.checked(self.progress.hints)),
            session_exercise_id: None,
        }
    }

    fn advance(&mut self, out: &mut Reply, independent: bool) {
        if self.task().reto {
            out.say(&self.program.lineas[if independent { "finish" } else { "revisit" }]);
            self.release(out, false);
            return;
        }
        self.progress.index += 1;
        self.progress.hints = 0;
        self.progress.after_clue = false;
        self.progress.tried = false;
        self.progress.unknown = 0;
        if self.task().reto {
            out.say(&self.program.lineas["check"])
        }
        self.prompt(out);
    }
}
