//! A skill's first questions to find the level, asked again in a later
//! session, so that the family reads the same questions answered before and
//! after practice. A score on other questions would mix what was learned with
//! how hard the new questions were; Duolingo measures learning inside its
//! course the same way, with the items of one quiz asked again in the next
//! (Portnoff et al., EDM 2021).
//!
//! A skill's diagnosis is the questions to find the level of the first session
//! that asked them, as far as they were answered. When one of them went wrong,
//! the next session whose plan works on the skill starts with those same
//! questions, and they count as its own questions to find the level. That
//! session's summary email tells both scores.

use std::collections::{BTreeMap, BTreeSet};

use sea_orm::{ConnectionTrait, DbBackend, DbErr, Statement};
use uuid::Uuid;

use super::policy::{PROBES, Posed};
use crate::exercise::notation;
use crate::supervisor::Brief;

/// A question to find the level that the student answered.
#[derive(Clone, Debug)]
pub struct Probe {
    pub session_id: Uuid,
    pub skill_id: String,
    pub expression: String,
    pub correct: bool,
    /// The language of its session: how its numbers are written.
    pub language: String,
}

impl Probe {
    /// The same question, however the tutor spaced or wrote it.
    fn same_question(&self, other: &Probe) -> bool {
        let read = |probe: &Probe| Posed::parse(&probe.expression, notation(&probe.language));
        matches!((read(self), read(other)), (Some(one), Some(another)) if one == another)
    }
}

/// A diagnosis asked again: of `asked` questions, how many went right in the
/// diagnosis (`before`) and how many in the session that asked them again (`after`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Measured {
    pub skill_id: String,
    pub asked: usize,
    pub before: usize,
    pub after: usize,
}

/// The child's answered questions to find the level, in their own sessions,
/// oldest first.
pub async fn probes(db: &impl ConnectionTrait, child_id: Uuid) -> Result<Vec<Probe>, DbErr> {
    let rows = db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select exercises.session_id, exercises.skill_id, exercises.expression,
                    exercises.status = 'correct' as correct, sessions.language
             from session_exercises exercises join sessions on sessions.id = exercises.session_id
             where sessions.child_id = $1 and sessions.audience = 'child'
               and exercises.probe and not exercises.brought and exercises.skill_id is not null
               and exercises.status in ('correct', 'failed')
             order by exercises.id",
            [child_id.into()],
        ))
        .await?;
    rows.iter()
        .map(|row| {
            Ok(Probe {
                session_id: row.try_get("", "session_id")?,
                skill_id: row.try_get("", "skill_id")?,
                expression: row.try_get("", "expression")?,
                correct: row.try_get("", "correct")?,
                language: row.try_get("", "language")?,
            })
        })
        .collect()
}

/// Each skill's diagnosis: the answered questions to find the level of the
/// first session that asked them, at most `PROBES`, in the order asked.
fn diagnoses(probes: &[Probe]) -> BTreeMap<&str, Vec<&Probe>> {
    let mut first: BTreeMap<&str, Vec<&Probe>> = BTreeMap::new();
    for probe in probes {
        let diagnosis = first.entry(probe.skill_id.as_str()).or_default();
        if diagnosis.first().is_none_or(|head| head.session_id == probe.session_id)
            && diagnosis.len() < PROBES
        {
            diagnosis.push(probe);
        }
    }
    first
}

/// A diagnosis that showed something to work on, from a session other than `session_id`.
fn worth_asking_again<'a>(diagnosis: &[&'a Probe], session_id: Uuid) -> Option<&'a Probe> {
    let head = *diagnosis.first()?;
    (head.session_id != session_id && diagnosis.iter().any(|probe| !probe.correct)).then_some(head)
}

/// A session's own answered questions to find the level of a skill.
fn asked_in<'a>(probes: &'a [Probe], session_id: Uuid, skill_id: &str) -> Vec<&'a Probe> {
    probes
        .iter()
        .filter(|probe| probe.session_id == session_id && probe.skill_id == skill_id)
        .take(PROBES)
        .collect()
}

/// Whether `asked` are the diagnosis's questions, each once, in any order.
fn repeats(diagnosis: &[&Probe], asked: &[&Probe]) -> bool {
    let mut left: Vec<&Probe> = diagnosis.to_vec();
    asked.len() == diagnosis.len()
        && asked.iter().all(|question| match left.iter().position(|probe| probe.same_question(question)) {
            Some(index) => {
                left.remove(index);
                true
            }
            None => false,
        })
}

/// The questions `session_id` is to start each skill with: the diagnoses
/// that had a wrong answer and that no later session has asked again yet.
pub fn to_ask_again(probes: &[Probe], session_id: Uuid) -> BTreeMap<String, Vec<String>> {
    let mut again = BTreeMap::new();
    for (skill_id, diagnosis) in diagnoses(probes) {
        let Some(head) = worth_asking_again(&diagnosis, session_id) else { continue };
        let later: BTreeSet<Uuid> = probes
            .iter()
            .filter(|probe| probe.skill_id == skill_id && probe.session_id != head.session_id)
            .map(|probe| probe.session_id)
            .collect();
        if later.into_iter().any(|session| repeats(&diagnosis, &asked_in(probes, session, skill_id))) {
            continue;
        }
        again.insert(skill_id.to_string(), diagnosis.iter().map(|probe| probe.expression.clone()).collect());
    }
    again
}

