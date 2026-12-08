//! What families typed before `typed` cleaned it, checked once against its
//! rules (`aule-platform clean-texts`): which stored names and texts cleaning
//! would change, and which it could not make fit. A dry run counts them by
//! field and by rule, and prints no text and no id. With `--apply` the ones
//! cleaning makes fit are written cleaned, a name only once the readers of a
//! name (`names`) keep it as it will be said, and the rest are listed by id,
//! never by name, for a person.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::sync::Arc;

use sea_orm::{ConnectionTrait, DatabaseConnection, DbBackend, DbErr, Statement};
use uuid::Uuid;

use crate::names::{NameCheck, Verdict};
use crate::typed::{self, Change, Spoken, Unfit};

/// What a stored field holds and the rule it is held to.
#[derive(Clone, Copy, Debug)]
enum Rule {
    /// A name the tutor says (`typed::name`).
    Name(Spoken),
    /// Any other text of 1 to `max` characters; `optional` ones may be none.
    Text { max: usize, optional: bool },
    /// Texts of 1 to `max` characters each, as `children.interests`.
    List { max: usize },
}

/// The stored fields a family typed, as `table.column`, each with its rule:
/// the limits are the API's (`families.rs`, `signin.rs`).
const FIELDS: [(&str, &str, Rule); 7] = [
    ("children", "nickname", Rule::Name(Spoken::Child)),
    ("children", "tutor_name", Rule::Name(Spoken::Tutor)),
    ("children", "interests", Rule::List { max: 40 }),
    ("children", "notes", Rule::Text { max: 1000, optional: true }),
    ("children", "tutor_persona_note", Rule::Text { max: 200, optional: true }),
    ("families", "name", Rule::Text { max: 120, optional: false }),
    ("guardians", "name", Rule::Text { max: 120, optional: false }),
];

/// What becomes of one stored value.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Fate {
    /// It fits as it is.
    Kept,
    /// Cleaning makes it fit; what it changed. `None` is no value: an
    /// optional text that was only what cleaning removes.
    Cleaned(Option<Stored>, Vec<Change>),
    /// Cleaning does not make it fit: a person must look at it.
    Person(&'static str),
}

/// A value as a column holds it.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Stored {
    One(String),
    Many(Vec<String>),
}

fn fate(rule: Rule, stored: &Stored) -> Fate {
    let (changed, changes) = match (rule, stored) {
        (Rule::Name(spoken), Stored::One(value)) => match typed::name(value, spoken) {
            Ok(name) => (Stored::One(name), typed::cleaned(value, true).changes),
            Err(Unfit::Characters) => return Fate::Person("characters"),
            Err(Unfit::Length) => return Fate::Person("length"),
        },
        (Rule::Text { max, optional }, Stored::One(value)) => {
            let cleaned = typed::cleaned(value, false);
            let length = cleaned.text.chars().count();
            if length > max {
                return Fate::Person("length");
            }
            if length == 0 {
                return if optional { Fate::Cleaned(None, cleaned.changes) } else { Fate::Person("empty") };
            }
            (Stored::One(cleaned.text), cleaned.changes)
        }
        (Rule::List { max }, Stored::Many(items)) => {
            let mut kept = Vec::new();
            let mut changes = Vec::new();
            for item in items {
                let cleaned = typed::cleaned(item, false);
                if cleaned.text.chars().count() > max {
                    return Fate::Person("length");
                }
                for change in cleaned.changes {
                    if !changes.contains(&change) {
                        changes.push(change);
                    }
                }
                // An item that was only what cleaning removes is no item.
                if !cleaned.text.is_empty() {
                    kept.push(cleaned.text);
                }
            }
            (Stored::Many(kept), changes)
        }
        _ => return Fate::Person("type"),
    };
    if &changed == stored { Fate::Kept } else { Fate::Cleaned(Some(changed), changes) }
}

/// The counts for one field, and the rows a person must look at.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Tally {
    pub read: usize,
    pub kept: usize,
    pub cleaned: usize,
    /// By what cleaning changed; a value can count under more than one.
    pub changes: BTreeMap<&'static str, usize>,
    /// By why it does not fit, with the ids of the rows.
    pub for_a_person: BTreeMap<&'static str, Vec<Uuid>>,
}

/// What the check found, field by field (`table.column`).
#[derive(Debug, Default)]
pub struct Report {
    pub fields: BTreeMap<String, Tally>,
}

impl Report {
    /// The counts, and with `ids` the ids of the rows for a person. Never a
    /// stored text.
    pub fn render(&self, ids: bool) -> String {
        let mut out = String::new();
        for (field, tally) in &self.fields {
            let changes: Vec<String> = tally.changes.iter().map(|(rule, n)| format!("{rule} {n}")).collect();
            let people: Vec<String> =
                tally.for_a_person.iter().map(|(why, rows)| format!("{why} {}", rows.len())).collect();
            let person = tally.for_a_person.values().map(Vec::len).sum::<usize>();
            let _ = writeln!(
                out,
                "{field}: {} read, {} as they are, {} cleaned ({}), {person} for a person ({})",
                tally.read,
                tally.kept,
                tally.cleaned,
                changes.join(", "),
                people.join(", "),
            );
            if ids {
                for (why, rows) in &tally.for_a_person {
                    for id in rows {
                        let _ = writeln!(out, "  {field} {why}: {id}");
                    }
                }
            }
        }
        out
    }
}

