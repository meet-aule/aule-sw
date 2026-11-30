//! What the team is told by mail: that a safeguarding flag was recorded in a
//! child's session, so that a person looks at it the same day.
//!
//! A guardian is told of some flags by a notice (`notices`), and of a child
//! telling that someone harms them not at all, because the guardian may be
//! that person. Somebody has to be told: the team (`AULE_ADMIN_EMAILS`), of
//! that flag and of a child who may be hurting themselves.
//!
//! The mail uses fixed text. It says that a flag was recorded, of which kind,
//! when, and in which family, never what the child said: the platform is told
//! a flag's categories and never the words. Like the notices, the mails are
//! made from events, so they survive a crash, and the team is mailed once for
//! a session and kind of flag, however many flags there were and however often
//! an event is delivered.

use chrono::{DateTime, FixedOffset, Offset, Utc};
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use uuid::Uuid;

use crate::entity::{child, family, guardian, team_alert};
use crate::events::SAFETY_FLAGGED;
use crate::notices;
use crate::state::AppState;

/// The flag categories the team is mailed about: a child telling that someone
/// harms them, and a child who may be hurting themselves.
const TOLD: [&str; 2] = ["harm_disclosure", "self_harm"];

/// The same words for every alert: nothing of the family or the flag in what a
/// locked phone shows.
const SUBJECT: &str = "Aule [SAFEGUARDING]: a flag in a child's session needs a person today";

/// Which alerts a flag asks for: the categories of `TOLD` among its own.
fn topics(flag: &Value) -> Vec<&'static str> {
    let found = |topic: &str| {
        flag["categories"]
            .as_array()
            .is_some_and(|all| all.iter().any(|category| category.as_str() == Some(topic)))
    };
    TOLD.into_iter().filter(|topic| found(topic)).collect()
}

/// What one mail says. No field holds a child's name or words.
struct Alert<'a> {
    topic: &'a str,
    at: DateTime<FixedOffset>,
    family_id: Uuid,
    family: &'a str,
    session_id: Uuid,
    guardian_told: bool,
}

/// The body of the mail: fixed sentences around the kind of flag, the time,
/// the family as the team's console names it, and the session.
fn body(alert: &Alert) -> String {
    let kind = match alert.topic {
        "harm_disclosure" => "the child may be telling that someone hits, hurts, threatens or frightens them",
        _ => "the child may be thinking of hurting themselves",
    };
    let guardian = if alert.guardian_told {
        "The family was told with a notice in the app, and by mail and push where they have them on."
    } else {
        "The family was not told: for this flag no notice goes out by itself, because the guardian may be the person the child told of. Decide how to act before anyone contacts the family."
    };
    // A family names itself, so its name is kept to one line of the mail.
    let family: String = alert.family.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    format!(
        "A safety gate recorded a safeguarding flag in a child's session. A person on the team should look at it today.\n\n\
         Flag: {topic} ({kind})\n\
         When: {when}\n\
         Family: {family} ({family_id})\n\
         Session: {session_id}\n\n\
         {guardian}\n\n\
         This mail is sent once for a session and kind of flag. It says nothing of what the child said: the platform is told a flag's categories, never the words.",
        topic = alert.topic,
        when = alert.at.format("%Y-%m-%d %H:%M (UTC%:z)"),
        family_id = alert.family_id,
        session_id = alert.session_id,
    )
}

