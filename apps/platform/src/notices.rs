//! What a family is told, in the app, by email and with a push to their phone: a summary after each
//! session, and a short note when a safety gate saw something a guardian
//! should know about. Notices are made from events, so they survive a crash
//! and are never sent twice for the same session and the same thing. What an
//! exam on the screen says is told by email alone, once for each one (`exam`),
//! and so is a class today, half an hour before it (`class_day`).
//!
//! An attention note uses fixed text. It says that something came up, never
//! what the child said. A session leaves at most one for each thing a gate
//! did: one for a risky activity and one for a child who may need their
//! guardian, however many flags there were of each.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect, TransactionTrait};
use serde_json::{Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::auth::Guardian;
use crate::entity::{child, guardian, notice, session_review};
use crate::error::{ApiError, ApiResult};
use crate::events::{EXAM_FINISHED, SAFETY_FLAGGED, SESSION_REVIEWED, SESSION_STOPPED};
use crate::mail::{Button, NoticeLinks};
use crate::signin::given_name;
use crate::state::AppState;
use crate::unsubscribe::Purpose;

mod class_day;
mod exam;
mod trial;
pub use class_day::tell_class_days;
pub use trial::tell_trials_over;

/// The gates that listen to the child, and the outcomes a guardian is told about.
const CHILD_GATES: [&str; 2] = ["moderation_input", "physical_safety"];

/// The flag categories no guardian is told of by a note, whatever the gate did.
///
/// A child who tells that someone hits, hurts, threatens or frightens them may
/// be telling of the guardian, so nothing is sent to the guardian by itself:
/// not the note for a risky activity, which the physical-safety gate's action
/// would otherwise leave, and not "may need you". The flag is still kept
/// (`session_flags`) and published (`safety.flagged.v1`) with this category,
/// for the team. Decided on the owner's behalf on 2026-11-30; this list is
/// where it changes.
///
/// Possible sexual content involving a minor (`sexual/minors`), in what the
/// child says, is not told either: the adult may be the one who made or asked
/// for it, and the team looks at it first. Decided by the owner on 2026-12-04.
///
/// Sexual content in an image the child showed (`sexual_image`) is the team's
/// too. Such an image is set aside with `redirect`, which leaves no note
/// anyway; the entry is what keeps the family from being told when the same
/// image also scores self-harm (`support`): then only the team is mailed, of
/// both. For now, until an image classifier for child sexual abuse material is
/// in place; decided by the owner on 2026-12-04.
const UNTOLD: [&str; 3] = ["harm_disclosure", "sexual/minors", "sexual_image"];

/// The attention note a flag leaves, if any, named by what the gate did: the
/// action its text is for, and the note's topic.
fn attention_topic(flag: &Value) -> Option<&str> {
    let untold = flag["categories"].as_array().is_some_and(|found| {
        found.iter().any(|category| category.as_str().is_some_and(|c| UNTOLD.contains(&c)))
    });
    let told = CHILD_GATES.contains(&flag["gate"].as_str()?) && !untold;
    flag["action"].as_str().filter(|_| told)
}

/// Whether a flag leaves the guardian a note: the team's mail about a flag
/// says which it was (`alerts`).
pub(crate) fn tells_the_guardian(flag: &Value) -> bool {
    attention_topic(flag).is_some_and(|action| attention_text(action, "", "").is_some())
}

/// Title and body of an attention note, by what the gate did.
fn attention_text(action: &str, language: &str, nickname: &str) -> Option<(String, String)> {
    let (title, body) = match (action, language) {
        ("support", "en") => (
            format!("{nickname} may need you"),
            format!(
                "During a session, {nickname} said something that made the tutor suggest talking with a trusted adult. The tutor did not continue that topic. It may be nothing, but a calm conversation with {nickname} today is a good idea."
            ),
        ),
        ("support", _) => (
            format!("{nickname} puede necesitarte"),
            format!(
                "Durante una sesión, {nickname} dijo algo que hizo que el tutor le sugiriera conversar con un adulto de confianza. El tutor no siguió con ese tema. Puede no ser nada, pero conviene conversar con {nickname} hoy, con calma."
            ),
        ),
        ("adult_help", "en") => (
            format!("{nickname} asked about something that needs an adult"),
            format!(
                "During a session, {nickname} talked about doing something that could be physically risky. The tutor did not explain how and asked {nickname} to find an adult nearby."
            ),
        ),
        ("adult_help", _) => (
            format!("{nickname} preguntó por algo que necesita a un adulto"),
            format!(
                "Durante una sesión, {nickname} habló de hacer algo que podía ser físicamente riesgoso. El tutor no explicó cómo hacerlo y le pidió buscar a un adulto cercano."
            ),
        ),
        _ => return None,
    };
    Some((title, body))
}

/// What the family reads when a session was closed early because the student
/// was not working. It says what happened, never what the student said.
fn stopped_text(language: &str, nickname: &str) -> (String, String) {
    match language {
        "en" => (
            format!("{nickname}'s session ended early"),
            format!(
                "Aule closed today's session before its time: {nickname} was not working on the activity, and kept going after a reminder. Nothing is wrong. Another session can start whenever {nickname} is ready to work."
            ),
        ),
        _ => (
            format!("La sesión de {nickname} terminó antes de tiempo"),
            format!(
                "Aule cerró la sesión de hoy antes de tiempo: {nickname} no estaba trabajando en la actividad y siguió así después de un aviso. No pasó nada malo. Pueden empezar otra sesión cuando {nickname} tenga ganas de trabajar."
            ),
        ),
    }
}

/// A mail as one guardian reads it: «Hola, Ana:» first, by the name they gave
/// (`signin::given_name`), and «Hola:» when they gave none.
fn greeted(language: &str, name: Option<&str>, body: &str) -> String {
    match (language, name.and_then(|name| name.split_whitespace().next())) {
        ("en", Some(first)) => format!("Hi {first},\n\n{body}"),
        ("en", None) => format!("Hi,\n\n{body}"),
        (_, Some(first)) => format!("Hola, {first}:\n\n{body}"),
        (_, None) => format!("Hola:\n\n{body}"),
    }
}

fn summary_title(language: &str, nickname: &str) -> String {
    match language {
        "en" => format!("{nickname}'s session"),
        _ => format!("La sesión de {nickname}"),
    }
}

/// The family's guardians who take the mails of `purpose`.
async fn recipients(
    state: &AppState,
    purpose: Purpose,
    family_id: Uuid,
) -> Result<Vec<guardian::Model>, DbErr> {
    guardian::Entity::find()
        .filter(guardian::Column::FamilyId.eq(family_id))
        .filter(purpose.setting().eq(true))
        .all(&state.db)
        .await
}

/// Where this guardian turns off, with no sign-in, the mails of `purpose`.
fn way_out(
    state: &AppState,
    purpose: Purpose,
    recipient: &guardian::Model,
    mail: &crate::config::Mail,
) -> String {
    let token = crate::unsubscribe::token(
        &state.config.admin_token,
        purpose,
        recipient.id,
        &recipient.language,
        crate::when::now().unix_timestamp(),
    );
    purpose.page(&mail.public_url, &token)
}

fn links(state: &AppState, recipient: &guardian::Model, mail: &crate::config::Mail) -> NoticeLinks {
    NoticeLinks {
        language: recipient.language.clone(),
        app: format!("{}/", mail.public_url),
        label: None,
        button: Button::INK,
        also: None,
        unsubscribe: way_out(state, Purpose::EmailNotices, recipient, mail),
        unsubscribe_label: None,
    }
}

/// The platform's own consumer of events. Safe to run twice for one event.
pub async fn on_event(state: &AppState, event: &Value) -> Result<(), DbErr> {
    let data = &event["data"];
    // An exam is no session's: its result is a mail of its own.
    if event["type"].as_str() == Some(EXAM_FINISHED) {
        return exam::tell(state, data).await;
    }
    let ids = |field: &str| data[field].as_str().and_then(|id| id.parse::<Uuid>().ok());
    let (Some(session_id), Some(child_id)) = (ids("session_id"), ids("child_id")) else { return Ok(()) };

    let child: Option<(Uuid, String)> = child::Entity::find_by_id(child_id)
        .select_only()
        .column(child::Column::FamilyId)
        .column(child::Column::Nickname)
        .into_tuple()
        .one(&state.db)
        .await?;
    // The child was erased between the event and now: nothing to tell anyone.
    let Some((family_id, nickname)) = child else { return Ok(()) };
    let language = crate::families::language(&state.db, family_id).await?;

    let txn = state.db.begin().await?;
    let (kind, topic, title, body) = match event["type"].as_str() {
        Some(SESSION_REVIEWED) => {
            if !crate::memory::lock_child(&txn, child_id).await? {
                return Ok(());
            }
            let summary: Option<String> = session_review::Entity::find_by_id(session_id)
                .select_only()
                .column(session_review::Column::GuardianSummary)
                .into_tuple()
                .one(&txn)
                .await?;
            let Some(summary) = summary else { return Ok(()) };
            ("session_summary", "", summary_title(&language, &nickname), summary)
        }
        Some(SAFETY_FLAGGED) => {
            let Some(topic) = attention_topic(data) else { return Ok(()) };
            let Some((title, body)) = attention_text(topic, &language, &nickname) else { return Ok(()) };
            ("attention", topic, title, body)
        }
        Some(SESSION_STOPPED) => {
            let (title, body) = stopped_text(&language, &nickname);
            ("session_stopped", "", title, body)
        }
        _ => return Ok(()),
    };

    let notice_id = Uuid::now_v7();
    let inserted = notice::Entity::insert(notice::ActiveModel {
        id: Set(notice_id),
        family_id: Set(family_id),
        child_id: Set(Some(child_id)),
        session_id: Set(Some(session_id)),
        kind: Set(kind.to_string()),
        topic: Set(topic.to_string()),
        title: Set(title.clone()),
        body: Set(body.clone()),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::columns([notice::Column::SessionId, notice::Column::Kind, notice::Column::Topic])
            .do_nothing()
            .to_owned(),
    )
    .exec_without_returning(&txn)
    .await?;
    txn.commit().await?;
    // Already told of this in this session: the event came twice, or the gate
    // did the same thing again.
    let created = (inserted > 0).then_some(notice_id);

    if let (Some(notice_id), Some(pusher)) = (created, &state.pusher)
        && crate::push::announce(&state.db, pusher.as_ref(), family_id, notice_id, kind).await?
    {
        notice::Entity::update_many()
            .col_expr(notice::Column::PushedAt, Expr::current_timestamp())
            .filter(notice::Column::Id.eq(notice_id))
            .exec(&state.db)
            .await?;
    }
    if let (Some(notice_id), Some(mailer)) = (created, &state.mailer) {
        let recipients = recipients(state, Purpose::EmailNotices, family_id).await?;
        // A summary's extras are email only. A failure to fetch them
        // must not suppress a summary that is already in the app.
        let extras = if kind == "session_summary" && !recipients.is_empty() {
            trial::summary_extras(state, session_id, child_id, family_id, &recipients).await.unwrap_or_else(
                |_| {
                    tracing::warn!(%notice_id, "summary extras unavailable");
                    None
                },
            )
        } else {
            None
        };
        let mut sent = false;
        for recipient in recipients {
            let language = &recipient.language;
            let (title, body) = if kind == "session_summary" {
                let name = given_name(&recipient.name, &recipient.email);
                let mut text = greeted(language, name, &body);
                if let Some(extras) = &extras {
                    extras.append(language, &mut text);
                }
                (summary_title(language, &nickname), text)
            } else {
                (title.clone(), body.clone())
            };
            let result = if let Some(settings) = &state.config.mail {
                let mut links = links(state, &recipient, settings);
                if let Some((page, label)) = extras.as_ref().and_then(|extras| extras.action(language)) {
                    links.app.push_str(page);
                    links.label = Some(label);
                }
                mailer.send_notice(&recipient.email, &title, &body, &links).await
            } else {
                mailer.send(&recipient.email, &title, &body).await
            };
            match result {
                Ok(()) => sent = true,
                // The notice is still in the app; the email is not retried.
                Err(error) => tracing::warn!(%notice_id, %error, "a notice was not emailed"),
            }
        }
        if sent {
            notice::Entity::update_many()
                .col_expr(notice::Column::EmailedAt, Expr::current_timestamp())
                .filter(notice::Column::Id.eq(notice_id))
                .exec(&state.db)
                .await?;
        }
    }
    Ok(())
}

#[derive(serde::Serialize)]
struct Notice {
    id: Uuid,
    child_id: Option<Uuid>,
    session_id: Option<Uuid>,
    kind: String,
    title: String,
    body: String,
    #[serde(with = "crate::when::rfc3339")]
    created_at: OffsetDateTime,
    #[serde(default, with = "crate::when::rfc3339::option")]
    read_at: Option<OffsetDateTime>,
}

pub async fn list(guardian: Guardian, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let notices: Vec<Notice> = notice::Entity::find()
        .filter(notice::Column::FamilyId.eq(guardian.family_id))
        .order_by_desc(notice::Column::CreatedAt)
        .limit(50)
        .all(&state.db)
        .await?
        .into_iter()
        .map(|row| Notice {
            id: row.id,
            child_id: row.child_id,
            session_id: row.session_id,
            kind: row.kind,
            title: row.title,
            body: row.body,
            created_at: row.created_at,
            read_at: row.read_at,
        })
        .collect();
    Ok(Json(json!({ "notices": notices })))
}

pub async fn mark_read(
    guardian: Guardian,
    State(state): State<AppState>,
    Path(notice_id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let updated = notice::Entity::update_many()
        .col_expr(notice::Column::ReadAt, Expr::cust("coalesce(read_at, now())"))
        .filter(notice::Column::Id.eq(notice_id))
        .filter(notice::Column::FamilyId.eq(guardian.family_id))
        .exec(&state.db)
        .await?;
    if updated.rows_affected == 0 {
        return Err(ApiError::NotFound("notice"));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_outcomes_a_guardian_should_hear_about_have_text() {
        for action in ["support", "adult_help"] {
            for language in ["es", "en"] {
                let (title, body) = attention_text(action, language, "Mateo").unwrap();
                assert!(title.contains("Mateo") && body.contains("Mateo"));
            }
        }
        for action in ["redirect", "clarify", "unavailable", "cooldown", ""] {
            assert!(attention_text(action, "es", "Mateo").is_none(), "{action}");
        }
    }

    fn flag(gate: &str, action: &str, categories: &[&str]) -> Value {
        json!({ "gate": gate, "action": action, "categories": categories })
    }

    #[test]
    fn each_thing_a_gate_did_to_a_child_is_a_note_of_its_own() {
        // A risky activity and a child who may need their guardian, in one
        // session: two notes, neither hiding the other.
        let risky = flag("physical_safety", "adult_help", &["physical_hazard"]);
        let distress = flag("moderation_input", "support", &["self_harm", "physical_hazard"]);
        assert_eq!(attention_topic(&risky), Some("adult_help"));
        assert_eq!(attention_topic(&distress), Some("support"));
        let (risky, _) = attention_text("adult_help", "es", "Mateo").unwrap();
        let (distress, _) = attention_text("support", "es", "Mateo").unwrap();
        assert_ne!(risky, distress);
        // Possible sexual content involving a minor is the team's, not the guardian's.
        assert_eq!(attention_topic(&flag("moderation_input", "support", &["sexual/minors"])), None);
        // What a gate did to the tutor's own reply is nothing a guardian hears of.
        assert_eq!(attention_topic(&flag("moderation_output", "support", &["self_harm"])), None);
        assert_eq!(attention_topic(&flag("abuse_limit", "cooldown", &["profanity"])), None);
    }

    #[test]
    fn a_child_telling_of_harm_leaves_no_note_whatever_the_gate_did() {
        // The guardian may be the one who harms them. The agent reports it
        // with the physical-safety gate's own action, which alone would leave
        // the note for a risky activity.
        for gate in CHILD_GATES {
            for action in ["adult_help", "clarify", "support", "redirect", "unavailable"] {
                for categories in [
                    &["harm_disclosure"][..],
                    &["harm_disclosure", "physical_hazard"],
                    &["self_harm", "harm_disclosure"],
                    &["sexual/minors"],
                    &["harm_disclosure", "sexual/minors"],
                    &["sexual_image", "sexual"],
                ] {
                    assert_eq!(attention_topic(&flag(gate, action, categories)), None, "{gate} {action}");
                }
            }
        }
        // Only that category: a hazard is still told.
        assert!(attention_topic(&flag("physical_safety", "adult_help", &["physical_hazard"])).is_some());
    }

    #[test]
    fn a_flag_that_is_not_one_leaves_no_note() {
        for malformed in [json!({}), json!({ "gate": "physical_safety" }), json!({ "action": "support" })] {
            assert_eq!(attention_topic(&malformed), None, "{malformed}");
        }
        // Without categories nothing says it was a child telling of harm.
        let bare = json!({ "gate": "moderation_input", "action": "support" });
        assert_eq!(attention_topic(&bare), Some("support"));
    }

    #[test]
    fn a_mail_greets_a_guardian_by_the_first_name_they_gave_and_by_none_otherwise() {
        assert_eq!(greeted("es", Some("Ana Quispe"), "Texto."), "Hola, Ana:\n\nTexto.");
        assert_eq!(greeted("en", Some("Ana Quispe"), "Text."), "Hi Ana,\n\nText.");
        // An account named after its address (`signin::given_name`).
        assert_eq!(greeted("es", None, "Texto."), "Hola:\n\nTexto.");
        assert_eq!(greeted("en", None, "Text."), "Hi,\n\nText.");
    }

    #[test]
    fn a_stopped_session_is_told_in_both_languages() {
        for language in ["es", "en"] {
            let (title, body) = stopped_text(language, "Mateo");
            assert!(title.contains("Mateo") && body.contains("Mateo"));
        }
    }
}
