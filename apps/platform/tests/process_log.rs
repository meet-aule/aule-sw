//! The log of a whole process, set up as `main.rs` sets it up: once, for every
//! thread, with the records of the `log` crate passed on to it. This file has
//! one test and is a binary of its own, because a process sets its log once.

use std::sync::{Arc, Mutex};

use tracing_subscriber::util::SubscriberInitExt;

/// What the log wrote, kept to read back.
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

// Regression: #863, the log dropped the first line a thread wrote after a statement.
/// As each statement ends sqlx asks the log, through the `log` crate, whether
/// it would write the statement, which it writes at debug. A line that follows
/// a statement on the same thread, as the lines of a request do, is written
/// all the same.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_line_that_follows_a_statement_is_written() {
    let written = Written::default();
    let writer = written.clone();
    aule_platform::log_subscriber(None, move || writer.clone()).init();
    let address = std::env::var("DATABASE_URL").expect("DATABASE_URL, as the other tests need it");
    let pool = sqlx::PgPool::connect(&address).await.expect("the database");
    // On a worker of the runtime, where a request is served.
    let served = tokio::spawn(async move {
        for turn in 1..=3 {
            sqlx::query("select 1").execute(&pool).await.expect("a statement");
            tracing::info!(turn, "after a statement");
        }
    });
    served.await.expect("the task");
    let log = String::from_utf8(written.0.lock().expect("the log").clone()).expect("text");
    let lines = log.lines().filter(|line| line.contains("after a statement")).count();
    assert_eq!(lines, 3, "of three lines, each after a statement, the log has:\n{log}");
}
