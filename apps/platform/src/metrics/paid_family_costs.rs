//! Service usage during verified tutoring entitlements, at the same list
//! prices as the daily report. SQL returns one row per family with no ID.
use std::collections::BTreeMap;

use sea_orm::{ConnectionTrait, DatabaseConnection, DbBackend, DbErr, Statement};
use serde_json::{Value, json};

use super::{PAID_MONTHS, Tokens, audio_costs, cents, tokens_cost};

pub(super) async fn summary(db: &DatabaseConnection, team: &str) -> Result<Value, DbErr> {
    let rows = db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!(include_str!("paid_family_costs.sql"), PAID_MONTHS = PAID_MONTHS),
            [team.into()],
        ))
        .await?;
    let mut totals = Vec::with_capacity(rows.len());
    let (mut sessions, mut measured, mut idle) = (0_i64, 0_i64, 0_usize);
    for row in &rows {
        let started: i64 = row.try_get("", "sessions")?;
        let known: i64 = row.try_get("", "measured")?;
        sessions += started;
        measured += known;
        if known != started {
            continue;
        }
        if started == 0 {
            idle += 1;
            totals.push(0.0);
            continue;
        }
        // Tokens by model, for the tutor and for the platform's own calls.
        let priced = |column: &str| -> Result<f64, DbErr> {
            let models: BTreeMap<String, Tokens> = serde_json::from_value(row.try_get("", column)?)
                .map_err(|error| DbErr::Custom(error.to_string()))?;
            Ok(models.into_iter().map(|(model, usage)| tokens_cost(&model, usage)).sum())
        };
        let (stt, tts) = audio_costs(row.try_get("", "heard")?, row.try_get("", "spoken")?);
        totals.push(priced("tutor_models")? + stt + tts + priced("models")?);
    }
    totals.sort_by(f64::total_cmp);
    // Continuous percentiles interpolate between observations before rounding.
    let percentile = |fraction: f64| {
        let last = totals.len().checked_sub(1)?;
        let index = fraction * last as f64;
        let low = totals[index.floor() as usize];
        let high = totals[index.ceil() as usize];
        Some(cents(low + index.fract() * (high - low)))
    };
    Ok(json!({
        "families": rows.len(), "complete_families": totals.len(), "no_sessions": idle,
        "sessions": sessions, "measured_sessions": measured,
        "median_usd": percentile(0.5), "p90_usd": percentile(0.9),
    }))
}
