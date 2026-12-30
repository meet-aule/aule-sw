//! Add the family's free sessions and what to reinforce to a student's early
//! summaries, and a diagnosis asked again to the summary of the session that
//! asked it; email a family once when its trial ends. While the team asks for
//! a card, the summary says instead what comes after the student's diagnosis.
//! No sales message is stored in the child's history.

use std::collections::BTreeSet;

use sea_orm::{ConnectionTrait, DbBackend, Statement};
use time::Duration;
use uuid::Uuid;

use super::{greeted, links, recipients};
use crate::entity::guardian;
use crate::error::ApiResult;
use crate::plans::{self, Plan};
use crate::practice::recheck;
use crate::signin::given_name;
use crate::state::AppState;
use crate::{billing, learning, when};

/// What a session's answers show to reinforce, when they show nothing.
const NOTHING_TO_REINFORCE: &str = "En los retos de hoy no encontramos temas por reforzar.";
/// What the first summary says while the student has answered nothing yet.
const TO_REINFORCE_LATER: &str =
    "Cuando resuelva retos con Aule, te enviaremos los temas que conviene reforzar.";

/// What a summary email says on what to reinforce. Spanish only: the
/// catalog's names are.
enum Reinforce {
    /// From the first summarised session with answers: empty when they show nothing.
    Topics(Vec<String>),
    /// With the first summary, while the student has answered nothing yet.
    Later,
}

/// What a summary email says of the student's diagnosis, while it is all the
/// family has free without a card (`Plan::Diagnosis`).
#[derive(Clone, Copy)]
enum Diagnosis {
    /// It finished in this session: the free days the family can start.
    Finished(i32),
    /// With the first summary, while it is still to be finished.
    Unfinished,
}

impl Diagnosis {
    fn line(self, language: &str) -> String {
        match (language, self) {
            ("en", Self::Finished(days)) => format!(
                "The diagnosis is done. Whenever you like, start {} to keep learning with Aule. We will ask for a card: cancel in time and you pay nothing.",
                free_days(language, days)
            ),
            ("en", Self::Unfinished) => {
                "The diagnosis is not finished yet. Continuing it costs nothing.".into()
            }
            (_, Self::Finished(days)) => format!(
                "El diagnóstico ya terminó. Cuando quieras, empieza {} para seguir aprendiendo con Aule. Te pediremos una tarjeta: si cancelas a tiempo, no pagas nada.",
                free_days(language, days)
            ),
            (_, Self::Unfinished) => "El diagnóstico todavía no termina. Continuarlo no cuesta nada.".into(),
        }
    }

    /// Where the mail's button goes, after the app's address, and its words.
    fn action(self, language: &str) -> (&'static str, String) {
        match (language, self) {
            ("en", Self::Finished(days)) => ("?page=billing", format!("Start {}", free_days(language, days))),
            ("en", Self::Unfinished) => ("", "Continue the diagnosis".into()),
            (_, Self::Finished(days)) => ("?page=billing", format!("Empezar {}", free_days(language, days))),
            (_, Self::Unfinished) => ("", "Continuar el diagnóstico".into()),
        }
    }
}

fn free_days(language: &str, days: i32) -> String {
    match (language, days) {
        ("en", 1) => "1 free day".into(),
        ("en", _) => format!("{days} free days"),
        (_, 1) => "1 día gratis".into(),
        _ => format!("{days} días gratis"),
    }
}

/// What a summary email adds to the summary in the app.
pub(super) struct Extras {
    /// The diagnoses this session asked again, by the catalog's name of
    /// their skill. Spanish only, like what to reinforce.
    measured: Vec<(String, recheck::Measured)>,
    reinforce: Option<Reinforce>,
    /// The family's free sessions left, with the student's first summary.
    left: Option<i64>,
    diagnosis: Option<Diagnosis>,
}

impl Extras {
    /// Where the summary's button goes instead of just opening Aule.
    pub(super) fn action(&self, language: &str) -> Option<(&'static str, String)> {
        self.diagnosis.map(|diagnosis| diagnosis.action(language))
    }

