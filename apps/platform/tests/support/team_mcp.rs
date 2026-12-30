//! The team's agents' MCP endpoint (`POST /v1/mcp`), run with the harness in `api.rs`.

use super::*;

/// Sends `body` as it is, with the headers given, and returns the status and
/// the raw bytes of the answer.
async fn post_raw(
    app: &App,
    token: Option<&str>,
    body: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, Vec<u8>) {
    let mut request = Request::builder()
        .method(Method::POST)
        .uri("/v1/mcp")
        .header("Content-Type", "application/json")
        .header("Accept", "application/json, text/event-stream");
    if let Some(token) = token {
        request = request.header("Authorization", format!("Bearer {token}"));
    }
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let response =
        app.router.clone().oneshot(request.body(Body::from(body.to_string())).unwrap()).await.unwrap();
    let status = response.status();
    (status, axum::body::to_bytes(response.into_body(), 1 << 22).await.unwrap().to_vec())
}

async fn rpc(app: &App, token: &str, method: &str, params: Value) -> Value {
    let (status, answer) = app
        .call(
            Method::POST,
            "/v1/mcp",
            Some(token),
            Some(json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!((&answer["jsonrpc"], &answer["id"]), (&json!("2.0"), &json!(7)), "{answer}");
    answer
}

/// A tool's result: `structuredContent`, after checking that the text content
/// says the same and that it is not an error.
pub(super) async fn tool(app: &App, token: &str, name: &str, arguments: Value) -> Value {
    let result =
        rpc(app, token, "tools/call", json!({ "name": name, "arguments": arguments })).await["result"]
            .clone();
    assert_eq!(result["isError"], false, "{name}: {result}");
    let text = result["content"][0]["text"].as_str().unwrap();
    assert_eq!(result["content"][0]["type"], "text");
    assert_eq!(serde_json::from_str::<Value>(text).unwrap(), result["structuredContent"], "{name}");
    result["structuredContent"].clone()
}

/// A tool's error, as the agent reads it.
async fn tool_error(app: &App, token: &str, name: &str, arguments: Value) -> String {
    let result =
        rpc(app, token, "tools/call", json!({ "name": name, "arguments": arguments })).await["result"]
            .clone();
    assert_eq!(result["isError"], true, "{name}: {result}");
    assert!(result.get("structuredContent").is_none(), "{result}");
    result["content"][0]["text"].as_str().unwrap().to_string()
}

/// A family that signed up by itself with a name, its guardian's name and
/// address, and a child; returns the family's id.
async fn named_family(app: &App, family: &str, guardian: &str, email: &str, child: &str) -> String {
    let (status, created) = app
        .admin(
            Method::POST,
            "/v1/families",
            Some(json!({ "name": family, "guardian": { "email": email, "name": guardian } })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = created["family_id"].as_str().unwrap().to_string();
    let (status, body) = app
        .admin(
            Method::POST,
            &format!("/v1/families/{id}/children"),
            Some(json!({ "nickname": child, "birth_year": 2016, "grade": "P4" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    id
}

#[sqlx::test(migrations = false)]
async fn an_agent_starts_with_the_handshake_and_gets_the_version_it_speaks(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let init = |version: &'static str| {
        rpc(
            &app,
            ADMIN,
            "initialize",
            json!({ "protocolVersion": version, "capabilities": {},
                    "clientInfo": { "name": "claude-code", "version": "2" } }),
        )
    };
    let result = init("2025-06-18").await["result"].clone();
    assert_eq!(result["protocolVersion"], "2025-06-18");
    assert_eq!(result["capabilities"], json!({ "tools": { "listChanged": false } }));
    assert_eq!(result["serverInfo"]["name"], "aule-platform");
    assert_eq!(result["serverInfo"]["version"], aule_platform::VERSION);
    assert!(result["instructions"].as_str().unwrap().contains("never a name"));
    // A version it does not speak: the newest it does, for the client to decide.
    let result = init("1999-01-01").await["result"].clone();
    assert_eq!(result["protocolVersion"], aule_platform::mcp::PROTOCOL_VERSIONS[0]);

    // The client says it is ready: a notification, answered with 202 and nothing.
    let (status, body) =
        post_raw(&app, Some(ADMIN), r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#, &[]).await;
    assert_eq!((status, body.len()), (StatusCode::ACCEPTED, 0));
    // So is an answer from the client, which this server never asks for.
    let (status, body) = post_raw(&app, Some(ADMIN), r#"{"jsonrpc":"2.0","id":"x","result":{}}"#, &[]).await;
    assert_eq!((status, body.len()), (StatusCode::ACCEPTED, 0));

    // Every request after it names the version; one it does not speak is refused.
    let ping = r#"{"jsonrpc":"2.0","id":"p-1","method":"ping"}"#;
    let (status, body) = post_raw(&app, Some(ADMIN), ping, &[("MCP-Protocol-Version", "2025-06-18")]).await;
    assert_eq!(status, StatusCode::OK);
    let body: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(body, json!({ "jsonrpc": "2.0", "id": "p-1", "result": {} }));
    let (status, body) = post_raw(&app, Some(ADMIN), ping, &[("MCP-Protocol-Version", "1999-01-01")]).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(serde_json::from_slice::<Value>(&body).unwrap()["error"]["code"], -32600);
}

/// Each JSON Schema in `schema`, recursively: no type may be null or a list of
/// types, and no keyword may make one nullable.
fn assert_never_nullable(tool: &str, schema: &Value) {
    match schema {
        Value::Object(fields) => {
            assert!(!fields.contains_key("nullable") && !fields.contains_key("anyOf"), "{tool}: {schema}");
            assert!(!fields.contains_key("oneOf") && !fields.contains_key("default"), "{tool}: {schema}");
            if let Some(kind) = fields.get("type") {
                assert!(kind.is_string() && kind != "null", "{tool}: a type is one name, not null: {kind}");
            }
            if let Some(values) = fields.get("enum") {
                assert!(values.as_array().unwrap().iter().all(Value::is_string), "{tool}: {values}");
            }
            fields.values().for_each(|value| assert_never_nullable(tool, value));
        }
        Value::Array(items) => items.iter().for_each(|item| assert_never_nullable(tool, item)),
        _ => {}
    }
}

/// The tools' list, and that each tool works when called with arguments
/// made from nothing but its own schema: what an agent does.
#[sqlx::test(migrations = false)]
async fn every_tool_listed_has_a_strict_schema_and_answers_to_it(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let family = named_family(&app, "Quispe", "Rosa", "rosa@example.org", "Mateo").await;
    let tools = rpc(&app, ADMIN, "tools/list", json!({})).await["result"]["tools"].clone();
    let names: Vec<&str> =
        tools.as_array().unwrap().iter().map(|tool| tool["name"].as_str().unwrap()).collect();
    assert_eq!(
        names,
        [
            "metrics_daily",
            "metrics_weekly",
            "service_status",
            "families_list",
            "family_grant",
            "family_ungrant",
            "tiers_list",
            "tier_upsert",
            "family_beta_accept",
            "family_beta_revoke"
        ]
    );
    for listed in tools.as_array().unwrap() {
        let name = listed["name"].as_str().unwrap();
        assert!(!listed["description"].as_str().unwrap().is_empty(), "{name}");
        let schema = &listed["inputSchema"];
        assert_eq!(schema["type"], "object", "{name}");
        assert_eq!(schema["additionalProperties"], false, "{name}");
        let properties = schema["properties"].as_object().unwrap();
        let required: Vec<&str> =
            schema["required"].as_array().unwrap().iter().map(|r| r.as_str().unwrap()).collect();
        let mut declared: Vec<&str> = properties.keys().map(String::as_str).collect();
        declared.sort_unstable();
        let mut sorted = required.clone();
        sorted.sort_unstable();
        assert_eq!(sorted, declared, "{name}: every argument is required, so none is ever left null");
        assert_never_nullable(name, schema);
        // The schema compiles, and the arguments made from it are valid by it.
        let validator = jsonschema::validator_for(schema).unwrap();
        let arguments: serde_json::Map<String, Value> = properties
            .iter()
            .map(|(argument, property)| {
                let value = match property["type"].as_str().unwrap() {
                    "integer" => property["minimum"].clone(),
                    "string" if property.get("enum").is_some() => property["enum"][0].clone(),
                    "string" if property["format"] == "uuid" => json!(family),
                    "string" => json!("a".repeat(property["minLength"].as_u64().unwrap_or(0) as usize)),
                    "boolean" => json!(true),
                    other => panic!("{name}: no argument of type {other} is expected"),
                };
                (argument.clone(), value)
            })
            .collect();
        let arguments = Value::Object(arguments);
        assert!(validator.is_valid(&arguments), "{name}: {arguments}");
        let answer = tool(&app, ADMIN, name, arguments).await;
        assert!(answer.is_object(), "{name}: {answer}");
        // The schema says no other argument is taken, and the tool agrees.
        let extra = json!({ "unexpected": true });
        assert!(!validator.is_valid(&extra));
        assert!(tool_error(&app, ADMIN, name, extra).await.contains("this tool takes only"), "{name}");
    }
}

#[sqlx::test(migrations = false)]
async fn only_the_team_reaches_the_tools(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let family = app.sign_in("familia@example.org", "Rosa").await;
    let team = app.sign_in("team@example.org", "Team").await;
    let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
    assert_eq!(app.call(Method::POST, "/v1/mcp", None, Some(list.clone())).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(
        app.call(Method::POST, "/v1/mcp", Some("not-a-token"), Some(list.clone())).await.0,
        StatusCode::UNAUTHORIZED
    );
    let (status, refused) =
        app.call(Method::POST, "/v1/mcp", Some(family.as_str()), Some(list.clone())).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{refused}");
    // Refused before anything is read: not even a notification gets through.
    let note = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
    assert_eq!(
        app.call(Method::POST, "/v1/mcp", Some(family.as_str()), Some(note)).await.0,
        StatusCode::FORBIDDEN
    );
    let grant = json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call",
                        "params": { "name": "family_ungrant", "arguments": { "family_id": uuid::Uuid::nil() } } });
    assert_eq!(
        app.call(Method::POST, "/v1/mcp", Some(family.as_str()), Some(grant)).await.0,
        StatusCode::FORBIDDEN
    );
    // The operator's token and a team member's session both work.
    for token in [ADMIN, team.as_str()] {
        assert_eq!(
            rpc(&app, token, "tools/list", json!({})).await["result"]["tools"].as_array().unwrap().len(),
            10
        );
    }
    // The transport is one POST per message: no stream to open with GET.
    assert_eq!(app.call(Method::GET, "/v1/mcp", Some(ADMIN), None).await.0, StatusCode::METHOD_NOT_ALLOWED);
}

#[sqlx::test(migrations = false)]
async fn metrics_daily_gives_the_cost_block_the_route_gives(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let child = app.child().await;
    let session = app.past_session(&child, "1 hour", 10).await;
    sqlx::query(
        "update sessions set agent_metrics = jsonb_build_object(
           'minutes', 10, 'llm_model', 'claude-haiku-5-5', 'input_tokens', 200000, 'output_tokens', 5000,
           'stt_seconds', 600, 'tts_chars', 4000)
         where id = $1::uuid",
    )
    .bind(&session)
    .execute(&app.state.pool)
    .await
    .unwrap();

    let daily = tool(&app, ADMIN, "metrics_daily", json!({ "days": 3 })).await;
    let days = daily["days"].as_array().unwrap();
    assert_eq!(days.len(), 3);
    let cost =
        days.iter().map(|day| &day["cost_usd"]).find(|cost| !cost.is_null()).expect("a day with a cost");
    for service in ["tutor", "supervisor", "speech_to_text", "voice", "total", "per_hour"] {
        assert!(cost[service].is_number(), "{service}: {cost}");
    }
    assert_eq!(cost["sessions"], 1);
    assert!(
        cost["tutor"].as_f64().unwrap() > 0.0 && cost["speech_to_text"].as_f64().unwrap() > 0.0,
        "{cost}"
    );
    let parts: f64 =
        ["tutor", "supervisor", "speech_to_text", "voice"].iter().map(|s| cost[*s].as_f64().unwrap()).sum();
    assert!((cost["total"].as_f64().unwrap() - parts).abs() < 0.02, "{cost}");
    // What the team's console reads, the same.
    let (status, route) = app.admin(Method::GET, "/v1/metrics/daily?days=3", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(daily, route);
    // And the days are kept to what the schema says.
    assert!(tool_error(&app, ADMIN, "metrics_daily", json!({ "days": 91 })).await.contains("from 1 to 90"));
    assert!(tool_error(&app, ADMIN, "metrics_daily", json!({})).await.contains("days"));

    let weekly = tool(&app, ADMIN, "metrics_weekly", json!({})).await;
    assert_eq!(weekly, app.admin(Method::GET, "/v1/metrics/weekly", None).await.1);
}

#[sqlx::test(migrations = false)]
async fn families_list_and_service_status_carry_no_name_and_no_address(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let quispe = named_family(&app, "Quispe Huamán", "Rosa Mamani", "rosa.mamani@example.org", "Mateo").await;
    let child = app.child_of(&quispe).await;
    app.past_session(&child, "2 days", 12).await;
    let vargas = named_family(&app, "Vargas Llosa", "Julio Ccori", "JULIO@example.net", "Valentina").await;
    let team = app.sign_in("team@example.org", "Teodoro Equipo").await;
    let names = [
        "Quispe",
        "Huamán",
        "Rosa",
        "Mamani",
        "Mateo",
        "Vargas",
        "Llosa",
        "Julio",
        "Ccori",
        "Valentina",
        "Teodoro",
        "Equipo",
        "example",
    ];
    let never_named = |what: &str, answer: &Value| {
        let text = answer.to_string();
        assert!(!text.contains('@'), "{what}: {text}");
        for name in names {
            assert!(!text.to_lowercase().contains(&name.to_lowercase()), "{what} names {name}: {text}");
        }
    };

    let listed = tool(&app, &team, "families_list", json!({ "status": "any", "limit": 300 })).await;
    never_named("families_list", &listed);
    let families = listed["families"].as_array().unwrap();
    assert_eq!(families.len(), 3, "{listed}");
    assert_eq!(listed["more"], false);
    for family in families {
        let mut keys: Vec<&str> = family.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "beta_accepted_at",
                "children",
                "created_at",
                "id",
                "last_session",
                "minutes_30d",
                "sessions_30d",
                "sessions_7d",
                "source",
                "standing"
            ],
            "{family}"
        );
    }
    let found = |id: &str| families.iter().find(|family| family["id"] == id).unwrap().clone();
    let quispe_row = found(&quispe);
    assert_eq!((quispe_row["children"].as_i64(), quispe_row["sessions_7d"].as_i64()), (Some(2), Some(1)));
    assert_eq!(quispe_row["minutes_30d"], 12.0);
    assert_eq!(found(&vargas)["standing"]["plan"], "trial");

    // By plan, and to a limit.
    let team_only = tool(&app, &team, "families_list", json!({ "status": "team", "limit": 5 })).await;
    assert_eq!(team_only["families"].as_array().unwrap().len(), 1);
    assert_eq!(team_only["families"][0]["standing"]["plan"], "team");
    let newest = tool(&app, &team, "families_list", json!({ "status": "any", "limit": 1 })).await;
    assert_eq!((newest["families"].as_array().unwrap().len(), &newest["more"]), (1, &json!(true)));
    assert!(
        tool_error(&app, &team, "families_list", json!({ "status": "rich", "limit": 5 }))
            .await
            .contains("status")
    );

    let status = tool(&app, &team, "service_status", json!({})).await;
    never_named("service_status", &status);
    assert_eq!(status["commit"], "0123456789ab");
    assert_eq!(status["version"], aule_platform::VERSION);
    assert_eq!(
        (status["families"]["families"].as_u64(), status["families"]["counted"].as_u64()),
        (Some(3), Some(3))
    );
    assert_eq!(status["families"]["by_plan"]["trial"], 2);
    assert_eq!(status["families"]["by_plan"]["team"], 1);
    assert_eq!(status["families"]["by_plan"]["paid"], 0);
    assert_eq!(status["sessions"]["open"], 0);
}

#[sqlx::test(migrations = false)]
async fn a_grant_through_the_tools_changes_the_plan_and_names_who_gave_it(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let family = named_family(&app, "Quispe", "Rosa", "rosa@example.org", "Mateo").await;
    let team = app.sign_in("team@example.org", "Team").await;

    let granted = tool(
        &app,
        &team,
        "family_grant",
        json!({ "family_id": family, "days": 30, "tier_id": "", "note": "pilot" }),
    )
    .await;
    assert_eq!(granted["family_id"], family.as_str());
    assert_eq!(
        (granted["standing"]["plan"].as_str(), granted["standing"]["left"].as_i64()),
        (Some("granted"), Some(3))
    );
    let kept: (Option<String>, Option<String>) =
        sqlx::query_as("select granted_by, note from subscriptions where family_id = $1::uuid")
            .bind(&family)
            .fetch_one(&app.state.pool)
            .await
            .unwrap();
    assert_eq!(kept, (Some("team@example.org".into()), Some("pilot".into())));
    // The family's page in the console says the same.
    let (_, page) = app.admin(Method::GET, &format!("/v1/admin/families/{family}"), None).await;
    assert_eq!(page["standing"]["plan"], "granted");

    let ended = tool(&app, &team, "family_ungrant", json!({ "family_id": family })).await;
    assert_eq!(ended["standing"]["plan"], "trial");
    assert_eq!(app.count("select count(*) from subscriptions where ends_at > now()").await, 0);

    // The operator's grant has nobody's address on it, and an empty note is none.
    tool(&app, ADMIN, "family_grant", json!({ "family_id": family, "days": 1, "tier_id": "", "note": "  " }))
        .await;
    let kept: (Option<String>, Option<String>) = sqlx::query_as(
        "select granted_by, note from subscriptions where family_id = $1::uuid and ends_at > now()",
    )
    .bind(&family)
    .fetch_one(&app.state.pool)
    .await
    .unwrap();
    assert_eq!(kept, (None, None));

    // What it refuses, it says, as the tool's error for the agent to read.
    let missing = uuid::Uuid::now_v7().to_string();
    for (name, arguments, says) in [
        ("family_grant", json!({ "family_id": family, "days": 0, "tier_id": "", "note": "" }), "days"),
        ("family_grant", json!({ "family_id": family, "days": 367, "tier_id": "", "note": "" }), "days"),
        ("family_grant", json!({ "family_id": family, "days": 3 }), "note"),
        (
            "family_grant",
            json!({ "family_id": family, "days": 3, "tier_id": "", "note": "x".repeat(501) }),
            "500",
        ),
        ("family_grant", json!({ "family_id": "Quispe", "days": 3, "tier_id": "", "note": "" }), "family_id"),
        (
            "family_grant",
            json!({ "family_id": missing, "days": 3, "tier_id": "", "note": "" }),
            "family not found",
        ),
        ("family_ungrant", json!({ "family_id": missing }), "family not found"),
    ] {
        let error = tool_error(&app, &team, name, arguments.clone()).await;
        assert!(error.contains(says), "{name} {arguments}: {error}");
    }
    assert_eq!(app.count("select count(*) from subscriptions").await, 2, "nothing refused was kept");

    // A tier the team gives at no cost, as the closed beta's, is granted the same way.
    let free = json!({ "name": "Beta cerrada", "price_cents": 0, "sessions_per_week": 3 });
    assert_eq!(app.admin(Method::PUT, "/v1/admin/tiers/beta", Some(free)).await.0, StatusCode::OK);
    let granted = tool(
        &app,
        &team,
        "family_grant",
        json!({ "family_id": family, "days": 30, "tier_id": "beta", "note": "" }),
    )
    .await;
    let tier = &granted["standing"]["tier"];
    assert_eq!((tier["id"].as_str(), tier["price_cents"].as_i64()), (Some("beta"), Some(0)));
}

#[sqlx::test(migrations = false)]
async fn what_is_not_a_proper_message_gets_a_json_rpc_error(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let app = app(pool);
    let error_of = |body: &[u8]| serde_json::from_slice::<Value>(body).unwrap();
    for (body, code) in [
        ("{not json", -32700),
        ("", -32700),
        (r#"[{"jsonrpc":"2.0","id":1,"method":"ping"}]"#, -32600),
        (r#"{"id":1,"method":"ping"}"#, -32600),
        (r#"{"jsonrpc":"1.0","id":1,"method":"ping"}"#, -32600),
        (r#"{"jsonrpc":"2.0","id":null,"method":"ping"}"#, -32600),
        (r#"{"jsonrpc":"2.0","id":{"a":1},"method":"ping"}"#, -32600),
        (r#"{"jsonrpc":"2.0","id":1,"method":7}"#, -32600),
    ] {
        let (status, answer) = post_raw(&app, Some(ADMIN), body, &[]).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        let answer = error_of(&answer);
        assert_eq!(
            (answer["jsonrpc"].as_str(), answer["error"]["code"].as_i64()),
            (Some("2.0"), Some(code)),
            "{body}"
        );
        assert!(answer.get("result").is_none(), "{body}");
    }
    // A request that is a message but asks for what is not there.
    let errors = [
        (json!({ "jsonrpc": "2.0", "id": "a", "method": "resources/list" }), -32601),
        (
            json!({ "jsonrpc": "2.0", "id": "b", "method": "tools/call", "params": { "name": "drop_tables" } }),
            -32602,
        ),
        (json!({ "jsonrpc": "2.0", "id": "c", "method": "tools/call", "params": {} }), -32602),
        (json!({ "jsonrpc": "2.0", "id": "d", "method": "tools/call", "params": [1] }), -32602),
        (
            json!({ "jsonrpc": "2.0", "id": "e", "method": "tools/call",
                    "params": { "name": "service_status", "arguments": "all" } }),
            -32602,
        ),
    ];
    for (request, code) in errors {
        let (status, answer) = app.call(Method::POST, "/v1/mcp", Some(ADMIN), Some(request.clone())).await;
        assert_eq!(status, StatusCode::OK, "{request}");
        assert_eq!(answer["id"], request["id"], "{answer}");
        assert_eq!(answer["error"]["code"], code, "{request}: {answer}");
        assert!(answer.get("result").is_none());
    }
    // An unknown tool's name is not echoed back.
    let (_, answer) = app
        .call(
            Method::POST,
            "/v1/mcp",
            Some(ADMIN),
            Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "Mateo's tool" } })),
        )
        .await;
    assert!(!answer.to_string().contains("Mateo"), "{answer}");
    // A notification of any kind gets 202 and no body.
    for note in [
        r#"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}"#,
        r#"{"jsonrpc":"2.0","method":"notifications/whatever"}"#,
    ] {
        let (status, body) = post_raw(&app, Some(ADMIN), note, &[]).await;
        assert_eq!((status, body.len()), (StatusCode::ACCEPTED, 0), "{note}");
    }
}

#[sqlx::test(migrations = false)]
async fn the_team_sets_tiers_grants_one_and_lets_families_into_the_beta(pool: PgPool) {
    aule_platform::migrate(&pool).await.unwrap();
    let mut app = app(pool);
    Arc::make_mut(&mut app.state.config).closed_beta = true;
    app.router = http::router(app.state.clone());
    let team = app.sign_in("team@example.org", "Team").await;
    let family = named_family(&app, "Quispe", "Rosa", "rosa@example.org", "Mateo").await;

    let listed = tool(&app, &team, "tiers_list", json!({})).await;
    assert_eq!(listed["tiers"][0]["id"], "paid", "{listed}");

    // Zero is no cap, since no argument may be null.
    let tier = json!({ "tier_id": "ten-hours", "name": "Ten hours", "price_cents": 2900,
                       "minutes_per_month": 600, "sessions_per_week": 0, "active": true, "position": 1 });
    let saved = tool(&app, &team, "tier_upsert", tier.clone()).await;
    assert_eq!(
        (saved["id"].as_str(), saved["minutes_per_month"].as_i64(), &saved["sessions_per_week"]),
        (Some("ten-hours"), Some(600), &Value::Null)
    );
    let listed = tool(&app, &team, "tiers_list", json!({})).await;
    assert_eq!(listed["tiers"].as_array().unwrap().len(), 2);
    let mut bad = tier.clone();
    bad["tier_id"] = json!("Ten Hours");
    assert!(tool_error(&app, &team, "tier_upsert", bad).await.contains("tier's id"));
    let mut bad = tier.clone();
    bad["minutes_per_month"] = json!(-1);
    assert!(tool_error(&app, &team, "tier_upsert", bad).await.contains("minutes_per_month"));

    // While the beta is closed, the family waits; the team lets it in, and can take it back.
    let beta =
        |status: &'static str| tool(&app, &team, "families_list", json!({ "status": status, "limit": 10 }));
    let waiting = beta("waitlist").await;
    assert_eq!(waiting["families"][0]["id"], family.as_str(), "{waiting}");
    assert_eq!(beta("beta").await["families"].as_array().unwrap().len(), 0);
    let accepted = tool(&app, &team, "family_beta_accept", json!({ "family_id": family })).await;
    assert_eq!(accepted["standing"]["plan"], "trial", "{accepted}");
    assert!(accepted["beta_accepted_at"].is_string());
    let by: Option<String> = sqlx::query_scalar("select beta_accepted_by from families where id = $1::uuid")
        .bind(&family)
        .fetch_one(&app.state.pool)
        .await
        .unwrap();
    assert_eq!(by.as_deref(), Some("team@example.org"));
    let in_beta = beta("beta").await;
    assert_eq!(in_beta["families"][0]["id"], family.as_str());
    assert!(in_beta["families"][0]["beta_accepted_at"].is_string());
    let revoked = tool(&app, &team, "family_beta_revoke", json!({ "family_id": family })).await;
    assert_eq!(
        (revoked["standing"]["plan"].as_str(), &revoked["beta_accepted_at"]),
        (Some("waitlist"), &Value::Null)
    );

    // A grant of a tier gives its caps, and lets the family into the beta with it.
    let granted = tool(
        &app,
        &team,
        "family_grant",
        json!({ "family_id": family, "days": 30, "tier_id": "ten-hours", "note": "" }),
    )
    .await;
    let standing = &granted["standing"];
    assert_eq!(
        (standing["plan"].as_str(), standing["tier"]["id"].as_str(), standing["minutes_allowed"].as_i64()),
        (Some("granted"), Some("ten-hours"), Some(600)),
        "{granted}"
    );
    assert_eq!(beta("beta").await["families"].as_array().unwrap().len(), 1);
    // An empty tier is the default one; a retired or unknown one is refused.
    let default = json!({ "family_id": family, "days": 1, "tier_id": "", "note": "" });
    assert_eq!(tool(&app, &team, "family_grant", default).await["standing"]["plan"], "granted");
    let mut retired = tier;
    retired["active"] = json!(false);
    tool(&app, &team, "tier_upsert", retired).await;
    for tier_id in ["ten-hours", "gold"] {
        let refused = json!({ "family_id": family, "days": 3, "tier_id": tier_id, "note": "" });
        assert!(tool_error(&app, &team, "family_grant", refused).await.contains("tier_id"), "{tier_id}");
    }
    let missing = json!({ "family_id": uuid::Uuid::now_v7() });
    for name in ["family_beta_accept", "family_beta_revoke"] {
        assert!(tool_error(&app, &team, name, missing.clone()).await.contains("family not found"), "{name}");
    }
}
