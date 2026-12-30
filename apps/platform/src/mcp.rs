//! The service's numbers and the team's actions, for the team's AI agents
//! (Claude Code and the like), over the Model Context Protocol: `POST /v1/mcp`.
//!
//! MCP's "streamable HTTP" transport in its simplest form: one JSON-RPC 2.0
//! message per request and, for a request, one JSON answer; no session, no
//! stream, nothing kept between calls. Only Aule's team may call it
//! (`auth::Staff`), and each tool calls the same Rust the team's routes do.
//!
//! An agent passes what it reads to a model, so a tool answers with
//! identifiers, counts, minutes, money, dates and plan names only: never a
//! name, an address or anything a child said. The queries behind the tools do
//! not read them at all, and an answer that would carry an address anyway is
//! withheld (`withheld`). The log names who called which tool (`plans::who`),
//! never what the arguments were.

use std::ops::RangeInclusive;

use axum::Json;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{Map, Value, json};
use uuid::Uuid;

use crate::auth::Staff;
use crate::error::{ApiError, ApiResult};
use crate::plans::{self, Plan};
use crate::state::AppState;
use crate::{metrics, team};

/// The protocol versions this server speaks, the newest first. A client that
/// asks for one of them gets it; any other gets the newest.
pub const PROTOCOL_VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
/// The largest message taken: a tool's arguments are a few short values.
pub const BODY_BYTES: usize = 64 * 1024;
/// The most families `service_status` works the plan out for, the newest.
const STATUS_FAMILIES: u64 = 2000;
/// The largest list `families_list` gives.
const MAX_FAMILIES: i64 = 300;

// JSON-RPC 2.0's error codes.
const PARSE_ERROR: i64 = -32700;
const INVALID_REQUEST: i64 = -32600;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;

/// One message in, one answer out: `202` with no body for a notification or a
/// client's response, the JSON-RPC answer for a request, and `400` with a
/// JSON-RPC error for what is not a message.
pub async fn handle(
    staff: Staff,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    // A client names the version it settled on in every request after the
    // first; one this server does not speak is refused, as the protocol says.
    if let Some(version) = headers.get("mcp-protocol-version")
        && !version.to_str().is_ok_and(|version| PROTOCOL_VERSIONS.contains(&version))
    {
        return refused(Value::Null, INVALID_REQUEST, "unsupported MCP-Protocol-Version");
    }
    let Ok(message) = serde_json::from_slice::<Value>(&body) else {
        return refused(Value::Null, PARSE_ERROR, "the body is not JSON");
    };
    let Some(message) = message.as_object() else {
        return refused(Value::Null, INVALID_REQUEST, "send one JSON-RPC message, an object, per request");
    };
    let id = message.get("id").filter(|id| id.is_string() || id.is_number());
    if message.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return refused(id.cloned().unwrap_or(Value::Null), INVALID_REQUEST, "jsonrpc must be \"2.0\"");
    }
    match (message.get("method").and_then(Value::as_str), id) {
        (Some(method), Some(id)) => {
            let answer = match answer(&state, &staff, method, message.get("params")).await {
                Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
                Err((code, text)) => reply_error(id.clone(), code, text),
            };
            (StatusCode::OK, Json(answer)).into_response()
        }
        // A notification (`notifications/initialized`, a cancellation) asks
        // for no answer, and a stateless server has nothing to do with one.
        (Some(_), None) if !message.contains_key("id") => StatusCode::ACCEPTED.into_response(),
        // A client's answer to a request this server never sends.
        (None, Some(_)) if message.contains_key("result") || message.contains_key("error") => {
            StatusCode::ACCEPTED.into_response()
        }
        _ => refused(
            id.cloned().unwrap_or(Value::Null),
            INVALID_REQUEST,
            "a request has a method and a string or number id",
        ),
    }
}

fn reply_error(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message.into() } })
}

fn refused(id: Value, code: i64, message: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(reply_error(id, code, message))).into_response()
}

async fn answer(
    state: &AppState,
    staff: &Staff,
    method: &str,
    params: Option<&Value>,
) -> Result<Value, (i64, String)> {
    let params = match params {
        None => Map::new(),
        Some(Value::Object(params)) => params.clone(),
        Some(_) => return Err((INVALID_PARAMS, "params must be an object".into())),
    };
    match method {
        "initialize" => Ok(initialize(&params)),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => call(state, staff, &params).await,
        _ => Err((METHOD_NOT_FOUND, "method not found".into())),
    }
}

