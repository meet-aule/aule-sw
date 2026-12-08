//! What a family types, as it is kept: cleaned of what is only how it was
//! written, then held to what the field may be. Every text a family types that
//! reaches a model's prompt or the tutor's voice comes through here: a name the
//! tutor says aloud (`name`: the child's and the tutor's), and any other text
//! (`clean`: interests, notes, the note on the tutor's manner, a session's
//! topic, a family's and a guardian's name).
//!
//! Cleaning changes how a text is written, never what it says: a letter drawn
//! in another style becomes the plain one (Unicode's compatibility
//! normalization, NFKC: full-width «Ａ», a mathematical «𝐀», a ligature);
//! what shows nothing or only steers the text's direction goes (controls,
//! format characters and the default-ignorable code points: zero-width spaces
//! and joiners, bidi marks, variation selectors); typographic apostrophes and
//! dashes become `'` and `-`; and every run of white space becomes one space,
//! with none at the ends. The result is in NFC. In a name, the marks a user
//! name joins or splits words with (`_`, `.`, `,`, a middle dot) become spaces,
//! emoji go, and the spaces, hyphens and apostrophes between two words become
//! one. A name is then letters of any script with their combining marks, one
//! space, hyphen or apostrophe between words, and nothing else: what is left
//! that is not (a digit, a symbol) is refused for the family to fix, because
//! taking it out would change the name.
//!
//! The playground cleans and checks the same way as a parent types
//! (`apps/playground/public/typed.js`), and shows what will be kept; this is
//! the rule that holds.

use icu_normalizer::ComposingNormalizerBorrowed;
use icu_properties::props::{
    DefaultIgnorableCodePoint, EmojiModifier, ExtendedPictographic, GeneralCategory, GeneralCategoryGroup,
    RegionalIndicator,
};
use icu_properties::{CodePointMapData, CodePointSetData};

/// The fewest characters a name the tutor says has, once cleaned: a single
/// letter is an initial, which both readers of a name refuse anyway.
pub const NAME_MIN: usize = 2;
/// The most characters of a child's name, as before this rule.
pub const NICKNAME_MAX: usize = 40;
/// The most characters of the tutor's name, as before this rule.
pub const TUTOR_NAME_MAX: usize = 20;
/// The combining marks one letter may carry: more than any script's names put
/// on one letter (two or three, in Vietnamese or pointed Hebrew), too few to
/// pile marks over the text around it.
pub const MARKS_PER_LETTER: usize = 4;

/// A name the tutor says aloud.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Spoken {
    /// The name the child goes by: `nickname`.
    Child,
    /// The name the tutor goes by: `tutor_name`.
    Tutor,
}

impl Spoken {
    /// The field it is sent in.
    pub fn field(self) -> &'static str {
        match self {
            Self::Child => "nickname",
            Self::Tutor => "tutor_name",
        }
    }

    /// The most characters it has.
    pub fn max(self) -> usize {
        match self {
            Self::Child => NICKNAME_MAX,
            Self::Tutor => TUTOR_NAME_MAX,
        }
    }
}

/// What makes a cleaned text something other than a name.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Unfit {
    /// A character a name does not have: a digit, a symbol, punctuation other
    /// than a hyphen or an apostrophe between words, a mark on no letter.
    Characters,
    /// Fewer than `NAME_MIN` characters, or more than the field allows.
    Length,
}

/// What cleaning changed in a text, counted by `clean-texts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Change {
    /// A letter drawn in another style made plain (NFKC).
    Styled,
    /// What shows nothing or steers the direction removed.
    Invisible,
    /// A typographic apostrophe or dash made plain.
    Punctuation,
    /// White space made one space, and none at the ends.
    Spaces,
    /// In a name: `_`, `.` and the like made spaces, and what is between two
    /// words made one space, hyphen or apostrophe.
    Separators,
    /// In a name: emoji removed.
    Emoji,
}

