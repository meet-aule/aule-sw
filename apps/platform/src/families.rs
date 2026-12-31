//! Families, the children in them, and what their guardians have consented to.

use std::collections::BTreeMap;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use sea_orm::ActiveValue::{Set, Unchanged};
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseConnection, DbBackend, DbErr, EntityTrait,
    QueryFilter, QueryOrder, QuerySelect, Statement, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::auth::{Caller, Guardian, Input, Operator};
use crate::entity::{child, consent_record, family, guardian, guardian_child, memory, session};
use crate::error::{ApiError, ApiResult};
use crate::learning::methods::Methods;
use crate::state::AppState;
use crate::supervisor::ChildContext;
use crate::typed::Spoken;

pub const PURPOSES: [&str; 3] = ["voice", "transcripts", "memory"];
/// The consent texts a guardian answers, each by the version its client sends:
/// the page's P04 (`apps/playground/src/students.ts`), and the family app's as
/// meet-aule/aule-app's `flutter-v0` wrote it for the native apps to port. A
/// record names the text that was read, so a guardian's yes to any other is
/// refused: a new text comes here before a client shows it. A no is not held
/// to the list: taking consent back must never fail for a text's name.
/// The page's earlier text stays for pages open since before the change.
pub const POLICY_VERSIONS: [&str; 3] = ["playground-2026-12-v9", "playground-2026-11-v8", "app-2026-11-v2"];

/// A review and an in-app notice are shared. Use the first guardian's language
/// for both, independently of the student's tutoring language.
pub(crate) async fn language(db: &DatabaseConnection, family_id: Uuid) -> Result<String, DbErr> {
    Ok(guardian::Entity::find()
        .filter(guardian::Column::FamilyId.eq(family_id))
        .order_by_asc(guardian::Column::CreatedAt)
        .order_by_asc(guardian::Column::Id)
        .select_only()
        .column(guardian::Column::Language)
        .into_tuple()
        .one(db)
        .await?
        .unwrap_or_else(|| "es".to_string()))
}

/// What a family typed, cleaned (`typed::clean`), and of 1 to `max_chars`
/// characters once it is.
fn text(value: &str, field: &str, max_chars: usize) -> ApiResult<String> {
    let value = crate::typed::clean(value);
    if value.is_empty() || value.chars().count() > max_chars {
        return Err(ApiError::bad_request(format!("{field} must have 1 to {max_chars} characters")));
    }
    Ok(value)
}

/// A name the tutor says aloud, cleaned and checked (`typed::name`).
fn spoken(value: &str, spoken: Spoken) -> ApiResult<String> {
    crate::typed::name(value, spoken).map_err(|unfit| ApiError::NameInvalid(spoken, unfit))
}

#[derive(Deserialize)]
pub struct NewGuardian {
    email: String,
    name: String,
}

#[derive(Deserialize)]
pub struct NewFamily {
    name: String,
    guardian: NewGuardian,
}

pub async fn create_family(
    _: Operator,
    State(state): State<AppState>,
    Input(body): Input<NewFamily>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let name = text(&body.name, "name", 120)?;
    let guardian_name = text(&body.guardian.name, "guardian.name", 120)?;
    let email = body.guardian.email.trim().to_lowercase();
    if email.len() > 254 || email.split('@').filter(|part| !part.is_empty()).count() != 2 {
        return Err(ApiError::bad_request("guardian.email is not an email address"));
    }

    let (family_id, guardian_id) = (Uuid::now_v7(), Uuid::now_v7());
    let txn = state.db.begin().await?;
    // Made while the beta is open, the family is in it (`signin::enter`).
    family::ActiveModel {
        id: Set(family_id),
        name: Set(name),
        beta_accepted_at: Set((!state.config.closed_beta).then(crate::when::now)),
        ..Default::default()
    }
    .insert(&txn)
    .await?;
    let inserted = guardian::Entity::insert(guardian::ActiveModel {
        id: Set(guardian_id),
        family_id: Set(family_id),
        email: Set(email),
        name: Set(guardian_name),
        ..Default::default()
    })
    .on_conflict(OnConflict::column(guardian::Column::Email).do_nothing().to_owned())
    .exec_without_returning(&txn)
    .await?;
    if inserted == 0 {
        return Err(ApiError::Conflict("a guardian with that email already exists"));
    }
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({ "family_id": family_id, "guardian_id": guardian_id }))))
}

#[derive(Clone, Debug, Serialize)]
pub struct Child {
    pub id: Uuid,
    pub family_id: Uuid,
    pub nickname: String,
    pub birth_year: Option<i32>,
    pub grade: Option<String>,
    pub language: String,
    pub interests: Vec<String>,
    /// The subjects the family wants reinforced, from `SUBJECTS`.
    pub subjects: Vec<String>,
    pub notes: Option<String>,
    pub tutor_name: String,
    pub tutor_persona: String,
    pub tutor_persona_note: Option<String>,
    /// How the tutor looks on the family's screen: one of `TUTOR_MASCOTS`.
    pub tutor_mascot: String,
    /// The method the child's school teaches each subject with, by the
    /// catalog's name for the subject (`{"math": "fichas"}`), as their
    /// guardian chose it from the list; none is «No lo sé» (AUL-19).
    pub school_methods: Option<BTreeMap<String, String>>,
    #[serde(with = "crate::when::rfc3339")]
    pub created_at: OffsetDateTime,
}

