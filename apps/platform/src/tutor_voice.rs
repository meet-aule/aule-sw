//! Team selection of the AssemblyAI voice for newly dispatched Spanish sessions.
use std::sync::LazyLock;

use axum::{Json, extract::State};
use sea_orm::sea_query::OnConflict;
use sea_orm::{ConnectionTrait, DbErr, EntityTrait, Set};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::auth::{Input, Staff};
use crate::entity::tutor_voice_setting as setting;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

const SINGLETON: i16 = 1;
#[derive(Deserialize, Serialize)]
struct Voice {
    id: String,
    name: String,
}

#[derive(Deserialize)]
struct Catalog {
    default: String,
    voices: Vec<Voice>,
}

static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../contracts/speech/spanish-tutor-voices.json"))
        .expect("the Spanish tutor voice catalog must be valid")
});

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    voice: String,
}

pub async fn chosen(db: &impl ConnectionTrait) -> Result<String, DbErr> {
    let saved = setting::Entity::find_by_id(SINGLETON).one(db).await?;
    Ok(saved.map_or_else(|| CATALOG.default.clone(), |row| row.voice))
}

fn view(voice: String) -> Json<Value> {
    Json(json!({"voice": voice, "voices": CATALOG.voices, "default": CATALOG.default}))
}

pub async fn get(_: Staff, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    Ok(view(chosen(&state.db).await?))
}

pub async fn update(
    staff: Staff,
    State(state): State<AppState>,
    Input(choice): Input<Choice>,
) -> ApiResult<Json<Value>> {
    if !CATALOG.voices.iter().any(|voice| voice.id == choice.voice) {
        return Err(ApiError::bad_request("unknown Spanish tutor voice"));
    }
    setting::Entity::insert(setting::ActiveModel { id: Set(SINGLETON), voice: Set(choice.voice.clone()) })
        .on_conflict(OnConflict::column(setting::Column::Id).update_column(setting::Column::Voice).to_owned())
        .exec_without_returning(&state.db)
        .await?;
    tracing::info!(voice = %choice.voice, by = %crate::plans::who(&staff), "Spanish tutor voice updated");
    Ok(view(choice.voice))
}
