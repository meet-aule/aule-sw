//! Aule's platform. One crate, two processes: the API (`serve`) and the
//! worker (`worker`). ARCHITECTURE.md at the repository root has the design.

pub mod ahead;
pub mod alerts;
pub mod algebra;
pub mod auth;
pub mod billing;
pub mod board;
pub mod class_days;
pub mod complaints;
pub mod config;
pub mod devices;
pub mod engine;
pub mod entity;
pub mod error;
pub mod events;
pub mod exercise;
pub mod families;
pub mod family_limits;
pub mod google;
pub mod hearing;
pub mod http;
mod improvement;
pub mod jev;
pub mod jobs;
pub mod learning;
mod learning_statistics;
pub mod livekit;
pub mod llm;
pub mod mail;
pub mod mcp;
pub mod memory;
pub mod metrics;
pub mod names;
pub mod notices;
pub mod oauth;
pub mod passkeys;
pub mod plans;
pub mod practice;
pub mod primary_pace;
pub mod push;
pub mod reports;
pub mod session_duration;
pub mod sessions;
pub mod signin;
pub mod state;
pub mod supervisor;
pub mod surface;
pub mod teacher;
pub mod team;
mod trying;
pub mod tutor_voice;
pub mod typed;
pub mod unsubscribe;
pub mod when;

/// The platform's version: Cargo.toml's, which `scripts/version.py` keeps
/// equal to the repository's version.txt.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// How the platform names its build: `aule-platform 0.0.1 (abc123456789)`.
pub fn version_line(commit: &str) -> String {
    format!("aule-platform {VERSION} ({commit})")
}

/// The platform's log: a JSON line per event, as `rust_log` (RUST_LOG) asks,
/// or from info up when it is unset or unreadable. webauthn-rs writes the
/// browser's answers and the credentials at debug and trace, so every crate of
/// it is held at warn by a filter of its own: no RUST_LOG directive, however
/// narrow its target, lifts that.
///
/// Both filters are layers over the whole log, not filters of the layer that
/// writes (`with_filter`). That kind keeps its answer for the thread's next
/// event, and a question that no event follows leaves it behind: sqlx asks
/// as each statement ends whether a debug line would be written, and the next
/// line of that thread, whatever its level, was dropped (#863).
pub fn log_subscriber<W>(rust_log: Option<&str>, writer: W) -> impl tracing::Subscriber + Send + Sync
where
    W: for<'writer> tracing_subscriber::fmt::MakeWriter<'writer> + Send + Sync + 'static,
{
    use tracing_subscriber::filter::{EnvFilter, filter_fn};
    use tracing_subscriber::layer::SubscriberExt;
    let asked = rust_log
        .and_then(|directives| EnvFilter::try_new(directives).ok())
        .unwrap_or_else(|| EnvFilter::new("info"));
    let webauthn_warnings_only =
        filter_fn(|event| !event.target().starts_with("webauthn") || *event.level() <= tracing::Level::WARN);
    tracing_subscriber::registry()
        .with(tracing_subscriber::fmt::layer().json().with_writer(writer))
        .with(asked)
        .with(webauthn_warnings_only)
}

/// The SQL migrations: the schema as it was when the closed beta began, and
/// what entities cannot say (pgvector, checks, functions, partial indexes).
/// They are frozen; a table, a column or an index is now added in its entity
/// and `migrate` adds it from there (README, "Changing the schema").
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

/// The migration that replaced 0001 to 0016 (see `migrations/0017_baseline.sql`).
pub const BASELINE: i64 = 17;
/// The last frozen SQL migration before schema sync takes over.
pub const LAST_MIGRATION: i64 = 39;
/// Held while deciding and migrating, so the API and the worker starting
/// together do one migration, not two.
const MIGRATE_LOCK: i64 = 0x6175_6c65_6d69_6772; // "aulemigr"

#[derive(Debug, thiserror::Error)]
pub enum MigrateError {
    #[error(transparent)]
    Database(#[from] sqlx::Error),
    #[error(transparent)]
    Migrate(#[from] sqlx::migrate::MigrateError),
    #[error(
        "this database predates migration 16 (it has {0} of migrations 1 to 16): restore it with the \
         `pre-baseline` image, start that once to bring it to 16, back it up, then restore that backup"
    )]
    PredatesBaseline(usize),
    #[error(transparent)]
    Schema(#[from] sea_orm::DbErr),
    #[error(
        "the entities would take something from the database, and nothing was changed: {}",
        .0.join(" ")
    )]
    NotAdditive(Vec<String>),
}

