//! What the tutor remembers about a child between sessions.
//!
//! A memory is a short statement derived from a session ("multiplies by
//! counting on fingers", "loves football examples"), never the transcript. It
//! is stored with an embedding so the supervisor can ask for the memories
//! closest to what the child is saying now.
//!
//! The embedding model is whatever speaks the OpenAI embeddings API at the
//! configured URL. Pointing it at a model you run yourself keeps a child's
//! memories from leaving your server. Without one, memories are still stored
//! and recalled by words and date.

use std::time::Duration;

use async_trait::async_trait;
use sea_orm::ActiveValue::Set;
use sea_orm::prelude::PgVector;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseConnection, DbBackend, EntityTrait, FromQueryResult,
    PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Statement, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::config::Embeddings;
use crate::entity::{child, memory, session};
use crate::families::current_consent;

/// The size of `memories.embedding`. Changing the model to one of another size
/// needs a migration and re-embedding.
pub const DIMENSIONS: usize = 1024;
pub const KINDS: [&str; 5] = ["fact", "preference", "struggle", "success", "summary"];
pub const MAX_CONTENT_CHARS: usize = 600;
const WARM_UP_TRIES: usize = 8;

#[derive(Debug, thiserror::Error)]
pub enum MemoryError {
    #[error("the embedding model could not be reached: {0}")]
    Transport(String),
    #[error("the embedding model answered with status {0}")]
    Status(u16),
    #[error("the embedding model returned {0}")]
    Shape(String),
    #[error(transparent)]
    Database(#[from] sea_orm::DbErr),
}

#[async_trait]
pub trait Embedder: Send + Sync {
    async fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, MemoryError>;
}

pub struct HttpEmbedder {
    client: reqwest::Client,
    settings: Embeddings,
}

impl HttpEmbedder {
    pub fn new(settings: Embeddings) -> Self {
        Self { client: reqwest::Client::new(), settings }
    }
}

pub fn parse_embeddings(body: &Value, expected: usize) -> Result<Vec<Vec<f32>>, MemoryError> {
    let data = body["data"].as_array().ok_or_else(|| MemoryError::Shape("no data array".into()))?;
    if data.len() != expected {
        return Err(MemoryError::Shape(format!("{} embeddings for {expected} texts", data.len())));
    }
    // OpenAI-compatible providers can return a batch in a different order.
    // With indices, require a permutation. Without them, keep wire order.
    let indexed = data.iter().any(|item| item.get("index").is_some());
    let mut vectors = vec![Vec::new(); expected];
    for (pos, item) in data.iter().enumerate() {
        let index = if indexed {
            item["index"]
                .as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .filter(|&n| n < expected && vectors[n].is_empty())
                .ok_or_else(|| MemoryError::Shape("missing, duplicated or invalid embedding index".into()))?
        } else {
            pos
        };
        vectors[index] = serde_json::from_value(item["embedding"].clone())
            .map_err(|_| MemoryError::Shape("an embedding that is not a list of numbers".into()))?;
        validate_vector(&vectors[index])?;
    }
    Ok(vectors)
}

fn validate_vector(vector: &[f32]) -> Result<(), MemoryError> {
    let norm_squared: f32 = vector.iter().map(|v| v * v).sum();
    if vector.len() != DIMENSIONS || !norm_squared.is_normal() {
        return Err(MemoryError::Shape(format!(
            "expected a finite nonzero vector of {DIMENSIONS} dimensions, got {} dimensions",
            vector.len()
        )));
    }
    Ok(())
}

async fn embed_batch(embedder: &dyn Embedder, texts: &[String]) -> Result<Vec<Vec<f32>>, MemoryError> {
    let vectors = embedder.embed(texts).await?;
    if vectors.len() != texts.len() {
        return Err(MemoryError::Shape(format!("{} embeddings for {} texts", vectors.len(), texts.len())));
    }
    for vector in &vectors {
        validate_vector(vector)?;
    }
    Ok(vectors)
}

#[async_trait]
impl Embedder for HttpEmbedder {
    async fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, MemoryError> {
        if texts.is_empty() {
            return Ok(Vec::new());
        }
        let mut request = self
            .client
            .post(format!("{}/embeddings", self.settings.url))
            .timeout(Duration::from_secs(20))
            .json(&json!({ "model": self.settings.model, "input": texts }));
        if let Some(api_key) = &self.settings.api_key {
            request = request.bearer_auth(api_key);
        }
        let expected = texts.len();
        // In a task of its own, so a caller that stops waiting leaves it
        // running. Ollama gives up loading a model when the request that asked
        // for it hangs up, and every lookup after it would find it as cold.
        let asked = tokio::spawn(async move {
            let response = request
                .send()
                .await
                .map_err(|error| MemoryError::Transport(error.without_url().to_string()))?;
            if !response.status().is_success() {
                return Err(MemoryError::Status(response.status().as_u16()));
            }
            let body: Value =
                response.json().await.map_err(|error| MemoryError::Transport(error.to_string()))?;
            parse_embeddings(&body, expected)
        });
        asked.await.map_err(|error| MemoryError::Transport(error.to_string()))?
    }
}

/// Has the model loaded before the first lesson asks it for anything. Its
/// server may start later than the platform, so it is asked `WARM_UP_TRIES`
/// times, `wait` apart.
pub async fn warm_up(embedder: &dyn Embedder, wait: Duration) {
    let texts = ["Aule".to_string()];
    for _ in 0..WARM_UP_TRIES {
        match embed_batch(embedder, &texts).await {
            Ok(_) => {
                tracing::info!("the embedding model is ready");
                return;
            }
            Err(error) => tracing::warn!(%error, "the embedding model is not ready"),
        }
        tokio::time::sleep(wait).await;
    }
}

#[derive(Clone, Debug, Serialize, FromQueryResult)]
pub struct Memory {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub related_to: Option<Uuid>,
    pub id: Uuid,
    pub kind: String,
    pub content: String,
    #[serde(with = "crate::when::rfc3339")]
    pub created_at: OffsetDateTime,
}

impl From<memory::Model> for Memory {
    fn from(row: memory::Model) -> Self {
        Self {
            related_to: row.related_to,
            id: row.id,
            kind: row.kind,
            content: row.content,
            created_at: row.created_at,
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct NewMemory {
    pub kind: String,
    pub content: String,
}

impl NewMemory {
    /// Trimmed and cut to size; `None` if nothing usable is left.
    pub fn cleaned(&self) -> Option<Self> {
        let content: String = self.content.trim().chars().take(MAX_CONTENT_CHARS).collect();
        (KINDS.contains(&self.kind.as_str()) && !content.is_empty())
            .then(|| Self { kind: self.kind.clone(), content })
    }
}

#[derive(Clone, Copy)]
struct Source {
    session: Uuid,
    revision: i64,
}

async fn storage_allowed(
    db: &impl ConnectionTrait,
    child_id: Uuid,
    source: Option<Source>,
) -> Result<bool, sea_orm::DbErr> {
    if !current_consent(db, child_id).await?["memory"] {
        return Ok(false);
    }
    let Some(source) = source else { return Ok(true) };
    Ok(session::Entity::find_by_id(source.session)
        .filter(session::Column::ChildId.eq(child_id))
        .filter(session::Column::UseMemory.eq(true))
        .select_only()
        .column(session::Column::MemoryRevision)
        .into_tuple::<Option<i64>>()
        .one(db)
        .await?
        .is_some_and(|rev| rev.unwrap_or_default() == source.revision))
}

/// Serializes changes to memories, consent, and their derived plan for this child.
pub(crate) async fn lock_child(db: &impl ConnectionTrait, child_id: Uuid) -> Result<bool, sea_orm::DbErr> {
    Ok(child::Entity::find_by_id(child_id)
        .select_only()
        .column(child::Column::Id)
        .lock_exclusive()
        .into_tuple::<Uuid>()
        .one(db)
        .await?
        .is_some())
}

/// Stores the memories of a session and returns how many were new. A memory
/// that repeats one the child already has is skipped.
pub async fn remember(
    db: &DatabaseConnection,
    embedder: Option<&dyn Embedder>,
    child_id: Uuid,
    session_id: Option<Uuid>,
    memories: &[NewMemory],
) -> Result<usize, MemoryError> {
    let source = match session_id {
        Some(session) => {
            let Some(revision) = revision(db, session).await? else { return Ok(0) };
            Some(Source { session, revision })
        }
        None => None,
    };
    store(db, embedder, child_id, source, memories).await
}

/// A review may predate an erasure. Keep that revision even on a fallback
/// write. An unavailable model delays indexing, not the family's report.
pub(crate) async fn remember_session(
    state: &crate::state::AppState,
    session: &crate::auth::Session,
    child_id: Uuid,
    memories: &[NewMemory],
) -> Result<(), MemoryError> {
    if !session.use_memory {
        return Ok(());
    }
    let source = Some(Source { session: session.id, revision: session.memory_revision });
    match store(&state.db, state.embedder.as_deref(), child_id, source, memories).await {
        Ok(_) => Ok(()),
        Err(error @ MemoryError::Database(_)) => Err(error),
        Err(error) => {
            tracing::warn!(%error,"embedding failed, saving observations for later indexing");
            store(&state.db, None, child_id, source, memories).await.map(|_| ())
        }
    }
}

async fn store(
    db: &DatabaseConnection,
    embedder: Option<&dyn Embedder>,
    child_id: Uuid,
    source: Option<Source>,
    memories: &[NewMemory],
) -> Result<usize, MemoryError> {
    let memories: Vec<NewMemory> = memories.iter().filter_map(NewMemory::cleaned).collect();
    if memories.is_empty() {
        return Ok(0);
    }
    if !storage_allowed(db, child_id, source).await? {
        return Ok(0);
    }
    let embeddings = match embedder {
        Some(embedder) => {
            let texts: Vec<String> = memories.iter().map(|memory| memory.content.clone()).collect();
            Some(embed_batch(embedder, &texts).await?)
        }
        None => None,
    };

    // Never hold the child lock while waiting for the embedding provider.
    // Recheck after it returns, serialized with consent changes.
    let txn = db.begin().await?;
    if !lock_child(&txn, child_id).await? || !storage_allowed(&txn, child_id, source).await? {
        return Ok(0);
    }
    let mut stored = 0;
    for (index, new) in memories.iter().enumerate() {
        let vector = embeddings.as_ref().map(|all| PgVector::from(all[index].clone()));
        let duplicate = txn
            .query_one_raw(Statement::from_sql_and_values(
                DbBackend::Postgres,
                "select id, embedding is null as missing from memories where child_id = $1 and kind = $2
             and memory_text_key(content) = memory_text_key($3) order by (embedding is null), id limit 1",
                [child_id.into(), new.kind.clone().into(), new.content.clone().into()],
            ))
            .await?;
        if let Some(row) = duplicate {
            if let Some(vector) = vector
                && row.try_get::<bool>("", "missing")?
            {
                let id = row.try_get::<Uuid>("", "id")?;
                fill_missing(&txn, child_id, id, vector).await?;
            }
            continue;
        }
        memory::Entity::insert(memory::ActiveModel {
            id: Set(Uuid::now_v7()),
            child_id: Set(child_id),
            session_id: Set(source.map(|s| s.session)),
            kind: Set(new.kind.clone()),
            content: Set(new.content.clone()),
            embedding: Set(vector),
            ..Default::default()
        })
        .exec_without_returning(&txn)
        .await?;
        stored += 1;
    }
    txn.commit().await?;
    Ok(stored)
}

// Update only a still-existing observation of this child. A repair never
// creates a memory, changes its date, or overwrites a concurrent success.
async fn fill_missing(
    db: &impl ConnectionTrait,
    child_id: Uuid,
    id: Uuid,
    vector: PgVector,
) -> Result<u64, sea_orm::DbErr> {
    let result = db
        .execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "update memories set embedding = $1 where id = $2 and child_id = $3 and embedding is null",
            [vector.into(), id.into(), child_id.into()],
        ))
        .await?;
    Ok(result.rows_affected())
}

/// Rebuild one child's missing vectors in small batches. A queued job carries
/// only their id, never their text. Read fresh rows at execution and recheck
/// under the same child lock as deletion after the remote call.
pub(crate) async fn repair_missing(
    db: &DatabaseConnection,
    embedder: &dyn Embedder,
    child_id: Uuid,
) -> Result<u64, MemoryError> {
    if !storage_allowed(db, child_id, None).await? {
        return Ok(0);
    }
    let pending = memory::Entity::find()
        .from_raw_sql(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "select m.* from memories m where m.child_id = $1 and m.embedding is null
         and (m.session_id is null or exists (
             select 1 from sessions s where s.id = m.session_id and s.child_id = m.child_id and s.use_memory
         )) order by m.created_at, m.id limit 8",
            [child_id.into()],
        ))
        .all(db)
        .await?;
    if pending.is_empty() {
        return Ok(0);
    }
    let texts = pending.iter().map(|row| row.content.clone()).collect::<Vec<_>>();
    let vectors = embed_batch(embedder, &texts).await?;
    let txn = db.begin().await?;
    if !lock_child(&txn, child_id).await? || !storage_allowed(&txn, child_id, None).await? {
        return Ok(0);
    }
    let mut filled = 0;
    for (row, vector) in pending.into_iter().zip(vectors) {
        filled += fill_missing(&txn, child_id, row.id, PgVector::from(vector)).await?;
    }
    txn.commit().await?;
    Ok(filled)
}

/// The closest observation from each group. Use word matches where a
/// vector is missing, and recency to break ties. An empty search still
/// returns the family's latest observations in order.
pub async fn recall(
    db: &DatabaseConnection,
    embedder: Option<&dyn Embedder>,
    child_id: Uuid,
    query: &str,
    limit: i64,
) -> Result<Vec<Memory>, sea_orm::DbErr> {
    if limit <= 0 {
        return Ok(Vec::new());
    }
    let query = query.trim();
    if query.is_empty() {
        return latest(db, child_id, limit).await;
    }
    // If there is nothing to compare against, skip the provider entirely.
    // In particular, a first lesson after an outage need not wait for it.
    let vector = if let Some(model) = embedder
        && memory::Entity::find()
            .filter(memory::Column::ChildId.eq(child_id))
            .filter(memory::Column::Embedding.is_not_null())
            .select_only()
            .column(memory::Column::Id)
            .into_tuple::<Uuid>()
            .one(db)
            .await?
            .is_some()
    {
        query_vector(model, query).await
    } else {
        None
    };
    // Keep each list in its own order. Interleave by place, breaking ties
    // by word overlap and then in favour of the vector. An unindexed row
    // without a match only fills gaps. Fully indexed searches skip text
    // scoring and no vector needs to travel back from the database.
    Memory::find_by_statement(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "with candidates as materialized (
             select id, related_to, kind, content, created_at, embedding <=> $2::vector as distance
             from memories where child_id = $1
         ), words(lang, terms) as materialized (
             values ('spanish'::regconfig, tsvector_to_array(to_tsvector('spanish', $3))),
                    ('english'::regconfig, tsvector_to_array(to_tsvector('english', $3)))
         ), scored as (
             select c.*, case when exists (select 1 from candidates where distance is null) then (
                 select count(*) from words,
                     lateral unnest(tsvector_to_array(to_tsvector(lang, c.content))) term
                 where term = any(terms)
             ) else 0 end as hits
             from candidates c
         ), representatives as (
             select distinct on (coalesce(related_to,id)) * from scored
             order by coalesce(related_to,id), distance nulls last, hits desc, created_at desc, id desc
         ), ranked as (
             select *, row_number() over (partition by (distance is null)
                 order by distance, hits desc, created_at desc, id desc) as place
             from representatives
         )
         select * from ranked
         order by (distance is null and hits = 0), place, hits desc, distance nulls last
         limit $4",
        [child_id.into(), vector.into(), query.into(), limit.into()],
    ))
    .all(db)
    .await
}

