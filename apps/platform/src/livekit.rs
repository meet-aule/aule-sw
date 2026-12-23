//! LiveKit rooms and the tokens to join them.
//!
//! The platform opens each session's room through LiveKit's server API and
//! asks for the tutor there, with what only the agent may read: its token for
//! the platform and the family's note. LiveKit hands that to the agent's job
//! and to no participant. The token a person receives is a JWT signed with
//! the API secret (HS256): signed, not encrypted, and sent by the browser in
//! the address of its WebSocket, where a proxy's logs can keep it. So it lets
//! one person into one room and carries nothing else.

use std::time::Duration;

use aes_gcm::Aes256Gcm;
use aes_gcm::aead::{Aead, Payload};
use async_trait::async_trait;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, KeyInit, Mac};
use serde_json::{Value, json};
use sha2::Sha256;

use crate::config::LiveKit;

/// Nobody is in a room when the platform opens it: the person has this long
/// to join, and the tutor waits for them.
const EMPTY_TIMEOUT_SECONDS: u32 = 30;
/// The browser and device must have time to reconnect to this same room.
/// Closing it early also ends the platform session.
const DEPARTURE_TIMEOUT_SECONDS: u32 = 120;
/// The person and the tutor.
const MAX_PARTICIPANTS: u32 = 2;
/// A token for LiveKit's server API is made for one call.
const API_TOKEN_SECONDS: i64 = 60;
const API_TIMEOUT: Duration = Duration::from_secs(5);

pub struct RoomToken<'a> {
    pub room: &'a str,
    pub identity: &'a str,
    pub name: &'a str,
    pub ttl_seconds: i64,
}

/// What a person joins a session's room with. No room configuration and no
/// agent dispatch: the platform opened the room already.
pub fn room_token(livekit: &LiveKit, token: &RoomToken, now: i64) -> String {
    let claims = json!({
        "iss": livekit.api_key,
        "sub": token.identity,
        "name": token.name,
        "nbf": now - 10,
        "exp": now + token.ttl_seconds,
        "video": {
            "room": token.room,
            "roomJoin": true,
            "canPublish": true,
            "canSubscribe": true,
            "canPublishData": true,
            "canPublishSources": ["microphone", "camera"],
        },
    });
    sign(&claims, &livekit.api_secret)
}

/// The room a person's token lets its holder join, when the token is one this
/// platform signed (`room_token`) and is in its lifetime; None for anything
/// else. LiveKit makes a room for any valid token that names one, so whoever
/// joins on a person's behalf (the device bridge) asks this first.
pub fn room_of(livekit: &LiveKit, token: &str, now: i64) -> Option<String> {
    let mut parts = token.split('.');
    let (Some(header), Some(claims), Some(signature), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return None;
    };
    let mut mac =
        Hmac::<Sha256>::new_from_slice(livekit.api_secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(format!("{header}.{claims}").as_bytes());
    mac.verify_slice(&URL_SAFE_NO_PAD.decode(signature).ok()?).ok()?;
    let read = |part: &str| serde_json::from_slice::<Value>(&URL_SAFE_NO_PAD.decode(part).ok()?).ok();
    if read(header)?["alg"] != "HS256" {
        return None;
    }
    let claims = read(claims)?;
    let in_lifetime = claims["exp"].as_i64().is_some_and(|exp| now < exp)
        && claims["nbf"].as_i64().is_none_or(|nbf| nbf <= now);
    if claims["iss"] != livekit.api_key.as_str() || !in_lifetime || claims["video"]["roomJoin"] != true {
        return None;
    }
    claims["video"]["room"].as_str().filter(|room| !room.is_empty()).map(str::to_string)
}

/// A session's room, as the platform asks LiveKit to open it.
pub struct NewRoom<'a> {
    pub name: &'a str,
    pub agent_name: &'a str,
    /// For the agent's job only. Unlike room metadata, no participant can
    /// read it, and unlike a token's, it never reaches a browser or a device:
    /// it goes from the platform to LiveKit at `LIVEKIT_URL`, the address the
    /// agent itself connects to, and from LiveKit to the agent.
    pub dispatch_metadata: &'a Value,
}