/// Brings the database up to date. An empty one runs the baseline and what
/// follows. One that ran 0001 to 0016 before they were collapsed (the server's,
/// or any backup taken before) is marked as having run the baseline instead,
/// with its schema untouched, and then migrated as usual. Then the entities add
/// what they have and the migrations did not ([`sync_entities`]).
pub async fn migrate(pool: &sqlx::PgPool) -> Result<(), MigrateError> {
    let mut connection = pool.acquire().await?;
    sqlx::query("select pg_advisory_lock($1)").bind(MIGRATE_LOCK).execute(&mut *connection).await?;
    let result = async {
        // Read after taking the lock: another process may have just done it.
        let applied: Vec<(i64, bool)> = match sqlx::query_as::<_, (i64, bool)>(
            "select version, success from _sqlx_migrations order by version",
        )
        .fetch_all(&mut *connection)
        .await
        {
            Ok(rows) => rows,
            // No table yet: an empty database.
            Err(sqlx::Error::Database(error)) if error.code().as_deref() == Some("42P01") => Vec::new(),
            Err(error) => return Err(error.into()),
        };
        let legacy: Vec<i64> = applied.iter().map(|(version, _)| *version).filter(|v| *v < BASELINE).collect();
        let has_baseline = applied.iter().any(|(version, _)| *version == BASELINE);
        if !legacy.is_empty() && !has_baseline {
            let complete = legacy == (1..BASELINE).collect::<Vec<_>>() && applied.iter().all(|(_, ok)| *ok);
            if !complete {
                return Err(MigrateError::PredatesBaseline(legacy.len()));
            }
            let baseline = MIGRATOR
                .iter()
                .find(|migration| migration.version == BASELINE)
                .expect("the baseline is one of the migrations");
            let mut tx = sqlx::Connection::begin(&mut *connection).await?;
            sqlx::query("delete from _sqlx_migrations where version < $1").bind(BASELINE).execute(&mut *tx).await?;
            sqlx::query(
                "insert into _sqlx_migrations (version, description, installed_on, success, checksum, execution_time)
                 values ($1, $2, now(), true, $3, 0)",
            )
            .bind(BASELINE)
            .bind(baseline.description.as_ref())
            .bind(baseline.checksum.as_ref())
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            tracing::info!("migrations 1 to 16 are now the baseline");
        }
        MIGRATOR.run(&mut *connection).await?;
        // Still under the lock: the API and the worker must not both add a column.
        sync_entities(pool).await?;
        Ok(())
    }
    .await;
    // Unlocked whatever happened; a lost connection drops the lock by itself.
    let _ = sqlx::query("select pg_advisory_unlock($1)").bind(MIGRATE_LOCK).execute(&mut *connection).await;
    result
}

/// What the rows there are take in a column the sync has just added, where its
/// default is not true of them all: the table, the column and the statement. It
/// runs in the transaction that adds the column, so once in the life of a
/// database, and never on what somebody chose since.
const FILLS: [(&str, &str, &str); 1] = [(
    "guardians",
    "class_reminders",
    // Who had turned off the notices by email did not ask for these.
    "update guardians set class_reminders = false where not notices_by_email",
)];