fn initialize(params: &Map<String, Value>) -> Value {
    let asked = params.get("protocolVersion").and_then(Value::as_str);
    let version =
        PROTOCOL_VERSIONS.into_iter().find(|known| Some(*known) == asked).unwrap_or(PROTOCOL_VERSIONS[0]);
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": { "listChanged": false } },
        "serverInfo": { "name": "aule-platform", "title": "Aule platform", "version": crate::VERSION },
        "instructions": "Aule's service numbers and the team's actions on families' plans. Answers carry \
            identifiers, counts, minutes, money, dates and plan names only: never a name, an address or \
            anything a child said. Every call is logged with who made it.",
    })
}

/// A tool as `tools/list` describes it. Every schema is written by hand: an
/// object whose arguments each have one type and none may be null, since a
/// model's API refuses a nullable one (AGENTS.md).
fn tool(
    name: &str,
    title: &str,
    description: &str,
    properties: Value,
    read_only: bool,
    destructive: bool,
) -> Value {
    let required: Vec<String> =
        properties.as_object().map(|names| names.keys().cloned().collect()).unwrap_or_default();
    json!({
        "name": name,
        "title": title,
        "description": description,
        "inputSchema": {
            "type": "object",
            "properties": properties,
            "required": required,
            "additionalProperties": false,
        },
        "annotations": {
            "readOnlyHint": read_only,
            "destructiveHint": destructive,
            "idempotentHint": read_only || destructive,
            "openWorldHint": false,
        },
    })
}

fn family_id_schema() -> Value {
    json!({ "type": "string", "format": "uuid", "description": "The family's id, as families_list gives it." })
}

/// Every tool, in the order `tools/list` gives them. All arguments listed are required.
pub fn tools() -> Vec<Value> {
    let mut statuses: Vec<&str> = Plan::ALL.iter().map(|plan| plan.name()).collect();
    statuses.extend(["beta", "any"]);
    vec![
        tool(
            "metrics_daily",
            "Daily metrics",
            "One object per day, newest first, in the service's local time: sessions, talk, exercises, \
             safety gate stops, breaks, what the agent measured, notices, and cost_usd (tutor, supervisor, \
             speech_to_text, voice, total, per_hour). Staff and developer families are left out of all but \
             cost_usd; sessions.team_started counts theirs. Counts, rates, durations and dollars only.",
            json!({ "days": { "type": "integer", "minimum": 1, "maximum": metrics::MAX_DAYS,
                              "description": "How many days back, today included." } }),
            true,
            false,
        ),
        tool(
            "metrics_weekly",
            "Weekly pilot metrics",
            "Sign-ups in the last 12 weeks by week and link, session activity, trials and purchases. \
             Use paid for confirmed tutoring purchases and renewed out of first_month_over for a \
             consecutive second month. The legacy paying field includes gifts. Staff and developer \
             families are excluded. Only counts, rates and link codes.",
            json!({}),
            true,
            false,
        ),
        tool(
            "service_status",
            "Service status",
            "Which build is running (version, commit), how many sessions are open now, how many families \
             there are and how many have each plan, and which optional services are set up.",
            json!({}),
            true,
            false,
        ),
        tool(
            "families_list",
            "Families",
            "The newest families, each as its id, sign-up date, link code, when the team accepted it into \
             the closed beta, plan and standing (tier, sessions and minutes used, allowed and left, ends_at, \
             price), number of children, sessions in 7 and 30 days, minutes in \
             30 days and last session. Never a name or an address. Filtering by plan looks at the newest \
             300 families: `more` says whether others were left unread.",
            json!({
                "status": { "type": "string", "enum": statuses,
                            "description": "The plan the family has now (diagnosis: only each child's diagnosis is free until it leaves a card; card_trial: a card's free days, before its first charge); beta, those accepted into the closed beta; or any." },
                "limit": { "type": "integer", "minimum": 1, "maximum": MAX_FAMILIES,
                           "description": "How many families at most." },
            }),
            true,
            false,
        ),
        tool(
            "family_grant",
            "Grant a plan",
            "Gives a family a plan of a tier for free, from now, for `days`, recorded as granted by the \
             caller; it also accepts the family into the closed beta. Answers with the family's standing now.",
            json!({
                "family_id": family_id_schema(),
                "days": { "type": "integer", "minimum": 1, "maximum": plans::MAX_GRANT_DAYS },
                "tier_id": { "type": "string", "maxLength": 32,
                             "description": "An active tier's id, as tiers_list gives it; empty for the default tier." },
                "note": { "type": "string", "maxLength": 500,
                          "description": "Why, for the team; empty for none. Never a name or an address." },
            }),
            false,
            false,
        ),
        tool(
            "family_ungrant",
            "End a granted plan",
            "Ends, from now, what the team granted the family. A paid plan is not touched. Answers with \
             the family's standing now.",
            json!({ "family_id": family_id_schema() }),
            false,
            true,
        ),
        tool(
            "tiers_list",
            "Plan tiers",
            "Every plan tier, lowest position first: id, name, price_cents, currency, minutes_per_month and \
             sessions_per_week (null for no cap), active, position.",
            json!({}),
            true,
            false,
        ),
        tool(
            "tier_upsert",
            "Create or change a tier",
            "Creates the tier or changes it, whole, for what is bought or granted from now: plans already \
             paid or granted keep what they had. Answers with the tier as saved.",
            json!({
                "tier_id": { "type": "string", "minLength": 1, "maxLength": 32, "pattern": "^[a-z][a-z0-9_-]*$" },
                "name": { "type": "string", "minLength": 1, "maxLength": 60, "description": "What families read." },
                "price_cents": { "type": "integer", "minimum": 0, "maximum": plans::MAX_PRICE_CENTS,
                                 "description": "A month's price in céntimos (PEN); 0 for a tier only granted." },
                "minutes_per_month": { "type": "integer", "minimum": 0, "maximum": plans::MAX_MINUTES_PER_MONTH,
                                       "description": "Minutes of sessions in any 30 days; 0 for no cap." },
                "sessions_per_week": { "type": "integer", "minimum": 0, "maximum": plans::MAX_SESSIONS_PER_WEEK,
                                       "description": "Sessions in any 7 days; 0 for no cap." },
                "active": { "type": "boolean", "description": "Whether it can be bought or granted." },
                "position": { "type": "integer", "minimum": 0, "maximum": plans::MAX_POSITION,
                              "description": "Order in lists, lowest first." },
            }),
            false,
            false,
        ),
        tool(
            "family_beta_accept",
            "Accept into the beta",
            "Accepts the family into the closed beta, recorded as by the caller; accepting it again keeps \
             the first acceptance. Answers with when, and the family's standing now.",
            json!({ "family_id": family_id_schema() }),
            false,
            false,
        ),
        tool(
            "family_beta_revoke",
            "Take back from the beta",
            "Takes back the family's acceptance into the closed beta: while the beta is closed it waits \
             again, from its next session. Answers with the family's standing now.",
            json!({ "family_id": family_id_schema() }),
            false,
            true,
        ),
    ]
}

