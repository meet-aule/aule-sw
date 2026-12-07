//! The schema is the frozen SQL migrations and what the entities add to them.

use aule_platform::{LAST_MIGRATION, MigrateError, migrate, sync_entities};
use sqlx::PgPool;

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
    sync_entities(&pool).await.expect("the entities only add to the migrations");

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
