//! A signed capability that can only turn off one guardian's emails: all of
//! them, or the reminders of a class alone, as it was signed for (`Purpose`). It
//! cannot sign in, read family data, or change anyone else's preferences.

use axum::{Json, extract::State, http::StatusCode};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, sea_query::Expr};
use serde::Deserialize;
use uuid::Uuid;

use crate::{
    devices::signed_by,
    entity::guardian,
    error::{ApiError, ApiResult},
    events,
    state::AppState,
};

const LIFETIME: i64 = 90 * 24 * 60 * 60;

/// What a token turns off. It is part of what is signed and not of what the
/// token says, so a token of one purpose never works for the other.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Purpose {
    EmailNotices,
    ClassReminders,
}

impl Purpose {
    const ALL: [Self; 2] = [Self::EmailNotices, Self::ClassReminders];

    fn signed(self, payload: &str) -> String {
        let purpose = match self {
            Self::EmailNotices => "aule:email-notices:unsubscribe:v1:",
            Self::ClassReminders => "aule:class-reminders:unsubscribe:v1:",
        };
        format!("{purpose}{payload}")
    }

    /// The guardian's setting that lets these mails be sent.
    pub(crate) fn setting(self) -> guardian::Column {
        match self {
            Self::EmailNotices => guardian::Column::NoticesByEmail,
            Self::ClassReminders => guardian::Column::ClassReminders,
        }
    }

    /// The settings its way out turns off. The one of every notice says no
    /// more notices by email, so it takes the reminders with it.
    fn turns_off(self) -> &'static [guardian::Column] {
        match self {
            Self::EmailNotices => &[guardian::Column::NoticesByEmail, guardian::Column::ClassReminders],
            Self::ClassReminders => &[guardian::Column::ClassReminders],
        }
    }

    /// The address of the page that turns it off with this token, and says so.
    pub(crate) fn page(self, public_url: &str, token: &str) -> String {
        let says = match self {
            Self::EmailNotices => "",
            Self::ClassReminders => "&for=classes",
        };
        format!("{public_url}/unsubscribe?token={token}{says}")
    }
}

pub fn token(secret: &str, purpose: Purpose, guardian: Uuid, language: &str, now: i64) -> String {
    let language = if language == "en" { "en" } else { "es" };
    let payload = format!("{}.{}.{language}", guardian.simple(), now + LIFETIME);
    let signature = events::signature(secret, purpose.signed(&payload).as_bytes());
    format!("{payload}.{}", signature.trim_start_matches("sha256="))
}

fn recipient(secret: &str, token: &str, now: i64) -> Option<(Purpose, Uuid)> {
    if token.len() > 160 {
        return None;
    }
    let (payload, signature) = token.rsplit_once('.')?;
    let purpose = Purpose::ALL
        .into_iter()
        .find(|purpose| signed_by(secret.as_bytes(), purpose.signed(payload).as_bytes(), signature))?;
    let mut parts = payload.split('.');
    let guardian = parts.next()?.parse().ok()?;
    let expires: i64 = parts.next()?.parse().ok()?;
    if !matches!(parts.next(), Some("es" | "en"))
        || parts.next().is_some()
        || expires <= now
        || expires > now + LIFETIME
    {
        return None;
    }
    Some((purpose, guardian))
}

#[derive(Deserialize)]
pub struct Input {
    token: String,
}

pub async fn unsubscribe(State(state): State<AppState>, Json(body): Json<Input>) -> ApiResult<StatusCode> {
    let (purpose, id) =
        recipient(&state.config.admin_token, &body.token, crate::when::now().unix_timestamp())
            .ok_or_else(|| ApiError::bad_request("the unsubscribe link is invalid or expired"))?;
    let mut opt_out = guardian::Entity::update_many().filter(guardian::Column::Id.eq(id));
    for setting in purpose.turns_off() {
        opt_out = opt_out.col_expr(*setting, Expr::value(false));
    }
    opt_out.exec(&state.db).await?;
    // Already opted out or erased: no account information is revealed.
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_capability_is_scoped_signed_and_expires() {
        let id = Uuid::new_v4();
        let now = 1_800_000_000;
        let signed = token("test-key", Purpose::EmailNotices, id, "en", now);
        assert_eq!(recipient("test-key", &signed, now), Some((Purpose::EmailNotices, id)));
        assert_eq!(recipient("other-key", &signed, now), None);
        assert_eq!(recipient("test-key", &signed, now + LIFETIME), None);
        assert_eq!(recipient("test-key", &signed, now - 1), None);
        assert_eq!(recipient("test-key", &signed.replace(".en.", ".es."), now), None);
        let other = signed.replacen(&id.simple().to_string(), &Uuid::new_v4().simple().to_string(), 1);
        assert_eq!(recipient("test-key", &other, now), None);
        let payload = format!("{}.{}.en", id.simple(), now + LIFETIME);
        let wrong_purpose = format!("{payload}.{}", events::signature("test-key", payload.as_bytes()));
        assert_eq!(recipient("test-key", &wrong_purpose, now), None);
    }

    #[test]
    fn a_token_turns_off_only_what_it_was_signed_for() {
        use guardian::Column::{ClassReminders, NoticesByEmail};
        let (id, now) = (Uuid::new_v4(), 1_800_000_000);
        let [notices, classes] = Purpose::ALL.map(|purpose| token("test-key", purpose, id, "es", now));
        assert_eq!(recipient("test-key", &notices, now), Some((Purpose::EmailNotices, id)));
        assert_eq!(recipient("test-key", &classes, now), Some((Purpose::ClassReminders, id)));
        // They say the same: only the signature tells them apart.
        let payload = |token: &str| token.rsplit_once('.').unwrap().0.to_string();
        assert_eq!(payload(&notices), payload(&classes));
        assert_ne!(notices, classes);
        assert!(matches!(Purpose::EmailNotices.turns_off(), [NoticesByEmail, ClassReminders]));
        assert!(matches!(Purpose::ClassReminders.turns_off(), [ClassReminders]));
    }
}
