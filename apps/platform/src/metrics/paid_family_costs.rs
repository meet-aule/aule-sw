//! Service usage during verified tutoring entitlements, at the same list
//! prices as the daily report. SQL returns one row per family with no ID.
use std::collections::BTreeMap;

use sea_orm::{ConnectionTrait, DatabaseConnection, DbBackend, DbErr, Statement};
use serde_json::{Value, json};

use super::{Tokens, agent_costs, cents, tokens_cost};

pub(super) async fn summary(db: &DatabaseConnection, team: &str) -> Result<Value, DbErr> {
    let rows = db
        .query_all_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            include_str!("paid_family_costs.sql"),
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
        let tokens = Tokens {
            input: row.try_get("", "input")?,
            cache_read: row.try_get("", "cache_read")?,
            cache_write: row.try_get("", "cache_write")?,
            output: row.try_get("", "output")?,
        };
        let (tutor, stt, tts) = agent_costs(tokens, row.try_get("", "heard")?, row.try_get("", "spoken")?);
        let models: BTreeMap<String, Tokens> = serde_json::from_value(row.try_get("", "models")?)
            .map_err(|error| DbErr::Custom(error.to_string()))?;
        let platform: f64 = models.into_iter().map(|(model, usage)| tokens_cost(&model, usage)).sum();
        totals.push(tutor + stt + tts + platform);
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
