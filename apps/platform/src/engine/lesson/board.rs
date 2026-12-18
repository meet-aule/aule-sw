//! A read-only subset of visual.v1. No student input, assessment keys,
//! response callbacks, URLs or executable expressions in a worked example.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::bank::fits;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Board {
    pub title: String,
    pub drawing: Drawing,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Drawing {
    Exercise { lines: Vec<String> },
    Table { headers: Vec<String>, cells: Vec<Vec<String>> },
    NumberLine { from: f64, to: f64, step: f64, marks: Vec<f64> },
    DotArray { rows: u8, columns: u8 },
    Rectangle { width: f64, height: f64 },
    Polygon { points: Vec<[f64; 2]> },
    Clock { hour: u8, minute: u8 },
    FractionBars { fractions: Vec<Part> },
    Plot { chart: String, categories: Vec<String>, values: Vec<f64> },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Part {
    numerator: u8,
    denominator: u8,
}

impl Board {
    pub fn visual(&self) -> Option<Value> {
        use Drawing::*;
        let valid = match &self.drawing {
            Exercise { lines } => (1..=6).contains(&lines.len()) && lines.iter().all(|s| fits(s, 60)),
            Table { headers, cells } => {
                (1..=5).contains(&headers.len())
                    && headers.iter().all(|s| fits(s, 24))
                    && (1..=6).contains(&cells.len())
                    && cells.iter().all(|row| row.len() == headers.len() && row.iter().all(|s| fits(s, 24)))
            }
            NumberLine { from, to, step, marks } => {
                to > from
                    && *step > 0.0
                    && (1.0..=30.0).contains(&((to - from) / step))
                    && (1..=8).contains(&marks.len())
                    && marks.iter().all(|x| x >= from && x <= to)
            }
            DotArray { rows, columns } => (1..=12).contains(rows) && (1..=12).contains(columns),
            Rectangle { width, height } => {
                *width > 0.0 && *height > 0.0 && (0.01..=100.0).contains(&(width / height))
            }
            Polygon { points } => {
                (3..=12).contains(&points.len())
                    && points.iter().flatten().all(|p| p.abs() <= 1000.0)
                    && points
                        .iter()
                        .zip(points.iter().cycle().skip(1))
                        .map(|(a, b)| a[0] * b[1] - b[0] * a[1])
                        .sum::<f64>()
                        .abs()
                        > 1e-9
            }
            Clock { hour, minute } => (1..=12).contains(hour) && *minute < 60,
            FractionBars { fractions } => {
                (1..=4).contains(&fractions.len())
                    && fractions
                        .iter()
                        .all(|part| (1..=12).contains(&part.denominator) && part.numerator <= 24)
            }
            Plot { chart, categories, values } => {
                matches!(chart.as_str(), "bar" | "line")
                    && (1..=8).contains(&categories.len())
                    && categories.iter().all(|s| fits(s, 16))
                    && values.len() == categories.len()
                    && values.iter().all(|v| (0.0..=1e6).contains(v))
            }
        };
        if !valid || !fits(&self.title, 80) {
            return None;
        }
        let mut value = serde_json::to_value(&self.drawing).ok()?;
        value["title"] = Value::String(self.title.clone());
        Some(value)
    }
}