async fn call(state: &AppState, staff: &Staff, params: &Map<String, Value>) -> Result<Value, (i64, String)> {
    let Some(name) = params.get("name").and_then(Value::as_str) else {
        return Err((INVALID_PARAMS, "params.name must be a tool's name".into()));
    };
    let arguments = match params.get("arguments") {
        None => Map::new(),
        Some(Value::Object(arguments)) => arguments.clone(),
        Some(_) => return Err((INVALID_PARAMS, "params.arguments must be an object".into())),
    };
    let Some(result) = run(state, staff, name, Args(arguments)).await else {
        return Err((INVALID_PARAMS, "unknown tool: tools/list names them".into()));
    };
    let result = result.and_then(withheld);
    // Who and which tool; never the arguments, which may hold a note.
    tracing::info!(tool = name, by = %plans::who(staff), ok = result.is_ok(), "a team agent called a tool");
    Ok(match result {
        Ok(value) => json!({
            "content": [{ "type": "text", "text": value.to_string() }],
            "structuredContent": value,
            "isError": false,
        }),
        Err(error) => {
            if let ApiError::Internal(detail) = &error {
                tracing::error!(error = %detail, tool = name, "a team agent's tool failed");
            }
            json!({ "content": [{ "type": "text", "text": error.to_string() }], "isError": true })
        }
    })
}

/// The tool's answer, or none for a tool there is not.
async fn run(state: &AppState, staff: &Staff, name: &str, args: Args) -> Option<ApiResult<Value>> {
    Some(match name {
        "metrics_daily" => metrics_daily(state, args).await,
        "metrics_weekly" => metrics_weekly(state, args).await,
        "service_status" => service_status(state, args).await,
        "families_list" => families_list(state, args).await,
        "family_grant" => family_grant(state, staff, args).await,
        "family_ungrant" => family_ungrant(state, staff, args).await,
        "tiers_list" => tiers_list(state, args).await,
        "tier_upsert" => tier_upsert(state, staff, args).await,
        "family_beta_accept" => family_beta(state, staff, args, true).await,
        "family_beta_revoke" => family_beta(state, staff, args, false).await,
        _ => return None,
    })
}

