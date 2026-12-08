//! What the platform's reader of a student's intent (`engine::Intents`) makes
//! of what a student said: Jev first, with TYPESAFE_API_KEY from the
//! environment, and the engine's list wherever Jev does not settle the turn.
//!
//! ```sh
//! jq -c '.cases[] | {id, said: .child, line: .tutor}' ../agent/evals/closed-decisions/cases/intent.json \
//!   | cargo run --release --example intent_reading > /tmp/intent-platform.jsonl
//! ```
//!
//! One JSON object a line in (`{"id": ..., "said": ..., "line": ...}`, `line`
//! being the exercise the student answers), one out: the intent, who read it
//! (`jev` or `list`), why the list did, and the milliseconds the reading took.
//! The turns are read one after another on one client, as a session sends
//! them, each as its line comes: a pause between two lines is a pause between
//! two turns. `apps/agent/evals/closed-decisions/evaluate.py --intent-platform`
//! scores the output.

use std::io;
use std::time::Instant;

use aule_core::conversacion;
use aule_platform::engine::Intents;
use serde_json::{Value, json};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let reader = Intents::new(std::env::var("TYPESAFE_API_KEY").ok(), true);
    if !reader.on() {
        eprintln!("intent_reading needs TYPESAFE_API_KEY");
        std::process::exit(2);
    }
    let mut line = String::new();
    while io::stdin().read_line(&mut line).is_ok_and(|read| read > 0) {
        let case: Value = serde_json::from_str(&line).unwrap_or_default();
        line.clear();
        let (Some(said), Some(exercise)) = (case["said"].as_str(), case["line"].as_str()) else {
            println!("{}", json!({ "unsupported": true }));
            continue;
        };
        // What `Intents::read` does for the engine, with why the list read a turn.
        let started = Instant::now();
        let read = reader.jev_reading(said.trim(), exercise).await;
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        let (intent, by, why) = match read {
            Ok(intent) => (intent, "jev", None),
            Err(why) => (conversacion::clasificar(said), "list", Some(why.name())),
        };
        let out = json!({ "id": case["id"], "intent": intent.nombre(), "by": by, "why": why, "ms": ms });
        println!("{out}");
    }
}
