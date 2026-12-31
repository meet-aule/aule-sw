//! Remind a family, half an hour before, that a student has class today
//! (`class_days`): once for each class, with the students of one hour
//! together, by email and in the browsers a guardian asked for it in
//! (`push::browsers`). It is no row of `notices`: once the class starts there
//! is nothing left to tell.

use std::collections::BTreeMap;

use sea_orm::TransactionTrait;
use time::{OffsetDateTime, Time};
use uuid::Uuid;

use super::{greeted, links, recipients, way_out};
use crate::class_days::{self, Reminder};
use crate::config::Mail;
use crate::entity::guardian;
use crate::error::{ApiError, ApiResult};
use crate::families::{Child, find_child};
use crate::mail::{Button, Link, Mailer, NoticeLinks};
use crate::plans;
use crate::push::browsers;
use crate::signin::given_name;
use crate::state::AppState;
use crate::unsubscribe::Purpose;

/// Sends the reminders that are due now. A mail that fails is not sent again:
/// its reminder was claimed before, so that no family gets it twice.
pub async fn tell_class_days(state: &AppState, now: OffsetDateTime) -> ApiResult<()> {
    let (Some(mailer), Some(settings)) = (&state.mailer, &state.config.mail) else { return Ok(()) };
    let mut due: BTreeMap<(Uuid, Time), Vec<(Reminder, Child)>> = BTreeMap::new();
    for reminder in class_days::reminders(&state.db, now).await? {
        let child = match find_child(&state.db, reminder.plan.child_id).await {
            Ok(child) => child,
            // Erased since the plans were read, and the plan with them.
            Err(ApiError::NotFound(_)) => continue,
            Err(error) => return Err(error),
        };
        due.entry((child.family_id, reminder.plan.time)).or_default().push((reminder, child));
    }
    for ((family_id, time), students) in due {
        // One family's trouble must not leave the others without theirs.
        if let Err(error) = remind(state, mailer.as_ref(), settings, family_id, time, students, now).await {
            tracing::error!(%family_id, %error, "a family could not be reminded of a class");
        }
    }
    Ok(())
}

async fn remind(
    state: &AppState,
    mailer: &dyn Mailer,
    settings: &Mail,
    family_id: Uuid,
    time: Time,
    due: Vec<(Reminder, Child)>,
    now: OffsetDateTime,
) -> ApiResult<()> {
    let recipients = recipients(state, Purpose::ClassReminders, family_id).await?;
    // A browser's switch is its own: it does not turn off with the mail's.
    let addresses = match &state.browsers {
        Some(_) => browsers::of_family(&state.db, family_id).await?,
        None => Vec::new(),
    };
    if recipients.is_empty() && addresses.is_empty() {
        return Ok(());
    }
    let mut ready = Vec::new();
    for (reminder, child) in due {
        match plans::admit(state, &child, now).await {
            Ok(_) => ready.push((reminder, child)),
            // The family could not start the class it would be reminded of.
            Err(ApiError::PlanLimit(_)) => {}
            Err(error) => return Err(error),
        }
    }
    // Together: a second worker waits for the first of them, and then finds
    // them all taken, so the family's one mail is not split in two.
    let txn = state.db.begin().await?;
    let mut students = Vec::new();
    let mut starts_in = std::time::Duration::ZERO;
    for (reminder, child) in ready {
        if class_days::claim(&txn, &reminder, now).await? {
            students.push(child);
            starts_in = reminder.starts_in(now);
        }
    }
    txn.commit().await?;
    if students.is_empty() {
        return Ok(());
    }
    let names: Vec<&str> = students.iter().map(|child| child.nickname.as_str()).collect();
    for recipient in &recipients {
        let language = &recipient.language;
        let (title, body) = text(language, &names, time);
        let body = greeted(language, given_name(&recipient.name, &recipient.email), &body);
        let links = class_links(state, recipient, settings, &students);
        if let Err(error) = mailer.send_notice(&recipient.email, &title, &body, &links).await {
            tracing::warn!(%family_id, %error, "a class day reminder was not emailed");
        }
    }
    if let Some(browsers) = &state.browsers {
        browsers::wake_all(&state.db, browsers.as_ref(), &addresses, starts_in).await?;
    }
    Ok(())
}

