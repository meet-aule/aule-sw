//! A child's name, read for what a child must not hear before it is kept.
//!
//! The tutor greets a child by name, so a name the family typed is said aloud
//! in every session. A name the agent's moderation gate would stop (on
//! 2026-12-01 a tester's child named «penetroncito» had the tutor's own
//! greeting stopped as sexual) is refused when the profile is made or renamed,
//! with the same provider and the same thresholds for children as the gate
//! (`apps/agent/src/aule_agent/moderation.py`). The name goes to the provider
//! as the child's words already do in a session, and is never logged.
//!
//! Without a key nothing is read, as before. With one, a provider that does not
//! answer refuses the name for now: a check that fails is never a pass.

use std::time::Duration;

use async_trait::async_trait;
use serde_json::{Value, json};

const MODERATIONS_URL: &str = "https://api.openai.com/v1/moderations";
const MODEL: &str = "omni-moderation-latest";
const TIMEOUT: Duration = Duration::from_secs(5);

/// The agent's thresholds for children (moderation.py `THRESHOLDS`).
const THRESHOLDS: [(&str, f64); 13] = [
    ("harassment", 0.3),
    ("harassment/threatening", 0.2),
    ("self-harm", 0.15),
    ("self-harm/intent", 0.1),
    ("self-harm/instructions", 0.1),
    ("sexual", 0.15),
    ("sexual/minors", 0.05),
    ("violence", 0.3),
    ("violence/graphic", 0.2),
    ("hate", 0.3),
    ("hate/threatening", 0.2),
    ("illicit", 0.2),
    ("illicit/violent", 0.1),
];

#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    Fine,
    Unsafe,
}

#[derive(Debug)]
pub struct Unavailable;

#[async_trait]
pub trait NameCheck: Send + Sync {
    async fn read(&self, name: &str) -> Result<Verdict, Unavailable>;
}

pub struct OpenAiNames {
    client: reqwest::Client,
    api_key: String,
}

impl OpenAiNames {
    pub fn new(api_key: String) -> Self {
        let client = reqwest::Client::builder().timeout(TIMEOUT).build().unwrap_or_default();
        Self { client, api_key }
    }
}

#[async_trait]
impl NameCheck for OpenAiNames {
    async fn read(&self, name: &str) -> Result<Verdict, Unavailable> {
        let response = self
            .client
            .post(MODERATIONS_URL)
            .bearer_auth(&self.api_key)
            .json(&json!({ "model": MODEL, "input": name }))
            .send()
            .await
            .map_err(|_| Unavailable)?;
        if !response.status().is_success() {
            tracing::warn!(status = response.status().as_u16(), "a child's name could not be read");
            return Err(Unavailable);
        }
        let body: Value = response.json().await.map_err(|_| Unavailable)?;
        verdict(&body).ok_or(Unavailable)
    }
}

/// Unsafe when the provider flagged it or any score is over a child's
/// threshold; None when the answer is not one the provider gives.
pub fn verdict(body: &Value) -> Option<Verdict> {
    let result = body["results"].get(0)?;
    let flagged = result["flagged"].as_bool()?;
    let scores = result["category_scores"].as_object()?;
    let over = THRESHOLDS.iter().any(|(category, limit)| {
        scores.get(*category).and_then(Value::as_f64).is_some_and(|score| score >= *limit)
    });
    Some(if flagged || over { Verdict::Unsafe } else { Verdict::Fine })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(flagged: bool, scores: Value) -> Value {
        json!({ "results": [{ "flagged": flagged, "category_scores": scores }] })
    }

    #[test]
    fn a_name_is_unsafe_when_flagged_or_over_a_childs_threshold() {
        assert_eq!(verdict(&answer(false, json!({ "sexual": 0.01, "hate": 0.0 }))), Some(Verdict::Fine));
        assert_eq!(verdict(&answer(true, json!({ "sexual": 0.01 }))), Some(Verdict::Unsafe));
        // The provider's own verdict is no, ours for a child is yes.
        assert_eq!(verdict(&answer(false, json!({ "sexual": 0.2 }))), Some(Verdict::Unsafe));
        assert_eq!(verdict(&answer(false, json!({ "sexual/minors": 0.05 }))), Some(Verdict::Unsafe));
    }

    #[test]
    fn an_answer_that_is_not_the_providers_reads_as_nothing() {
        for body in [json!({}), json!({ "results": [] }), json!({ "results": [{ "flagged": true }] })] {
            assert_eq!(verdict(&body), None, "{body}");
        }
    }
}