pub const TUTOR_NAME: &str = "Aule";
/// The subjects a family can ask to reinforce.
pub const SUBJECTS: [&str; 5] = ["matematica", "comunicacion", "ciencia", "personal_social", "ingles"];
/// The name the skills catalog (`curriculum/*.json`, `skills.subject`) gives a
/// family's subject, where it has skills for it under another name. The one
/// place where the two vocabularies meet: a catalog for a new subject adds
/// its line here, and a test holds the catalogs to it.
const CATALOG_SUBJECTS: [(&str, &str); 1] = [("matematica", "math")];

/// A family's subject as the skills catalog names it: its own name unless
/// `CATALOG_SUBJECTS` gives another.
pub fn catalog_subject(subject: &str) -> &str {
    CATALOG_SUBJECTS.iter().find(|(family, _)| *family == subject).map_or(subject, |(_, catalog)| catalog)
}

/// A catalog's subject as a family asks for it: the other way round.
pub fn family_subject(subject: &str) -> &str {
    CATALOG_SUBJECTS.iter().find(|(_, catalog)| *catalog == subject).map_or(subject, |(family, _)| family)
}

/// The methods a guardian can say their child's school teaches with, for the
/// family's page (AUL-19): for each subject that has any, its name in the
/// catalog and as a family asks for it, and each method's id, name and line
/// for families, the national curriculum first. Empty without a package's.
pub fn school_methods_offered(methods: &Methods) -> Value {
    if methods.is_empty() {
        return json!([]);
    }
    let offered: Vec<Value> = methods
        .offered()
        .into_iter()
        .map(|method| json!({ "id": method.id, "name": method.name, "for_families": method.for_families }))
        .collect();
    json!([{
        "subject": methods.subject(),
        "family_subject": family_subject(methods.subject()),
        "methods": offered,
    }])
}
pub const TUTOR_PERSONAS: [&str; 4] = ["calido", "jugueton", "aventurero", "tranquilo"];
/// Each animal has a face and a voice pitch. The cuy is the default.
/// The tutor's name and teaching persona remain the family's choice.
pub const TUTOR_MASCOTS: [&str; 10] =
    ["cuy", "rex", "miso", "hop", "bao", "axolotl", "spinosaurus", "velociraptor", "hummingbird", "platypus"];
/// What a guardian can be to a child: FHIR R4's `RelatedPerson.relationship`,
/// codes of HL7 v3 RoleCode (mother, father, stepmother, stepfather,
/// grandmother, grandfather, aunt, uncle, sibling, legal guardian, other family
/// member).
pub const RELATIONSHIPS: [&str; 11] =
    ["MTH", "FTH", "STPMTH", "STPFTH", "GRMTH", "GRFTH", "AUNT", "UNCLE", "SIB", "GUARD", "FAMMEMB"];

/// How the tutor presents itself, as the agent is told. The note is the
/// guardian's own words: the agent treats it as a wish about tone, after its
/// rules, and checks it like anything else a person typed.
pub fn tutor(child: Option<&Child>) -> Value {
    match child {
        Some(child) => json!({
            "name": child.tutor_name,
            "persona": child.tutor_persona,
            "note": child.tutor_persona_note,
        }),
        None => json!({ "name": TUTOR_NAME, "persona": TUTOR_PERSONAS[0], "note": null }),
    }
}

/// A child's age, from the year they were born: this year's birthday counts
/// as had.
/// A student the tutor is for: primary and secondary school, 6 to 17 years
/// old, as the impact assessment and the system card say. By birth year
/// alone a fifth-year secondary student counts 17 this year, the last year
/// counted; preschool (3 to 5) is not served.
pub fn school_age(birth_year: i32, now: OffsetDateTime) -> bool {
    (6..=17).contains(&(now.year() - birth_year))
}

pub fn age(birth_year: Option<i32>, now: OffsetDateTime) -> Option<i32> {
    birth_year.map(|year| now.year() - year)
}

impl Child {
    pub fn age(&self, now: OffsetDateTime) -> Option<i32> {
        age(self.birth_year, now)
    }

    /// What the supervisor may know: no name, no ids.
    pub fn context(&self, now: OffsetDateTime) -> ChildContext {
        ChildContext {
            age: self.age(now),
            grade: self.grade.clone(),
            language: self.language.clone(),
            interests: self.interests.clone(),
            subjects: self.subjects.clone(),
            notes: self.notes.clone(),
            // Said for a plan, by who knows the methods (`sessions::planning_for`).
            school_method: None,
        }
    }
}

impl From<child::Model> for Child {
    fn from(row: child::Model) -> Self {
        Self {
            id: row.id,
            family_id: row.family_id,
            nickname: row.nickname,
            birth_year: row.birth_year,
            grade: row.grade,
            language: row.language,
            interests: row.interests,
            subjects: row.subjects,
            notes: row.notes,
            tutor_name: row.tutor_name,
            tutor_persona: row.tutor_persona,
            tutor_persona_note: row.tutor_persona_note,
            tutor_mascot: row.tutor_mascot.unwrap_or_else(|| TUTOR_MASCOTS[0].to_string()),
            // Kept as chosen from the list; anything else that got there is no choice.
            school_methods: row.school_methods.and_then(|kept| serde_json::from_value(kept).ok()),
            created_at: row.created_at,
        }
    }
}

pub async fn find_child(db: &DatabaseConnection, child_id: Uuid) -> ApiResult<Child> {
    child::Entity::find_by_id(child_id).one(db).await?.map(Child::from).ok_or(ApiError::NotFound("child"))
}

