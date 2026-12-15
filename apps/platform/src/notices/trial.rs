//! Add what to reinforce to the first summary and email a family once
//! when its trial ends. No sales message is stored in the child's history.

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use time::Duration;
use uuid::Uuid;

use super::{greeted, links, recipients};
use crate::entity::{guardian, notice};
use crate::error::ApiResult;
use crate::plans::{self, Plan};
use crate::state::AppState;
use crate::{billing, learning, when};

pub(super) struct FirstSummary {
    topics: Vec<String>,
    left: Option<i64>,
}

impl FirstSummary {
    pub(super) fn append(&self, language: &str, text: &mut String) {
        // Catalog names exist in Spanish only.
        if language == "es" && !self.topics.is_empty() {
            text.push_str("\n\nPara reforzar");
            for topic in &self.topics {
                text.push_str(&format!("\n• {topic}"));
            }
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
    }
}

/// The first summary a student's family gets carries the free sessions left
/// and, in Spanish, what to reinforce. It is the first summary made for the
/// student, whichever session it tells of: a session the child said nothing in
/// makes none, so the next one still carries this. Taken only when this is the
/// student's one summary so far, so two summaries made at once can leave it
/// out but never both carry it.
pub(super) async fn first_summary(
    state: &AppState,
    session_id: Uuid,
    child_id: Uuid,
    family_id: Uuid,
    recipients: &[guardian::Model],
) -> ApiResult<Option<FirstSummary>> {
    let db = &state.db;
    let summaries: Vec<Option<Uuid>> = notice::Entity::find()
        .filter(notice::Column::ChildId.eq(child_id))
        .filter(notice::Column::Kind.eq("session_summary"))
        .select_only()
        .column(notice::Column::SessionId)
        .limit(2)
        .into_tuple()
        .all(db)
        .await?;
    if summaries != [Some(session_id)] {
        return Ok(None);
    }
    let now = when::now();
    let standing = plans::standing(state, family_id, now).await?;
    let left = match standing.plan {
        Plan::Trial | Plan::None => standing.left(),
        _ => None,
    };
    let topics = if recipients.iter().any(|recipient| recipient.language == "es") {
        let trace = learning::trace_child(db, child_id, now).await?;
        let catalog = learning::catalog(db).await?;
        learning::to_reinforce(&trace.skills, &catalog, 3)
    } else {
        Vec::new()
    };
    Ok(Some(FirstSummary { topics, left }))
}

fn trial_end(language: &str, tier: &plans::Terms) -> (&'static str, String, &'static str) {
    let price = format!("S/ {}.{:02}", tier.price_cents / 100, tier.price_cents % 100);
    if language == "en" {
        ("Your free Aule trial has ended", format!("{} costs {price} per month.", tier.name), "View plan")
    } else {
        ("Terminó tu prueba gratis de Aule", format!("{} cuesta {price} al mes.", tier.name), "Ver el plan")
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
            let ended = used_at.into_iter().chain(standing.ends_at).min();
            if !plans::claim_trial_end(state, family_id).await? {
                continue;
            }
            // Open enrollment does not pause a trial for a plan, and counts the
            // plan's sessions as the trial's. A trial that shared its days with
            // a plan did not end as a trial: what ended for that family was the
            // plan, whenever it did. The family is seen and not written to.
            if !state.config.closed_beta
                && let (Some(from), Some(until)) = (plans::trial(state, family_id).await?.starts_at, ended)
                && plans::held_between(state, family_id, from, until).await?
            {
                continue;
            }
            let Some(tier) = standing.tier else { continue };
            if !ended.is_some_and(|at| at <= now && now - at < Duration::DAY) {
                continue;
            }
            for recipient in recipients(state, family_id).await? {
                let (title, body, label) = trial_end(&recipient.language, &tier);
                let text = greeted(&recipient.language, &recipient.name, &body);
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
