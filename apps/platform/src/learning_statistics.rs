//! Separate from teaching, memory, the account roster and general profile saves.
//! Only a signed-in guardian can ask for or change the answer.
use axum::Json;
use axum::extract::{Path, State};
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DatabaseTransaction, EntityTrait, QueryFilter, QuerySelect,
    TransactionTrait,
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::auth::{Guardian, Input};
use crate::entity::{child, child_statistics, statistics_consent};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const VERSION: &str = "playground-statistics-v1";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Choice {
    granted: bool,
    sex: Option<String>,
    policy_version: String,
    locale: String,
}

fn own_child(guardian: &Guardian, id: Uuid) -> sea_orm::Select<child::Entity> {
    child::Entity::find_by_id(id).filter(child::Column::FamilyId.eq(guardian.family_id))
}

pub(crate) async fn read(
    guardian: Guardian,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    own_child(&guardian, id).one(&state.db).await?.ok_or(ApiError::NotFound("child"))?;
    let row = child_statistics::Entity::find_by_id(id).one(&state.db).await?;
    Ok(Json(json!({ "sex": row.map(|row| row.sex) })))
}

pub(crate) async fn save(
    guardian: Guardian,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Input(choice): Input<Choice>,
) -> ApiResult<Json<Value>> {
    let txn = state.db.begin().await?;
    // Serialize corrections, withdrawals and erasure on the same child.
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
        return Err(ApiError::bad_request("unknown statistics consent locale"));
    }
    // Never require the latest version to withdraw a previous grant.
    if choice.granted && choice.policy_version != VERSION {
        return Err(ApiError::bad_request("unknown statistics consent text"));
    }
    let version = choice.policy_version.strip_prefix("playground-statistics-v").unwrap_or("");
    if !(1..=8).contains(&version.len()) || !version.bytes().all(|c| c.is_ascii_digit()) {
        return Err(ApiError::bad_request("invalid statistics consent version"));
    }
    match (choice.granted, choice.sex) {
        (true, Some(sex)) if matches!(sex.as_str(), "female" | "male") => {
            child_statistics::Entity::insert(child_statistics::ActiveModel {
                child_id: Set(id),
                sex: Set(sex),
            })
            .on_conflict(
                OnConflict::column(child_statistics::Column::ChildId)
                    .update_column(child_statistics::Column::Sex)
                    .to_owned(),
            )
            .exec(txn)
            .await?;
        }
        (false, None) => {
            if child_statistics::Entity::delete_by_id(id).exec(txn).await?.rows_affected == 0 {
                return Ok(());
            }
        }
        _ => return Err(ApiError::bad_request("statistics require both permission and an answer")),
    }
    statistics_consent::ActiveModel {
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
    Ok(())
}