    pub(super) fn append(&self, language: &str, text: &mut String) {
        if language == "es" && !self.measured.is_empty() {
            text.push_str("\n\nCon las mismas preguntas de su diagnóstico");
            for (name, measured) in &self.measured {
                let recheck::Measured { asked, before, after, .. } = measured;
                text.push_str(&format!("\n• {name}: antes {before} de {asked}, hoy {after} de {asked}"));
            }
        }
        match (language, &self.reinforce) {
            ("es", Some(Reinforce::Later)) => {
                text.push_str("\n\n");
                text.push_str(TO_REINFORCE_LATER);
            }
            ("es", Some(Reinforce::Topics(topics))) if topics.is_empty() => {
                text.push_str("\n\n");
                text.push_str(NOTHING_TO_REINFORCE);
            }
            ("es", Some(Reinforce::Topics(topics))) => {
                text.push_str("\n\nPara reforzar");
                for topic in topics {
                    text.push_str(&format!("\n• {topic}"));
                }
            }
            _ => {}
        }
        if let Some(left) = self.left {
            let line = match (language, left) {
                ("en", 0) => "You have no free sessions left.".into(),
                ("en", 1) => "You have 1 free session left.".into(),
                ("en", _) => format!("You have {left} free sessions left."),
                (_, 0) => "No te quedan sesiones gratis.".into(),
                (_, 1) => "Te queda 1 sesión gratis.".into(),
                _ => format!("Te quedan {left} sesiones gratis."),
            };
            text.push_str("\n\n");
            text.push_str(&line);
        }
        if let Some(diagnosis) = self.diagnosis {
            text.push_str("\n\n");
            text.push_str(&diagnosis.line(language));
        }
    }
}

/// The extras of a summary of one of the student's own sessions (a team
/// member's session with the child carries none):
/// - The free sessions left go with the student's first summary, whichever
///   session it tells of. A session the child said nothing in has no summary.
/// - What to reinforce goes once, with the first summary of a session the
///   student answered in. A summary with no answers leaves it for a later one.
///   While no session of the student's has answers, their first summary says
///   it will come.
/// - The days a card has free are offered with the summary of the session the
///   student's diagnosis finished in, once for each student, while the family
///   can have them and there is a plan to buy. Until it finishes, their first
///   summary says that going on with it is free.
///
/// Each is taken only while no other summary qualifies. Under read committed
/// a summary's notice is in before this reads, so two summaries made at once
/// can both leave an extra out, but never both carry it.
pub(super) async fn summary_extras(
    state: &AppState,
    session_id: Uuid,
    child_id: Uuid,
    family_id: Uuid,
    recipients: &[guardian::Model],
) -> ApiResult<Option<Extras>> {
    let db = &state.db;
    let row = db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "with summarised as (
                 select notices.session_id,
                        exists (select 1 from attempts
                                where attempts.child_id = $1 and attempts.session_id = notices.session_id
                                  and attempts.source <> 'review') as answered
                 from notices join sessions on sessions.id = notices.session_id
                 where notices.child_id = $1 and notices.kind = 'session_summary'
                   and sessions.child_id = $1 and sessions.audience = 'child'
             )
             select exists (select 1 from summarised where session_id = $2) as own,
                    exists (select 1 from summarised where session_id = $2 and answered) as answered,
                    exists (select 1 from summarised where session_id <> $2) as summarised_before,
                    exists (select 1 from summarised where session_id <> $2 and answered) as answered_before,
                    exists (select 1 from attempts join sessions on sessions.id = attempts.session_id
                            where attempts.child_id = $1 and attempts.source <> 'review'
                              and sessions.audience = 'child') as answered_ever",
            [child_id.into(), session_id.into()],
        ))
        .await?;
    let Some(row) = row else { return Ok(None) };
    let flag = |column: &str| row.try_get::<bool>("", column);
    if !flag("own")? {
        return Ok(None);
    }
    let now = when::now();
    let first = !flag("summarised_before")?;
    let standing = plans::standing(state, family_id, now).await?;
    let left = match standing.plan {
        Plan::Trial if first => standing.left(),
        // Only the trial without a card counted sessions down.
        Plan::None if first && plans::cardless_trial(state, family_id).await?.is_some() => standing.left(),
        _ => None,
    };
    let diagnosis = match standing.card_trial_days {
        Some(days) => {
            let child = crate::families::find_child(db, child_id).await?;
            let meeting = crate::engine::first::status(state, &child).await?;
            if plans::diagnosis_finished_in(state, &child, session_id).await? {
                let on_sale = billing::available(state) && standing.tier.is_some();
                on_sale.then_some(Diagnosis::Finished(days))
            } else if first && plans::diagnosis_left(db, child_id, meeting).await? {
                Some(Diagnosis::Unfinished)
            } else {
                None
            }
        }
        None => None,
    };
    let spanish = recipients.iter().any(|recipient| recipient.language == "es");
    let reinforce = if spanish && flag("answered")? && !flag("answered_before")? {
        let missed: BTreeSet<String> = db
            .query_all_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "select distinct skill_id from attempts
                 where child_id = $1 and session_id = $2 and source <> 'review' and not correct",
                [child_id.into(), session_id.into()],
            ))
            .await?
            .iter()
            .map(|row| row.try_get::<String>("", "skill_id"))
            .collect::<Result<_, _>>()?;
        let trace = learning::trace_child(db, child_id, now).await?;
        let catalog = learning::catalog(db).await?;
        Some(Reinforce::Topics(learning::to_reinforce(&trace.skills, &missed, &catalog, 3)))
    } else if spanish && first && !flag("answered_ever")? {
        Some(Reinforce::Later)
    } else {
        None
    };
    let measured = if spanish {
        let found = recheck::measured_in(&recheck::probes(db, child_id).await?, session_id);
        let catalog = if found.is_empty() { Vec::new() } else { learning::catalog(db).await? };
        found
            .into_iter()
            .filter_map(|measured| {
                let name = catalog.iter().find(|skill| skill.id == measured.skill_id)?.name.trim();
                (!name.is_empty()).then(|| (name.to_string(), measured))
            })
            .collect()
    } else {
        Vec::new()
    };
    Ok(Some(Extras { measured, reinforce, left, diagnosis }))
}

