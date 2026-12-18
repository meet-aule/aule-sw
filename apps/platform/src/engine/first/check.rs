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
                        now: crate::when::now(),
                        elapsed: 0,
                    };
                    check_reply(&runner.opening())
                        .map_err(|why| format!("age {age} resumed in {name}: {why}"))?;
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
                                check_reply(&self.answer(&readers["por_que"][0], None, false, false))?;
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
            let reply = self.answer(answer, None, false, false);
            check_reply(&reply)?;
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

#[cfg(test)]
mod rapport_trials {
    use super::*;
    use serde_json::Value;
    use std::collections::HashSet;
    use std::path::Path;

    #[test]
    #[ignore = "requires the real content package path in AULE_RAPPORT_TEST_PACKAGE"]
    fn ten_thousand_rapport_sessions() {
        let directory = std::env::var("AULE_RAPPORT_TEST_PACKAGE").unwrap();
        let root = Path::new(&directory);
        let catalogs: Vec<Value> = std::fs::read_dir(root.join("catalogs"))
            .unwrap()
            .map(|entry| {
                let bytes = std::fs::read(entry.unwrap().path()).unwrap();
                serde_json::from_slice(&bytes).unwrap()
            })
            .collect();
        let skills: HashSet<&str> = catalogs
            .iter()
            .flat_map(|catalog| catalog["skills"].as_array().unwrap())
            .map(|skill| skill["id"].as_str().unwrap())
            .collect();
        let program = Program::load(root, "sesion-cero", &skills).unwrap();
        let now = crate::when::now();
        let grades: Vec<_> = program.test.tabla_por_grado.keys().collect();
        let stories = [
            ("perrita", "perrita", "esconde sus juguetes debajo del sillón"),
            ("gato", "gato", "se duerme encima de sus cajas"),
            ("conejo", "conejo", "salta lejos cuando la pelota rueda"),
            ("tortuga", "tortuga", "pasa mucho tiempo cerca de la piedra"),
            ("perro", "perro", "corre detrás de sus juguetes favoritos"),
        ];
        let mut counts = [0; 8];

        for seed in 0..10_000 {
            let mut runner = Runner {
                program: &program,
                progress: Progress::new(
                    &program,
                    grades[(seed / 8) % grades.len()],
                    Some([7, 10, 15][(seed / 11) % 3]),
                    401,
                    Form::A,
                ),
                dialogue: Dialogue::default(),
                name: "",
                now,
                elapsed: (seed % 25) as u32,
            };
            check_reply(&runner.opening()).unwrap();
            runner.dialogue.revision = 1;
            let profile = seed % counts.len();
            counts[profile] += 1;
            if profile >= 4 {
                let words = ["", "paso", "Me gustan los animales", "Quiero terminar"][profile - 4];
                let reply = runner.answer(words, None, false, true);
                assert!(reply.converse.is_none(), "unexpected detour for {words}");
                assert!(!reply.lines.is_empty());
                assert_eq!(reply.closed, profile == 7);
                continue;
            }

            let (animal, species, detail) = stories[(seed / 5) % stories.len()];
            let words = format!("Me gustan los animales. Mi {animal} {detail}.");
            let first = runner.answer(&words, None, false, true);
            assert_eq!(first.converse.as_deref(), Some("rapport_followup"), "seed {seed}");
            assert!(first.lines.is_empty());
            assert_eq!(runner.dialogue.value("mascota_tiene"), Some("si"));
            assert_eq!(runner.dialogue.value("mascota_especie"), Some(species));
            let pending = runner.dialogue.active.clone();
            let before = runner.dialogue.slots.clone();

            match profile {
                0 => {
                    let further =
                        runner.answer("Ayer encontró otro juguete junto a la caja", None, false, true);
                    assert_eq!(further.converse.as_deref(), Some("rapport_followup"));
                    assert_eq!(runner.dialogue.active, pending);
                    assert_eq!(runner.dialogue.slots, before);
                    let back = runner.answer("La caja se mueve cuando busca el juguete", None, false, true);
                    check_reply(&back).unwrap();
                }
                1 => check_reply(&runner.answer("paso", None, false, true)).unwrap(),
                2 => check_reply(&runner.opening()).unwrap(),
                3 => {
                    let stop = runner.answer("Quiero terminar", None, false, true);
                    assert!(stop.closed && stop.converse.is_none());
                    continue;
                }
                _ => unreachable!(),
            }
            assert!(!runner.dialogue.following_up);
            assert_eq!(runner.dialogue.active, pending);
            assert_eq!(runner.dialogue.slots, before);
        }
        assert_eq!(counts, [1250; 8]);
        eprintln!("10,000 rapport sessions passed across 8 profiles: {counts:?}");
    }
}