async fn query_vector(embedder: &dyn Embedder, query: &str) -> Option<PgVector> {
    // A cold model must not hold the live supervisor for the 20 s batch timeout.
    // It goes on loading for the next lookup (`HttpEmbedder`).
    let texts = [query.to_string()];
    match tokio::time::timeout(Duration::from_secs(2), embed_batch(embedder, &texts)).await {
        Ok(Ok(vectors)) => vectors.into_iter().next().map(PgVector::from),
        Ok(Err(error)) => {
            tracing::warn!(%error, "embedding lookup failed, using word matches");
            None
        }
        Err(_) => {
            tracing::warn!("embedding lookup timed out, using word matches");
            None
        }
    }
}

/// All observations belonging to each group on this page. The cursor describes
/// the root's ordering values and still works if a guardian deletes that root.
#[derive(Serialize)]
pub struct FamilyPage {
    pub memories: Vec<Memory>,
    pub next: Option<String>,
}

pub async fn family_groups(
    db: &DatabaseConnection,
    child_id: Uuid,
    limit: i64,
    before: Option<(OffsetDateTime, Uuid)>,
) -> Result<FamilyPage, sea_orm::DbErr> {
    let limit = limit.clamp(1, 100);
    let (at, id) = before.unzip();
    let rows = memory::Entity::find().from_raw_sql(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "select m.* from (select id, created_at from memories where child_id = $1 and related_to is null
         and ($3::timestamptz is null or (created_at, id) < ($3, $4::uuid))
         order by created_at desc, id desc limit $2 + 1) root
         join memories m on coalesce(m.related_to,m.id) = root.id and m.child_id = $1
         order by root.created_at desc, root.id desc, (m.related_to is null) desc, m.created_at desc, m.id desc",
        [child_id.into(), limit.into(), at.into(), id.into()],
    )).all(db).await?;
    let mut roots = rows.iter().enumerate().filter(|(_, row)| row.related_to.is_none());
    if let Some((_, last)) = roots.nth(limit as usize - 1)
        && let Some((end, _)) = roots.next()
    {
        let next = format!("{}~{}", crate::when::rfc3339_offset(last.created_at), last.id);
        return Ok(FamilyPage {
            memories: rows.into_iter().take(end).map(Memory::from).collect(),
            next: Some(next),
        });
    }
    Ok(FamilyPage { memories: rows.into_iter().map(Memory::from).collect(), next: None })
}

