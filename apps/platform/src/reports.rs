//! What a family reports of what Aule's AI said: an answer the tutor gave in a
//! session, or the summary a session's review wrote for the family, as
//! offensive or wrong. Google Play's AI-Generated Content policy asks an app
//! that makes content with AI to let people report offensive output without
//! leaving it, and to use the reports in its filtering; Apple's App Review
//! Guidelines (1.2) ask for a way to report and a timely answer. The report is
//! kept (`ai_report`) and the team is mailed the same day
//! (`alerts::tell_ai_report`), once for a session and reason.
//!
//! A report holds no words: which session, what, why and about when. What the
//! tutor said stays only where it was already kept, for as long as it was.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use sea_orm::ActiveValue::Set;
use sea_orm::{ColumnTrait, EntityTrait, PaginatorTrait, QueryFilter, TransactionTrait};
use serde::Deserialize;
use serde_json::{Value, json};
use time::Duration;
use uuid::Uuid;

use crate::auth::{Caller, Guardian, Input};
use crate::entity::{ai_report, session_review};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// What can be reported: an answer the tutor gave in the session, or the
/// summary the session's review wrote for the family.
pub const ABOUT: [&str; 2] = ["answer", "summary"];
/// Why: offensive, or not right for a child; or wrong.
pub const REASONS: [&str; 2] = ["offensive", "wrong"];
/// The most reports one session keeps: more is a page that went wrong, not a family.
pub const MOST_PER_SESSION: u64 = 20;
/// The longest ago an answer can have been shown and still be dated: a day.
const MOST_SECONDS_AGO: i64 = 24 * 60 * 60;

#[derive(Deserialize)]
pub struct ReportInput {
    about: String,
    reason: String,
    /// An answer: how many seconds ago the page showed it. The page's clock
    /// may be wrong; how long ago, by that clock, is not. Left out, the
    /// report is kept without a time rather than dated now.
    #[serde(default)]
    shown_seconds_ago: Option<i64>,
}

/// About when an answer shown `ago` seconds before `now` was said, never
/// before its session began. None when `ago` is not from 0 to a day.
pub fn said_at(
    now: time::OffsetDateTime,
    ago: i64,
    session_began: time::OffsetDateTime,
) -> Option<time::OffsetDateTime> {
    (0..=MOST_SECONDS_AGO).contains(&ago).then(|| (now - Duration::seconds(ago)).max(session_began))
}

/// `POST /v1/sessions/{id}/reports`: a guardian of the session's child reports
/// one thing the AI said. Answers `201` with the report's id.
pub async fn report(
    guardian: Guardian,
    State(state): State<AppState>,
    Path(session_id): Path<Uuid>,
    Input(body): Input<ReportInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let about = ABOUT
        .into_iter()
        .find(|about| *about == body.about)
        .ok_or_else(|| ApiError::bad_request("about must be answer or summary"))?;
    let reason = REASONS
        .into_iter()
        .find(|reason| *reason == body.reason)
        .ok_or_else(|| ApiError::bad_request("reason must be offensive or wrong"))?;
    let caller = Caller::Guardian { id: guardian.id, family_id: guardian.family_id };
    let session = crate::sessions::owned_session(&state, &caller, session_id).await?;
    let now = crate::when::now();
    let said = if about == "answer" {
        body.shown_seconds_ago
            .map(|ago| {
                said_at(now, ago, session.created_at)
                    .ok_or_else(|| ApiError::bad_request("shown_seconds_ago must be from 0 to 86400"))
            })
            .transpose()?
    } else {
        // A summary is reported once the review has written it.
        session_review::Entity::find_by_id(session_id)
            .one(&state.db)
            .await?
            .ok_or(ApiError::NotFound("summary"))?;
        None
    };

    let txn = state.db.begin().await?;
    let kept =
        ai_report::Entity::find().filter(ai_report::Column::SessionId.eq(session_id)).count(&txn).await?;
    if kept >= MOST_PER_SESSION {
        return Err(ApiError::TooMany("this session has been reported as often as it can be"));
    }
    let id = Uuid::now_v7();
    ai_report::Entity::insert(ai_report::ActiveModel {
        id: Set(id),
        session_id: Set(session_id),
        about: Set(about.to_string()),
        reason: Set(reason.to_string()),
        said_at: Set(said),
        created_at: Set(now),
    })
    .exec_without_returning(&txn)
    .await?;
    // The team's mail is a job of the same transaction: it goes out even if
    // the platform stops right after, and the family does not wait for it.
    crate::jobs::enqueue(&txn, crate::alerts::AI_REPORTED, &json!({ "report_id": id })).await?;
    txn.commit().await?;
    tracing::info!(%session_id, about, reason, "a family reported what the AI said");
    Ok((StatusCode::CREATED, Json(json!({ "id": id }))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_is_dated_by_how_long_ago_the_page_showed_it_never_before_its_session() {
        let now = crate::when::parse("2026-12-08T15:00:00Z").unwrap();
        let began = crate::when::parse("2026-12-08T14:40:00Z").unwrap();
        assert_eq!(said_at(now, 0, began), Some(now));
        assert_eq!(said_at(now, 90, began), crate::when::parse("2026-12-08T14:58:30Z"));
        // A page whose session began earlier than it says: the session's start.
        assert_eq!(said_at(now, 3600, began), Some(began));
        for refused in [-1, MOST_SECONDS_AGO + 1, i64::MAX, i64::MIN] {
            assert_eq!(said_at(now, refused, began), None, "{refused}");
        }
    }
}
