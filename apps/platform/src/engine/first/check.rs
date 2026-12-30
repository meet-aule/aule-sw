//! Exercise the installed program through the session runner, offline.
//! No learner records, language model, provider credentials or answer text
//! in the check's output.

use std::collections::BTreeSet;

use super::content::Kind;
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
                            family_care: None,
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
        // A room that takes up an unfinished meeting opens in the phase where
        // the last one stopped, with the program's lines for it.
        if let Some(grade) = self.test.tabla_por_grado.keys().next() {
            for age in [7, 10, 15] {
                for (phase, name) in [(Phase::Rapport, "rapport"), (Phase::T1, "t1"), (Phase::Ready, "ready")]
                {
                    let mut progress = Progress::new(self, grade, Some(age), 401, Form::A);
                    progress.phase = phase;
                    progress.resumed = Some(phase);
                    let mut runner = Runner {
                        program: self,
                        progress,
                        dialogue: Dialogue::default(),
                        name: "",
                        family_care: None,
                        now: crate::when::now(),
                        elapsed: 0,
                    };
                    check_reply(&runner.opening())
                        .map_err(|why| format!("age {age} resumed in {name}: {why}"))?;
                }
            }
        }
        // With the exam on the screen the meeting asks no challenge.
        if self.has_exam()
            && let Some(grade) = self.test.tabla_por_grado.keys().next()
        {
            for age in [7, 10, 15] {
                for profile in [Profile::Quiet, Profile::Curious, Profile::Restless] {
                    let progress =
                        Progress { exam: true, ..Progress::new(self, grade, Some(age), 401, Form::A) };
                    let mut runner = Runner {
                        program: self,
                        progress,
                        dialogue: Dialogue::default(),
                        name: "",
                        family_care: None,
                        now: crate::when::now(),
                        elapsed: 0,
                    };
                    runner.exercise(profile).map_err(|why| format!("age {age} beside the exam: {why}"))?;
                    count += 1;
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
                // How the challenges felt, asked before the goodbye.
                Phase::Finished if self.dialogue.parting => match profile {
                    Profile::Quiet => readers["no_sabe"][0].as_str(),
                    Profile::Curious => {
                        let offered = self.program.common.cierre.as_ref().and_then(|c| c.opciones.first());
                        offered.map_or("", String::as_str)
                    }
                    Profile::Restless => "zzz zzz zzz",
                },
                Phase::Finished => {
                    let asked = if self.progress.exam { 0..=0 } else { 12..=16 };
                    if !self.dialogue.closed || !asked.contains(&seen.len()) {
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
                                check_reply(&self.answer(&readers["por_que"][0], None, false, false, false))?;
                            }
                            asked_why = true;
                        }
                        let node = self.node().ok_or("no open question")?;
                        if self.program.slot(&node.llena).is_some_and(|s| s.tipo == Kind::Nombre) {
                            "Galleta"
                        } else {
                            super::content::for_age(&node.opciones, &self.progress.band)
                                .and_then(|buttons| buttons.first())
                                .map_or(&readers["paso"][0], |b| &b.texto)
                        }
                    }
                    Profile::Restless => "zzz zzz zzz",
                },
                Phase::Declined => return Err("unexpected end of interview"),
            };
            let reply = self.answer(answer, None, false, false, false);
            check_reply(&reply)?;
            if self.progress.exam && self.node().is_some_and(|node| node.retos) {
                return Err("a question about challenges in a meeting without them");
            }
            // The readers of names are not asked offline: the curious student's
            // pet is taken as read fine, so its name goes through every line.
            if matches!(profile, Profile::Curious)
                && self.dialogue.pet_name.is_some()
                && self.dialogue.name_checked.is_none()
            {
                self.dialogue.name_checked = Some("fine".into());
            }
        }
        Err("first session did not finish")
    }
}
