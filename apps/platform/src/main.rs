//! `aule-platform serve` runs the API, `worker` runs the jobs, `migrate`
//! only brings the database up to date, and `import-skills <file>` loads a
//! skill catalog. `check-content <directory>` checks an external content
//! package without a database, and `check-names <a name to keep> [<a name to
//! refuse>]` reads them as a child's name is read, without one either, for the
//! moment after a deploy. `serve` imports the installed package's skills
//! and both `serve` and `worker` migrate and load the package's exercise bank.
//! `version` (or `--version`) prints which build this is.

use aule_platform::config::{self, Config};
use aule_platform::learning::explanations::Explanations;
use aule_platform::names::{self, Verdict};
use aule_platform::state::AppState;
use aule_platform::{families, http, jobs, learning, memory};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

#[derive(serde::Deserialize)]
struct SkillFile {
    skills: Vec<learning::Skill>,
}

#[derive(serde::Deserialize)]
struct ContentManifest {
    format: u32,
    version: String,
    /// What MINEDU's teacher guides say of each primary skill (AUL-15).
    /// Optional: a package without it loads as before.
    #[serde(default)]
    minedu: Option<ContentFile>,
    /// The subject the package teaches, as its catalogs name it (`math`).
    #[serde(default)]
    subject: Option<String>,
    /// How each school method teaches the package's skills (AUL-19), for
    /// its `subject`. Optional: a package without it loads as before.
    #[serde(default)]
    metodos: Option<ContentFile>,
    sesion_cero: Option<ContentFile>,
    tasks: Option<aule_platform::engine::lesson::Manifest>,
}

#[derive(serde::Deserialize)]
struct ContentFile {
    path: String,
}

struct ContentPackage {
    manifest: ContentManifest,
    bank: aule_core::banco::Banco,
    skills: Vec<learning::Skill>,
    explanations: Explanations,
    methods: learning::methods::Methods,
    practice: aule_platform::engine::lesson::Bank,
    /// The first meeting's program, or why it does not load. A server that
    /// does not run first meetings starts without it, so that a package and
    /// a platform of different formats never stop the rest (`main`).
    first_session: Option<Result<aule_platform::engine::first::Program, String>>,
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    let bytes = std::fs::read(path).map_err(|error| format!("{}: {error}", path.display()))?;
    serde_json::from_slice(&bytes).map_err(|error| format!("{}: {error}", path.display()))
}

fn load_content(directory: &Path) -> Result<ContentPackage, String> {
    let manifest: ContentManifest = read_json(&directory.join("manifest.json"))?;
    if manifest.format != 1 || !learning::is_slug(&manifest.version) {
        return Err("expected content manifest format 1 and a version".into());
    }
    let bank =
        contenido::cargar_validado(&directory.join("fractions")).map_err(|errors| errors.join("\n"))?;
    let catalogs = directory.join("catalogs");
    let entries = std::fs::read_dir(&catalogs).map_err(|error| format!("{}: {error}", catalogs.display()))?;
    let mut skills = Vec::new();
    for entry in entries {
        let file = entry.map_err(|error| error.to_string())?.path();
        if file.extension().is_some_and(|extension| extension == "json") {
            skills.extend(read_json::<SkillFile>(&file)?.skills);
        }
    }
    learning::validate_skill_ids(&skills)?;
    let ids: HashSet<&str> = skills.iter().map(|skill| skill.id.as_str()).collect();
    if ids.is_empty() || ids.len() != skills.len() {
        return Err("expected a nonempty catalog with unique skill IDs".into());
    }
    let subjects: HashSet<&str> = families::SUBJECTS.into_iter().map(families::catalog_subject).collect();
    for skill in &skills {
        if !subjects.contains(skill.subject.as_str()) {
            return Err(format!("skill {} names an unavailable subject {}", skill.id, skill.subject));
        }
        for id in &skill.prerequisites {
            if !ids.contains(id.as_str()) {
                return Err(format!("skill {} has an unknown prerequisite {id}", skill.id));
            }
        }
    }
    let explanations =
        Explanations::from_package(directory, manifest.minedu.as_ref().map(|file| file.path.as_str()))?;
    if let Some(id) = explanations.skill_ids().find(|id| !ids.contains(id)) {
        return Err(format!("the teacher guides explain an unknown skill {id}"));
    }
    let methods = learning::methods::Methods::from_package(
        directory,
        manifest.metodos.as_ref().map(|file| file.path.as_str()),
        manifest.subject.as_deref(),
    )?;
    if !methods.is_empty() && !subjects.contains(methods.subject()) {
        return Err(format!("the methods teach an unavailable subject {}", methods.subject()));
    }
    methods.check_catalog(&ids)?;
    aule_platform::engine::check_method_hints(&bank, &methods)?;
    let first_session = manifest
        .sesion_cero
        .as_ref()
        .map(|section| aule_platform::engine::first::Program::load(directory, &section.path, &ids));
    let practice = manifest
        .tasks
        .as_ref()
        .map(|tasks| aule_platform::engine::lesson::Bank::load(directory, tasks, &skills))
        .transpose()?
        .unwrap_or_default();
    Ok(ContentPackage { manifest, bank, skills, explanations, methods, first_session, practice })
}

