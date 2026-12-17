//! Exercise the installed program through the session runner, offline.
//! No learner records, language model, provider credentials or answer text
//! in the check's output.

use std::collections::BTreeSet;

use super::{Dialogue, Form, Phase, Program, Progress, Runner, Turn};

#[derive(Clone, Copy)]
enum Profile {
    Quiet,
    Curious,
    Restless,
}

impl Program {
    pub fn check_routes(&self) -> Result<usize, String> {
        self.bank.check_readings(&self.common)?;
        let mut count = 0;
        for grade in self.test.tabla_por_grado.keys() {
            for age in [7, 10, 15] {
                for form in [Form::A, Form::B] {
                    for profile in [Profile::Quiet, Profile::Curious, Profile::Restless] {
                        let mut runner = Runner {
                            program: self,
                            progress: Progress::new(self, grade, Some(age), 401, form),
                            dialogue: Dialogue::default(),
                            name: "",
                            now: crate::when::now(),
                            elapsed: 0,
                        };
                        runner
                            .exercise(profile)
                            .map_err(|why| format!("{grade} age {age} form {form:?}: {why}"))?;
                        count += 1;
                    }
                }
            }
        }
        Ok(count)
    }
}

fn check_reply(reply: &Turn) -> Result<(), &'static str> {
    if reply.right
        || reply.awaits.is_some()
        || reply.converse.is_some()
        || reply.lines.is_empty()
        || reply.lines.len() > 24
        || reply
            .lines
            .iter()
            .any(|line| line.say.contains(['{', '}']) || line.reword || line.say.trim().is_empty())
    {
        return Err("invalid scripted response");
    }
    Ok(())
}

impl Runner<'_> {
    fn exercise(&mut self, profile: Profile) -> Result<(), &'static str> {
        check_reply(&self.opening())?;
        let readers = &self.program.common.lectores;
        let mut seen = BTreeSet::new();
        let mut asked_why = false;
        for _ in 0..128 {
            self.dialogue.revision += 1;
            let answer = match self.progress.phase {
                Phase::Finished => {
                    if !self.dialogue.closed || seen.len() < 12 || seen.len() > 16 {
                        return Err("wrong number of items or no goodbye");
                    }
                    if !matches!(profile, Profile::Curious)
                        && (!self.progress.assessment.levels.is_empty()
                            || !self.progress.assessment.evidence.is_empty())
                    {
                        return Err("evidence from skipped or unknown answers");
                    }
                    if matches!(profile, Profile::Curious)
                        && self.progress.assessment.evidence.len() != seen.len()
                    {
                        return Err("a correct answer was not graded");
                    }
                    return Ok(());
                }
                Phase::Ready => readers["si"][0].as_str(),
                Phase::T2 => {
                    let item = self.item().ok_or("missing item")?;
                    if !seen.insert(item.id.clone()) {
                        return Err("repeated item");
                    }
                    match profile {
                        Profile::Quiet => &readers["no_sabe"][0],
                        Profile::Curious => &item.respuesta,
                        Profile::Restless => &readers["paso"][0],
                    }
                }
                Phase::Rapport | Phase::T1 => match profile {
                    Profile::Quiet => &readers["paso"][0],
                    Profile::Curious => {
                        if !asked_why {
                            for _ in 0..3 {
                                check_reply(&self.answer(&readers["por_que"][0], None, false))?;
                            }
                            asked_why = true;
                        }
                        let node = self.node().ok_or("no open question")?;
                        super::content::for_age(&node.opciones, &self.progress.band)
                            .and_then(|buttons| buttons.first())
                            .map_or(&readers["paso"][0], |b| &b.texto)
                    }
                    Profile::Restless => "zzz zzz zzz",
                },
                Phase::Declined => return Err("unexpected end of interview"),
            };
            let reply = self.answer(answer, None, false);
            check_reply(&reply)?;
        }
        Err("first session did not finish")
    }
}