/// The independent key shared by Aule's platform and tutor, never by LiveKit.
#[derive(Clone)]
pub struct DispatchKey([u8; 32]);

impl std::fmt::Debug for DispatchKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("DispatchKey([redacted])")
    }
}

impl DispatchKey {
    pub fn from_hex(value: &str) -> Option<Self> {
        let mut bytes = [0u8; 32];
        hex::decode_to_slice(value, &mut bytes).ok()?;
        Some(Self(bytes))
    }

    fn seal(&self, room: &str, metadata: &str, nonce: [u8; 12]) -> Result<String, RoomError> {
        let cipher = Aes256Gcm::new((&self.0).into());
        let encrypted = cipher
            .encrypt((&nonce).into(), Payload { msg: metadata.as_bytes(), aad: room.as_bytes() })
            .map_err(|_| RoomError("could not protect the agent dispatch".into()))?;
        let mut envelope = nonce.to_vec();
        envelope.extend(encrypted);
        Ok(format!("aule-v1.{}", URL_SAFE_NO_PAD.encode(envelope)))
    }
}

/// The body of LiveKit's RoomService/CreateRoom. When LiveKit relays a sealed
/// dispatch, the agent authenticates its assigned room name when it opens it.
fn create_room(room: &NewRoom, key: Option<&DispatchKey>) -> Result<Value, RoomError> {
    let metadata = room.dispatch_metadata.to_string();
    let metadata = match key {
        Some(key) => key.seal(room.name, &metadata, rand::random())?,
        None => metadata,
    };
    Ok(json!({
        "name": room.name,
        "emptyTimeout": EMPTY_TIMEOUT_SECONDS,
        "departureTimeout": DEPARTURE_TIMEOUT_SECONDS,
        "maxParticipants": MAX_PARTICIPANTS,
        "agents": [{
            "agentName": room.agent_name,
            "metadata": metadata,
        }],
    }))
}

/// A token for the server API that may create rooms and nothing else.
fn api_token(livekit: &LiveKit, now: i64) -> String {
    let claims = json!({
        "iss": livekit.api_key,
        "nbf": now - 10,
        "exp": now + API_TOKEN_SECONDS,
        "video": { "roomCreate": true },
    });
    sign(&claims, &livekit.api_secret)
}

/// A token for the server API that may read one room and nothing else.
fn room_admin_token(livekit: &LiveKit, room: &str, now: i64) -> String {
    let claims = json!({
        "iss": livekit.api_key,
        "nbf": now - 10,
        "exp": now + API_TOKEN_SECONDS,
        "video": { "roomAdmin": true, "room": room },
    });
    sign(&claims, &livekit.api_secret)
}

/// Whether LiveKit's `ListParticipants` answer has the tutor in it. LiveKit
/// names an agent's kind "AGENT" (4 as a number); its identity starts with
/// "agent-" in every version that sends no kind.
fn has_agent(answer: &Value) -> bool {
    answer["participants"].as_array().is_some_and(|participants| {
        participants.iter().any(|participant| {
            participant["kind"] == "AGENT"
                || participant["kind"] == 4
                || participant["identity"].as_str().is_some_and(|identity| identity.starts_with("agent-"))
        })
    })
}

#[derive(Debug, thiserror::Error)]
#[error("LiveKit did not open the room: {0}")]
pub struct RoomError(pub String);

/// Opens a session's room with the tutor asked for in it, and says whether
/// the tutor is still there.
#[async_trait]
pub trait Rooms: Send + Sync {
    async fn open(&self, room: &NewRoom<'_>) -> Result<(), RoomError>;
    /// True while a tutor is in the room; false when the room has none or
    /// LiveKit has no such room. An error when LiveKit cannot say, which
    /// must never be read as "gone".
    async fn tutor_in(&self, room: &str) -> Result<bool, RoomError>;
}

/// LiveKit's server API, at the address the agent connects to.
pub struct LiveKitRooms {
    livekit: LiveKit,
    http: reqwest::Client,
}

impl LiveKitRooms {
    pub fn new(livekit: LiveKit) -> Self {
        let http = reqwest::Client::builder().timeout(API_TIMEOUT).build().unwrap_or_default();
        Self { livekit, http }
    }
}

#[async_trait]
impl Rooms for LiveKitRooms {
    async fn open(&self, room: &NewRoom<'_>) -> Result<(), RoomError> {
        let response = self
            .http
            .post(format!("{}/twirp/livekit.RoomService/CreateRoom", self.livekit.service_url))
            .bearer_auth(api_token(&self.livekit, crate::when::now().unix_timestamp()))
            .json(&create_room(room, self.livekit.dispatch_key_for(room.agent_name))?)
            .send()
            .await
            .map_err(|error| RoomError(error.without_url().to_string()))?;
        if !response.status().is_success() {
            // The answer may repeat what was sent, so only the status is kept.
            return Err(RoomError(format!("LiveKit answered {}", response.status().as_u16())));
        }
        Ok(())
    }