/// The child, if the caller may see them. A child of another family does not
/// exist as far as a guardian can tell.
pub async fn child_for(db: &DatabaseConnection, caller: &Caller, child_id: Uuid) -> ApiResult<Child> {
    let child = find_child(db, child_id).await?;
    if caller.may_access(child.family_id) { Ok(child) } else { Err(ApiError::NotFound("child")) }
}

/// The child, only if of this guardian's own family: to lock or read before
/// something of theirs is written.
pub(crate) fn own_child(guardian: &Guardian, id: Uuid) -> sea_orm::Select<child::Entity> {
    child::Entity::find_by_id(id).filter(child::Column::FamilyId.eq(guardian.family_id))
}

#[derive(Deserialize)]
pub struct ChildInput {
    nickname: String,
    #[serde(default)]
    birth_year: Option<i32>,
    #[serde(default)]
    grade: Option<String>,
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    interests: Vec<String>,
    /// Keeps its value when left out.
    #[serde(default)]
    subjects: Option<Vec<String>>,
    #[serde(default)]
    notes: Option<String>,
    /// The three below keep their value when they are left out.
    #[serde(default)]
    tutor_name: Option<String>,
    #[serde(default)]
    tutor_persona: Option<String>,
    /// An empty text removes the note.
    #[serde(default)]
    tutor_persona_note: Option<String>,
    /// The calling guardian's own relationship to the child, from
    /// `RELATIONSHIPS`. Keeps its value when left out; an empty text removes it.
    #[serde(default)]
    relationship: Option<String>,
    /// The method the child's school teaches each subject with, from the list
    /// `GET /v1/me` offers: `{"math": "fichas"}`. Keeps its value when left
    /// out; null, or a subject that is null or left out, is «No lo sé».
    #[serde(default, deserialize_with = "stated")]
    school_methods: Option<Option<BTreeMap<String, Option<String>>>>,
    /// Only as the child is added: what the guardian consents to, written
    /// with the child.
    #[serde(default)]
    consents: Option<NewConsents>,
}

/// The consents a guardian gives as they add a child. A child is added to talk
/// with the tutor, so `voice` must be granted. `memory` and `transcripts` may
/// wait for their answer, left out or null: only what was answered is written,
/// so no record holds a no that nobody gave, and a purpose never answered is
/// not granted (`current_consent`).
#[derive(Deserialize)]
pub struct NewConsents {
    voice: bool,
    statistics: Option<crate::learning_statistics::Choice>,
    improvement: Option<crate::improvement::Choice>,
    #[serde(default)]
    memory: Option<bool>,
    #[serde(default)]
    transcripts: Option<bool>,
    policy_version: String,
    #[serde(default)]
    locale: Option<String>,
}

