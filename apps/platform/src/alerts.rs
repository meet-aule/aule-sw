//! What the team is told by mail: that a safeguarding flag was recorded in a
//! child's session, so that a person looks at it the same day, that a
//! session of its console was opened (`console_opened`), so that a way in
//! nobody on the team took does not go unseen, and that a family reported
//! something the AI said (`tell_ai_report`), so that a person reads it while
//! the words are still kept.
//!
//! A guardian is told of some flags by a notice (`notices`), and not at all of
//! a child telling that someone harms them, of possible sexual content
//! involving a minor or of sexual content in an image the child showed,
//! because the guardian may be that person. Somebody has to be told: the team
//! (`AULE_ADMIN_EMAILS`), of those flags and of a child who may be hurting
//! themselves.
//!
//! The mail uses fixed text. It says that a flag was recorded, of which kind,
//! when, and in which family, never what the child said: the platform is told
//! a flag's categories and never the words. Like the notices, the mails are
//! made from events, so they survive a crash, and the team is mailed once for
//! a session and kind of flag, however many flags there were and however often
//! an event is delivered.
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ColumnTrait, ConnectionTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::format_description::FormatItem;
use time::macros::format_description;
use time::{OffsetDateTime, UtcOffset};
use uuid::Uuid;

use crate::entity::{ai_report, child, family, guardian, session as session_row, team_alert};
use crate::error::{ApiError, ApiResult};
use crate::events::SAFETY_FLAGGED;
use crate::notices;
use crate::state::AppState;

/// The flag categories the team is mailed about: a child telling that someone
/// harms them, a child who may be hurting themselves, possible sexual content
/// involving a minor (`sexual/minors`, which the provider scores in words
/// only), and sexual content in an image the child showed (`sexual_image`).
const TOLD: [&str; 4] = ["harm_disclosure", "self_harm", "sexual/minors", "sexual_image"];

/// The same words for every alert: nothing of the family or the flag in what a
/// locked phone shows.
const SUBJECT: &str = "Aule [SAFEGUARDING]: a flag in a child's session needs a person today";
const INTERNAL_TEST_SUBJECT: &str = "Aule [INTERNAL TEST]: tutoring check recorded";

/// Which alerts a flag asks for: the categories of `TOLD` among its own.
fn topics(flag: &Value) -> Vec<&'static str> {
    let found = |topic: &str| {
        flag["categories"]
            .as_array()
            .is_some_and(|all| all.iter().any(|category| category.as_str() == Some(topic)))
    };
    TOLD.into_iter().filter(|topic| found(topic)).collect()
}

// "2026-11-30 14:05 (UTC-05:00)", as the mails said it with chrono.
const LOCAL: &[FormatItem<'static>] = format_description!(
    "[year]-[month]-[day] [hour]:[minute] (UTC[offset_hour sign:mandatory]:[offset_minute])"
);
const LOCAL_AT: &[FormatItem<'static>] = format_description!(
    "[year]-[month]-[day] at [hour]:[minute] (UTC[offset_hour sign:mandatory]:[offset_minute])"
);

/// The offset the team reads its mails in (UTC when the setting is out of range).
fn local(state: &AppState) -> UtcOffset {
    UtcOffset::from_whole_seconds(state.config.timezone_offset_minutes * 60).unwrap_or(UtcOffset::UTC)
}