    async fn tutor_in(&self, room: &str) -> Result<bool, RoomError> {
        let response = self
            .http
            .post(format!("{}/twirp/livekit.RoomService/ListParticipants", self.livekit.service_url))
            .bearer_auth(room_admin_token(&self.livekit, room, crate::when::now().unix_timestamp()))
            .json(&json!({ "room": room }))
            .send()
            .await
            .map_err(|error| RoomError(error.without_url().to_string()))?;
        let status = response.status();
        let answer: Value = response.json().await.unwrap_or(Value::Null);
        // LiveKit 1.13 lists no one in a room that does not exist; a version
        // that answers "not found" says the same. A 404 from anything in
        // between (a proxy, a wrong address) says nothing.
        if status == reqwest::StatusCode::NOT_FOUND && answer["code"] == "not_found" {
            return Ok(false);
        }
        if !status.is_success() {
            return Err(RoomError(format!("LiveKit answered {}", status.as_u16())));
        }
        // No participants (`[]`, or left out) is no tutor.
        if !answer.is_object() {
            return Err(RoomError("LiveKit's answer was not JSON".into()));
        }
        Ok(has_agent(&answer))
    }
}

fn sign(claims: &Value, secret: &str) -> String {
    let encode = |value: &Value| URL_SAFE_NO_PAD.encode(value.to_string());
    let signed = format!("{}.{}", encode(&json!({ "alg": "HS256", "typ": "JWT" })), encode(claims));
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(signed.as_bytes());
    format!("{signed}.{}", URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::Router;
    use axum::http::{HeaderMap, StatusCode};
    use axum::routing::post;

    use super::*;

    fn livekit(service_url: &str) -> LiveKit {
        LiveKit {
            public_url: "wss://live.example.org".into(),
            service_url: service_url.into(),
            api_key: "key".into(),
            api_secret: "secret".into(),
            dispatch_key: None,
            trial_agent: None,
        }
    }

    fn decode(part: &str) -> Value {
        serde_json::from_slice(&URL_SAFE_NO_PAD.decode(part).unwrap()).unwrap()
    }

    /// The claims of a token signed with "secret", after checking the signature (RFC 7515).
    fn verified(jwt: &str) -> Value {
        let parts: Vec<&str> = jwt.split('.').collect();
        assert_eq!(parts.len(), 3);
        assert_eq!(decode(parts[0]), json!({ "alg": "HS256", "typ": "JWT" }));
        let mut mac = Hmac::<Sha256>::new_from_slice(b"secret").unwrap();
        mac.update(format!("{}.{}", parts[0], parts[1]).as_bytes());
        assert_eq!(URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()), parts[2]);
        decode(parts[1])
    }

    fn dispatch() -> Value {
        json!({ "audience": "child", "session_id": "s1", "platform_token": "agent-only", "tutor_persona_note": "dinosaurios" })
    }

    #[test]
    fn a_person_s_token_lets_them_into_one_room_and_carries_nothing_else() {
        let jwt = room_token(
            &livekit("http://127.0.0.1:7880"),
            &RoomToken { room: "session-abc", identity: "child-1", name: "Student", ttl_seconds: 600 },
            1_000,
        );

        let claims = verified(&jwt);
        let mut fields: Vec<&str> = claims.as_object().unwrap().keys().map(String::as_str).collect();
        fields.sort_unstable();
        assert_eq!(fields, ["exp", "iss", "name", "nbf", "sub", "video"]);
        assert_eq!(
            (&claims["iss"], &claims["sub"], &claims["exp"]),
            (&json!("key"), &json!("child-1"), &json!(1_600))
        );
        assert_eq!(
            claims["video"],
            json!({
                "room": "session-abc",
                "roomJoin": true,
                "canPublish": true,
                "canSubscribe": true,
                "canPublishData": true,
                "canPublishSources": ["microphone", "camera"],
            })
        );
    }

    #[test]
    fn only_a_token_this_platform_signed_names_its_room_and_only_in_its_lifetime() {
        let ours = livekit("http://127.0.0.1:7880");
        let token = |identity: &str, ttl_seconds: i64| {
            room_token(
                &ours,
                &RoomToken { room: "session-abc", identity, name: "Student", ttl_seconds },
                1_000,
            )
        };
        let jwt = token("child-1", 600);
        assert_eq!(room_of(&ours, &jwt, 1_000).as_deref(), Some("session-abc"));
        assert_eq!(room_of(&ours, &jwt, 1_599).as_deref(), Some("session-abc"));
        assert_eq!(room_of(&ours, &jwt, 1_600), None, "expired");
        assert_eq!(room_of(&ours, &jwt, 980), None, "not yet valid");

        // Another deployment's secret, or another key with the same secret.
        let mut other = livekit("http://127.0.0.1:7880");
        other.api_secret = "another".into();
        assert_eq!(room_of(&other, &jwt, 1_000), None);
        let mut renamed = livekit("http://127.0.0.1:7880");
        renamed.api_key = "another".into();
        assert_eq!(room_of(&renamed, &jwt, 1_000), None);

        // Claims changed after signing, a signature cut off, and what is no token.
        let parts: Vec<&str> = jwt.split('.').collect();
        let mut claims = decode(parts[1]);
        claims["video"]["room"] = json!("session-other");
        let forged = format!("{}.{}.{}", parts[0], URL_SAFE_NO_PAD.encode(claims.to_string()), parts[2]);
        assert_eq!(room_of(&ours, &forged, 1_000), None);
        assert_eq!(room_of(&ours, &format!("{}.{}.", parts[0], parts[1]), 1_000), None);
        assert_eq!(room_of(&ours, &format!("{jwt}.more"), 1_000), None);
        for nonsense in ["", "a.b.c", "not a token"] {
            assert_eq!(room_of(&ours, nonsense, 1_000), None);
        }

        // Signed, but not a person's way into a room: the server API's own token.
        assert_eq!(room_of(&ours, &api_token(&ours, 1_000), 1_000), None);
        let unsigned_alg = format!(
            "{}.{}.{}",
            URL_SAFE_NO_PAD.encode(json!({ "alg": "none", "typ": "JWT" }).to_string()),
            parts[1],
            parts[2]
        );
        assert_eq!(room_of(&ours, &unsigned_alg, 1_000), None);
    }

    #[test]
    fn sealed_dispatch_matches_the_tutor_and_uses_a_fresh_nonce_for_every_request() {
        let vector: Value =
            serde_json::from_str(include_str!("../../../contracts/livekit-dispatch/vector.json")).unwrap();
        let key = DispatchKey(std::array::from_fn(|i| i as u8));
        let room = NewRoom {
            name: vector["room"].as_str().unwrap(),
            agent_name: "aule-tutor",
            dispatch_metadata: &vector["metadata"],
        };
        let sealed = key
            .seal(room.name, &room.dispatch_metadata.to_string(), std::array::from_fn(|i| i as u8))
            .unwrap();
        assert_eq!(sealed, vector["envelope"]);
        let body = create_room(&room, Some(&key)).unwrap();
        let second = create_room(&room, Some(&key)).unwrap();
        assert_ne!(body["agents"][0]["metadata"], second["agents"][0]["metadata"]);
        assert!(body["agents"][0]["metadata"].as_str().unwrap().starts_with("aule-v1."));
        assert!(!body.to_string().contains("platform_token"));
        assert!(!body.to_string().contains("synthetic-only"));
    }

    #[test]
    fn the_room_asks_for_the_tutor_with_what_only_the_agent_may_read() {
        let metadata = dispatch();
        let body = create_room(
            &NewRoom { name: "session-abc", agent_name: "aule-tutor", dispatch_metadata: &metadata },
            None,
        )
        .unwrap();

        assert_eq!(body["name"], "session-abc");
        assert_eq!(body["emptyTimeout"], 30);
        assert_eq!(body["departureTimeout"], 120);
        assert_eq!(body["maxParticipants"], 2);
        assert!(body.get("metadata").is_none(), "room metadata is read by every participant");
        let agents = body["agents"].as_array().unwrap();
        assert_eq!(agents.len(), 1);
        assert_eq!(agents[0]["agentName"], "aule-tutor");
        assert_eq!(serde_json::from_str::<Value>(agents[0]["metadata"].as_str().unwrap()).unwrap(), metadata);
    }

    #[test]
    fn the_server_api_token_only_creates_rooms_and_soon_expires() {
        let claims = verified(&api_token(&livekit("http://127.0.0.1:7880"), 1_000));
        assert_eq!(claims["iss"], "key");
        assert_eq!(claims["video"], json!({ "roomCreate": true }));
        assert_eq!(claims["exp"], 1_060);
        assert!(claims.get("sub").is_none());
    }

    #[test]
    fn the_token_to_read_a_room_reads_that_room_only_and_soon_expires() {
        let claims = verified(&room_admin_token(&livekit("http://127.0.0.1:7880"), "session-abc", 1_000));
        assert_eq!(claims["video"], json!({ "roomAdmin": true, "room": "session-abc" }));
        assert_eq!(claims["exp"], 1_060);
        assert!(claims.get("sub").is_none());
        // Not a way into a room for whoever finds it.
        assert_eq!(
            room_of(&livekit("http://127.0.0.1:7880"), &room_admin_token(&livekit("x"), "r", 1_000), 1_000),
            None
        );
    }

    /// LiveKit's `ListParticipants`, answering `status` and `body` and keeping
    /// what it was asked.
    async fn participants(
        status: StatusCode,
        body: &str,
    ) -> (LiveKitRooms, Arc<Mutex<Vec<(String, Value)>>>) {
        let seen: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
        let kept = seen.clone();
        let body = body.to_string();
        let server = Router::new().route(
            "/twirp/livekit.RoomService/ListParticipants",
            post(move |headers: HeaderMap, asked: String| async move {
                let authorization = headers.get("authorization").unwrap().to_str().unwrap().to_string();
                kept.lock().unwrap().push((authorization, serde_json::from_str(&asked).unwrap()));
                (status, [("content-type", "application/json")], body)
            }),
        );
        (LiveKitRooms::new(livekit(&serve(server).await)), seen)
    }

    #[tokio::test]
    async fn the_tutor_is_in_the_room_while_livekit_lists_an_agent_there() {
        let child = r#"{"sid": "PA_1", "identity": "child-abc", "state": "JOINED", "kind": "STANDARD"}"#;
        let agent = r#"{"sid": "PA_2", "identity": "agent-AJ_x", "kind": "AGENT"}"#;
        for (body, there) in [
            (format!(r#"{{"participants": [{child}, {agent}]}}"#), true),
            (r#"{"participants": [{"identity": "x", "kind": 4}]}"#.to_string(), true),
            (r#"{"participants": [{"identity": "agent-AJ_y"}]}"#.to_string(), true),
            // The child alone, and a room nobody is in or that does not exist,
            // which LiveKit 1.13 answers alike.
            (format!(r#"{{"participants": [{child}]}}"#), false),
            (r#"{"participants": []}"#.to_string(), false),
            ("{}".to_string(), false),
        ] {
            let (rooms, seen) = participants(StatusCode::OK, &body).await;
            assert_eq!(rooms.tutor_in("session-abc").await.unwrap(), there, "{body}");
            let seen = seen.lock().unwrap();
            let (authorization, asked) = &seen[0];
            assert_eq!(asked, &json!({ "room": "session-abc" }));
            let claims = verified(authorization.strip_prefix("Bearer ").unwrap());
            assert_eq!(claims["video"], json!({ "roomAdmin": true, "room": "session-abc" }));
        }
    }

    #[tokio::test]
    async fn only_livekit_s_own_room_not_found_says_the_tutor_is_gone() {
        let (rooms, _) = participants(
            StatusCode::NOT_FOUND,
            r#"{"code": "not_found", "msg": "requested room does not exist"}"#,
        )
        .await;
        assert!(!rooms.tutor_in("session-abc").await.unwrap());

        // Anything else is LiveKit not saying: a 404 from something in
        // between, a refusal, a failure, an answer that is not LiveKit's, nobody.
        for (status, body) in [
            (StatusCode::NOT_FOUND, "404 page not found"),
            (StatusCode::UNAUTHORIZED, r#"{"code": "unauthenticated", "msg": "invalid token"}"#),
            (StatusCode::INTERNAL_SERVER_ERROR, r#"{"code": "internal"}"#),
            (StatusCode::OK, "<html>a proxy's page</html>"),
        ] {
            let (rooms, _) = participants(status, body).await;
            assert!(rooms.tutor_in("session-abc").await.is_err(), "{status} {body}");
        }
        assert!(LiveKitRooms::new(livekit("http://127.0.0.1:9")).tutor_in("session-abc").await.is_err());
    }

    async fn serve(router: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        format!("http://{address}")
    }

    #[tokio::test]
    async fn a_room_is_opened_through_livekit_s_server_api() {
        type Seen = Arc<Mutex<Vec<(String, String, Value)>>>;
        let seen: Seen = Arc::default();
        let kept = seen.clone();
        let server = Router::new().route(
            "/twirp/livekit.RoomService/CreateRoom",
            post(move |headers: HeaderMap, body: String| async move {
                let header = |name: &str| headers.get(name).unwrap().to_str().unwrap().to_string();
                let body: Value = serde_json::from_str(&body).unwrap();
                kept.lock().unwrap().push((header("authorization"), header("content-type"), body.clone()));
                axum::Json(json!({ "name": body["name"], "sid": "RM_test" }))
            }),
        );
        let endpoint = serve(server).await;
        let metadata = dispatch();
        let room = NewRoom { name: "session-abc", agent_name: "aule-tutor", dispatch_metadata: &metadata };
        for key in [None, Some(DispatchKey([23; 32]))] {
            let mut settings = livekit(&endpoint);
            settings.dispatch_key = key;
            LiveKitRooms::new(settings).open(&room).await.unwrap();
        }

        let seen = seen.lock().unwrap();
        let (authorization, content_type, body) = &seen[0];
        assert_eq!(content_type, "application/json");
        let claims = verified(authorization.strip_prefix("Bearer ").unwrap());
        assert_eq!(claims["video"], json!({ "roomCreate": true }));
        assert!(claims["exp"].as_i64().unwrap() <= crate::when::now().unix_timestamp() + API_TOKEN_SECONDS);
        assert_eq!(body["agents"][0]["metadata"], metadata.to_string());
        let hosted = &seen[1].2;
        assert!(hosted["agents"][0]["metadata"].as_str().unwrap().starts_with("aule-v1."));
        assert!(!hosted.to_string().contains("agent-only"));
    }

    #[tokio::test]
    async fn a_room_livekit_refuses_is_an_error_that_repeats_nothing_secret() {
        let server = Router::new().route(
            "/twirp/livekit.RoomService/CreateRoom",
            post(|body: String| async move { (StatusCode::UNAUTHORIZED, body) }),
        );
        let rooms = LiveKitRooms::new(livekit(&serve(server).await));
        let metadata = dispatch();

        let error = rooms
            .open(&NewRoom { name: "session-abc", agent_name: "aule-tutor", dispatch_metadata: &metadata })
            .await
            .unwrap_err()
            .to_string();
        assert!(error.contains("401"), "{error}");
        assert!(!error.contains("agent-only") && !error.contains("dinosaurios"), "{error}");

        // Nobody answering is an error too, not a wait.
        let gone = LiveKitRooms::new(livekit("http://127.0.0.1:9"));
        assert!(
            gone.open(&NewRoom {
                name: "session-abc",
                agent_name: "aule-tutor",
                dispatch_metadata: &metadata
            })
            .await
            .is_err()
        );
    }
}