struct CheckedConsents {
    statistics: Option<crate::learning_statistics::Choice>,
    improvement: Option<crate::improvement::Choice>,
    /// Each purpose answered, `voice` first.
    answers: Vec<(&'static str, bool)>,
    policy_version: String,
    locale: String,
}

impl NewConsents {
    fn checked(self, caller: &Caller) -> ApiResult<CheckedConsents> {
        // The operator records an answer given some other way, one at a time
        // and saying how (`record_consent`).
        if caller.guardian_id().is_none() {
            return Err(ApiError::bad_request("consents are given by a signed-in guardian"));
        }
        if !self.voice {
            return Err(ApiError::bad_request(
                "consents.voice must be true: a child is added to talk with the tutor",
            ));
        }
        let answers = [("voice", Some(true)), ("memory", self.memory), ("transcripts", self.transcripts)]
            .into_iter()
            .filter_map(|(purpose, granted)| granted.map(|granted| (purpose, granted)))
            .collect();
        Ok(CheckedConsents {
            statistics: self.statistics,
            improvement: self.improvement,
            answers,
            policy_version: known_version(&self.policy_version, "consents.policy_version")?,
            locale: locale_of(self.locale.as_deref(), "consents.locale")?,
        })
    }
}

/// A field that was sent, null included: left out it is `None`, and null is
/// `Some(None)`.
fn stated<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

struct CheckedChild {
    nickname: String,
    birth_year: Option<i32>,
    grade: Option<String>,
    language: String,
    interests: Vec<String>,
    subjects: Option<Vec<String>>,
    notes: Option<String>,
    tutor_name: Option<String>,
    tutor_persona: Option<String>,
    /// `Some(None)` removes the note.
    tutor_persona_note: Option<Option<String>>,
    /// `Some(None)` removes it.
    relationship: Option<Option<String>>,
    /// `Some(None)` is «No lo sé» for every subject.
    school_methods: Option<Option<Value>>,
}

impl ChildInput {
    fn checked(self, now: OffsetDateTime, methods: &Methods) -> ApiResult<CheckedChild> {
        // Nothing left once cleaned is no value.
        let optional = |value: Option<String>, field: &str, max: usize| {
            value
                .map(|value| crate::typed::clean(&value))
                .filter(|value| !value.is_empty())
                .map(|value| text(&value, field, max))
                .transpose()
        };
        if self.birth_year.is_some_and(|year| !school_age(year, now)) {
            return Err(ApiError::bad_request("birth_year is not a school student's"));
        }
        let language = self.language.unwrap_or_else(|| "es".to_string());
        if !["es", "en"].contains(&language.as_str()) {
            return Err(ApiError::bad_request("language must be es or en"));
        }
        let grade = self.grade.map(|grade| grade.trim().to_uppercase()).filter(|grade| !grade.is_empty());
        if grade.as_deref().is_some_and(|grade| !crate::learning::is_grade(grade)) {
            return Err(ApiError::bad_request("grade must be P1 to P6 (primary) or S1 to S5 (secondary)"));
        }
        if self.interests.len() > 10 {
            return Err(ApiError::bad_request("at most 10 interests"));
        }
        let mut subjects = self.subjects;
        if let Some(subjects) = &mut subjects {
            if subjects.iter().any(|subject| !SUBJECTS.contains(&subject.as_str())) {
                return Err(ApiError::bad_request(format!(
                    "subjects must be among: {}",
                    SUBJECTS.join(", ")
                )));
            }
            // In the order the family chose them, each once.
            let mut seen = std::collections::HashSet::new();
            subjects.retain(|subject| seen.insert(subject.clone()));
        }
        if self.tutor_persona.as_deref().is_some_and(|persona| !TUTOR_PERSONAS.contains(&persona)) {
            return Err(ApiError::bad_request(
                "tutor_persona must be calido, jugueton, aventurero or tranquilo",
            ));
        }
        let relationship = match self.relationship {
            None => None,
            Some(code) if code.trim().is_empty() => Some(None),
            Some(code) if RELATIONSHIPS.contains(&code.as_str()) => Some(Some(code)),
            Some(_) => {
                return Err(ApiError::bad_request(format!(
                    "relationship must be one of: {}",
                    RELATIONSHIPS.join(", ")
                )));
            }
        };
        // Cleaned, a note is one line: a line break is a space.
        let tutor_persona_note = match self.tutor_persona_note {
            None => None,
            Some(note) => Some(optional(Some(note), "tutor_persona_note", 200)?),
        };
        // A method of the list for a subject that has methods, and nothing
        // else: no text of the guardian's is kept here.
        let school_methods = match self.school_methods {
            None => None,
            Some(asked) => {
                let kept = methods.chosen(&asked.unwrap_or_default()).map_err(ApiError::BadRequest)?;
                Some((!kept.is_empty()).then(|| json!(kept)))
            }
        };
        Ok(CheckedChild {
            nickname: spoken(&self.nickname, Spoken::Child)?,
            birth_year: self.birth_year,
            grade,
            language,
            interests: self
                .interests
                .iter()
                .map(|item| text(item, "an interest", 40))
                .collect::<ApiResult<_>>()?,
            subjects,
            notes: optional(self.notes, "notes", 1000)?,
            tutor_name: self.tutor_name.as_deref().map(|name| spoken(name, Spoken::Tutor)).transpose()?,
            tutor_persona: self.tutor_persona,
            tutor_persona_note,
            relationship,
            school_methods,
        })
    }
}

/// Records or removes how the calling guardian is related to the child. Only a
/// guardian has a relationship to state.
async fn set_relationship(
    db: &impl ConnectionTrait,
    caller: &Caller,
    child_id: Uuid,
    relationship: Option<Option<String>>,
) -> ApiResult<()> {
    let Some(relationship) = relationship else { return Ok(()) };
    let Some(guardian_id) = caller.guardian_id() else {
        return Err(ApiError::bad_request("relationship is stated by a guardian"));
    };
    match relationship {
        Some(code) => {
            guardian_child::Entity::insert(guardian_child::ActiveModel {
                guardian_id: Set(guardian_id),
                child_id: Set(child_id),
                relationship: Set(code),
                ..Default::default()
            })
            .on_conflict(
                OnConflict::columns([guardian_child::Column::GuardianId, guardian_child::Column::ChildId])
                    .update_column(guardian_child::Column::Relationship)
                    .value(guardian_child::Column::UpdatedAt, Expr::current_timestamp())
                    .to_owned(),
            )
            .exec_without_returning(db)
            .await?;
        }
        None => {
            guardian_child::Entity::delete_by_id((guardian_id, child_id)).exec(db).await?;
        }
    }
    Ok(())
}

/// The calling guardian's relationship to the child, if they stated one.
async fn relationship_of(
    db: &DatabaseConnection,
    caller: &Caller,
    child_id: Uuid,
) -> ApiResult<Option<String>> {
    let Some(guardian_id) = caller.guardian_id() else { return Ok(None) };
    let row = guardian_child::Entity::find_by_id((guardian_id, child_id)).one(db).await?;
    Ok(row.map(|row| row.relationship))
}

/// A child of the family, and, from a guardian, the consents they give with it
/// (`NewConsents`): all in one transaction, so a child is never there without
/// the consents it was added with.
/// Refuses a name the tutor would not say to a child (`names`). Without a
/// check nothing is read; with one that does not answer, the name waits.
async fn sayable(state: &AppState, name: &str) -> ApiResult<()> {
    let Some(names) = &state.names else { return Ok(()) };
    match names.read(name).await {
        Ok(crate::names::Verdict::Fine) => Ok(()),
        Ok(crate::names::Verdict::Unsafe) => Err(ApiError::NameRefused),
        Err(crate::names::Unavailable) => {
            Err(ApiError::Unavailable("the name could not be checked; try again"))
        }
    }
}

pub async fn create_child(
    caller: Caller,
    State(state): State<AppState>,
    Path(family_id): Path<Uuid>,
    Input(mut body): Input<ChildInput>,
) -> ApiResult<(StatusCode, Json<Child>)> {
    if !caller.may_access(family_id) {
        return Err(ApiError::NotFound("family"));
    }
    let consents = body.consents.take().map(|consents| consents.checked(&caller)).transpose()?;
    let child = body.checked(crate::when::now(), &state.methods)?;
    sayable(&state, &child.nickname).await?;
    family::Entity::find_by_id(family_id).one(&state.db).await?.ok_or(ApiError::NotFound("family"))?;
    let txn = state.db.begin().await?;
    let created = child::ActiveModel {
        id: Set(Uuid::now_v7()),
        family_id: Set(family_id),
        nickname: Set(child.nickname),
        birth_year: Set(child.birth_year),
        grade: Set(child.grade),
        language: Set(child.language),
        interests: Set(child.interests),
        notes: Set(child.notes),
        tutor_name: Set(child.tutor_name.unwrap_or_else(|| TUTOR_NAME.to_string())),
        tutor_persona: Set(child.tutor_persona.unwrap_or_else(|| TUTOR_PERSONAS[0].to_string())),
        tutor_persona_note: Set(child.tutor_persona_note.flatten()),
        subjects: Set(child.subjects.unwrap_or_default()),
        school_methods: Set(child.school_methods.flatten()),
        ..Default::default()
    }
    .insert(&txn)
    .await?;
    set_relationship(&txn, &caller, created.id, child.relationship).await?;
    if let Some(consents) = consents {
        if consents.statistics.is_some() || consents.improvement.is_some() {
            let caller = match caller {
                Caller::Guardian { id, family_id } => Guardian { id, family_id },
                Caller::Operator => return Err(ApiError::Forbidden("a guardian must answer")),
            };
            if let Some(choice) = consents.statistics {
                crate::learning_statistics::record(&txn, &caller, created.id, choice).await?;
            }
            if let Some(choice) = consents.improvement {
                crate::improvement::record(&txn, &caller, created.id, choice).await?;
            }
        }
        for (purpose, granted) in consents.answers {
            let answer = Answer {
                family_id,
                child_id: created.id,
                guardian_id: caller.guardian_id(),
                purpose,
                granted,
                policy_version: &consents.policy_version,
                locale: &consents.locale,
                source: "app",
            };
            write_answer(&txn, &answer).await?;
        }
    }
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(created.into())))
}