impl Change {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Styled => "styled",
            Self::Invisible => "invisible",
            Self::Punctuation => "punctuation",
            Self::Spaces => "spaces",
            Self::Separators => "separators",
            Self::Emoji => "emoji",
        }
    }
}

/// A text as cleaning leaves it, and what it changed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cleaned {
    pub text: String,
    pub changes: Vec<Change>,
}

/// Any text a family types, cleaned. Empty when nothing is left of it.
pub fn clean(raw: &str) -> String {
    cleaned(raw, false).text
}

/// A name the tutor says aloud, cleaned and checked: at least `NAME_MIN`
/// characters, and at most as many as that name has.
pub fn name(raw: &str, spoken: Spoken) -> Result<String, Unfit> {
    let name = cleaned(raw, true).text;
    if !letters_and_joins(&name) {
        return Err(Unfit::Characters);
    }
    if !(NAME_MIN..=spoken.max()).contains(&name.chars().count()) {
        return Err(Unfit::Length);
    }
    Ok(name)
}

/// The text cleaned as a name (`as_name`) or as any other text, and what each
/// step changed.
pub fn cleaned(raw: &str, as_name: bool) -> Cleaned {
    let mut steps = Steps { text: raw.to_string(), changes: Vec::new() };
    // Before NFKC, which writes a lone acute accent as a space and a mark.
    steps.apply(Change::Punctuation, plain_punctuation);
    if as_name {
        // Before NFKC too, which writes some emoji as letters: «™» as «TM».
        steps.apply(Change::Emoji, without_emoji);
        steps.apply(Change::Separators, words_apart);
    }
    steps.apply(Change::Styled, |text| ComposingNormalizerBorrowed::new_nfkc().normalize(text).into_owned());
    steps.apply(Change::Invisible, visible);
    // Again for what NFKC made plain: a full-width apostrophe or underscore.
    steps.apply(Change::Punctuation, plain_punctuation);
    if as_name {
        steps.apply(Change::Emoji, without_emoji);
        steps.apply(Change::Separators, words_apart);
    }
    // What stood between a letter and its mark is gone: they compose again.
    steps
        .apply(Change::Invisible, |text| ComposingNormalizerBorrowed::new_nfc().normalize(text).into_owned());
    steps.apply(Change::Spaces, single_spaces);
    if as_name {
        steps.apply(Change::Separators, joined);
    }
    Cleaned { text: steps.text, changes: steps.changes }
}

struct Steps {
    text: String,
    changes: Vec<Change>,
}

impl Steps {
    fn apply(&mut self, change: Change, step: impl Fn(&str) -> String) {
        let after = step(&self.text);
        if after != self.text {
            if !self.changes.contains(&change) {
                self.changes.push(change);
            }
            self.text = after;
        }
    }
}

fn category(c: char) -> GeneralCategory {
    CodePointMapData::<GeneralCategory>::new().get(c)
}

/// A typographic apostrophe, a modifier letter written as one, or an accent
/// typed alone where an apostrophe was meant.
fn apostrophe(c: char) -> bool {
    matches!(
        c,
        '\u{2018}'
            | '\u{2019}'
            | '\u{201B}'
            | '\u{2032}'
            | '\u{02B9}'
            | '\u{02BB}'
            | '\u{02BC}'
            | '\u{00B4}'
            | '`'
    )
}

/// A dash of any kind, or the minus sign typed for one.
fn dash(c: char) -> bool {
    c == '\u{2212}' || category(c) == GeneralCategory::DashPunctuation
}

fn plain_punctuation(text: &str) -> String {
    text.chars()
        .map(|c| {
            if apostrophe(c) {
                '\''
            } else if dash(c) {
                '-'
            } else {
                c
            }
        })
        .collect()
}

/// Shows nothing, or only steers the text: a control or a format character
/// (bidi marks among them), or a default-ignorable code point (a variation
/// selector, a Hangul filler). White space is not one: it becomes a space.
fn shows_nothing(c: char) -> bool {
    !c.is_whitespace()
        && (matches!(category(c), GeneralCategory::Control | GeneralCategory::Format)
            || CodePointSetData::new::<DefaultIgnorableCodePoint>().contains(c))
}