#[tokio::main]
async fn main() {
    // webauthn-rs says no more than warnings, whatever RUST_LOG asks (lib.rs).
    use tracing_subscriber::util::SubscriberInitExt;
    aule_platform::log_subscriber(std::env::var("RUST_LOG").ok().as_deref(), std::io::stdout).init();

    let command = std::env::args().nth(1).unwrap_or_else(|| "serve".to_string());
    if command == "version" || command == "--version" {
        println!("{}", aule_platform::version_line(&config::commit(&std::env::vars().collect())));
        return;
    }
    if command == "check-content" {
        let path = std::env::args().nth(2).unwrap_or_else(|| fail("check-content", "a directory is needed"));
        let content = load_content(Path::new(&path)).unwrap_or_else(|error| fail("content package", error));
        if content.manifest.tasks.is_some() {
            let (total, eligible, routes) = content.practice.counts();
            let n = content.practice.check_routes().unwrap_or_else(|e| fail("skill practice", e));
            println!(
                "Practice: {total} tasks, {eligible} checkable, {routes} routes, {n} simulations passed"
            );
        }
        if let Some(meeting) = &content.first_session {
            let meeting = meeting.as_ref().unwrap_or_else(|error| fail("first session", error));
            let n = meeting.check_routes().unwrap_or_else(|error| fail("first session", &error));
            println!("First session: {n} simulated routes passed");
            if let Some(questions) = meeting.exam_questions() {
                println!("Exam: {questions} questions on whole sheets");
            }
        }
        println!(
            "Content {} is valid ({} skills, {} with a teacher-guide explanation, {} school methods with {} guides)",
            content.manifest.version,
            content.skills.len(),
            content.explanations.len(),
            content.methods.len(),
            content.methods.guides()
        );
        return;
    }
    if !["serve", "worker", "migrate", "import-skills", "check-names"].contains(&command.as_str()) {
        eprintln!(
            "usage: aule-platform [serve|worker|migrate|import-skills <file>|check-content <directory>|\
             check-names <a name to keep> [<a name to refuse>]|version]"
        );
        std::process::exit(2);
    }
    let config = Config::from_env().unwrap_or_else(|error| {
        eprintln!("aule-platform: {error}");
        std::process::exit(1);
    });
    if command == "check-names" {
        std::process::exit(check_names(&config).await);
    }
    let mut content = if matches!(command.as_str(), "serve" | "worker") {
        config
            .content_dir
            .as_deref()
            .map(|path| load_content(path).unwrap_or_else(|error| fail("content package", error)))
    } else {
        None
    };
    let first_session = match content.as_mut().and_then(|package| package.first_session.take()) {
        Some(Ok(program)) => Some(program),
        Some(Err(error)) if config.first_session => fail("first session", error),
        Some(Err(error)) => {
            tracing::warn!(%error, "the first meeting's program does not load: first meetings stay off");
            None
        }
        None => None,
    };
    if matches!(command.as_str(), "serve" | "worker") && config.first_session && first_session.is_none() {
        fail("content package", "AULE_FIRST_SESSION needs a package with sesion_cero");
    }
    if matches!(command.as_str(), "serve" | "worker")
        && config.exam != config::ExamFor::Nobody
        && !first_session.as_ref().is_some_and(aule_platform::engine::first::Program::has_exam)
    {
        fail("content package", "AULE_DIAGNOSTIC_EXAM needs a package with an exam");
    }
    if matches!(command.as_str(), "serve" | "worker")
        && config.skill_practice
        && !content.as_ref().is_some_and(|c| c.practice.active())
    {
        fail("content package", "AULE_SKILL_PRACTICE needs a package with tasks.program");
    }
    // The platform's queries are short: compiling one with JIT costs more than
    // it saves, and a parallel plan only adds workers to wait for.
    let options = config
        .database_url
        .parse::<PgConnectOptions>()
        .unwrap_or_else(|error| fail("DATABASE_URL is not a Postgres address", error))
        .options([("jit", "off"), ("max_parallel_workers_per_gather", "0")]);
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect_with(options)
        .await
        .unwrap_or_else(|error| fail("the database could not be reached", error));
    aule_platform::migrate(&pool).await.unwrap_or_else(|error| fail("migrations failed", error));

    let mut state = AppState::new(pool, config);
    if let Some(content) = content {
        if command == "serve" {
            learning::upsert_skills(&state.db, &content.skills)
                .await
                .unwrap_or_else(|error| fail("content skills could not be stored", error));
        }
        tracing::info!(
            version = %content.manifest.version,
            skills = content.skills.len(),
            explained = content.explanations.len(),
            explanations = content.explanations.texts(),
            methods = content.methods.len(),
            method_guides = content.methods.guides(),
            "content package loaded"
        );
        state.bank = Some(Arc::new(content.bank));
        state.practice_bank = Arc::new(content.practice);
        state.first_session = first_session.map(Arc::new);
        state.explanations = Arc::new(content.explanations);
        state.methods = Arc::new(content.methods);
    }
    match command.as_str() {
        "migrate" => {}
        "import-skills" => {
            let path = std::env::args().nth(2).unwrap_or_else(|| fail("import-skills", "a file is needed"));
            let text = std::fs::read_to_string(&path)
                .unwrap_or_else(|error| fail("the file could not be read", error));
            let catalog: SkillFile = serde_json::from_str(&text)
                .unwrap_or_else(|error| fail("the file is not a skill catalog", error));
            let stored = learning::upsert_skills(&state.db, &catalog.skills)
                .await
                .unwrap_or_else(|error| fail("the skills could not be stored", error));
            println!("{stored} skills stored from {path}");
        }
        "worker" => {
            tracing::info!(version = aule_platform::VERSION, commit = %state.config.commit, "worker started");
            tokio::select! {
                () = jobs::run_worker(state) => {}
                () = shutdown() => {}
            }
        }
        _ => {
            let addr = state.config.addr;
            let listener = tokio::net::TcpListener::bind(addr)
                .await
                .unwrap_or_else(|error| fail("the address could not be bound", error));
            tracing::info!(%addr, version = aule_platform::VERSION, commit = %state.config.commit, "platform listening");
            if let Some(embedder) = state.embedder.clone() {
                tokio::spawn(
                    async move { memory::warm_up(embedder.as_ref(), Duration::from_secs(15)).await },
                );
            }
            axum::serve(listener, http::router(state))
                .with_graceful_shutdown(shutdown())
                .await
                .unwrap_or_else(|error| fail("the server stopped", error));
        }
    }
}