pub async fn update_child(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
    Input(body): Input<ChildInput>,
) -> ApiResult<Json<Child>> {
    child_for(&state.db, &caller, child_id).await?;
    // Said here, they would be dropped without a word: an answer has its own route.
    if body.consents.is_some() {
        return Err(ApiError::bad_request("consents are recorded with POST /v1/children/{id}/consents"));
    }
    let child = body.checked(crate::when::now(), &state.methods)?;
    sayable(&state, &child.nickname).await?;
    let mut row = child::ActiveModel {
        id: Unchanged(child_id),
        nickname: Set(child.nickname),
        birth_year: Set(child.birth_year),
        grade: Set(child.grade),
        language: Set(child.language),
        interests: Set(child.interests),
        notes: Set(child.notes),
        ..Default::default()
    };
    // Left out, these keep their value.
    if let Some(name) = child.tutor_name {
        row.tutor_name = Set(name);
    }
    if let Some(persona) = child.tutor_persona {
        row.tutor_persona = Set(persona);
    }
    if let Some(note) = child.tutor_persona_note {
        row.tutor_persona_note = Set(note);
    }
    if let Some(subjects) = child.subjects {
        row.subjects = Set(subjects);
    }
    if let Some(school_methods) = child.school_methods {
        row.school_methods = Set(school_methods);
    }
    let txn = state.db.begin().await?;
    let updated = row.update(&txn).await.map_err(|error| match error {
        DbErr::RecordNotUpdated => ApiError::NotFound("child"),
        other => other.into(),
    })?;
    set_relationship(&txn, &caller, child_id, child.relationship).await?;
    txn.commit().await?;
    Ok(Json(updated.into()))
}

#[derive(Deserialize)]
pub struct MascotInput {
    mascot: String,
}

/// The mascot the child chose for the tutor as a session starts, kept as what
/// their next session offers first.
pub async fn set_tutor_mascot(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
    Input(body): Input<MascotInput>,
) -> ApiResult<Json<Child>> {
    child_for(&state.db, &caller, child_id).await?;
    if !TUTOR_MASCOTS.contains(&body.mascot.as_str()) {
        return Err(ApiError::bad_request(format!("mascot must be one of {}", TUTOR_MASCOTS.join(", "))));
    }
    let updated = child::ActiveModel {
        id: Unchanged(child_id),
        tutor_mascot: Set(Some(body.mascot)),
        ..Default::default()
    }
    .update(&state.db)
    .await
    .map_err(|error| match error {
        DbErr::RecordNotUpdated => ApiError::NotFound("child"),
        other => other.into(),
    })?;
    Ok(Json(updated.into()))
}

/// The most characters of each of the family's answers: two minutes of speech.
const FAMILY_WORDS_MAX: usize = 2000;

/// What the family told Aule about the child, in their own words. It can be a
/// loss, an illness or someone who is not there, so it is kept out of `Child`,
/// which the team's console and the supervisor read: only a guardian of the
/// family reads or changes it here, and the tutor is told it as a session
/// opens (`sessions::open_session`).
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct FamilyWords {
    /// How the child is.
    #[serde(default)]
    pub about: Option<String>,
    /// What the family hopes for.
    #[serde(default)]
    pub hopes: Option<String>,
    /// What the tutor must be careful with, and never bring up.
    #[serde(default)]
    pub care: Option<String>,
}

impl FamilyWords {
    pub fn told(&self) -> bool {
        self.about.is_some() || self.hopes.is_some() || self.care.is_some()
    }

    /// Cleaned as any text a family types; nothing left is no answer.
    fn checked(self) -> ApiResult<Self> {
        let kept = |value: Option<String>, field: &str| {
            value
                .map(|value| crate::typed::clean(&value))
                .filter(|value| !value.is_empty())
                .map(|value| text(&value, field, FAMILY_WORDS_MAX))
                .transpose()
        };
        Ok(Self {
            about: kept(self.about, "about")?,
            hopes: kept(self.hopes, "hopes")?,
            care: kept(self.care, "care")?,
        })
    }
}

