//! A short, optional teaching sequence on the mathematics protocol. The
//! platform chooses and grades authored work. The ordinary tutor takes the
//! room back on a refusal, a change of subject or the end of the sequence.

mod bank;
mod board;
mod check;
mod store;
#[cfg(test)]
mod tests;

pub use bank::{Bank, Manifest};
pub(crate) use store::{open, pick, said, step};

use aule_core::texto::normalizar;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeSet;

use super::{Line, Turn, choices};
use crate::learning::NewAttempt;
use bank::{Program, Route, Task};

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
}

impl Reply {
    fn empty() -> Self {
        Self {
            turn: Turn {
                lines: vec![],
                converse: None,
                board_help: None,
                closed: false,
                awaits: None,
                right: false,
            },
            evidence: None,
        }
    }

    fn say(&mut self, s: &str) {
        self.turn.lines.push(Line::fixed(s, None));
    }

    fn wire(&self, p: &Progress) -> Value {
        let mut value = self.turn.reply();
        value["revision"] = json!(p.revision);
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
        // A literal answer takes priority over an instruction. For instance,
        // "no" can be a legitimate alternative on a question.
        let literal =
            self.progress.phase == Phase::Question && self.task().opciones.iter().any(|o| o == raw.trim());
        if !literal && heard("change") {
            self.release(&mut out, false);
            return out;
        }
        if !literal && heard("repeat") {
            return self.opening();
        }
        match self.progress.phase {
            Phase::Offer | Phase::Example => {
                if heard("no") || heard("skip") {
                    self.release(&mut out, true);
                } else if heard("yes") || heard("next") || heard("help") {
                    self.progress.phase = if self.progress.phase == Phase::Offer || heard("help") {
                        Phase::Example
                    } else {
                        Phase::Question
                    };
                    self.prompt(&mut out);
                } else {
                    // The child brought their own subject. Let the tutor
                    // answer that very turn, with no scripted preamble.
                    self.release(&mut out, false);
                }
            }
            Phase::Question => {
                let task = self.task();
                let result = task.grade(raw, self.program);
                let help = !literal && heard("help");
                let skip = !literal && heard("skip");
                if skip {
                    out.say(&lines["skip"]);
                    self.advance(&mut out, false);
                } else if !help && result.is_none() {
                    self.progress.unknown += 1;
                    if self.progress.unknown >= 2 || cleaned.split_whitespace().count() >= 5 {
                        self.release(&mut out, false);
                    } else {
                        out.say(&lines["unsure"]);
                        self.prompt(&mut out);
                    }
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
                            out.say(&lines[if help { "help" } else { "retry" }]);
                            if self.progress.hints == 1 {
                                out.say(&self.route.mistake)
                            }
                            let mut hint = task.question();
                            hint.say = task.pistas[usize::from(self.progress.hints)].clone();
                            self.progress.hints += 1;
                            out.turn.lines.push(hint);
                        }
                    }
                }
            }
            _ => unreachable!(),
        }
        out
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
        self.progress.tried = false;
        self.progress.unknown = 0;
        if self.task().reto {
            out.say(&self.program.lineas["check"])
        }
        self.prompt(out);
    }
}
