//! What the session engine's own reader makes of what a student said, without
//! a server: one JSON object a line in (`{"id": ..., "said": ...}`), one out,
//! with the intent `conversacion::clasificar` gives and the two word checks
//! the engine applies beside it. `../evaluate.py --intent-code` reads the
//! output; nothing here calls a model.

use std::io::{self, BufRead};

use aule_core::{conversacion, texto};
use serde_json::{Value, json};

fn main() {
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let read = serde_json::from_str::<Value>(&line).ok().and_then(|case| {
            let said = case["said"].as_str()?;
            Some(json!({
                "id": case["id"],
                "intent": conversacion::clasificar(said).nombre(),
                "dont_know": texto::es_no_se(said),
                "audio_or_image_problem": texto::problema_de_audio_o_imagen(said),
            }))
        });
        println!("{}", read.unwrap_or(json!({ "unsupported": true })));
    }
}