pub async fn family_words(db: &DatabaseConnection, child_id: Uuid) -> ApiResult<FamilyWords> {
    let row = child::Entity::find_by_id(child_id).one(db).await?.ok_or(ApiError::NotFound("child"))?;
    Ok(FamilyWords { about: row.family_about, hopes: row.family_hopes, care: row.family_care })
}

/// The child, only for a guardian of their family: never for the team.
async fn guardians_child(state: &AppState, caller: &Caller, child_id: Uuid) -> ApiResult<Child> {
    if caller.guardian_id().is_none() {
        return Err(ApiError::Forbidden("only the family reads what it told"));
    }
    child_for(&state.db, caller, child_id).await
}

pub async fn get_family_words(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
) -> ApiResult<Json<FamilyWords>> {
    guardians_child(&state, &caller, child_id).await?;
    Ok(Json(family_words(&state.db, child_id).await?))
}

/// Keeps the three answers as sent: one left out or empty is removed.
pub async fn set_family_words(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
    Input(body): Input<FamilyWords>,
) -> ApiResult<Json<FamilyWords>> {
    guardians_child(&state, &caller, child_id).await?;
    let words = body.checked()?;
    child::ActiveModel {
        id: Unchanged(child_id),
        family_about: Set(words.about.clone()),
        family_hopes: Set(words.hopes.clone()),
        family_care: Set(words.care.clone()),
        ..Default::default()
    }
    .update(&state.db)
    .await
    .map_err(|error| match error {
        DbErr::RecordNotUpdated => ApiError::NotFound("child"),
        other => other.into(),
    })?;
    Ok(Json(words))
}

pub async fn get_child(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
) -> ApiResult<Json<Value>> {
    let child = child_for(&state.db, &caller, child_id).await?;
    let consent = current_consent(&state.db, child_id).await?;
    let relationship = relationship_of(&state.db, &caller, child_id).await?;
    // How the guided first meeting stands, so an unfinished one can be shown
    // and taken up; null where the child is not offered one.
    let meeting = crate::engine::first::status(&state, &child).await?;
    // Whether its diagnosis is still to be finished, whatever the family's
    // plan is: the plan says whether that one is free (`plans::Standing`).
    let diagnosis = crate::engine::first::diagnosis(&state, &child).await?;
    let free_diagnosis = crate::plans::diagnosis_left(&state.db, child_id, diagnosis).await?;
    // How the exam on the screen stands, where the diagnosis is one.
    let exam = crate::engine::first::sheets::standing(&state, &child).await?;
    let first_session = meeting.map(|status| json!({ "status": status }));
    // Whether the family told Aule anything, never what.
    let family_told = family_words(&state.db, child_id).await?.told();
    let class_plan = crate::class_days::plans(&state.db, &[child_id], crate::when::now()).await?;
    let mut child = json!(child);
    child["class_plan"] = json!(class_plan.get(&child_id));
    Ok(Json(json!({
        "child": child, "consent": consent, "relationship": relationship, "first_session": first_session,
        "free_diagnosis": free_diagnosis, "exam": exam, "family_told": family_told,
    })))
}

#[derive(Deserialize)]
pub struct RestartRapport {
    forget: bool,
}

/// Queue a conversation-only meeting. Erasure keeps the account, permissions
/// and the rows needed to account for sessions, and removes their learning data.
pub async fn restart_rapport(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
    Input(body): Input<RestartRapport>,
) -> ApiResult<StatusCode> {
    if caller.guardian_id().is_none() {
        return Err(ApiError::Forbidden("only a guardian can restart rapport"));
    }
    child_for(&state.db, &caller, child_id).await?;
    let txn = state.db.begin().await?;
    let student = child::Entity::find_by_id(child_id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .ok_or(ApiError::NotFound("child"))?;
    if !state.config.first_session || state.first_session.is_none() {
        return Err(ApiError::Unavailable("guided rapport is unavailable"));
    }
    if student.language != "es" || !student.grade.as_deref().is_some_and(crate::learning::is_grade) {
        return Err(ApiError::bad_request("guided rapport needs Spanish and a supported grade"));
    }
    crate::plans::one_at_a_time(&txn, &state.config, child_id).await?;
    if body.forget {
        erase_learning(&txn, child_id).await?;
    }
    child::Entity::update_many()
        .filter(child::Column::Id.eq(child_id))
        .col_expr(child::Column::RapportRequest, Expr::value(Uuid::now_v7()))
        .exec(&txn)
        .await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn erase_learning(db: &impl ConnectionTrait, child_id: Uuid) -> ApiResult<()> {
    // Reviews persist evidence in multiple transactions. A started review must
    // finish before erasure, so it cannot write part of its evidence back.
    if session::Entity::find()
        .filter(session::Column::ChildId.eq(child_id))
        .filter(session::Column::StartedAt.is_not_null())
        .filter(session::Column::ReviewedAt.is_null())
        .filter(session::Column::LearningErased.eq(false))
        .one(db)
        .await?
        .is_some()
    {
        return Err(ApiError::Conflict("a session review is pending"));
    }
    crate::memory::invalidate(db, child_id, true).await?;
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "update sessions set learning_erased = true, keep_transcript = false,
            use_memory = false, objective = null, engine_start = null
         where child_id = $1",
        [child_id.into()],
    ))
    .await?;
    for table in ["attempts", "corrections", "exams", "memories", "session_reviews"] {
        db.execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!("delete from {table} where child_id = $1"),
            [child_id.into()],
        ))
        .await?;
    }
    for table in
        ["session_turns", "session_engine_inputs", "session_briefs", "session_guidance", "session_exercises"]
    {
        db.execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            format!("delete from {table} where session_id in (select id from sessions where child_id = $1)"),
            [child_id.into()],
        ))
        .await?;
    }
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "with removed_events as (
            delete from outbox where type in ($2, $3) and data->>'child_id' = ($1::uuid)::text
         )
         delete from notices where child_id = $1 and kind = 'session_summary'",
        [child_id.into(), crate::events::SESSION_REVIEWED.into(), crate::events::EXAM_FINISHED.into()],
    ))
    .await?;
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "update children set interests = '{}', subjects = '{}', notes = null,
            tutor_name = 'Aule', tutor_persona = 'calido', tutor_persona_note = null, tutor_mascot = null,
            school_methods = null, engine_profile = null, engine_profile_at = null,
            family_about = null, family_hopes = null, family_care = null
         where id = $1",
        [child_id.into()],
    ))
    .await?;
    Ok(())
}