pub async fn latest(
    db: &DatabaseConnection,
    child_id: Uuid,
    limit: i64,
) -> Result<Vec<Memory>, sea_orm::DbErr> {
    let rows = memory::Entity::find()
        .filter(memory::Column::ChildId.eq(child_id))
        .filter(memory::Column::RelatedTo.is_null())
        .order_by_desc(memory::Column::CreatedAt)
        .order_by_desc(memory::Column::Id)
        .limit(limit.max(0) as u64)
        .all(db)
        .await?;
    Ok(rows.into_iter().map(Memory::from).collect())
}

/// The kinds that say who the child is rather than how a session went: what
/// they like (`preference`) and their school, what they learn in class and
/// find hard (`fact`). Session zero asks for them (`supervisor::SESSION_ZERO`).
const ABOUT_THE_CHILD: [&str; 2] = ["preference", "fact"];
/// How many of those a plan reads however old they are.
const LASTING: u64 = 6;

/// What a session's plan reads: the latest memories, and with them the latest
/// of what the child said they like and of their school, however long ago, so
/// later sessions keep setting their examples in them (AUL-14) after newer
/// memories would have pushed them out.
pub async fn for_planning(db: &DatabaseConnection, child_id: Uuid) -> Result<Vec<Memory>, sea_orm::DbErr> {
    let mut memories = latest(db, child_id, 8).await?;
    let lasting = memory::Entity::find()
        .filter(memory::Column::ChildId.eq(child_id))
        .filter(memory::Column::RelatedTo.is_null())
        .filter(memory::Column::Kind.is_in(ABOUT_THE_CHILD))
        .order_by_desc(memory::Column::CreatedAt)
        // In one interview all answers share a timestamp. Include the
        // first ones here alongside the last ones returned by latest().
        .order_by_asc(memory::Column::Id)
        .limit(LASTING)
        .all(db)
        .await?;
    for row in lasting {
        if memories.iter().all(|memory| memory.id != row.id) {
            memories.push(Memory::from(row));
        }
    }
    Ok(memories)
}

