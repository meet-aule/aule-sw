//! Which speech recognition provider hears a family's sessions.
//!
//! The agent has its own setting (`AULE_STT`), and every session is heard
//! through it unless Aule's team chose another provider for the family, in
//! its console. A child's voice goes to the provider that hears the session,
//! so two providers are compared with the families that take part in the
//! comparison, never by changing the setting for every family at once.
//!
//! A session takes the choice when it is opened (`sessions::open_session`
//! puts it in the dispatch as `hearing`) and keeps it to its end: choosing
//! another changes nothing in a session already open. Which provider did hear
//! a session is what the agent says with the session's numbers
//! (`metrics::kept`). The names are those of `contracts/speech/hearings.json`.

use axum::Json;
use axum::extract::{Path, State};
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::auth::{Input, Staff};
use crate::config::Config;
use crate::entity::family;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// The providers the agent can be set to hear through, as it names the one a
/// session used (the contract's `providers`).
pub const PROVIDERS: [&str; 3] = ["assemblyai", "deepgram", "openai"];
/// Those of them the team can choose for a family (the contract's
/// `family_choices`); the migration's check holds the same names.
pub const FAMILY_CHOICES: [&str; 3] = ["deepgram", "assemblyai", "openai"];

/// A provider's name as the contract writes it. What the agent or the
/// environment says of a hearing is kept only when it is one of these.
pub fn provider(name: &str) -> Option<&'static str> {
    PROVIDERS.into_iter().find(|known| *known == name)
}

/// The family's choice; none for the agent's own setting.
pub async fn chosen(db: &impl ConnectionTrait, family_id: Uuid) -> Result<Option<String>, DbErr> {
    let found = family::Entity::find_by_id(family_id)
        .select_only()
        .column(family::Column::Hearing)
        .into_tuple::<Option<String>>()
        .one(db)
        .await?;
    Ok(found.flatten())
}

/// What the family's page says of its hearing: the team's choice, the agent's
/// own setting when this process is told it (`Config::agent_hearing`), and
/// what can be chosen.
pub fn page(choice: Option<&str>, config: &Config) -> Value {
    json!({ "choice": choice, "default": config.agent_hearing, "choices": FAMILY_CHOICES })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    hearing: String,
}

/// The team chooses the provider that hears a family's sessions, from the
/// next one that is opened.
pub async fn choose(
    staff: Staff,
    State(state): State<AppState>,
    Path(family_id): Path<Uuid>,
    Input(body): Input<Choice>,
) -> ApiResult<Json<Value>> {
    let Some(choice) = FAMILY_CHOICES.into_iter().find(|choice| *choice == body.hearing) else {
        return Err(ApiError::bad_request(format!("hearing must be one of: {}", FAMILY_CHOICES.join(", "))));
    };
    set(&state, &staff, family_id, Some(choice)).await
}

/// Back to the agent's own setting, from the next session that is opened.
pub async fn clear(
    staff: Staff,
    State(state): State<AppState>,
    Path(family_id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    set(&state, &staff, family_id, None).await
}

async fn set(
    state: &AppState,
    staff: &Staff,
    family_id: Uuid,
    choice: Option<&'static str>,
) -> ApiResult<Json<Value>> {
    let changed = family::Entity::update_many()
        .col_expr(family::Column::Hearing, Expr::value(choice))
        .filter(family::Column::Id.eq(family_id))
        .exec(&state.db)
        .await?;
    if changed.rows_affected == 0 {
        return Err(ApiError::NotFound("family"));
    }
    // Who chose it stays in the log, named as for a granted plan (`plans::who`).
    tracing::info!(
        %family_id,
        hearing = choice.unwrap_or("default"),
        by = %crate::plans::who(staff),
        "a family's hearing was chosen"
    );
    Ok(Json(page(choice, &state.config)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_names_are_the_contracts() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../contracts/speech/hearings.json");
        let contract: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert_eq!(contract["providers"], json!(PROVIDERS));
        assert_eq!(contract["family_choices"], json!(FAMILY_CHOICES));
        for choice in FAMILY_CHOICES {
            assert_eq!(provider(choice), Some(choice));
        }
        // The migration's check lets in exactly what can be chosen.
        let migration = include_str!("../migrations/0036_family_hearing_openai.sql");
        let listed = FAMILY_CHOICES.map(|choice| format!("'{choice}'")).join(", ");
        assert!(migration.contains(&format!("CHECK (\"hearing\" IN ({listed}))")), "{listed}");
    }

    #[test]
    fn only_a_known_provider_is_named() {
        assert_eq!(provider("assemblyai"), Some("assemblyai"));
        for other in ["", "Deepgram", "deepgram ", "whisper", "el alumno dijo hola"] {
            assert_eq!(provider(other), None, "{other:?}");
        }
    }
}