/// Erases the child and everything derived from them: sessions, transcripts,
/// answers, memories and reviews go with the row, and so do the events
/// written about them. The consent records stay, on purpose, as the proof of
/// what was agreed while the data existed (see `signin::erase_family` for
/// what a row holds).
pub async fn delete_child(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    child_for(&state.db, &caller, child_id).await?;
    let txn = state.db.begin().await?;
    crate::events::forget_child(&txn, child_id).await?;
    let deleted = child::Entity::delete_by_id(child_id).exec(&txn).await?;
    if deleted.rows_affected == 0 {
        return Err(ApiError::NotFound("child"));
    }
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The latest answer for each purpose. A purpose never answered is not granted.
pub async fn current_consent(
    db: &impl ConnectionTrait,
    child_id: Uuid,
) -> Result<BTreeMap<String, bool>, DbErr> {
    let rows = consent_record::Entity::find()
        .filter(consent_record::Column::ChildId.eq(child_id))
        .order_by_desc(consent_record::Column::CreatedAt)
        .order_by_desc(consent_record::Column::Id)
        .all(db)
        .await?;
    let mut consent: BTreeMap<String, bool> =
        PURPOSES.iter().map(|purpose| (purpose.to_string(), false)).collect();
    // Newest first: the first answer seen for a purpose is its current one.
    let mut seen = std::collections::BTreeSet::new();
    for row in rows {
        if seen.insert(row.purpose.clone()) {
            consent.insert(row.purpose, row.granted);
        }
    }
    Ok(consent)
}

/// The language an answer was given in, as the guardian's app says it.
fn locale_of(locale: Option<&str>, field: &str) -> ApiResult<String> {
    Ok(locale.map(|locale| text(locale, field, 20)).transpose()?.unwrap_or_else(|| "es-PE".into()))
}

/// The text a guardian's answer was to: one of `POLICY_VERSIONS`.
fn known_version(version: &str, field: &str) -> ApiResult<String> {
    if !POLICY_VERSIONS.contains(&version) {
        return Err(ApiError::bad_request(format!("{field} must be one of: {}", POLICY_VERSIONS.join(", "))));
    }
    Ok(version.to_string())
}

/// One answer about one purpose, as it is kept.
struct Answer<'a> {
    family_id: Uuid,
    child_id: Uuid,
    guardian_id: Option<Uuid>,
    purpose: &'a str,
    granted: bool,
    policy_version: &'a str,
    locale: &'a str,
    source: &'a str,
}

/// Appends an answer. The time is the clock's, not the transaction's: two
/// answers in one transaction keep their order.
async fn write_answer(db: &impl ConnectionTrait, answer: &Answer<'_>) -> Result<(), DbErr> {
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "insert into consent_records (id, family_id, child_id, guardian_id, purpose, granted, policy_version, locale, source, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, clock_timestamp())",
        [
            Uuid::now_v7().into(),
            answer.family_id.into(),
            answer.child_id.into(),
            answer.guardian_id.into(),
            answer.purpose.into(),
            answer.granted.into(),
            answer.policy_version.into(),
            answer.locale.into(),
            answer.source.into(),
        ],
    ))
    .await?;
    Ok(())
}

#[derive(Deserialize)]
pub struct ConsentInput {
    purpose: String,
    granted: bool,
    /// The text answered: a guardian's yes names one of `POLICY_VERSIONS`.
    policy_version: String,
    #[serde(default)]
    guardian_id: Option<Uuid>,
    #[serde(default)]
    locale: Option<String>,
    /// Where the guardian answered, such as "paper-form". A signed-in
    /// guardian's answer is always recorded as "app".
    #[serde(default)]
    source: Option<String>,
}