/// The mail's subject and what it says under the greeting.
fn text(language: &str, students: &[&str], time: Time) -> (String, String) {
    let who = joined(language, students);
    let (hour, minute) = (time.hour(), time.minute());
    let (morning, twelfth) = (hour < 12, if hour % 12 == 0 { 12 } else { hour % 12 });
    if language == "en" {
        let has = if students.len() == 1 { "has" } else { "have" };
        let half = if morning { "a.m." } else { "p.m." };
        (format!("{who} {has} class today"), format!("It is at {twelfth}:{minute:02} {half}"))
    } else {
        let at = if twelfth == 1 { "a la" } else { "a las" };
        let half = if morning { "a. m." } else { "p. m." };
        (format!("Hoy toca clase con {who}"), format!("Es {at} {twelfth}:{minute:02} {half}"))
    }
}

/// "Lucía, Mateo y Ana".
fn joined(language: &str, names: &[&str]) -> String {
    let Some((last, others)) = names.split_last() else { return String::new() };
    if others.is_empty() {
        return last.to_string();
    }
    let and = match language {
        "en" => "and",
        // «Mateo e Inés»: before the sound of an i, unless it opens a diphthong.
        _ if starts_with_i(last) => "e",
        _ => "y",
    };
    format!("{} {and} {last}", others.join(", "))
}

fn starts_with_i(name: &str) -> bool {
    let name = name.to_lowercase();
    let mut letters = name.strip_prefix('h').unwrap_or(&name).chars();
    matches!(letters.next(), Some('i' | 'í')) && !letters.next().is_some_and(|next| "aeouáéóú".contains(next))
}

/// The button opens Aule; under it, where the days are changed and the way
/// out of these reminders alone.
fn class_links(
    state: &AppState,
    recipient: &guardian::Model,
    settings: &Mail,
    students: &[Child],
) -> NoticeLinks {
    let (change, stop) = match recipient.language.as_str() {
        "en" => ("Change the days", "Stop class reminders"),
        _ => ("Cambiar los días", "No recordarme las clases"),
    };
    // The days are one student's: with two, the family picks one at home.
    let days = match students {
        [student] => format!("{}/?page=days&student={}", settings.public_url, student.id),
        _ => format!("{}/", settings.public_url),
    };
    NoticeLinks {
        button: Button::COPPER,
        also: Some(Link { label: change.into(), url: days }),
        unsubscribe: way_out(state, Purpose::ClassReminders, recipient, settings),
        unsubscribe_label: Some(stop.into()),
        ..links(state, recipient, settings)
    }
}

#[cfg(test)]
mod tests {
    use time::macros::time;

    use super::*;

    #[test]
    fn the_mail_says_who_has_class_and_at_what_time_in_both_languages() {
        let (title, body) = text("es", &["Lucía"], time!(17:00));
        assert_eq!((title.as_str(), body.as_str()), ("Hoy toca clase con Lucía", "Es a las 5:00 p. m."));
        let (title, body) = text("en", &["Lucía"], time!(17:00));
        assert_eq!((title.as_str(), body.as_str()), ("Lucía has class today", "It is at 5:00 p.m."));
        assert_eq!(text("es", &["Lucía", "Mateo"], time!(17:00)).0, "Hoy toca clase con Lucía y Mateo");
        assert_eq!(text("en", &["Lucía", "Mateo"], time!(17:00)).0, "Lucía and Mateo have class today");
    }

    #[test]
    fn the_hour_is_said_as_a_clock_of_twelve_hours() {
        for (time, spanish, english) in [
            (time!(5:00), "Es a las 5:00 a. m.", "It is at 5:00 a.m."),
            (time!(11:59), "Es a las 11:59 a. m.", "It is at 11:59 a.m."),
            (time!(12:00), "Es a las 12:00 p. m.", "It is at 12:00 p.m."),
            (time!(13:05), "Es a la 1:05 p. m.", "It is at 1:05 p.m."),
            (time!(22:00), "Es a las 10:00 p. m.", "It is at 10:00 p.m."),
        ] {
            assert_eq!(text("es", &["Lucía"], time).1, spanish);
            assert_eq!(text("en", &["Lucía"], time).1, english);
        }
    }

    #[test]
    fn several_students_are_named_as_one_would_say_them() {
        assert_eq!(joined("es", &["Lucía", "Mateo", "Ana"]), "Lucía, Mateo y Ana");
        assert_eq!(joined("en", &["Lucía", "Mateo", "Ana"]), "Lucía, Mateo and Ana");
        for (name, and) in [("Inés", "e"), ("Íñigo", "e"), ("Hilda", "e"), ("Iago", "y"), ("Hugo", "y")] {
            assert_eq!(joined("es", &["Mateo", name]), format!("Mateo {and} {name}"));
            assert_eq!(joined("en", &["Mateo", name]), format!("Mateo and {name}"));
        }
    }
}
