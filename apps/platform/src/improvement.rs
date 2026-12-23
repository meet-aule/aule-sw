//! What is said in a session, kept longer to find errors and teach better:
//! `HOURS` after it ends, without the student's name. Only where a guardian
//! said yes to exactly that, or in the team's own test families, which are the
//! ones no quota counts; there a guardian's no is a no too. Nothing here trains
//! a model, and no route returns the text.
use axum::Json;
use axum::extract::{Path, State};
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseTransaction, DbBackend, DbErr, EntityTrait,
    QueryFilter, QueryOrder, QuerySelect, Statement, TransactionTrait,
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::auth::{Guardian, Input};
use crate::config::Config;
use crate::entity::{child, improvement_consent, session};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const VERSION: &str = "playground-improvement-v1";
/// 30 days.
pub(crate) const HOURS: u32 = 720;
/// What stands in the place of the student's name. No letters: it is never
/// taken for a name itself.
const NO_NAME: &str = "***";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Choice {
    granted: bool,
    policy_version: String,
    locale: String,
}

fn own_child(guardian: &Guardian, id: Uuid) -> sea_orm::Select<child::Entity> {
    child::Entity::find_by_id(id).filter(child::Column::FamilyId.eq(guardian.family_id))
}

/// The guardian's last answer for this child, none while never asked.
async fn answered(db: &impl ConnectionTrait, child_id: Uuid) -> Result<Option<bool>, DbErr> {
    improvement_consent::Entity::find()
        .filter(improvement_consent::Column::ChildId.eq(child_id))
        .order_by_desc(improvement_consent::Column::CreatedAt)
        .order_by_desc(improvement_consent::Column::Id)
        .select_only()
        .column(improvement_consent::Column::Granted)
        .into_tuple()
        .one(db)
        .await
}

/// Whether what this child says is kept to improve the product.
pub(crate) async fn kept(
    db: &impl ConnectionTrait,
    config: &Config,
    family_id: Uuid,
    child_id: Uuid,
) -> ApiResult<bool> {
    match answered(db, child_id).await? {
        Some(granted) => Ok(granted),
        None => crate::plans::quota_exempt(db, config, family_id).await,
    }
}

pub(crate) async fn read(
    guardian: Guardian,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    own_child(&guardian, id).one(&state.db).await?.ok_or(ApiError::NotFound("child"))?;
    let granted = kept(&state.db, &state.config, guardian.family_id, id).await?;
    Ok(Json(json!({ "granted": granted })))
}

pub(crate) async fn save(
    guardian: Guardian,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Input(choice): Input<Choice>,
) -> ApiResult<Json<Value>> {
    let txn = state.db.begin().await?;
    // The same lock a session's creation takes: a no reaches every session.
    own_child(&guardian, id).lock_exclusive().one(&txn).await?.ok_or(ApiError::NotFound("child"))?;
    let granted = choice.granted;
    record(&txn, &guardian, id, choice).await?;
    txn.commit().await?;
    Ok(Json(json!({ "granted": granted })))
}

/// Called inside the transaction that created or locked this guardian's child.
pub(crate) async fn record(
    txn: &DatabaseTransaction,
    guardian: &Guardian,
    id: Uuid,
    choice: Choice,
) -> ApiResult<()> {
    if !matches!(choice.locale.as_str(), "es-PE" | "en-GB") {
        return Err(ApiError::bad_request("unknown improvement consent locale"));
    }
    // Never require the latest version to withdraw a previous grant.
    if choice.granted && choice.policy_version != VERSION {
        return Err(ApiError::bad_request("unknown improvement consent text"));
    }
    let version = choice.policy_version.strip_prefix("playground-improvement-v").unwrap_or("");
    if !(1..=8).contains(&version.len()) || !version.bytes().all(|c| c.is_ascii_digit()) {
        return Err(ApiError::bad_request("invalid improvement consent version"));
    }
    if answered(txn, id).await? == Some(choice.granted) {
        return Ok(());
    }
    improvement_consent::ActiveModel {
        id: Set(Uuid::now_v7()),
        family_id: Set(guardian.family_id),
        child_id: Set(id),
        guardian_id: Set(guardian.id),
        granted: Set(choice.granted),
        policy_version: Set(choice.policy_version),
        locale: Set(choice.locale),
        created_at: Set(crate::when::now()),
    }
    .insert(txn)
    .await?;
    if !choice.granted {
        withdraw(txn, id).await?;
    }
    Ok(())
}