pub async fn record_consent(
    caller: Caller,
    State(state): State<AppState>,
    Path(child_id): Path<Uuid>,
    Input(body): Input<ConsentInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    if !PURPOSES.contains(&body.purpose.as_str()) {
        return Err(ApiError::bad_request(format!("purpose must be one of: {}", PURPOSES.join(", "))));
    }
    let child = child_for(&state.db, &caller, child_id).await?;
    // A guardian answers for themselves; only the operator records an answer
    // given some other way, and must say how.
    let (guardian_id, source) = match caller.guardian_id() {
        Some(guardian_id) => (Some(guardian_id), "app".to_string()),
        None => {
            let source = body.source.as_deref().ok_or_else(|| ApiError::bad_request("source is required"))?;
            (body.guardian_id, text(source, "source", 40)?)
        }
    };
    if let Some(guardian_id) = guardian_id {
        let belongs: Option<Uuid> = guardian::Entity::find_by_id(guardian_id)
            .filter(guardian::Column::FamilyId.eq(child.family_id))
            .select_only()
            .column(guardian::Column::Id)
            .into_tuple()
            .one(&state.db)
            .await?;
        belongs.ok_or(ApiError::Forbidden("that guardian is not in the child's family"))?;
    }
    let txn = state.db.begin().await?;
    // Session creation and memory writes take the same lock. Revocation must
    // either remove a completed write or prevent a later one.
    child::Entity::find_by_id(child_id)
        .select_only()
        .column(child::Column::Id)
        .lock_exclusive()
        .into_tuple::<Uuid>()
        .one(&txn)
        .await?
        .ok_or(ApiError::NotFound("child"))?;
    let locale = locale_of(body.locale.as_deref(), "locale")?;
    // A guardian's yes is to a text the platform knows. A no is kept whatever
    // text it names: refusing it would leave granted what the family took back.
    // The operator names, in its own words, the text of an answer given some
    // other way.
    let policy_version = match (caller.guardian_id(), body.granted) {
        (Some(_), true) => known_version(&body.policy_version, "policy_version")?,
        _ => text(&body.policy_version, "policy_version", 40)?,
    };
    let answer = Answer {
        family_id: child.family_id,
        child_id,
        guardian_id,
        purpose: &body.purpose,
        granted: body.granted,
        policy_version: &policy_version,
        locale: &locale,
        source: &source,
    };
    write_answer(&txn, &answer).await?;

    // Taking consent back takes the data back too.
    if !body.granted {
        match body.purpose.as_str() {
            "memory" => {
                crate::memory::invalidate(&txn, child_id, true).await?;
                memory::Entity::delete_many().filter(memory::Column::ChildId.eq(child_id)).exec(&txn).await?;
                crate::engine::first::forget_kept(&txn, child_id).await?;
            }
            "transcripts" => {
                session::Entity::update_many()
                    .col_expr(session::Column::KeepTranscript, Expr::value(false))
                    .filter(session::Column::ChildId.eq(child_id))
                    .exec(&txn)
                    .await?;
                // What the student said: the turns, and what went into the session
                // engine, of every session that has ended.
                for table in ["session_turns", "session_engine_inputs"] {
                    txn.execute_raw(Statement::from_sql_and_values(
                        DbBackend::Postgres,
                        format!(
                            "delete from {table} using sessions
                             where {table}.session_id = sessions.id and sessions.child_id = $1 and sessions.status = 'ended'"
                        ),
                        [child_id.into()],
                    ))
                    .await?;
                }
            }
            _ => {}
        }
    }
    let consent = current_consent(&txn, child_id).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({ "consent": consent }))))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn a_student_is_of_primary_or_secondary_age_and_never_of_preschool() {
        let now = crate::when::parse("2026-12-02T12:00:00Z").unwrap();
        for year in [2009, 2016, 2020] {
            assert!(school_age(year, now), "{year}");
        }
        for year in [2008, 2021, 2023] {
            assert!(!school_age(year, now), "{year}");
        }
    }

    #[test]
    fn the_pages_consent_text_is_one_the_platform_knows() {
        // Read from the page's source, for the record of consent: an answer
        // names the text the guardian read and a yes to a text not on the list
        // is refused, so the page's must be on it before the page shows it.
        // The two are tested apart, and only their sources meet.
        let page = concat!(env!("CARGO_MANIFEST_DIR"), "/../playground/src/students.ts");
        let page = std::fs::read_to_string(page).unwrap();
        let version = page
            .split_once("const POLICY_VERSION = \"")
            .and_then(|(_, rest)| rest.split_once('"'))
            .map(|(version, _)| version)
            .expect("the page names the text it records as POLICY_VERSION");
        assert!(POLICY_VERSIONS.contains(&version), "{version}");
    }

    #[test]
    fn the_catalogs_names_are_given_only_to_subjects_a_family_can_ask_for() {
        for (family, catalog) in CATALOG_SUBJECTS {
            assert!(SUBJECTS.contains(&family), "{family}");
            assert_eq!(catalog_subject(family), catalog);
            assert_eq!(family_subject(catalog), family);
        }
        // A subject with no other name keeps its own, and so does anything else.
        assert_eq!(catalog_subject("personal_social"), "personal_social");
        assert_eq!(catalog_subject("other"), "other");
        assert_eq!(family_subject("personal_social"), "personal_social");
    }

    #[test]
    fn every_subject_in_the_skill_catalogs_is_one_a_family_can_ask_for() {
        // Read from the test content package: a catalog for a new subject
        // fails here until `CATALOG_SUBJECTS` (or `SUBJECTS`) names it.
        let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/../../.test-content/catalogs");
        let known: BTreeSet<&str> = SUBJECTS.iter().map(|subject| catalog_subject(subject)).collect();
        let mut seen = BTreeSet::new();
        for entry in std::fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            if path.extension().is_none_or(|extension| extension != "json") || name == "package.json" {
                continue;
            }
            let catalog: serde_json::Value =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            for skill in catalog["skills"].as_array().unwrap() {
                let subject = skill["subject"].as_str().unwrap().to_string();
                assert!(known.contains(subject.as_str()), "{name}: {subject}");
                seen.insert(subject);
            }
        }
        assert!(seen.contains("math"), "{seen:?}");
    }
}