/// Adds to the database what the entities have and it does not, and returns
/// the statements that did it. It only ever adds; a column just added is then
/// filled where `FILLS` says how.
///
/// SeaORM's sync (2.0.4, `SchemaBuilder::sync` in `src/schema/builder.rs`)
/// creates missing tables, columns, foreign keys, unique keys and indexes, and
/// leaves an existing column alone even when its type or nullability differs
/// (it logs a warning). It ignores tables and columns no entity names. But it
/// also renames a column whose entity says `renamed_from`, and drops a unique
/// key on a table when the entity does not declare one on the same columns. So
/// it runs in one transaction, every statement is read before the commit, and
/// one that is not a create or an add rolls everything back and stops the start
/// (`MigrateError::NotAdditive`). Removing, renaming or retyping is done by hand.
pub async fn sync_entities(pool: &sqlx::PgPool) -> Result<Vec<String>, MigrateError> {
    use sea_orm::{ConnectionTrait, TransactionTrait};
    use std::sync::{Arc, Mutex};

    let ran = Arc::new(Mutex::new(Vec::new()));
    let mut db = sea_orm::SqlxPostgresConnector::from_sqlx_postgres_pool(pool.clone());
    let seen = ran.clone();
    // Everything but the reads that discover the schema, so that a statement
    // nobody expected is seen, and refused, too.
    db.set_metric_callback(move |info| {
        let sql = info.statement.sql.trim();
        if !sql.to_ascii_uppercase().starts_with("SELECT") {
            seen.lock().expect("statements").push(format!("{sql};"));
        }
    });
    let tx = db.begin().await?;
    // On an error the transaction is dropped, and with it whatever sync did.
    entity::schema().sync(&tx).await?;
    let statements = std::mem::take(&mut *ran.lock().expect("statements"));
    let taking: Vec<String> = statements.iter().filter(|sql| !only_adds(sql)).cloned().collect();
    if !taking.is_empty() {
        tx.rollback().await?;
        return Err(MigrateError::NotAdditive(taking));
    }
    for (table, column, fill) in FILLS {
        let added = format!(r#"ALTER TABLE "{table}" ADD COLUMN "{column}" "#);
        if statements.iter().any(|sql| sql.starts_with(&added)) {
            tx.execute_unprepared(fill).await?;
        }
    }
    tx.commit().await?;
    for statement in &statements {
        tracing::info!(statement = %statement, "added from the entities");
    }
    Ok(statements)
}

/// A statement that creates something or adds to a table, and nothing else.
/// Anything else, or anything unsure, is refused.
fn only_adds(sql: &str) -> bool {
    let upper = sql.to_ascii_uppercase();
    let creates = ["CREATE TABLE ", "CREATE INDEX ", "CREATE UNIQUE INDEX ", "CREATE TYPE "]
        .iter()
        .any(|start| upper.starts_with(start));
    let adds = upper.starts_with("ALTER TABLE ")
        && (upper.contains(" ADD COLUMN ") || upper.contains(" ADD CONSTRAINT "));
    (creates || adds) && ![" DROP ", " RENAME ", " ALTER COLUMN "].iter().any(|word| upper.contains(word))
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use std::sync::{Arc, Mutex};

    /// What a log wrote, kept to read back.
    #[derive(Clone, Default)]
    struct Written(Arc<Mutex<Vec<u8>>>);

    impl Write for Written {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().expect("the log").extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn the_entities_may_create_and_add_and_nothing_else() {
        for adds in [
            r#"CREATE TABLE "team_alerts" ( "id" uuid NOT NULL PRIMARY KEY );"#,
            r#"CREATE TYPE "tier" AS ENUM ('free', 'paid');"#,
            r#"CREATE UNIQUE INDEX IF NOT EXISTS "idx-notices-topic" ON "notices" ("topic");"#,
            r#"ALTER TABLE "families" ADD COLUMN "hearing" text;"#,
            r#"ALTER TABLE "attempts" ADD CONSTRAINT "fk-attempts-exercise" FOREIGN KEY ("session_exercise_id") REFERENCES "session_exercises" ("id");"#,
        ] {
            assert!(super::only_adds(adds), "{adds}");
        }
        for takes in [
            r#"ALTER TABLE "notices" DROP CONSTRAINT "notices_session_id_kind_key";"#,
            r#"ALTER TABLE "families" RENAME COLUMN "source" TO "origin";"#,
            r#"ALTER TABLE "families" ALTER COLUMN "name" TYPE text;"#,
            r#"DROP INDEX "idx-notices-topic";"#,
            r#"DROP TABLE "families";"#,
            r#"TRUNCATE "families";"#,
        ] {
            assert!(!super::only_adds(takes), "{takes}");
        }
    }

    #[test]
    fn webauthn_rs_logs_only_its_warnings_whatever_rust_log_asks() {
        for rust_log in [
            None,
            Some("trace"),
            Some("webauthn_rs_core=trace"),
            Some("webauthn_rs_core::core=trace"),
            Some("webauthn_rs=debug,webauthn_rs_core::core=trace,aule_platform=info"),
        ] {
            let written = Written::default();
            let writer = written.clone();
            let subscriber = super::log_subscriber(rust_log, move || writer.clone());
            tracing::subscriber::with_default(subscriber, || {
                tracing::trace!(target: "webauthn_rs_core::core", "the browser's answer");
                tracing::debug!(target: "webauthn_rs", "a credential");
                tracing::info!(target: "webauthn_rs_proto", "a challenge");
                tracing::warn!(target: "webauthn_rs_core::core", "a fixed warning");
            });
            let text = String::from_utf8(written.0.lock().expect("the log").clone()).expect("text");
            for hidden in ["the browser's answer", "a credential", "a challenge"] {
                assert!(!text.contains(hidden), "{rust_log:?}: {text}");
            }
            assert!(text.contains("a fixed warning"), "{rust_log:?}: {text}");
        }
    }
}