/// What one mail says. No field holds a child's name or words.
struct Alert<'a> {
    topic: &'a str,
    at: OffsetDateTime,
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
        "sexual/minors" => "the content check found possible sexual content involving a minor in the session",
        "sexual_image" => {
            "the content check found possible sexual content in an image the child showed, which was not kept"
        }
        _ => "the child may be thinking of hurting themselves",
    };
    let guardian = if alert.guardian_told {
        "The family was told with a notice in the app, and by mail and push where they have them on."
    } else {
        "The family was not told: for this flag no notice goes out by itself, because the guardian may be the person involved. Decide how to act before anyone contacts the family."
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
        when = alert.at.format(LOCAL).expect("an instant always formats"),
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
    // Decide the type of mail at the source, using the platform's stored
    // origin. A flag's payload and the mail's sender are not proof of origin.
    let origin = session_row::Entity::find_by_id(session_id)
        .filter(session_row::Column::ChildId.eq(child_id))
        .select_only()
        .column(session_row::Column::InternalTest)
        .into_tuple::<Option<bool>>()
        .one(&state.db)
        .await;
    let internal_test = match origin {
        Ok(origin) => origin.flatten() == Some(true),
        Err(_) => {
            tracing::warn!("could not confirm a tutoring session's origin for a team alert");
            false
        }
    };
    let family: Option<String> = family::Entity::find_by_id(family_id)
        .select_only()
        .column(family::Column::Name)
        .into_tuple()
        .one(&state.db)
        .await?;
    let Some(family) = family else { return Ok(()) };

    let at = event["time"].as_str().and_then(crate::when::parse);
    let at = at.unwrap_or_else(crate::when::now).to_offset(local(state));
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
            created_at: Set(crate::when::now()),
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
        let (subject, text) = if internal_test {
            (
                INTERNAL_TEST_SUBJECT,
                format!(
                    "The platform recorded a check result in a tutoring session opened by an internal account.\n\nSession: {session_id}"
                ),
            )
        } else {
            (SUBJECT, body(&Alert { topic, at, family_id, family: &family, session_id, guardian_told }))
        };
        let mut sent = false;
        if let Some(mailer) = &state.mailer {
            for to in &team {
                match mailer.send(to, subject, &text).await {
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

// --- a session of the team's console ---------------------------------------

/// The job that mails the team about a console session that was opened.
pub const CONSOLE_OPENED: &str = "console_opened";

/// The same words for every one: who it was is in the mail, not in what a
/// locked phone shows.
const CONSOLE_SUBJECT: &str = "Aule [CONSOLE]: a session of the team's console was opened";

/// Queues the mail that tells the team a session of its console was opened,
/// with a code or with a passkey, in the transaction that opens it: the mail
/// goes out even if the platform stops right after, and signing in does not
/// wait for the mail server. The job keeps the member's id, not their address.
pub async fn console_opened(
    db: &impl ConnectionTrait,
    guardian_id: Uuid,
    passkey: bool,
) -> Result<(), DbErr> {
    let at = crate::when::seconds(crate::when::now());
    crate::jobs::enqueue(
        db,
        CONSOLE_OPENED,
        &json!({ "guardian_id": guardian_id, "passkey": passkey, "at": at }),
    )
    .await
}

/// The one line the team is mailed: who, when, and how.
fn console_line(who: &str, at: OffsetDateTime, passkey: bool) -> String {
    format!(
        "{who} opened a session of the team's console on {when}, with {how}.",
        when = at.format(LOCAL_AT).expect("an instant always formats"),
        how = if passkey { "a passkey" } else { "a code mailed to that address" },
    )
}

/// The job: mails every address of the team (`AULE_ADMIN_EMAILS`) that line,
/// the member who signed in included, who is the one to know it was not them.
/// Tried again later when no mail could be sent at all.
pub async fn tell_console_opened(state: &AppState, payload: &Value) -> ApiResult<()> {
    let guardian_id = payload["guardian_id"]
        .as_str()
        .and_then(|id| id.parse::<Uuid>().ok())
        .ok_or_else(|| ApiError::Internal(format!("{CONSOLE_OPENED} needs guardian_id")))?;
    let at = payload["at"].as_str().and_then(crate::when::parse);
    let at = at.unwrap_or_else(crate::when::now).to_offset(local(state));
    let who: Option<String> = guardian::Entity::find_by_id(guardian_id)
        .select_only()
        .column(guardian::Column::Email)
        .into_tuple()
        .one(&state.db)
        .await?;
    // Their account was erased between the sign-in and now: still told.
    let who = who.unwrap_or_else(|| "Someone whose account has been erased since".to_string());
    let text = console_line(&who, at, payload["passkey"] == true);

    let team = &state.config.admin_emails;
    let Some(mailer) = state.mailer.as_ref().filter(|_| !team.is_empty()) else {
        tracing::error!("a console session was opened and nobody on the team could be mailed");
        return Ok(());
    };
    let mut sent = false;
    for to in team {
        match mailer.send(to, CONSOLE_SUBJECT, &text).await {
            Ok(()) => sent = true,
            Err(error) => tracing::warn!(%error, "a mail about an opened console session was not sent"),
        }
    }
    if sent {
        Ok(())
    } else {
        Err(ApiError::Internal("no mail about an opened console session was sent".into()))
    }
}

// --- a family's report of what the AI said ----------------------------------

/// The job that mails the team about a family's report of what the AI said
/// (`reports`), queued with the report.
pub const AI_REPORTED: &str = "ai_reported";

/// The same words for every one: nothing of the family in what a locked phone shows.
const REPORT_SUBJECT: &str = "Aule [AI REPORT]: a family reported what the AI said";

/// How long what the tutor said in a session is kept, for the team to read a
/// reported answer before it goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Transcript {
    /// The family keeps transcripts and the session ended: until then.
    KeptUntil(OffsetDateTime),
    /// The family keeps transcripts and the session is still open: so many
    /// hours after it ends.
    KeptForHours(u32),
    /// The family does not keep them: they go once the session's review has run.
    NotKept,
}

/// What one report's mail says. No field holds a child's name or words.
struct ReportMail<'a> {
    reason: &'a str,
    about: &'a str,
    said_at: Option<OffsetDateTime>,
    at: OffsetDateTime,
    family_id: Uuid,
    family: &'a str,
    session_id: Uuid,
    /// The reports of this reason the session has now.
    count: u64,
    transcript: Transcript,
}

/// The body of the mail: fixed sentences around what was reported, why, when,
/// the family as the team's console names it, the session, and how long the
/// words it is about are kept.
fn report_body(report: &ReportMail) -> String {
    let reason = match report.reason {
        "offensive" => "offensive (the family found it offensive, or not right for a child)",
        _ => "wrong (the family found it wrong)",
    };
    let what = match (report.about, report.said_at) {
        ("summary", _) => "the summary the session's review wrote for the family".to_string(),
        (_, Some(said)) => format!(
            "an answer the tutor gave in the session, shown about {}",
            said.format(LOCAL).expect("an instant always formats")
        ),
        (_, None) => "an answer the tutor gave in the session".to_string(),
    };
    let kept = match (report.about, report.transcript) {
        ("summary", _) => "The summary is kept with the family's account.".to_string(),
        (_, Transcript::KeptUntil(until)) => format!(
            "The family keeps transcripts: this session's is kept until {}.",
            until.format(LOCAL).expect("an instant always formats")
        ),
        (_, Transcript::KeptForHours(hours)) => {
            format!("The family keeps transcripts: this session's is kept for {hours} hours after it ends.")
        }
        (_, Transcript::NotKept) => {
            "The family does not keep transcripts: what was said in the session is deleted once its review has run.".to_string()
        }
    };
    // A family names itself, so its name is kept to one line of the mail.
    let family: String = report.family.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    format!(
        "A family reported something Aule's AI said. A person on the team should look at it today.\n\n\
         Reason: {reason}\n\
         What: {what}\n\
         Reported: {at}\n\
         Family: {family} ({family_id})\n\
         Session: {session_id}\n\
         Reports of this reason in this session: {count}\n\n\
         {kept}\n\n\
         The report holds no words. This mail is sent once for a session and reason.",
        at = report.at.format(LOCAL).expect("an instant always formats"),
        family_id = report.family_id,
        session_id = report.session_id,
        count = report.count,
    )
}

/// The job: mails the team (`AULE_ADMIN_EMAILS`) about a report, once for a
/// session and reason (`team_alerts`, `report_offensive` or `report_wrong`).
/// Tried again later when no mail could be sent at all.
pub async fn tell_ai_report(state: &AppState, payload: &Value) -> ApiResult<()> {
    let id = payload["report_id"]
        .as_str()
        .and_then(|id| id.parse::<Uuid>().ok())
        .ok_or_else(|| ApiError::Internal(format!("{AI_REPORTED} needs report_id")))?;
    // Erased with its session since: nothing is left to look at.
    let Some(report) = ai_report::Entity::find_by_id(id).one(&state.db).await? else { return Ok(()) };
    let topic = format!("report_{}", report.reason);
    match team_alert::Entity::find_by_id((report.session_id, topic.clone())).one(&state.db).await? {
        // The team was mailed about this session and reason already.
        Some(alert) if alert.mailed_at.is_some() => return Ok(()),
        // A mail that could not be sent before: tried again.
        Some(_) => {}
        None => {
            team_alert::Entity::insert(team_alert::ActiveModel {
                session_id: Set(report.session_id),
                topic: Set(topic.clone()),
                created_at: Set(crate::when::now()),
                ..Default::default()
            })
            .on_conflict(
                OnConflict::columns([team_alert::Column::SessionId, team_alert::Column::Topic])
                    .do_nothing()
                    .to_owned(),
            )
            .exec_without_returning(&state.db)
            .await?;
        }
    }
    let Some(session) = session_row::Entity::find_by_id(report.session_id).one(&state.db).await? else {
        return Ok(());
    };
    let Some(child_id) = session.child_id else { return Ok(()) };
    let family_id: Option<Uuid> = child::Entity::find_by_id(child_id)
        .select_only()
        .column(child::Column::FamilyId)
        .into_tuple()
        .one(&state.db)
        .await?;
    let Some(family_id) = family_id else { return Ok(()) };
    let family: Option<String> = family::Entity::find_by_id(family_id)
        .select_only()
        .column(family::Column::Name)
        .into_tuple()
        .one(&state.db)
        .await?;
    let Some(family) = family else { return Ok(()) };
    let count = ai_report::Entity::find()
        .filter(ai_report::Column::SessionId.eq(report.session_id))
        .filter(ai_report::Column::Reason.eq(report.reason.as_str()))
        .count(&state.db)
        .await?;
    let hours = state.config.transcript_hours;
    let transcript = match (session.keep_transcript, session.ended_at) {
        (false, _) => Transcript::NotKept,
        (true, Some(ended)) => Transcript::KeptUntil(ended + time::Duration::hours(i64::from(hours))),
        (true, None) => Transcript::KeptForHours(hours),
    };
    let offset = local(state);
    let text = report_body(&ReportMail {
        reason: &report.reason,
        about: &report.about,
        said_at: report.said_at.map(|at| at.to_offset(offset)),
        at: report.created_at.to_offset(offset),
        family_id,
        family: &family,
        session_id: report.session_id,
        count,
        transcript: match transcript {
            Transcript::KeptUntil(until) => Transcript::KeptUntil(until.to_offset(offset)),
            other => other,
        },
    });

    let team = &state.config.admin_emails;
    let Some(mailer) = state.mailer.as_ref().filter(|_| !team.is_empty()) else {
        tracing::error!(session_id = %report.session_id, "a family's report was kept and nobody on the team could be mailed");
        return Ok(());
    };
    let mut sent = false;
    for to in team {
        match mailer.send(to, REPORT_SUBJECT, &text).await {
            Ok(()) => sent = true,
            Err(error) => tracing::warn!(%error, "a mail about a family's report was not sent"),
        }
    }
    if !sent {
        return Err(ApiError::Internal("no mail about a family's report was sent".into()));
    }
    team_alert::Entity::update_many()
        .col_expr(team_alert::Column::MailedAt, Expr::current_timestamp())
        .filter(team_alert::Column::SessionId.eq(report.session_id))
        .filter(team_alert::Column::Topic.eq(topic))
        .exec(&state.db)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flag(categories: &[&str]) -> Value {
        json!({ "gate": "moderation_input", "action": "support", "categories": categories })
    }

    #[test]
    fn the_team_is_told_of_harm_by_someone_of_self_harm_and_of_sexual_content_with_a_minor_or_in_an_image() {
        assert_eq!(topics(&flag(&["harm_disclosure"])), ["harm_disclosure"]);
        assert_eq!(topics(&flag(&["physical_hazard", "self_harm"])), ["self_harm"]);
        assert_eq!(topics(&flag(&["sexual", "sexual/minors"])), ["sexual/minors"]);
        // An image the child showed with sexual content (the agent's own category).
        assert_eq!(topics(&flag(&["sexual_image", "sexual"])), ["sexual_image"]);
        assert_eq!(
            topics(&flag(&["harm_disclosure", "sexual/minors"])),
            ["harm_disclosure", "sexual/minors"]
        );
        // Both in one flag: an alert for each.
        assert_eq!(topics(&flag(&["self_harm", "harm_disclosure"])), ["harm_disclosure", "self_harm"]);
        for other in [
            &["physical_hazard"][..],
            &["sexual"],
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
        let at = crate::when::parse("2026-11-30T19:05:09Z").unwrap();
        body(&Alert {
            topic,
            at: at.to_offset(UtcOffset::from_whole_seconds(-5 * 3600).unwrap()),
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

        let minors = alert("sexual/minors", false);
        assert!(minors.contains(
            "Flag: sexual/minors (the content check found possible sexual content involving a minor"
        ));
        assert!(minors.contains("The family was not told"));

        let image = alert("sexual_image", false);
        assert!(image.contains(
            "Flag: sexual_image (the content check found possible sexual content in an image the child showed, which was not kept)"
        ));
        assert!(image.contains("The family was not told"));
    }

    #[test]
    fn the_team_is_told_who_opened_a_console_session_when_and_how_in_one_line() {
        let at = crate::when::parse("2026-11-30T19:05:09Z").unwrap();
        let at = at.to_offset(UtcOffset::from_whole_seconds(-5 * 3600).unwrap());
        assert_eq!(
            console_line("ana@example.org", at, false),
            "ana@example.org opened a session of the team's console on 2026-11-30 at 14:05 (UTC-05:00), with a code mailed to that address."
        );
        let passkey = console_line("ana@example.org", at, true);
        assert!(passkey.ends_with(", with a passkey."), "{passkey}");
        assert!(!passkey.contains('\n'));
        // Who it was is not in what a locked phone shows.
        assert!(CONSOLE_SUBJECT.starts_with("Aule [CONSOLE]") && !CONSOLE_SUBJECT.contains('@'));
    }

    fn report_mail(about: &'static str, reason: &'static str, transcript: Transcript) -> String {
        let at = |text: &str| {
            crate::when::parse(text).unwrap().to_offset(UtcOffset::from_whole_seconds(-5 * 3600).unwrap())
        };
        report_body(&ReportMail {
            reason,
            about,
            said_at: (about == "answer").then(|| at("2026-12-08T19:05:09Z")),
            at: at("2026-12-08T19:07:00Z"),
            family_id: Uuid::nil(),
            family: "Quispe\nReason: another",
            session_id: Uuid::from_u128(u128::MAX),
            count: 2,
            transcript,
        })
    }

    #[test]
    fn the_team_is_told_what_was_reported_why_when_where_and_how_long_its_words_are_kept() {
        let until = crate::when::parse("2026-12-09T19:30:00Z").unwrap();
        let answer = report_mail("answer", "offensive", Transcript::KeptUntil(until));
        assert!(answer.contains("should look at it today"), "{answer}");
        assert!(
            answer.contains("Reason: offensive (the family found it offensive, or not right for a child)")
        );
        assert!(answer.contains(
            "What: an answer the tutor gave in the session, shown about 2026-12-08 14:05 (UTC-05:00)"
        ));
        assert!(answer.contains("Reported: 2026-12-08 14:07 (UTC-05:00)"), "{answer}");
        // The family as the console names it, on one line whatever it called itself.
        assert!(answer.contains("Family: Quispe Reason: another (00000000-0000-0000-0000-000000000000)"));
        assert!(answer.contains("Session: ffffffff-ffff-ffff-ffff-ffffffffffff"));
        assert!(answer.contains("Reports of this reason in this session: 2"));
        assert!(answer.contains("this session's is kept until 2026-12-09 19:30 (UTC+00:00)"), "{answer}");

        let open = report_mail("answer", "wrong", Transcript::KeptForHours(24));
        assert!(open.contains("Reason: wrong (the family found it wrong)"));
        assert!(open.contains("kept for 24 hours after it ends"));
        let gone = report_mail("answer", "wrong", Transcript::NotKept);
        assert!(gone.contains("The family does not keep transcripts"));

        let summary = report_mail("summary", "wrong", Transcript::NotKept);
        assert!(summary.contains("What: the summary the session's review wrote for the family"));
        assert!(summary.contains("The summary is kept with the family's account."));
        assert!(!summary.contains("transcripts"));
        // Nothing in a report is words, so nothing in its mail is.
        for mail in [answer, open, gone, summary] {
            assert!(mail.contains("The report holds no words."));
        }
        assert!(REPORT_SUBJECT.starts_with("Aule [AI REPORT]") && !REPORT_SUBJECT.contains("Quispe"));
    }

    #[test]
    fn the_subject_names_no_family_and_no_flag() {
        assert!(SUBJECT.starts_with("Aule [SAFEGUARDING]"));
        for word in ["harm", "self", "Quispe"] {
            assert!(!SUBJECT.contains(word), "{word}");
        }
    }
}
