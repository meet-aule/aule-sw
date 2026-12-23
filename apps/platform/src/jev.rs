//! TypeSafe's Jev, asked a typed question about state the platform sends.
//!
//! One client for the platform's readers: a child's name before it is kept
//! (`names`) and what a student wants from the session engine
//! (`engine::intent`). Each reader writes its own request, pins the model it
//! was evaluated with and reads the answer by its own rule; this only sends
//! the request and hands back the answer's body. It sends nothing it is not
//! given, and logs nothing of what it sends or gets.

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

/// US-only processing, as the privacy assessment lists TypeSafe (the agent's
/// `jev.py` says why).
const ENDPOINT: &str = "https://api.us.typesafe.ai/v1/systemone";
/// A larger answer is no answer of Jev's to a question of the platform's.
const MAX_RESPONSE_BYTES: usize = 16_000;

/// A request that got no answer: why, by its status when there was one. The
/// body of a refusal may quote what was sent, so it is never kept.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Unanswered {
    pub status: Option<u16>,
    /// The time ran out before the answer came.
    pub late: bool,
}

#[derive(Clone)]
pub struct Jev {
    client: reqwest::Client,
    api_key: String,
    endpoint: String,
}

impl Jev {
    /// A client that waits `timeout` for each answer.
    pub fn new(api_key: String, timeout: Duration) -> Self {
        Self::at(ENDPOINT.to_string(), api_key, timeout)
    }

    /// The same, for a server of a test.
    pub fn at(endpoint: String, api_key: String, timeout: Duration) -> Self {
        let client = reqwest::Client::builder().timeout(timeout).build().unwrap_or_default();
        Self { client, api_key, endpoint }
    }

    /// The body of Jev's answer to `request`, as JSON; the reader checks the
    /// model and the answers in it.
    pub async fn ask<T: Serialize + ?Sized>(&self, request: &T) -> Result<Value, Unanswered> {
        let failed = |error: reqwest::Error| Unanswered { status: None, late: error.is_timeout() };
        let response = self
            .client
            .post(&self.endpoint)
            .bearer_auth(&self.api_key)
            .json(request)
            .send()
            .await
            .map_err(failed)?;
        if !response.status().is_success() {
            return Err(Unanswered { status: Some(response.status().as_u16()), late: false });
        }
        let raw = response.bytes().await.map_err(failed)?;
        if raw.len() > MAX_RESPONSE_BYTES {
            return Err(Unanswered { status: None, late: false });
        }
        serde_json::from_slice(&raw).map_err(|_| Unanswered { status: None, late: false })
    }
}
