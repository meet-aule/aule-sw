//! What a student said, as one number written with digits.
//!
//! The answer is the last number in what was said: "5, no, 6" is 6 and
//! "de 12, 3/4" is 3/4. Numbers can be digits or words in Spanish or English.
//! Cardinal words go to `text2num`; fractions, signs, "coma" and "enteros y"
//! are read here first, because `text2num` takes "cuartos" or "doceavos" for
//! ordinals and turns "cinco doceavos" into another number.
//!
//! Peru writes the decimals after a comma and groups thousands with a space or
//! a point, and prices after a point (S/ 2.50). So a comma is always a decimal
//! mark, and a point is one unless every group after it has three digits and
//! the number does not start with 0: "1.000" is a thousand, "2.50" and "0.125"
//! are decimals.

use text2num::{text2digits, Language};

/// The last number in what was said, written with digits and a point for the
/// decimals: `8`, `-3/4`, `2 1/4`, `2.5`, `50%`.
pub fn read(said: &str) -> Option<String> {
    let tokens = tokens(said);
    let languages = [Language::spanish(), Language::english()];
    let mut last = None;
    let mut at = 0;
    while at < tokens.len() {
        let negative = matches!(tokens[at].as_str(), "menos" | "minus");
        let start = if negative { at + 1 } else { at };
        match number(&tokens, start, &languages) {
            Some((text, next)) => {
                last = Some(if negative { negate(&text) } else { text });
                at = next;
            }
            None => at += 1,
        }
    }
    last
}

/// "No sé" and its kin, when no number was said.
pub fn says_dont_know(said: &str) -> bool {
    let text = tokens(said).join(" ");
    [
        "no se",
        "no lo se",
        "ni idea",
        "dont know",
        "do not know",
        "no idea",
        "no clue",
    ]
    .iter()
    .any(|phrase| format!(" {text} ").contains(&format!(" {phrase} ")))
}

fn negate(text: &str) -> String {
    text.strip_prefix('-')
        .map_or_else(|| format!("-{text}"), str::to_string)
}

/// Lowercase words without accents. A comma or point between digits stays in
/// its number; any other punctuation separates words, and so does a hyphen
/// between letters ("twenty-one"). "S/" is dropped: an amount in soles is its number.
fn tokens(said: &str) -> Vec<String> {
    let chars: Vec<char> = said
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'ä' | 'Á' => 'a',
            'é' | 'è' | 'ë' | 'É' => 'e',
            'í' | 'ì' | 'ï' | 'Í' => 'i',
            'ó' | 'ò' | 'ö' | 'Ó' => 'o',
            'ú' | 'ù' | 'ü' | 'Ú' => 'u',
            'ñ' | 'Ñ' => 'n',
            '\u{2212}' => '-',
            c => c.to_ascii_lowercase(),
        })
        .collect();
    let mut text = String::with_capacity(chars.len());
    for (i, &c) in chars.iter().enumerate() {
        let before = i.checked_sub(1).and_then(|j| chars.get(j)).copied();
        let after = chars.get(i + 1).copied();
        let digit = |c: Option<char>| c.is_some_and(|c| c.is_ascii_digit());
        let letter = |c: Option<char>| c.is_some_and(|c| c.is_alphabetic());
        let kept = match c {
            c if c.is_alphanumeric() || c == '/' || c == '%' => true,
            ',' => digit(before) && digit(after),
            '.' => digit(after) && (digit(before) || !letter(before)),
            '-' => !(letter(before) && letter(after)),
            '\'' => letter(before) && letter(after),
            _ => false,
        };
        if c == '\'' && kept {
            continue;
        }
        // A pause separates numbers: "de 12, 3/4" is not 12 3/4.
        if !kept && matches!(c, ',' | ';' | ':' | '.') {
            text.push_str(" , ");
            continue;
        }
        text.push(if kept { c } else { ' ' });
    }
    text.split_whitespace()
        .filter(|word| *word != "s/")
        .map(|word| word.replace('/', " / ").trim().to_string())
        .flat_map(split_bars)
        .collect()
}

