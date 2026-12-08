//! One error type for the API. Every failure answers with the same JSON shape,
//! `{"error": {"code": "...", "message": "..."}}`, and nothing internal leaks.

use axum::Json;
use axum::http::StatusCode;
use axum::http::header::RETRY_AFTER;
use axum::response::{IntoResponse, Response};
use serde_json::json;

use crate::typed::{NAME_MIN, Spoken, Unfit};

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("{0}")]
    BadRequest(String),
    #[error("missing or wrong credentials")]
    Unauthorized,
    #[error("{0}")]
    Forbidden(&'static str),
    #[error("{0} not found")]
    NotFound(&'static str),
    #[error("{0}")]
    Conflict(&'static str),
    #[error("{0}")]
    Unavailable(&'static str),
    /// It existed and is over for good: asking again will not bring it back.
    #[error("{0}")]
    Gone(&'static str),
    /// The family's plan has no session left now; says which limit, for the page.
    #[error("{0}")]
    PlanLimit(&'static str),
    /// As many sessions are open as the service holds (`plans::hold`): nothing
    /// about the caller, and worth another try in a few minutes.
    #[error("Aule is full right now; try again in a few minutes")]
    Full,
    /// The child already has a session open (`plans::one_at_a_time`): theirs
    /// to go on with or to end, not a failure of the service.
    #[error("this child already has a session open: go on with it, or end it before starting another")]
    SessionOpen,
    /// A child's name the tutor would not say to a child (`names`).
    #[error("this name cannot be used: choose another")]
    NameRefused,
    /// A name the tutor says that, once cleaned, has what a name does not
    /// have, or is too short or too long (`typed::name`).
    #[error("{}", unfit_name(.0, .1))]
    NameInvalid(Spoken, Unfit),
    /// A family whose names were refused often in a short while waits this
    /// many seconds before another is read (`name_readings`).
    #[error("names were refused too often: wait before trying another")]
    NameWait(u64),
    /// A family's names were read as often as a day allows: another can be
    /// read in this many seconds (`name_readings`).
    #[error("this family's names were read as often as a day allows: try again later")]
    NameDayUsed(u64),
    /// One client asked for more than it may in the time it has.
    #[error("{0}")]
    TooMany(&'static str),
    #[error("internal error")]
    Internal(String),
}

impl ApiError {
    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::BadRequest(message.into())
    }

    fn parts(&self) -> (StatusCode, &'static str) {
        match self {
            Self::BadRequest(_) => (StatusCode::BAD_REQUEST, "bad_request"),
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized"),
            Self::Forbidden(_) => (StatusCode::FORBIDDEN, "forbidden"),
            Self::NotFound(_) => (StatusCode::NOT_FOUND, "not_found"),
            Self::Conflict(_) => (StatusCode::CONFLICT, "conflict"),
            Self::Unavailable(_) => (StatusCode::SERVICE_UNAVAILABLE, "unavailable"),
            Self::Gone(_) => (StatusCode::GONE, "gone"),
            Self::PlanLimit(_) => (StatusCode::PAYMENT_REQUIRED, "plan_limit"),
            Self::Full => (StatusCode::SERVICE_UNAVAILABLE, "service_full"),
            Self::SessionOpen => (StatusCode::CONFLICT, "session_open"),
            Self::NameRefused => (StatusCode::UNPROCESSABLE_ENTITY, "name_refused"),
            Self::NameInvalid(Spoken::Child, _) => (StatusCode::UNPROCESSABLE_ENTITY, "name_invalid"),
            Self::NameInvalid(Spoken::Tutor, _) => (StatusCode::UNPROCESSABLE_ENTITY, "tutor_name_invalid"),
            Self::NameWait(_) => (StatusCode::TOO_MANY_REQUESTS, "name_wait"),
            Self::NameDayUsed(_) => (StatusCode::TOO_MANY_REQUESTS, "name_day_used"),
            Self::TooMany(_) => (StatusCode::TOO_MANY_REQUESTS, "too_many_requests"),
            Self::Internal(_) => (StatusCode::INTERNAL_SERVER_ERROR, "internal"),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code) = self.parts();
        if let Self::Internal(detail) = &self {
            // The detail stays in the log; it may name tables or providers.
            tracing::error!(error = %detail, "request failed");
        }
        let body = Json(json!({ "error": { "code": code, "message": self.to_string() } }));
        match self {
            // A session lasts minutes, so a place is not free in seconds.
            Self::Full => (status, [(RETRY_AFTER, FULL_RETRY_SECONDS)], body).into_response(),
            Self::NameWait(seconds) | Self::NameDayUsed(seconds) => {
                (status, [(RETRY_AFTER, seconds.to_string())], body).into_response()
            }
            _ => (status, body).into_response(),
        }
    }
}

/// What a name that does not fit lacks, said for the field it came in.
fn unfit_name(spoken: &Spoken, unfit: &Unfit) -> String {
    match unfit {
        Unfit::Characters => format!(
            "{} may only have letters, with one space, hyphen or apostrophe between words: no digits or symbols",
            spoken.field()
        ),
        Unfit::Length => format!("{} must have {NAME_MIN} to {} characters", spoken.field(), spoken.max()),
    }
}

/// What a caller refused because the service is full is told to wait, in seconds.
const FULL_RETRY_SECONDS: &str = "120";

impl From<sea_orm::DbErr> for ApiError {
    fn from(error: sea_orm::DbErr) -> Self {
        match error {
            sea_orm::DbErr::RecordNotFound(_) => Self::NotFound("record"),
            other => Self::Internal(other.to_string()),
        }
    }
}

pub type ApiResult<T> = Result<T, ApiError>;