async fn metrics_daily(state: &AppState, args: Args) -> ApiResult<Value> {
    let days = args.only(&["days"])?.integer("days", 1..=i64::from(metrics::MAX_DAYS))?;
    metrics::daily_report(state, i32::try_from(days).unwrap_or(1)).await
}

async fn metrics_weekly(state: &AppState, args: Args) -> ApiResult<Value> {
    args.only(&[])?;
    metrics::weekly_report(state, metrics::WEEKS).await
}

async fn service_status(state: &AppState, args: Args) -> ApiResult<Value> {
    args.only(&[])?;
    Ok(json!({
        "version": crate::VERSION,
        "commit": state.config.commit,
        "sessions": team::open_counts(state).await?,
        "families": plans::families_by_plan(state, STATUS_FAMILIES).await?,
        "supervisor": state.llm.is_some(),
        "embeddings": state.embedder.is_some(),
        "livekit": state.config.livekit.is_some(),
    }))
}

async fn families_list(state: &AppState, args: Args) -> ApiResult<Value> {
    let args = args.only(&["status", "limit"])?;
    let asked = args.string("status")?;
    let status = match asked {
        "any" | "beta" => None,
        name => Some(
            Plan::ALL
                .into_iter()
                .find(|plan| plan.name() == name)
                .ok_or_else(|| ApiError::bad_request("status must be one of the schema's values"))?,
        ),
    };
    plans::family_figures_list(state, status, asked == "beta", args.integer("limit", 1..=MAX_FAMILIES)?).await
}

async fn family_grant(state: &AppState, staff: &Staff, args: Args) -> ApiResult<Value> {
    let args = args.only(&["family_id", "days", "tier_id", "note"])?;
    let family_id = args.uuid("family_id")?;
    let input = plans::GrantInput {
        days: args.integer("days", 1..=plans::MAX_GRANT_DAYS)?,
        note: Some(args.string("note")?.to_string()),
        tier_id: Some(args.string("tier_id")?).filter(|id| !id.is_empty()).map(str::to_string),
    };
    let standing = plans::grant_plan(state, family_id, input, staff).await?;
    Ok(json!({ "family_id": family_id, "standing": standing.json() }))
}

async fn family_ungrant(state: &AppState, staff: &Staff, args: Args) -> ApiResult<Value> {
    let family_id = args.only(&["family_id"])?.uuid("family_id")?;
    team::known_family(&state.db, family_id).await?;
    let standing = plans::end_grant(state, staff, family_id).await?;
    Ok(json!({ "family_id": family_id, "standing": standing.json() }))
}

async fn tiers_list(state: &AppState, args: Args) -> ApiResult<Value> {
    args.only(&[])?;
    let tiers: Vec<Value> = plans::tiers(&state.db).await?.iter().map(plans::tier_json).collect();
    Ok(json!({ "tiers": tiers }))
}

async fn tier_upsert(state: &AppState, staff: &Staff, args: Args) -> ApiResult<Value> {
    let args = args.only(&[
        "tier_id",
        "name",
        "price_cents",
        "minutes_per_month",
        "sessions_per_week",
        "active",
        "position",
    ])?;
    // Zero is no cap: the schema has no null.
    let cap =
        |name: &str, most: i64| Ok::<_, ApiError>(Some(args.integer(name, 0..=most)?).filter(|cap| *cap > 0));
    // Every field is sent, so the tier is set whole, never partly kept.
    let input = plans::TierInput {
        name: Some(args.string("name")?.to_string()),
        price_cents: Some(args.integer("price_cents", 0..=plans::MAX_PRICE_CENTS)?),
        currency: Some(plans::CURRENCY.to_string()),
        minutes_per_month: Some(cap("minutes_per_month", plans::MAX_MINUTES_PER_MONTH)?),
        sessions_per_week: Some(cap("sessions_per_week", plans::MAX_SESSIONS_PER_WEEK)?),
        active: Some(args.boolean("active")?),
        position: Some(args.integer("position", 0..=plans::MAX_POSITION)?),
    };
    let tier = plans::upsert_tier(&state.db, args.string("tier_id")?, input).await?;
    tracing::info!(tier = %tier.id, by = %plans::who(staff), "a tier was saved by a team agent");
    Ok(plans::tier_json(&tier))
}