/// "3/4" stays one word; "3 / 4" and a lone "/" are joined by `number`.
fn split_bars(word: String) -> Vec<String> {
    let parts: Vec<&str> = word.split_whitespace().collect();
    if parts.len() == 3 && parts[1] == "/" && !parts[0].is_empty() && !parts[2].is_empty() {
        return vec![format!("{}/{}", parts[0], parts[2])];
    }
    parts.into_iter().map(str::to_string).collect()
}

fn is_digits(word: &str) -> bool {
    !word.is_empty() && word.bytes().all(|b| b.is_ascii_digit())
}

/// A number written with digits in one word, normalised: "1.000" → "1000",
/// "0,5" → "0.5", "3/4" and "50%" as they are.
fn literal(word: &str) -> Option<String> {
    let (body, percent) = match word.strip_suffix('%') {
        Some(body) => (body, "%"),
        None => (word, ""),
    };
    let (sign, body) = match body.strip_prefix('-') {
        Some(rest) => ("-", rest),
        None => ("", body),
    };
    if let Some((top, bottom)) = body.split_once('/') {
        return (percent.is_empty() && is_digits(top) && is_digits(bottom))
            .then(|| format!("{sign}{top}/{bottom}"));
    }
    let number = if let Some((whole, decimals)) = body.split_once(',') {
        let whole = thousands(whole)?;
        is_digits(decimals).then(|| format!("{whole}.{decimals}"))?
    } else if body.contains('.') {
        thousands(body).or_else(|| {
            let (whole, decimals) = body.split_once('.')?;
            (whole.bytes().all(|b| b.is_ascii_digit()) && is_digits(decimals))
                .then(|| format!("{whole}.{decimals}"))
        })?
    } else if is_digits(body) {
        body.to_string()
    } else {
        return None;
    };
    Some(format!("{sign}{number}{percent}"))
}

/// Digits grouped by points in threes, not starting with 0: "1.000.000".
fn thousands(text: &str) -> Option<String> {
    let groups: Vec<&str> = text.split('.').collect();
    let first = groups.first()?;
    if groups.len() == 1 {
        return is_digits(first).then(|| first.to_string());
    }
    let grouped = is_digits(first)
        && first.len() <= 3
        && !first.starts_with('0')
        && groups[1..]
            .iter()
            .all(|group| group.len() == 3 && is_digits(group));
    grouped.then(|| groups.concat())
}

/// How many parts a fraction word names: "cuartos" 4, "doceavos" 12, "halves" 2.
fn denominator(word: &str, languages: &[Language]) -> Option<i64> {
    let word = word.strip_suffix('s').unwrap_or(word);
    let known = match word {
        "medio" | "media" | "half" | "halve" => 2,
        "tercio" | "tercera" | "third" => 3,
        "cuarto" | "cuarta" | "quarter" | "fourth" => 4,
        "quinto" | "quinta" | "fifth" => 5,
        "sexto" | "sexta" | "sixth" => 6,
        "septimo" | "setimo" | "septima" | "seventh" => 7,
        "octavo" | "octava" | "eighth" => 8,
        "noveno" | "novena" | "ninth" => 9,
        "decimo" | "decima" | "tenth" => 10,
        "eleventh" => 11,
        "twelfth" => 12,
        "centesimo" | "centesima" | "hundredth" => 100,
        "milesimo" | "milesima" | "thousandth" => 1000,
        _ => 0,
    };
    if known != 0 {
        return Some(known);
    }
    // "doceavo", "dieciseisavo", "treintavo" (from treinta).
    let base = word.strip_suffix("avo")?;
    [base.to_string(), format!("{base}a")]
        .iter()
        .find_map(|base| cardinal(&[base.clone()], languages))
        .filter(|&n| n > 10)
}

