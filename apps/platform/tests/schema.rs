//! The schema is the frozen SQL migrations and what the entities add to them.

use std::sync::{Arc, Mutex};

use aule_platform::memory::DIMENSIONS;
use aule_platform::{LAST_MIGRATION, MigrateError, migrate, sync_entities};
use sqlx::PgPool;
use tracing::instrument::WithSubscriber;

/// What a log wrote, kept to read back.
#[derive(Clone, Default)]
struct Written(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for Written {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().expect("the log").extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

async fn has_column(pool: &PgPool, table: &str, column: &str) -> bool {
    sqlx::query_scalar(
        "select exists(select 1 from information_schema.columns where table_name = $1 and column_name = $2)",
    )
    .bind(table)
    .bind(column)
    .fetch_one(pool)
    .await
    .unwrap()
}

/// What the migrations made, as on the server, the entities only add to; after
/// that there is nothing left to add.
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn the_entities_only_add_to_what_the_migrations_made(pool: PgPool) {
    assert!(!has_column(&pool, "families", "trial_end_seen_at").await);
    sqlx::query("insert into families (id, name) values (gen_random_uuid(), 'Example')")
        .execute(&pool)
        .await
        .unwrap();
    sync_entities(&pool).await.expect("the entities only add to the migrations");
    let kept: bool =
        sqlx::query_scalar("select trial_end_seen_at is null from families where name = 'Example'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(kept);

    let mut again = sync_entities(&pool).await.expect("the schema could be read");
    // SeaORM reads back unique indexes only, so it asks for a plain one again
    // on every start, `if not exists`: that changes nothing.
    again.retain(|sql| !sql.to_ascii_uppercase().starts_with("CREATE INDEX IF NOT EXISTS "));
    assert!(
        again.is_empty(),
        "the entities and the database still differ after a sync:\n{}",
        again.join("\n")
    );
}

/// Who had turned off the notices by email starts without the reminders of a
/// class, and who turns them on since is left alone by every later start.
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn a_guardian_who_took_no_mail_starts_without_class_reminders_once(pool: PgPool) {
    sqlx::raw_sql(
        "insert into families (id, name) values (gen_random_uuid(), 'Example');
         insert into guardians (id, family_id, email, name, notices_by_email)
         select gen_random_uuid(), id, 'on@example.org', 'On', true from families;
         insert into guardians (id, family_id, email, name, notices_by_email)
         select gen_random_uuid(), id, 'off@example.org', 'Off', false from families;",
    )
    .execute(&pool)
    .await
    .unwrap();
    assert!(!has_column(&pool, "guardians", "class_reminders").await);
    let reminded = async || {
        sqlx::query_scalar::<_, String>("select name from guardians where class_reminders order by name")
            .fetch_all(&pool)
            .await
            .unwrap()
    };

    migrate(&pool).await.unwrap();
    assert_eq!(reminded().await, ["On"]);

    // With the notices still off, they turn the reminders on; and another
    // guardian turns off the notices alone.
    sqlx::raw_sql(
        "update guardians set class_reminders = true where name = 'Off';
         update guardians set notices_by_email = false where name = 'On';",
    )
    .execute(&pool)
    .await
    .unwrap();
    migrate(&pool).await.unwrap();
    assert_eq!(reminded().await, ["Off", "On"]);
}

/// What SeaORM's sync warns about column types as it runs on `pool`: a line
/// for each column whose type in the database is not its entity's.
async fn type_warnings(pool: &PgPool) -> Vec<String> {
    let written = Written::default();
    let writer = written.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_writer(move || writer.clone())
        .with_max_level(tracing::Level::WARN)
        .with_ansi(false)
        .finish();
    sync_entities(pool).with_subscriber(subscriber).await.expect("the entities only add to the migrations");
    let log = String::from_utf8(written.0.lock().expect("the log").clone()).expect("text");
    log.lines().filter(|line| line.contains("schema sync: column")).map(str::to_owned).collect()
}

// Regression: #490, 80 columns warned at every start.
/// SeaORM's sync warns at every start about each column whose type in the
/// database is not the one its entity declares, and changes nothing. The
/// migrations made the strings `text` (and the lists `text[]`), so the
/// entities say so: a `String` alone would be `varchar`. And SeaORM cannot
/// read a vector's dimension back, so `memories.embedding` is declared without
/// the one the database has.
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn the_entities_declare_the_column_types_the_migrations_made(pool: PgPool) {
    let differing = type_warnings(&pool).await;
    assert!(
        differing.is_empty(),
        "{} columns differ in type between the database and their entities:\n{}",
        differing.len(),
        differing.join("\n")
    );

    // The dimension the entity does not say is the database's, and the code's.
    let embedding: String = sqlx::query_scalar(
        "select format_type(atttypid, atttypmod) from pg_attribute
         where attrelid = 'memories'::regclass and attname = 'embedding'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(embedding.ends_with(&format!("vector({DIMENSIONS})")), "{embedding}");

    // A type that does differ is heard, so the silence above is the entities'.
    sqlx::raw_sql("alter table jobs alter column last_error type varchar").execute(&pool).await.unwrap();
    let differing = type_warnings(&pool).await;
    assert_eq!(differing.len(), 1, "{differing:?}");
    assert!(
        differing[0]
            .contains("`jobs`.`last_error` is `varchar` in the database but the entity defines `text`"),
        "{differing:?}"
    );
}

/// A unique key no entity declares would be dropped by SeaORM's sync: the start
/// stops instead, and not even the column the entity has is added.
#[sqlx::test(migrator = "aule_platform::MIGRATOR")]
async fn a_sync_that_would_take_something_away_changes_nothing(pool: PgPool) {
    sqlx::raw_sql(
        "alter table families drop column hearing;
         alter table families add constraint families_name_key unique (name);",
    )
    .execute(&pool)
    .await
    .unwrap();

    let error = migrate(&pool).await.unwrap_err();

    assert!(
        matches!(&error, MigrateError::NotAdditive(taken) if taken.iter().any(|sql| sql.contains("families_name_key"))),
        "{error}"
    );
    assert!(!has_column(&pool, "families", "hearing").await, "the sync is all or nothing");

    sqlx::raw_sql("alter table families drop constraint families_name_key").execute(&pool).await.unwrap();
    migrate(&pool).await.unwrap();
    assert!(has_column(&pool, "families", "hearing").await, "the entity's column is added back");
}

/// During the closed beta a table, a column or an index is added in its entity,
/// and the rest is done by hand (README, "Changing the schema"): no SQL file
/// comes after the last one.
#[test]
fn no_sql_migration_comes_after_the_last() {
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    let late: Vec<String> = std::fs::read_dir(folder)
        .expect("the migrations folder")
        .map(|entry| entry.expect("a migration").file_name().to_string_lossy().into_owned())
        .filter(|name| {
            name.split('_')
                .next()
                .and_then(|version| version.parse::<i64>().ok())
                .is_none_or(|v| v > LAST_MIGRATION)
        })
        .collect();
    assert!(
        late.is_empty(),
        "the SQL migrations are frozen at {LAST_MIGRATION}; change the entity instead: {late:?}"
    );
}
