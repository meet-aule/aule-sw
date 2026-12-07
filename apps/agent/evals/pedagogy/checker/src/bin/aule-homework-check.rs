//! Send a single proposed homework answer through the platform's production verifier.
#![allow(dead_code)]
#[path = "../../../../../../platform/src/exercise.rs"]
mod exercise;

use serde::Deserialize;
use std::io;

#[derive(Deserialize)]
struct Request {
    expression: String,
    cross_check: String,
    proposed: String,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let request: Request = serde_json::from_reader(io::stdin().lock())?;
    // The evaluation's homework is in Spanish.
    let notation = exercise::notation("es");
    let correct =
        exercise::verify_homework(&request.expression, &request.cross_check, &request.proposed, notation);
    println!("{}", serde_json::to_string(&correct)?);
    Ok(())
}