/// Words that never belong in a run of cardinal words.
fn stops_a_cardinal(word: &str, languages: &[Language]) -> bool {
    matches!(
        word,
        "," | "menos"
            | "minus"
            | "coma"
            | "punto"
            | "point"
            | "sobre"
            | "over"
            | "entero"
            | "enteros"
            | "por"
            | "percent"
    ) || denominator(word, languages).is_some()
}

/// The value of cardinal words, in either language.
fn cardinal(words: &[String], languages: &[Language]) -> Option<i64> {
    let text = words.join(" ");
    languages.iter().find_map(|language| {
        let digits = text2digits(&text, language).ok()?;
        if is_digits(&digits) {
            digits.parse().ok()
        } else {
            None
        }
    })
}

/// The longest run of cardinal words at `at`, with its value and where it ends.
fn cardinal_run(tokens: &[String], at: usize, languages: &[Language]) -> Option<(i64, usize)> {
    let first = tokens.get(at)?;
    if matches!(first.as_str(), "y" | "and") || stops_a_cardinal(first, languages) {
        return None;
    }
    let end = tokens[at..]
        .iter()
        .position(|word| {
            stops_a_cardinal(word, languages) || word.bytes().any(|b| b.is_ascii_digit())
        })
        .map_or(tokens.len(), |stop| at + stop)
        .min(at + 8);
    (at + 1..=end).rev().find_map(|stop| {
        if matches!(tokens[stop - 1].as_str(), "y" | "and") {
            return None;
        }
        cardinal(&tokens[at..stop], languages).map(|value| (value, stop))
    })
}

/// A whole number at `at`, as digits or words.
fn whole(tokens: &[String], at: usize, languages: &[Language]) -> Option<(i64, usize)> {
    let word = tokens.get(at)?;
    if is_digits(word) {
        return word.parse().ok().map(|value| (value, at + 1));
    }
    cardinal_run(tokens, at, languages)
}