/// The diagnoses `session_id` asked again, with both scores.
pub fn measured_in(probes: &[Probe], session_id: Uuid) -> Vec<Measured> {
    diagnoses(probes)
        .into_iter()
        .filter_map(|(skill_id, diagnosis)| {
            worth_asking_again(&diagnosis, session_id)?;
            let asked = asked_in(probes, session_id, skill_id);
            repeats(&diagnosis, &asked).then(|| Measured {
                skill_id: skill_id.to_string(),
                asked: asked.len(),
                before: diagnosis.iter().filter(|probe| probe.correct).count(),
                after: asked.iter().filter(|probe| probe.correct).count(),
            })
        })
        .collect()
}

/// The plan with each skill to ask again started with its diagnosis's
/// questions, in place of the first question the plan chose.
pub fn start_with_again(brief: &Brief, again: &BTreeMap<String, Vec<String>>) -> Brief {
    let mut brief = brief.clone();
    for skill in &mut brief.skills {
        if let Some(questions) = again.get(&skill.skill_id) {
            skill.start_with = format!(
                "exactly these questions to find their level, one at a time: {}",
                questions.join("; ")
            );
        }
    }
    brief
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::supervisor::BriefSkill;

    fn session(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    fn probe(session_n: u128, skill: &str, expression: &str, correct: bool) -> Probe {
        Probe {
            session_id: session(session_n),
            skill_id: skill.into(),
            expression: expression.into(),
            correct,
            language: "es".into(),
        }
    }

    #[test]
    fn a_diagnosis_with_a_wrong_answer_is_asked_again_in_the_next_session() {
        let probes =
            [probe(1, "fractions.add", "1/2 + 1/4", false), probe(1, "fractions.add", "3/4 - 1/2", true)];
        let again = to_ask_again(&probes, session(2));
        assert_eq!(again["fractions.add"], ["1/2 + 1/4", "3/4 - 1/2"]);
        // Never in the session that diagnosed it.
        assert!(to_ask_again(&probes, session(1)).is_empty());
    }

    #[test]
    fn a_diagnosis_all_right_has_nothing_to_measure() {
        let probes =
            [probe(1, "fractions.add", "1/2 + 1/4", true), probe(1, "fractions.add", "3/4 - 1/2", true)];
        assert!(to_ask_again(&probes, session(2)).is_empty());
        assert!(measured_in(&probes, session(2)).is_empty());
    }

    #[test]
    fn only_the_first_session_that_asked_is_the_diagnosis() {
        // A third question in the same session, and a later session's own, are no part of it.
        let probes = [
            probe(1, "fractions.add", "1/2 + 1/4", false),
            probe(1, "fractions.add", "3/4 - 1/2", false),
            probe(1, "fractions.add", "1/3 + 1/3", true),
            probe(2, "fractions.add", "2/5 + 1/5", true),
        ];
        assert_eq!(to_ask_again(&probes, session(3))["fractions.add"], ["1/2 + 1/4", "3/4 - 1/2"]);
    }

    #[test]
    fn the_same_questions_in_any_order_and_spacing_are_measured_once() {
        let probes = [
            probe(1, "fractions.add", "1/2 + 1/4", false),
            probe(1, "fractions.add", "3/4 - 1/2", true),
            probe(2, "fractions.add", "3/4-1/2", true),
            probe(2, "fractions.add", "1/2+1/4", true),
        ];
        assert_eq!(
            measured_in(&probes, session(2)),
            [Measured { skill_id: "fractions.add".into(), asked: 2, before: 1, after: 2 }]
        );
        // Asked again: no later session asks it a third time.
        assert!(to_ask_again(&probes, session(3)).is_empty());
    }

    #[test]
    fn other_questions_measure_nothing_and_leave_the_diagnosis_to_ask() {
        let probes = [
            probe(1, "fractions.add", "1/2 + 1/4", false),
            probe(1, "fractions.add", "3/4 - 1/2", true),
            probe(2, "fractions.add", "1/2 + 1/4", true),
            probe(2, "fractions.add", "2/5 + 1/5", true),
        ];
        assert!(measured_in(&probes, session(2)).is_empty());
        assert_eq!(to_ask_again(&probes, session(3))["fractions.add"], ["1/2 + 1/4", "3/4 - 1/2"]);
    }

    #[test]
    fn a_question_is_read_in_its_own_sessions_notation() {
        let mut later = probe(2, "decimals.add", "0.5 + 0.25", true);
        later.language = "en".into();
        let probes = [probe(1, "decimals.add", "0,5 + 0,25", false), later];
        assert_eq!(measured_in(&probes, session(2))[0].after, 1);
    }

    #[test]
    fn the_plan_starts_a_skill_to_ask_again_with_its_diagnosis() {
        let skill =
            |id: &str| BriefSkill { skill_id: id.into(), why: "Why.".into(), start_with: "Own.".into() };
        let brief = Brief { skills: vec![skill("fractions.add"), skill("decimals.add")], ..Brief::default() };
        let again =
            BTreeMap::from([("fractions.add".to_string(), vec!["1/2 + 1/4".into(), "3/4 - 1/2".into()])]);
        let planned = start_with_again(&brief, &again);
        assert_eq!(
            planned.skills[0].start_with,
            "exactly these questions to find their level, one at a time: 1/2 + 1/4; 3/4 - 1/2"
        );
        assert_eq!(planned.skills[1].start_with, "Own.");
    }
}