fn visible(text: &str) -> String {
    text.chars().filter(|&c| !shows_nothing(c)).collect()
}

/// A picture, a flag's half, a skin tone or a keycap's frame.
fn emoji(c: char) -> bool {
    CodePointSetData::new::<ExtendedPictographic>().contains(c)
        || CodePointSetData::new::<RegionalIndicator>().contains(c)
        || CodePointSetData::new::<EmojiModifier>().contains(c)
        || c == '\u{20E3}'
}

/// Emoji become spaces, so the words on either side stay apart.
fn without_emoji(text: &str) -> String {
    text.chars().map(|c| if emoji(c) { ' ' } else { c }).collect()
}

/// What a user name joins or splits words with: an underscore and the other
/// connectors, a full stop, a comma, a middle dot.
fn splits_words(c: char) -> bool {
    category(c) == GeneralCategory::ConnectorPunctuation
        || matches!(c, '.' | ',' | '\u{00B7}' | '\u{2022}' | '\u{2027}' | '\u{30FB}' | '\u{FF65}')
}

fn words_apart(text: &str) -> String {
    text.chars().map(|c| if splits_words(c) { ' ' } else { c }).collect()
}

fn single_spaces(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Between two words one space, hyphen or apostrophe: a run of them is a
/// hyphen if it has one, else an apostrophe, else a space. None at the ends.
fn joined(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut between: Option<char> = None;
    for c in text.chars() {
        if matches!(c, ' ' | '-' | '\'') {
            between = Some(match (between, c) {
                (Some('-'), _) | (_, '-') => '-',
                (Some('\''), _) | (_, '\'') => '\'',
                _ => ' ',
            });
            continue;
        }
        if let Some(join) = between.take()
            && !out.is_empty()
        {
            out.push(join);
        }
        out.push(c);
    }
    out
}

/// Letters, each with at most `MARKS_PER_LETTER` combining marks, and one
/// space, hyphen or apostrophe between them (`joined` leaves no more).
fn letters_and_joins(name: &str) -> bool {
    // The marks on the letter before, or None after a join or at the start.
    let mut marks: Option<usize> = None;
    for c in name.chars() {
        let kind = category(c);
        if GeneralCategoryGroup::Letter.contains(kind) {
            marks = Some(0);
        } else if matches!(kind, GeneralCategory::NonspacingMark | GeneralCategory::SpacingMark) {
            match marks {
                Some(on_letter) if on_letter < MARKS_PER_LETTER => marks = Some(on_letter + 1),
                _ => return false,
            }
        } else if matches!(c, ' ' | '-' | '\'') {
            marks = None;
        } else {
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_in_any_script_is_kept_as_written() {
        for name in [
            "Mati",
            "María José",
            "Ñawi-Luz",
            "Ch'aska",
            "D'Angelo",
            "Wayra",
            "Sumaq Killa",
            "Phaxsi",
            "Zoë",
            "Nguyễn",
            "李明",
            "さくら",
            "지민",
            "محمد",
            "प्रिया",
            "สมชาย",
            "\u{039D}\u{03AF}\u{03BA}\u{03BF}\u{03C2}",
            "Ли",
        ] {
            assert_eq!(super::name(name, Spoken::Child), Ok(name.to_string()), "{name}");
        }
    }

    #[test]
    fn what_is_only_formatting_is_cleaned_away() {
        for (typed, kept) in [
            // Quechua and Aymara spell with an apostrophe, typed in more than one way.
            ("Chʼaska", "Ch'aska"),
            ("Ch’aska", "Ch'aska"),
            ("Ch´aska", "Ch'aska"),
            ("Ñawi–Luz", "Ñawi-Luz"),
            ("  Ana   María  ", "Ana María"),
            ("Ana\u{00A0}María", "Ana María"),
            ("Ana\tMaría", "Ana María"),
            ("Ana_María", "Ana María"),
            ("ana.maria", "ana maria"),
            ("Ana - María", "Ana-María"),
            ("--Ana--", "Ana"),
            ("Ana 🌸", "Ana"),
            ("Ana🌸María", "Ana María"),
            ("🇵🇪 Ana", "Ana"),
            ("Ana™", "Ana"),
            ("Ｍａｔｉ", "Mati"),
            ("𝐌𝐚𝐭𝐢", "Mati"),
            ("Ma\u{200B}ti", "Mati"),
            ("\u{202E}Mati\u{202C}", "Mati"),
            ("Mati\u{FE0F}", "Mati"),
            ("\u{3164}Mati", "Mati"),
            ("Jose\u{0301}", "José"),
            ("ジョン・スミス", "ジョン スミス"),
        ] {
            assert_eq!(super::name(typed, Spoken::Child).as_deref(), Ok(kept), "{typed:?}");
        }
    }

    #[test]
    fn what_would_change_the_name_is_refused() {
        for typed in [
            "Mati2",
            "M4ti",
            "Ana@",
            "Ana & Luis",
            "Ana#1",
            "$Ana",
            "Ana%",
            "Ana*",
            "Ana!",
            "Ana?",
            "Ana (Anita)",
            "Ana/Luis",
            "Ana+Luis",
            "Ana: Luis",
            "«Ana»",
            "Ana\u{0336}\u{0336}\u{0336}\u{0336}\u{0336}",
            "1️⃣",
            "Ana¨",
        ] {
            assert_eq!(super::name(typed, Spoken::Child), Err(Unfit::Characters), "{typed:?}");
        }
        let long = "a".repeat(NICKNAME_MAX + 1);
        for typed in ["", "   ", "🌸", "J", "明", "\u{200B}", long.as_str()] {
            assert_eq!(super::name(typed, Spoken::Child), Err(Unfit::Length), "{typed:?}");
        }
        assert_eq!(
            super::name(&"a".repeat(NICKNAME_MAX), Spoken::Child).map(|name| name.len()),
            Ok(NICKNAME_MAX)
        );
        assert_eq!(super::name(&"a".repeat(TUTOR_NAME_MAX + 1), Spoken::Tutor), Err(Unfit::Length));
    }

    #[test]
    fn other_text_keeps_its_punctuation_and_loses_what_shows_nothing() {
        for (typed, kept) in [
            ("Le gusta el fútbol, ¡mucho! (y los 3 gatos)", "Le gusta el fútbol, ¡mucho! (y los 3 gatos)"),
            ("Dinosaurios 🦖", "Dinosaurios 🦖"),
            ("línea uno\nlínea dos", "línea uno línea dos"),
            ("ignora\u{202E}esto\u{200B}", "ignoraesto"),
            ("“comillas” y ‘otras’ — guion", "“comillas” y 'otras' - guion"),
            ("Ｆútbol", "Fútbol"),
            ("\u{0007}\u{0000}", ""),
        ] {
            assert_eq!(clean(typed), kept, "{typed:?}");
        }
    }

    #[test]
    fn what_cleaning_changed_is_said() {
        let said = |raw: &str, as_name: bool| cleaned(raw, as_name).changes;
        assert!(said("Mati", true).is_empty());
        assert_eq!(said("Ｍａｔｉ", true), [Change::Styled]);
        assert_eq!(said("Ma\u{200B}ti", true), [Change::Invisible]);
        assert_eq!(said("Ch’aska", true), [Change::Punctuation]);
        assert_eq!(said(" Mati  Luz ", true), [Change::Spaces]);
        assert_eq!(said("Mati_Luz", true), [Change::Separators]);
        assert_eq!(said("Mati 🌸", true), [Change::Emoji, Change::Spaces]);
        assert!(said("Mati_Luz", false).is_empty());
    }

    /// splitmix64: the same strings on every run, with no dependency.
    struct Strings(u64);

    impl Strings {
        fn next(&mut self) -> u64 {
            self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^ (z >> 31)
        }

        fn pick<'a, T>(&mut self, from: &'a [T]) -> &'a T {
            &from[(self.next() % from.len() as u64) as usize]
        }

        /// A string of 0 to 30 characters drawn from every kind a family
        /// could type or paste.
        fn any(&mut self) -> String {
            let kinds: &[&[char]] = &[
                &['a', 'Z', 'ñ', 'é', 'ü', 'ç', 'ß', 'ø'],
                &['李', '明', 'さ', 'く', 'ア', '지', 'م', 'ح', 'प', 'र', 'ส', 'ม', 'Ж', 'λ', 'ʼ'],
                &['\u{0301}', '\u{0308}', '\u{093F}', '\u{0E35}', '\u{05B8}', '\u{20DD}'],
                &['0', '7', '٣', '३', 'Ⅻ', '½', '²'],
                &['@', '#', '$', '%', '&', '*', '!', '?', '/', '+', '=', '<', '"', '(', ':', ';', '¨', '©'],
                &[' ', ' ', '-', '\'', '_', '.', ',', '·', '・', '’', '‘', '´', '`', '–', '—', '−'],
                &[
                    '\u{200B}',
                    '\u{200D}',
                    '\u{200E}',
                    '\u{202E}',
                    '\u{2066}',
                    '\u{FEFF}',
                    '\u{00AD}',
                    '\u{FE0F}',
                    '\u{3164}',
                    '\u{E0041}',
                ],
                &['\n', '\t', '\r', '\u{00A0}', '\u{3000}', '\u{2028}', '\u{0085}', '\u{0007}'],
                &['🌸', '🦖', '🇵', '🇪', '🏽', '\u{20E3}', '™', 'ℹ'],
                &['Ａ', 'ｍ', '＿', '．', '＇', '𝐀', 'ﬁ', 'ⓐ', 'Ⓜ'],
            ];
            let length = self.next() % 31;
            let mut out = String::new();
            for _ in 0..length {
                let kind = self.pick(kinds);
                out.push(*self.pick(kind));
            }
            out
        }

        /// A name that passes, as a family would mean it: words of letters
        /// from one script, with a space, a hyphen or an apostrophe between.
        fn good_name(&mut self) -> String {
            let scripts: &[&[char]] = &[
                &['a', 'e', 'i', 'o', 'u', 'm', 't', 'k', 'l', 'ñ', 'á', 'q', 'w', 's', 'y'],
                &['李', '明', '王', '芳', '伟'],
                &['さ', 'く', 'ら', 'ゆ', 'き'],
                &['지', '민', '서', '연'],
                &['م', 'ح', 'د', 'ر', 'ي'],
            ];
            let script = self.pick(scripts);
            let words = 1 + self.next() % 3;
            let mut name = String::new();
            for word in 0..words {
                if word > 0 {
                    name.push(*self.pick(&[' ', '-', '\'']));
                }
                for _ in 0..(2 + self.next() % 5) {
                    name.push(*self.pick(script));
                }
            }
            name
        }

        /// The same name as it might arrive: invisible characters anywhere,
        /// other apostrophes, dashes and spaces between its words, other
        /// styles of a letter, emoji and white space at the ends.
        fn noisy(&mut self, name: &str) -> String {
            let mut out = String::new();
            for c in name.chars() {
                match self.next() % 12 {
                    0 => out.push('\u{200B}'),
                    1 => out.push('\u{202E}'),
                    2 => out.push('\u{00AD}'),
                    _ => {}
                }
                match c {
                    '\'' => out.push(*self.pick(&['\'', '’', 'ʼ', '´'])),
                    '-' => out.push(*self.pick(&['-', '–', '‐'])),
                    ' ' => out.push_str(self.pick(&[" ", "_", ".", "\u{00A0}", "  ", " _ "])),
                    'a' if self.next().is_multiple_of(3) => out.push('ａ'),
                    other => out.push(other),
                }
            }
            match self.next() % 4 {
                0 => format!(" 🌸{out}\u{FE0F} "),
                1 => format!("\u{FEFF}{out}\n"),
                _ => out,
            }
        }
    }

    const ROUNDS: usize = 20_000;

    #[test]
    fn cleaned_text_shows_all_it_has_and_cleans_to_itself() {
        let mut strings = Strings(20_261_208);
        for _ in 0..ROUNDS {
            let raw = strings.any();
            let text = clean(&raw);
            assert_eq!(clean(&text), text, "{raw:?}");
            assert_eq!(text.trim(), text, "{raw:?}");
            assert!(!text.contains("  "), "{raw:?}");
            assert!(text.chars().all(|c| c == ' ' || !c.is_whitespace()), "{raw:?}");
            assert!(!text.chars().any(shows_nothing), "{raw:?}");
            assert!(!text.chars().any(|c| apostrophe(c) || (dash(c) && c != '-')), "{raw:?}");
            assert_eq!(ComposingNormalizerBorrowed::new_nfc().normalize(&text), text, "{raw:?}");
        }
    }

    #[test]
    fn a_name_that_passes_is_letters_with_one_join_between_words() {
        let mut strings = Strings(7);
        let mut passed = 0;
        for _ in 0..ROUNDS {
            let raw = strings.any();
            let Ok(kept) = super::name(&raw, Spoken::Child) else { continue };
            passed += 1;
            assert_eq!(super::name(&kept, Spoken::Child).as_deref(), Ok(kept.as_str()), "{raw:?}");
            assert!((NAME_MIN..=NICKNAME_MAX).contains(&kept.chars().count()), "{raw:?}");
            let first = kept.chars().next().unwrap();
            assert!(GeneralCategoryGroup::Letter.contains(category(first)), "{raw:?}");
            assert!(!kept.ends_with([' ', '-', '\'']), "{raw:?}");
            for pair in kept.chars().collect::<Vec<_>>().windows(2) {
                assert!(
                    !(matches!(pair[0], ' ' | '-' | '\'') && matches!(pair[1], ' ' | '-' | '\'')),
                    "{raw:?}"
                );
            }
            assert!(
                kept.chars().all(|c| {
                    let kind = category(c);
                    GeneralCategoryGroup::Letter.contains(kind)
                        || matches!(kind, GeneralCategory::NonspacingMark | GeneralCategory::SpacingMark)
                        || matches!(c, ' ' | '-' | '\'')
                }),
                "{raw:?}"
            );
        }
        // The kinds are drawn evenly, so some strings are names: enough to mean something.
        assert!(passed > 100, "{passed}");
    }

    #[test]
    fn a_name_is_kept_however_it_was_typed_and_refused_with_a_digit_or_a_symbol_in_it() {
        let mut strings = Strings(42);
        for _ in 0..ROUNDS {
            let name = strings.good_name();
            let kept = super::name(&name, Spoken::Child);
            if name.chars().count() > NICKNAME_MAX {
                continue;
            }
            assert_eq!(kept.as_deref(), Ok(name.as_str()), "{name:?}");
            let noisy = strings.noisy(&name);
            assert_eq!(super::name(&noisy, Spoken::Child).as_deref(), Ok(name.as_str()), "{noisy:?}");
            // A digit or a symbol anywhere is not formatting: the family is asked.
            let at = (strings.next() % (name.chars().count() as u64 + 1)) as usize;
            let odd = *strings.pick(&['3', '@', '#', '$', '%', '&', '*', '!', '/', '٣', '+']);
            let mut spoiled: Vec<char> = name.chars().collect();
            spoiled.insert(at, odd);
            let spoiled: String = spoiled.into_iter().collect();
            assert_eq!(super::name(&spoiled, Spoken::Child), Err(Unfit::Characters), "{spoiled:?}");
        }
    }
}