/// The number that starts at `at`, written with digits, and where it ends.
fn number(tokens: &[String], at: usize, languages: &[Language]) -> Option<(String, usize)> {
    let word = tokens.get(at)?;
    let next = |offset: usize| tokens.get(at + offset).map(String::as_str);
    if let Some(literal) = literal(word) {
        let plain = is_digits(word);
        // "10 000": groups of three after a whole number.
        if plain && word.len() <= 3 && next(1).is_some_and(|w| w.len() == 3 && is_digits(w)) {
            let mut joined = word.clone();
            let mut end = at + 1;
            while let Some(group) = tokens.get(end).filter(|w| w.len() == 3 && is_digits(w)) {
                joined.push_str(group);
                end += 1;
            }
            return Some((joined, end));
        }
        if plain && next(1) == Some("/") {
            if let Some(bottom) = next(2).filter(|w| is_digits(w)) {
                return Some((format!("{word}/{bottom}"), at + 3));
            }
        }
        // "1 3/4": a whole number and a fraction.
        if plain {
            if let Some(part) = next(1)
                .filter(|w| !w.starts_with('-') && w.contains('/'))
                .and_then(literal)
            {
                return Some((format!("{word} {part}"), at + 2));
            }
        }
        if !literal.ends_with('%')
            && matches!(
                (next(1), next(2)),
                (Some("%"), _) | (Some("por"), Some("ciento")) | (Some("percent"), _)
            )
        {
            let end = if next(1) == Some("por") {
                at + 3
            } else {
                at + 2
            };
            return Some((format!("{literal}%"), end));
        }
        return Some((literal, at + 1));
    }

    let (value, end) = cardinal_run(tokens, at, languages)?;
    let after = |offset: usize| tokens.get(end + offset).map(String::as_str);
    if let Some(denom) = after(0).and_then(|w| denominator(w, languages)) {
        return Some((format!("{value}/{denom}"), end + 1));
    }
    match after(0) {
        Some("sobre" | "over") => {
            let (denom, stop) = whole(tokens, end + 1, languages)?;
            Some((format!("{value}/{denom}"), stop))
        }
        Some("coma" | "punto" | "point") => {
            // "dos coma cero cinco": the decimals keep their leading zeros.
            let start = end + 1;
            let stop = tokens[start..]
                .iter()
                .position(|w| cardinal(std::slice::from_ref(w), languages).is_none())
                .map_or(tokens.len(), |p| start + p);
            let decimals: Option<String> = tokens[start..stop]
                .iter()
                .map(|w| cardinal(std::slice::from_ref(w), languages).map(|d| d.to_string()))
                .collect();
            let decimals = decimals.filter(|d| !d.is_empty())?;
            Some((format!("{value}.{decimals}"), stop))
        }
        Some("entero" | "enteros" | "y" | "and") => {
            let mut start = end + 1;
            if matches!(after(0), Some("entero" | "enteros")) && after(1) == Some("y") {
                start += 1;
            }
            // "dos y medio", "two and a half".
            let article = matches!(
                tokens.get(start).map(String::as_str),
                Some("a" | "un" | "una")
            );
            if let Some(2) = tokens
                .get(start + usize::from(article))
                .and_then(|w| denominator(w, languages))
            {
                if tokens
                    .get(start + usize::from(article))
                    .is_some_and(|w| matches!(w.as_str(), "medio" | "media" | "half"))
                {
                    return Some((format!("{value} 1/2"), start + usize::from(article) + 1));
                }
            }
            if let Some((top, stop)) = cardinal_run(tokens, start, languages) {
                if let Some(denom) = tokens.get(stop).and_then(|w| denominator(w, languages)) {
                    return Some((format!("{value} {top}/{denom}"), stop + 1));
                }
            }
            Some((value.to_string(), end))
        }
        Some("por") if after(1) == Some("ciento") => Some((format!("{value}%"), end + 2)),
        Some("percent") => Some((format!("{value}%"), end + 1)),
        _ => Some((value.to_string(), end)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn digits_with_peruvian_marks() {
        for (said, read_as) in [
            ("0,5", "0.5"),
            ("2.50", "2.50"),
            ("1.000", "1000"),
            ("0.125", "0.125"),
            ("10 000", "10000"),
            ("S/ 2.50", "2.50"),
            ("3 / 4", "3/4"),
            ("1 3/4", "1 3/4"),
            ("-3/4", "-3/4"),
            ("50%", "50%"),
        ] {
            assert_eq!(read(said).as_deref(), Some(read_as), "{said}");
        }
    }

    #[test]
    fn words_in_spanish_and_english() {
        for (said, read_as) in [
            ("treinta y uno", "31"),
            ("un", "1"),
            ("tres cuartos", "3/4"),
            ("cinco doceavos", "5/12"),
            ("cinco sobre doce", "5/12"),
            ("dos enteros y un cuarto", "2 1/4"),
            ("dos y medio", "2 1/2"),
            ("dos coma cinco", "2.5"),
            ("menos tres", "-3"),
            ("menos tres cuartos", "-3/4"),
            ("cincuenta por ciento", "50%"),
            ("three quarters", "3/4"),
            ("twenty-one", "21"),
        ] {
            assert_eq!(read(said).as_deref(), Some(read_as), "{said}");
        }
    }

    #[test]
    fn the_last_number_said_is_the_answer() {
        assert_eq!(read("5, no, 6").as_deref(), Some("6"));
        assert_eq!(read("la respuesta es 8").as_deref(), Some("8"));
        assert_eq!(read("7/0 no, 7/8").as_deref(), Some("7/8"));
        assert_eq!(read("de 12, 3/4").as_deref(), Some("3/4"));
    }

    #[test]
    fn no_number_and_dont_know() {
        assert_eq!(read("el septimo"), None);
        assert_eq!(read("me gusta el futbol"), None);
        assert!(says_dont_know("No sé"));
        assert!(says_dont_know("I don't know"));
        assert!(!says_dont_know("no, seis"));
    }
}