/// A run of preferences about how to learn must not hide a hobby. Read
/// only text, in pages, stopping at the newest preference the lesson can use.
pub async fn first_preference(
    db: &DatabaseConnection,
    child_id: Uuid,
    accepts: impl Fn(&str) -> bool,
) -> Result<Option<String>, sea_orm::DbErr> {
    const PAGE: u64 = 16;
    let mut pages = memory::Entity::find()
        .filter(memory::Column::ChildId.eq(child_id))
        .filter(memory::Column::RelatedTo.is_null())
        .filter(memory::Column::Kind.eq("preference"))
        .order_by_desc(memory::Column::CreatedAt)
        .order_by_asc(memory::Column::Id)
        .select_only()
        .column(memory::Column::Content)
        .into_tuple::<String>()
        .paginate(db, PAGE);
    while let Some(rows) = pages.fetch_and_next().await? {
        let last = rows.len() < PAGE as usize;
        let found = rows.into_iter().find(|text| accepts(text));
        if found.is_some() || last {
            return Ok(found);
        }
    }
    Ok(None)
}

/// Called with the child locked in the same transaction as a deletion.
/// Free-form text anywhere in a plan or a hint can contain an observation.
/// Keep the academic fallback and checked evidence, and discard derived advice.
/// Advancing the revision also retires work that has not yet returned.
pub(crate) async fn invalidate(
    db: &impl ConnectionTrait,
    child_id: Uuid,
    revoke: bool,
) -> Result<(), sea_orm::DbErr> {
    crate::ahead::forget(db, child_id).await?;
    let fallback = json!(crate::supervisor::fallback_brief(&[]));
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "with changed as (
             update sessions set memory_revision = coalesce(memory_revision, 0) + 1, use_memory = not $3
             where child_id = $1 and use_memory returning id, memory_revision
         ), reset as (
             update session_briefs b set sent_at_start = false,
                 brief = case when c.memory_revision = 1 then
                     coalesce(b.brief->'without_memory', $2::jsonb)
                     || jsonb_build_object('recommendations', coalesce(b.brief->'recommendations','{}'::jsonb))
                 else b.brief end
             from changed c where c.id = b.session_id
         )
         delete from session_guidance g using changed c where c.id = g.session_id",
        [child_id.into(), fallback.into(), revoke.into()],
    ))
    .await?;
    Ok(())
}