/// Deletes what was kept for this alone or for longer because of it. A session
/// still open goes on under the family's answer on transcripts.
async fn withdraw(txn: &DatabaseTransaction, child_id: Uuid) -> ApiResult<()> {
    txn.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "delete from session_turns using sessions
         where session_turns.session_id = sessions.id and sessions.child_id = $1
           and sessions.status = 'ended' and sessions.kept_to_improve",
        [child_id.into()],
    ))
    .await?;
    let transcripts = crate::families::current_consent(txn, child_id).await?["transcripts"];
    let mut update = session::Entity::update_many()
        .filter(session::Column::ChildId.eq(child_id))
        .filter(session::Column::KeptToImprove.eq(true))
        .col_expr(session::Column::KeptToImprove, Expr::value(false));
    if !transcripts {
        update = update.col_expr(session::Column::KeepTranscript, Expr::value(false));
    }
    update.exec(txn).await?;
    Ok(())
}

/// Takes the student's name out of what is kept to improve, once the session's
/// review has read it or its time has passed. A name said of somebody else, or
/// spelled another way, stays: the text is not anonymous.
pub(crate) async fn hide_names(db: &impl ConnectionTrait, unreviewed_hours: i32) -> Result<(), DbErr> {
    let ready = "sessions.status = 'ended' and sessions.kept_to_improve
        and (sessions.reviewed_at is not null or sessions.ended_at < now() - make_interval(hours => $1))";
    let children = db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "select distinct children.id, children.nickname from children
                 join sessions on sessions.child_id = children.id
                 where {ready} and exists (select 1 from session_turns where session_id = sessions.id)"
            ),
            [unreviewed_hours.into()],
        ))
        .await?;
    for row in children {
        let child_id: Uuid = row.try_get("", "id")?;
        let Some(name) = pattern(&row.try_get::<String>("", "nickname")?) else { continue };
        db.execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(
                "update session_turns set content = left(regexp_replace(content, $3, $4, 'g'), 4000)
                 from sessions
                 where session_turns.session_id = sessions.id and sessions.child_id = $2 and {ready}
                   and content ~ $3"
            ),
            [unreviewed_hours.into(), child_id.into(), name.into(), NO_NAME.into()],
        ))
        .await?;
    }
    Ok(())
}

/// A Postgres expression for the name and each of its words, whatever the
/// capitals and the accents: speech is written down with the accents a family
/// may have left out.
fn pattern(nickname: &str) -> Option<String> {
    let whole = nickname.trim();
    let mut names: Vec<&str> = vec![whole];
    names.extend(whole.split_whitespace());
    names.retain(|name| name.chars().filter(|c| c.is_alphanumeric()).count() > 1);
    names.sort_by_key(|name| std::cmp::Reverse(name.len()));
    names.dedup();
    let names: Vec<String> = names.into_iter().map(|name| name.chars().map(letter).collect()).collect();
    // Edges by what is next to the name, and not `\m`: a name may end in a sign.
    (!names.is_empty()).then(|| format!("(?<![[:alnum:]])({})(?![[:alnum:]])", names.join("|")))
}

fn letter(c: char) -> String {
    const ALIKE: [&str; 6] = ["aáàäâã", "eéèëê", "iíìïî", "oóòöôõ", "uúùüû", "nñ"];
    let lower = c.to_lowercase().next().unwrap_or(c);
    if let Some(alike) = ALIKE.iter().find(|alike| alike.contains(lower)) {
        return format!("[{alike}{}]", alike.to_uppercase());
    }
    if c.is_whitespace() {
        return "[[:space:]]+".into();
    }
    if c.is_alphabetic() {
        return format!("[{lower}{}]", lower.to_uppercase());
    }
    if c.is_alphanumeric() { c.into() } else { format!("\\{c}") }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_found_whole_and_by_each_of_its_words() {
        assert_eq!(pattern(" "), None);
        assert_eq!(pattern("J"), None);
        let found = pattern("Bo Zz").unwrap();
        assert!(found.contains("[bB][oóòöôõOÓÒÖÔÕ][[:space:]]+[zZ][zZ]|"), "{found}");
        assert!(pattern("K.k").unwrap().contains(r"[kK]\.[kK]"));
    }
}