fn trial_end(language: &str, tier: &plans::Terms) -> (&'static str, String, &'static str) {
    let price = format!("S/ {}.{:02}", tier.price_cents / 100, tier.price_cents % 100);
    let name = plans::name_in(&tier.name, language);
    if language == "en" {
        ("Your free Aule trial has ended", format!("{name} costs {price} per month."), "View plan")
    } else {
        ("Terminó tu prueba gratis de Aule", format!("{name} cuesta {price} al mes."), "Ver el plan")
    }
}

/// Only the first day after a trial ends is news. Never backfill a rollout
/// or a long outage with old sales mail.
pub async fn tell_trials_over(state: &AppState) -> ApiResult<()> {
    let (Some(mailer), Some(settings)) = (&state.mailer, &state.config.mail) else { return Ok(()) };
    if state.config.free_access || !billing::available(state) {
        return Ok(());
    }
    let mut after = None;
    loop {
        let page = plans::trials_to_close(state, after).await?;
        if page.is_empty() {
            return Ok(());
        }
        for (family_id, used_at) in page {
            after = Some(family_id);
            let now = when::now();
            let standing = plans::standing(state, family_id, now).await?;
            if !matches!(standing.plan, Plan::Trial | Plan::None) || standing.left() != Some(0) {
                continue;
            }
            // Read again in case the team asked for a card during the scan.
            let Some(trial) = plans::cardless_trial(state, family_id).await? else { continue };
            let ended = used_at.into_iter().chain(standing.ends_at).min();
            if !plans::claim_trial_end(state, family_id).await? {
                continue;
            }
            // Open enrollment does not pause a trial for a plan, and counts the
            // plan's sessions as the trial's. A trial that shared its days with
            // a plan did not end as a trial: what ended for that family was the
            // plan, whenever it did. The family is seen and not written to.
            if !state.config.closed_beta
                && let (Some(from), Some(until)) = (trial.starts_at, ended)
                && plans::held_between(&state.db, family_id, from, until).await?
            {
                continue;
            }
            let Some(tier) = standing.tier else { continue };
            if !ended.is_some_and(|at| at <= now && now - at < Duration::DAY) {
                continue;
            }
            for recipient in recipients(state, family_id).await? {
                let (title, body, label) = trial_end(&recipient.language, &tier);
                let name = given_name(&recipient.name, &recipient.email);
                let text = greeted(&recipient.language, name, &body);
                let mut action = links(state, &recipient, settings);
                action.app.push_str("?billing=return");
                action.label = Some(label.into());
                if mailer.send_notice(&recipient.email, title, &text, &action).await.is_err() {
                    tracing::warn!("a trial end notice was not emailed");
                }
            }
        }
    }
}