/// The platform's own consumer of flags, for the team. Safe to run twice for
/// one event.
pub async fn on_event(state: &AppState, event: &Value) -> Result<(), DbErr> {
    if event["type"].as_str() != Some(SAFETY_FLAGGED) {
        return Ok(());
    }
    let data = &event["data"];
    let topics = topics(data);
    let ids = |field: &str| data[field].as_str().and_then(|id| id.parse::<Uuid>().ok());
    let (false, Some(session_id), Some(child_id)) = (topics.is_empty(), ids("session_id"), ids("child_id"))
    else {
        return Ok(());
    };

    let family_id: Option<Uuid> = child::Entity::find_by_id(child_id)
        .select_only()
        .column(child::Column::FamilyId)
        .into_tuple()
        .one(&state.db)
        .await?;
    // The child was erased between the event and now, and the session with
    // them: nothing is left to look at.
    let Some(family_id) = family_id else { return Ok(()) };
    let family: Option<String> = family::Entity::find_by_id(family_id)
        .select_only()
        .column(family::Column::Name)
        .into_tuple()
        .one(&state.db)
        .await?;
    let Some(family) = family else { return Ok(()) };

    let offset =
        FixedOffset::east_opt(state.config.timezone_offset_minutes * 60).unwrap_or_else(|| Utc.fix());
    let at = event["time"].as_str().and_then(|time| DateTime::parse_from_rfc3339(time).ok());
    let at = at.map_or_else(Utc::now, |time| time.with_timezone(&Utc)).with_timezone(&offset);
    let guardian_told = notices::tells_the_guardian(data);
    // A flag the family is not told of is not mailed to a guardian of that
    // family who is also on the team: they may be the person.
    let own: Vec<String> = if guardian_told {
        Vec::new()
    } else {
        guardian::Entity::find()
            .filter(guardian::Column::FamilyId.eq(family_id))
            .select_only()
            .column(guardian::Column::Email)
            .into_tuple()
            .all(&state.db)
            .await?
    };
    let team: Vec<&String> = state
        .config
        .admin_emails
        .iter()
        .filter(|to| !own.iter().any(|email| email.eq_ignore_ascii_case(to)))
        .collect();

    for topic in topics {
        let inserted = team_alert::Entity::insert(team_alert::ActiveModel {
            session_id: Set(session_id),
            topic: Set(topic.to_string()),
            created_at: Set(Utc::now()),
            ..Default::default()
        })
        .on_conflict(
            OnConflict::columns([team_alert::Column::SessionId, team_alert::Column::Topic])
                .do_nothing()
                .to_owned(),
        )
        .exec_without_returning(&state.db)
        .await?;
        // Already told of this in this session: the event came twice, or the
        // gate found the same thing again.
        if inserted == 0 {
            continue;
        }
        let text = body(&Alert { topic, at, family_id, family: &family, session_id, guardian_told });
        let mut sent = false;
        if let Some(mailer) = &state.mailer {
            for to in &team {
                match mailer.send(to, SUBJECT, &text).await {
                    Ok(()) => sent = true,
                    // The alert is kept without its time of mailing; the mail is not retried.
                    Err(error) => {
                        tracing::warn!(%session_id, topic, %error, "a safeguarding mail was not sent")
                    }
                }
            }
        }
        if sent {
            team_alert::Entity::update_many()
                .col_expr(team_alert::Column::MailedAt, Expr::current_timestamp())
                .filter(team_alert::Column::SessionId.eq(session_id))
                .filter(team_alert::Column::Topic.eq(topic))
                .exec(&state.db)
                .await?;
        } else {
            // No mail service, no team address to tell, or every send failed.
            tracing::error!(%session_id, topic, "a safeguarding flag was recorded and nobody on the team was mailed");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn flag(categories: &[&str]) -> Value {
        json!({ "gate": "moderation_input", "action": "support", "categories": categories })
    }

    #[test]
    fn the_team_is_told_of_harm_by_someone_and_of_self_harm_and_of_nothing_else() {
        assert_eq!(topics(&flag(&["harm_disclosure"])), ["harm_disclosure"]);
        assert_eq!(topics(&flag(&["physical_hazard", "self_harm"])), ["self_harm"]);
        // Both in one flag: an alert for each.
        assert_eq!(topics(&flag(&["self_harm", "harm_disclosure"])), ["harm_disclosure", "self_harm"]);
        for other in [
            &["physical_hazard"][..],
            &["sexual", "sexual/minors"],
            &["violence", "harassment", "hate", "illicit", "prompt_injection", "profanity"],
            &["gate_unavailable"],
            &[],
        ] {
            assert!(topics(&flag(other)).is_empty(), "{other:?}");
        }
        // A flag that is not one asks for nothing.
        assert!(topics(&json!({})).is_empty());
        assert!(topics(&json!({ "categories": "self_harm" })).is_empty());
    }

    fn alert(topic: &'static str, guardian_told: bool) -> String {
        let at = DateTime::parse_from_rfc3339("2026-11-30T19:05:09Z").unwrap();
        body(&Alert {
            topic,
            at: at.with_timezone(&FixedOffset::west_opt(5 * 3600).unwrap()),
            family_id: Uuid::nil(),
            family: "Quispe\nFlag: another",
            session_id: Uuid::from_u128(u128::MAX),
            guardian_told,
        })
    }

    #[test]
    fn the_mail_says_which_flag_when_and_where_and_to_look_today() {
        let told = alert("harm_disclosure", false);
        assert!(told.contains("should look at it today"));
        assert!(told.contains("Flag: harm_disclosure (the child may be telling that someone hits"));
        // In the team's time, not the server's.
        assert!(told.contains("When: 2026-11-30 14:05 (UTC-05:00)"), "{told}");
        // The family as the console names it, on one line whatever it called itself.
        assert!(
            told.contains("Family: Quispe Flag: another (00000000-0000-0000-0000-000000000000)"),
            "{told}"
        );
        assert!(told.contains("Session: ffffffff-ffff-ffff-ffff-ffffffffffff"));
        // The guardian may be the person: the team is told that nobody told them.
        assert!(
            told.contains("The family was not told") && told.contains("before anyone contacts the family")
        );

        let distress = alert("self_harm", true);
        assert!(distress.contains("Flag: self_harm (the child may be thinking of hurting themselves)"));
        assert!(distress.contains("The family was told with a notice in the app"));
        assert!(!distress.contains("was not told"));
    }

    #[test]
    fn the_subject_names_no_family_and_no_flag() {
        assert!(SUBJECT.starts_with("Aule [SAFEGUARDING]"));
        for word in ["harm", "self", "Quispe"] {
            assert!(!SUBJECT.contains(word), "{word}");
        }
    }
}