async fn family_beta(state: &AppState, staff: &Staff, args: Args, accept: bool) -> ApiResult<Value> {
    let family_id = args.only(&["family_id"])?.uuid("family_id")?;
    let at = if accept {
        Some(plans::accept_into_beta(state, family_id, staff).await?)
    } else {
        plans::remove_from_beta(state, family_id, staff).await?;
        None
    };
    plans::beta_answer(state, family_id, at).await
}

/// The last guard on what reaches an agent: none of the queries behind the
/// tools reads an address, and an answer that has one anyway is not sent.
fn withheld(value: Value) -> ApiResult<Value> {
    if value.to_string().contains('@') {
        tracing::error!("a team agent's answer held an address and was withheld");
        return Err(ApiError::Internal("an answer for a team agent held an address".into()));
    }
    Ok(value)
}

/// A tool's arguments, checked against what its schema says. A wrong one is
/// the tool's error, for the agent to read and correct.
struct Args(Map<String, Value>);

impl Args {
    /// Refuses an argument the tool does not take.
    fn only(self, names: &[&str]) -> ApiResult<Self> {
        match self.0.keys().find(|name| !names.contains(&name.as_str())) {
            Some(_) => Err(ApiError::bad_request(format!("this tool takes only: {}", names.join(", ")))),
            None => Ok(self),
        }
    }

    fn integer(&self, name: &str, range: RangeInclusive<i64>) -> ApiResult<i64> {
        self.0.get(name).and_then(Value::as_i64).filter(|value| range.contains(value)).ok_or_else(|| {
            ApiError::bad_request(format!(
                "{name} must be a whole number from {} to {}",
                range.start(),
                range.end()
            ))
        })
    }

    fn boolean(&self, name: &str) -> ApiResult<bool> {
        self.0
            .get(name)
            .and_then(Value::as_bool)
            .ok_or_else(|| ApiError::bad_request(format!("{name} must be true or false")))
    }

    fn string(&self, name: &str) -> ApiResult<&str> {
        self.0
            .get(name)
            .and_then(Value::as_str)
            .ok_or_else(|| ApiError::bad_request(format!("{name} must be a string")))
    }

    fn uuid(&self, name: &str) -> ApiResult<Uuid> {
        self.string(name)?.parse().map_err(|_| ApiError::bad_request(format!("{name} must be an id")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(value: Value) -> Args {
        Args(value.as_object().cloned().unwrap())
    }

    #[test]
    fn a_client_gets_the_version_it_asked_for_when_this_server_speaks_it() {
        for version in PROTOCOL_VERSIONS {
            let params = json!({ "protocolVersion": version });
            assert_eq!(initialize(params.as_object().unwrap())["protocolVersion"], version);
        }
        let params = json!({ "protocolVersion": "1999-01-01" });
        assert_eq!(initialize(params.as_object().unwrap())["protocolVersion"], PROTOCOL_VERSIONS[0]);
        assert_eq!(initialize(&Map::new())["capabilities"]["tools"]["listChanged"], false);
    }

    #[test]
    fn arguments_are_checked_as_their_schema_says() {
        let given =
            args(json!({ "days": 7, "note": "", "family_id": "0192a7f0-0000-7000-8000-000000000001" }));
        assert_eq!(given.integer("days", 1..=90).unwrap(), 7);
        assert!(given.integer("days", 8..=90).is_err());
        assert!(given.integer("note", 1..=90).is_err());
        assert_eq!(given.string("note").unwrap(), "");
        assert!(given.string("days").is_err());
        assert!(given.uuid("family_id").is_ok());
        assert!(given.uuid("note").is_err());
        assert!(args(json!({ "days": 7.5 })).integer("days", 1..=90).is_err());
        assert!(args(json!({ "days": "7" })).integer("days", 1..=90).is_err());
        assert!(args(json!({ "days": 7, "extra": 1 })).only(&["days"]).is_err());
        assert!(args(json!({})).only(&[]).is_ok());
    }

    #[test]
    fn an_answer_with_an_address_is_withheld() {
        assert!(withheld(json!({ "plan": "trial", "families": 3 })).is_ok());
        assert!(matches!(withheld(json!({ "x": ["a@b.c"] })), Err(ApiError::Internal(_))));
    }
}
