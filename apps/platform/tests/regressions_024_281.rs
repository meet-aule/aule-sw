//! Regression tests for fix pull requests that need no database.

use std::sync::Mutex;

use async_trait::async_trait;
use aule_platform::learning::{Candidate, Reason};
use aule_platform::llm::{Llm, LlmError, Request};
use aule_platform::supervisor::{ChildContext, PlanInputs, plan};
use serde_json::{Value, json};

/// A stand-in for the model: it answers with an empty plan and keeps the instructions it was given.
struct Recording(Mutex<Vec<String>>);

#[async_trait]
impl Llm for Recording {
    async fn answer(&self, request: Request<'_>) -> Result<Value, LlmError> {
        self.0.lock().unwrap().push(request.system.to_string());
        Ok(json!({ "goal": "Practise adding fractions.", "skills": [], "approach": [], "remember": [] }))
    }
}

// Regression: #48, a plan asked the student to tell colours apart on a screen that has none
#[tokio::test]
async fn the_plan_is_asked_for_activities_that_do_not_depend_on_colour() {
    let llm = Recording(Mutex::new(Vec::new()));
    let child = ChildContext { language: "es".into(), ..Default::default() };
    let candidates = [Candidate {
        skill_id: "fractions.add".into(),
        name: None,
        reason: Reason::InProgress,
        p_now: Some(0.6),
        target_difficulty: None,
    }];
    let inputs = PlanInputs {
        child: &child,
        candidates: &candidates,
        memories: &[],
        last_next_step: None,
        objective: None,
        minutes: 15,
        first_session: false,
        school: None,
        topic_catalog: &[],
    };

    plan(&llm, &inputs).await.unwrap();

    let asked = llm.0.lock().unwrap();
    assert_eq!(asked.len(), 1);
    let rule = "never plan an activity that depends on telling colours apart";
    assert!(asked[0].contains(rule), "{}", asked[0]);
}
