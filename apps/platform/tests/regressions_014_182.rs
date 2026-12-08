//! Regression tests for fix pull requests, on the supervisor's questions to
//! the model as the code that asks them builds them. No database.

use std::sync::Mutex;

use async_trait::async_trait;
use serde_json::{Value, json};

use aule_platform::llm::{Effort, Llm, LlmError, Request, Tier};
use aule_platform::supervisor::{self, Brief, ChildContext, PlanInputs, Turn};

/// What one request asked for.
struct Asked {
    tier: Tier,
    effort: Effort,
    system: String,
}

/// Answers every request with the same object and keeps what it was asked.
struct Recording {
    reply: Value,
    asked: Mutex<Vec<Asked>>,
}

impl Recording {
    fn replying(reply: Value) -> Self {
        Self { reply, asked: Mutex::new(Vec::new()) }
    }

    /// The one request made.
    fn only(&self) -> Asked {
        let mut asked = self.asked.lock().unwrap();
        assert_eq!(asked.len(), 1);
        asked.remove(0)
    }
}

#[async_trait]
impl Llm for Recording {
    async fn answer(&self, request: Request<'_>) -> Result<Value, LlmError> {
        self.asked.lock().unwrap().push(Asked {
            tier: request.tier,
            effort: request.effort,
            system: request.system.to_string(),
        });
        Ok(self.reply.clone())
    }
}

/// The plan's request, for a student the supervisor knows nothing about.
async fn plan_asked() -> Asked {
    let llm =
        Recording::replying(json!({ "goal": "Practise.", "skills": [], "approach": [], "remember": [] }));
    let child = ChildContext { language: "es".into(), ..Default::default() };
    let inputs = PlanInputs {
        child: &child,
        candidates: &[],
        memories: &[],
        last_next_step: None,
        objective: None,
        minutes: 15,
        first_session: false,
        school: None,
        topic_catalog: &[],
    };
    supervisor::plan(&llm, &inputs).await.unwrap();
    llm.only()
}

/// The request for live guidance on a short conversation.
async fn guidance_asked() -> Asked {
    let llm = Recording::replying(json!({ "text": "", "signals": {} }));
    let turns: Vec<Turn> = (0..2)
        .map(|seq| Turn {
            seq,
            role: if seq == 0 { "tutor" } else { "child" }.into(),
            content: format!("turn {seq}"),
            verified: None,
        })
        .collect();
    supervisor::watch(&llm, &Brief::default(), &turns, &[], None).await.unwrap();
    llm.only()
}

// Regression: #17, the plan is asked for at low effort (someone is waiting for it)
#[tokio::test]
async fn the_plan_and_live_guidance_are_asked_for_at_low_effort() {
    let plan = plan_asked().await;
    // Before the fix the effort followed the tier, and a deep request thought at medium.
    assert_eq!((plan.tier, plan.effort), (Tier::Deep, Effort::Low));
    let guidance = guidance_asked().await;
    assert_eq!((guidance.tier, guidance.effort), (Tier::Live, Effort::Low));
}

// Regression: #64, the student's own task outranks the plan in live guidance
#[tokio::test]
async fn live_guidance_is_told_the_students_own_task_outranks_the_plan() {
    let system = guidance_asked().await.system;
    assert!(system.contains("do their homework outranks the plan"), "{system}");
}

// Regression: #83, plans tell things apart as shaded and unshaded, naming no colour
#[tokio::test]
async fn the_planner_is_told_to_name_no_colour() {
    let system = plan_asked().await.system;
    assert!(system.contains("name no colour at all"), "{system}");
    assert!(system.contains("tell things apart as shaded and unshaded"), "{system}");
}