/// Reads a name that must be kept and, when one is given, a name that must be
/// refused, with the readers the server builds from the same settings and
/// nothing else of it: no database and no profile. For the moment after a
/// deploy (`infra/server/aule-smoke.sh`). It says what was read, never the names,
/// and returns 0 only when both readers are set and each name was read as it must be.
async fn check_names(config: &Config) -> i32 {
    let mut given = std::env::args().skip(2);
    let kept = given.next().unwrap_or_else(|| fail("check-names", "a name to keep is needed"));
    let readers = names::readers(config.jev_key.clone(), config.supervisor.clone(), Default::default())
        .unwrap_or_else(|| fail("check-names", "no reader of names is set (TYPESAFE_API_KEY)"));
    let mut wrong = config.supervisor.is_none();
    println!("readers: {}", if wrong { "Jev alone" } else { "Jev and the platform's model" });
    for (what, name, wanted) in [
        ("the name to keep", Some(kept), Verdict::Fine),
        ("the name to refuse", given.next(), Verdict::Unsafe),
    ] {
        let Some(name) = name else { continue };
        let read = readers.read(&name).await;
        println!(
            "{what}: {}",
            match read {
                Ok(Verdict::Fine) => "kept",
                Ok(Verdict::Unsafe) => "refused",
                Err(_) => "not read",
            }
        );
        wrong |= read.ok() != Some(wanted);
    }
    i32::from(wrong)
}

fn fail(what: &str, error: impl std::fmt::Display) -> ! {
    eprintln!("aule-platform: {what}: {error}");
    std::process::exit(1);
}

async fn shutdown() {
    let mut terminate = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        .expect("a SIGTERM handler can be installed");
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = terminate.recv() => {}
    }
}
