//! Simulate with the very same runner and answer reader as a session, without
//! a database or network. Errors identify the item, never its answer.

use super::{Bank, Phase, Progress, Runner};

impl Bank {
    pub fn check_routes(&self) -> Result<usize, String> {
        let Some(program) = self.program.as_ref() else { return Ok(0) };
        let say = |key: &str| program.lectores[key][0].as_str();
        let mut count = 0;
        for (id, route) in &self.routes {
            let mut latest = vec![];
            let rounds = route
                .tasks
                .iter()
                .filter(|t| t.reto)
                .count()
                .max(route.tasks.iter().filter(|t| !t.reto).count().div_ceil(2));
            for round in 0..rounds {
                for assisted in [false, true] {
                    let error = || format!("invalid practice flow {id} round {round}, assisted {assisted}");
                    let mut runner = Runner { program, route, progress: Progress::new(id, route, &latest) };
                    if runner.opening().turn.lines.is_empty()
                        || runner
                            .answer(say("yes"), false)
                            .turn
                            .lines
                            .first()
                            .and_then(|l| l.show.as_ref())
                            .is_none()
                        || runner.answer(say("next"), false).turn.lines.is_empty()
                        || runner.progress.phase != Phase::Question
                    {
                        return Err(error());
                    }
                    for _ in 0..super::QUESTIONS {
                        let task = runner.task();
                        for option in &task.opciones {
                            if task.grade(option, program) != Some(*option == task.respuesta) {
                                return Err(format!("invalid option in {}", task.id));
                            }
                        }
                        if assisted && !task.reto {
                            for n in 1..=2 {
                                let hint = runner.answer(say("help"), false);
                                if hint.evidence.is_some()
                                    || runner.progress.hints != n
                                    || (n == 1 && hint.turn.lines.len() < 2)
                                    || (n == 2
                                        && (hint.turn.converse.as_deref() != Some("practice_clue")
                                            || !hint
                                                .focus
                                                .as_deref()
                                                .is_some_and(|f| f.ends_with(&task.pistas[1]))))
                                {
                                    return Err(error());
                                }
                            }
                        }
                        let reply = runner.answer(&task.respuesta, false);
                        let evidence = reply.evidence.ok_or_else(error)?;
                        evidence.validate()?;
                        if !reply.turn.right
                            || evidence.correct != (!assisted || task.reto)
                            || evidence.question_id.as_deref() != Some(&task.key())
                            || reply.turn.lines.is_empty()
                        {
                            return Err(error());
                        }
                        if assisted {
                            latest.insert(0, task.key())
                        }
                    }
                    if runner.progress.phase != Phase::Released {
                        return Err(error());
                    }
                    count += 1;
                }
            }
            if !route.tasks.iter().all(|task| latest.contains(&task.key())) {
                return Err(format!("unreachable practice in {id}"));
            }
            let make = || Runner { program, route, progress: Progress::new(id, route, &[]) };
            for input in [say("no"), "", say("stop")] {
                let mut runner = make();
                let first = runner.answer(input, false);
                let last = runner.answer("", false);
                if first.evidence.is_some() || last.evidence.is_some() || runner.progress.active() {
                    return Err(format!("cannot leave practice {id}"));
                }
                count += 1;
            }
        }
        Ok(count)
    }
}