/// Checks every stored field against its rule. With `apply`, writes what
/// cleaning makes fit, a name only once `readers` keep it (without readers it
/// is written, as the API keeps a name then); a name they refuse or could not
/// read is for a person.
pub async fn run(
    db: &DatabaseConnection,
    readers: Option<Arc<dyn NameCheck>>,
    apply: bool,
) -> Result<Report, DbErr> {
    let mut report = Report::default();
    for (table, column, rule) in FIELDS {
        let tally = report.fields.entry(format!("{table}.{column}")).or_default();
        let rows = db
            .query_all_raw(Statement::from_string(
                DbBackend::Postgres,
                format!("select id, {column} as value from {table} where {column} is not null order by id"),
            ))
            .await?;
        for row in rows {
            let id: Uuid = row.try_get("", "id")?;
            let stored = match rule {
                Rule::List { .. } => Stored::Many(row.try_get("", "value")?),
                _ => Stored::One(row.try_get("", "value")?),
            };
            tally.read += 1;
            match fate(rule, &stored) {
                Fate::Kept => tally.kept += 1,
                Fate::Person(why) => tally.for_a_person.entry(why).or_default().push(id),
                Fate::Cleaned(value, changes) => {
                    if apply && let (Rule::Name(_), Some(Stored::One(name)), Some(readers)) = (rule, &value, &readers)
                    {
                        match readers.read(name).await {
                            Ok(Verdict::Fine) => {}
                            Ok(Verdict::Unsafe) => {
                                tally.for_a_person.entry("refused by the readers").or_default().push(id);
                                continue;
                            }
                            Err(_) => {
                                tally.for_a_person.entry("not read").or_default().push(id);
                                continue;
                            }
                        }
                    }
                    tally.cleaned += 1;
                    for change in changes {
                        *tally.changes.entry(change.as_str()).or_default() += 1;
                    }
                    if apply {
                        write(db, table, column, id, value).await?;
                    }
                }
            }
        }
    }
    Ok(report)
}

async fn write(db: &DatabaseConnection, table: &str, column: &str, id: Uuid, value: Option<Stored>) -> Result<(), DbErr> {
    let value: sea_orm::Value = match value {
        None => sea_orm::Value::String(None),
        Some(Stored::One(text)) => text.into(),
        Some(Stored::Many(items)) => items.into(),
    };
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        format!("update {table} set {column} = $1 where id = $2"),
        [value, id.into()],
    ))
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(text: &str) -> Stored {
        Stored::One(text.to_string())
    }

    #[test]
    fn each_stored_value_is_kept_cleaned_or_left_for_a_person() {
        let child = Rule::Name(Spoken::Child);
        assert_eq!(fate(child, &one("Mati")), Fate::Kept);
        assert_eq!(fate(child, &one("Ana_María")), Fate::Cleaned(Some(one("Ana María")), vec![Change::Separators]));
        assert_eq!(fate(child, &one("Mati2")), Fate::Person("characters"));
        assert_eq!(fate(child, &one("J")), Fate::Person("length"));
        let note = Rule::Text { max: 200, optional: true };
        assert_eq!(fate(note, &one("con calma")), Fate::Kept);
        assert_eq!(fate(note, &one("\u{200B}")), Fate::Cleaned(None, vec![Change::Invisible]));
        assert_eq!(fate(note, &one(&"x".repeat(201))), Fate::Person("length"));
        let name = Rule::Text { max: 120, optional: false };
        assert_eq!(fate(name, &one(" ")), Fate::Person("empty"));
        let interests = Rule::List { max: 40 };
        let many = |items: &[&str]| Stored::Many(items.iter().map(|item| item.to_string()).collect());
        assert_eq!(fate(interests, &many(&["fútbol"])), Fate::Kept);
        assert_eq!(
            fate(interests, &many(&["fútbol ", "\u{200B}"])),
            Fate::Cleaned(Some(many(&["fútbol"])), vec![Change::Invisible, Change::Spaces])
        );
    }

    #[test]
    fn the_report_counts_and_lists_ids_only_when_asked() {
        let id = Uuid::nil();
        let mut report = Report::default();
        report.fields.insert(
            "children.nickname".into(),
            Tally {
                read: 3,
                kept: 1,
                cleaned: 1,
                changes: BTreeMap::from([("separators", 1)]),
                for_a_person: BTreeMap::from([("characters", vec![id])]),
            },
        );
        let counts = report.render(false);
        assert_eq!(
            counts,
            "children.nickname: 3 read, 1 as they are, 1 cleaned (separators 1), 1 for a person (characters 1)\n"
        );
        assert!(report.render(true).ends_with(&format!("  children.nickname characters: {id}\n")));
    }
}