pub(crate) async fn revision(
    db: &impl ConnectionTrait,
    session_id: Uuid,
) -> Result<Option<i64>, sea_orm::DbErr> {
    let value = session::Entity::find_by_id(session_id)
        .select_only()
        .column(session::Column::MemoryRevision)
        .into_tuple::<Option<i64>>()
        .one(db)
        .await?;
    Ok(value.map(Option::unwrap_or_default))
}

/// Recheck work after a slow call. When persisting the result, hold the child
/// lock from this check through commit so a later erasure wins.
pub(crate) async fn same_revision(
    db: &impl ConnectionTrait,
    session_id: Uuid,
    expected: i64,
) -> Result<bool, sea_orm::DbErr> {
    Ok(revision(db, session_id).await? == Some(expected))
}

pub async fn forget(
    db: &DatabaseConnection,
    child_id: Uuid,
    memory_id: Uuid,
) -> Result<bool, sea_orm::DbErr> {
    let txn = db.begin().await?;
    if !lock_child(&txn, child_id).await? {
        return Ok(false);
    }
    let deleted = memory::Entity::delete_many()
        .filter(memory::Column::Id.eq(memory_id))
        .filter(memory::Column::ChildId.eq(child_id))
        .exec(&txn)
        .await?;
    if deleted.rows_affected == 0 {
        return Ok(false);
    }
    invalidate(&txn, child_id, false).await?;
    txn.commit().await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use tokio::sync::Notify;

    use super::*;

    #[tokio::test]
    async fn a_lookup_that_gives_up_leaves_the_model_loading() {
        let (loaded, answered) = (Arc::new(Notify::new()), Arc::new(Notify::new()));
        let (load, answer) = (loaded.clone(), answered.clone());
        // As the real one: a caller that hangs up ends what it asked for.
        let model = axum::routing::post(move || async move {
            load.notified().await;
            answer.notify_one();
            axum::Json(json!({ "data": [{ "embedding": vec![0.1_f32; DIMENSIONS] }] }))
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = axum::serve(listener, axum::Router::new().route("/embeddings", model));
        tokio::spawn(async move { server.await.unwrap() });
        let embedder = HttpEmbedder::new(Embeddings { url, model: "test".into(), api_key: None });

        assert!(query_vector(&embedder, "chess").await.is_none());
        // Long enough for a connection that was closed to be noticed.
        tokio::time::sleep(Duration::from_millis(200)).await;
        loaded.notify_one();
        tokio::time::timeout(Duration::from_secs(5), answered.notified()).await.unwrap();
        loaded.notify_one();
        assert!(query_vector(&embedder, "chess").await.is_some());
    }

    #[tokio::test]
    async fn warming_up_waits_for_a_model_that_starts_late_and_not_forever() {
        struct Late(AtomicUsize, usize);
        #[async_trait]
        impl Embedder for Late {
            async fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, MemoryError> {
                if self.0.fetch_add(1, Ordering::Relaxed) < self.1 {
                    return Err(MemoryError::Status(503));
                }
                Ok(vec![vec![0.1; DIMENSIONS]; texts.len()])
            }
        }
        for (failures, asked) in [(0, 1), (2, 3), (usize::MAX, WARM_UP_TRIES)] {
            let model = Late(AtomicUsize::new(0), failures);
            warm_up(&model, Duration::ZERO).await;
            assert_eq!(model.0.load(Ordering::Relaxed), asked);
        }
    }

    #[test]
    fn embeddings_of_the_wrong_shape_are_refused() {
        let good: Vec<f32> = vec![0.1; DIMENSIONS];
        let body = json!({ "data": [{ "embedding": good }] });
        assert_eq!(parse_embeddings(&body, 1).unwrap().len(), 1);

        assert!(parse_embeddings(&body, 2).is_err());
        assert!(parse_embeddings(&json!({ "data": [{ "embedding": [0.1, 0.2] }] }), 1).is_err());
        assert!(parse_embeddings(&json!({ "data": [{ "embedding": "x" }] }), 1).is_err());
        assert!(parse_embeddings(&json!({}), 1).is_err());
    }

    // The original batch decoder (#4) trusted provider order and dimensions alone.
    #[test]
    fn batch_indices_preserve_ownership_and_invalid_cosine_vectors_fail_closed() {
        let first = vec![0.4_f32; DIMENSIONS];
        let second = vec![0.7_f32; DIMENSIONS];
        let reversed = json!({"data":[{"index":1,"embedding":second},{"index":0,"embedding":first}]});
        assert_eq!(parse_embeddings(&reversed, 2).unwrap(), [first.clone(), second.clone()]);
        let by_order = json!({"data":[{"embedding":first},{"embedding":second}]});
        assert_eq!(parse_embeddings(&by_order, 2).unwrap(), [first, second]);
        for index in [json!(1), json!(-1), json!(2), json!("0"), Value::Null] {
            let mut broken = reversed.clone();
            broken["data"][1]["index"] = index;
            assert!(parse_embeddings(&broken, 2).is_err());
        }
        let mut mixed = reversed;
        mixed["data"][1].as_object_mut().unwrap().remove("index");
        assert!(parse_embeddings(&mixed, 2).is_err());
        assert!(parse_embeddings(&json!({"data":[{"embedding":vec![0.;DIMENSIONS]}]}), 1).is_err());
        assert!(validate_vector(&[f32::NAN; DIMENSIONS]).is_err());
    }

    #[test]
    fn a_memory_is_cleaned_before_it_is_stored() {
        let memory = NewMemory { kind: "fact".into(), content: format!("  {}  ", "a".repeat(700)) };
        assert_eq!(memory.cleaned().unwrap().content.chars().count(), MAX_CONTENT_CHARS);

        assert!(NewMemory { kind: "gossip".into(), content: "x".into() }.cleaned().is_none());
        assert!(NewMemory { kind: "fact".into(), content: "   ".into() }.cleaned().is_none());
    }
}
