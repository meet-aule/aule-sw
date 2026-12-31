//! What every request handler and job can reach.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use sqlx::PgPool;
use uuid::Uuid;

use crate::config::Config;
use crate::google::{Google, IdentityProvider};
use crate::livekit::{LiveKitRooms, Rooms};
use crate::llm::{Anthropic, Llm};
use crate::mail::{Mailer, SmtpMailer};
use crate::memory::{Embedder, HttpEmbedder};
use crate::oauth::{Apple, CodeProvider, Github, Meta};
use crate::push::browsers::{Browsers, WebPush};
use crate::push::{Fcm, Pusher, ServiceAccount};

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub payments: Option<Arc<dyn crate::billing::gateway::Gateway>>,
    /// The same pool, for the code that goes through SeaORM.
    pub db: sea_orm::DatabaseConnection,
    pub config: Arc<Config>,
    /// Opens sessions' rooms. Without LiveKit settings no session can start.
    pub rooms: Option<Arc<dyn Rooms>>,
    /// The supervisor's model. Without one, plans come from the learner model
    /// alone and there is no guidance or review.
    pub llm: Option<Arc<dyn Llm>>,
    pub embedder: Option<Arc<dyn Embedder>>,
    /// Without one a child's name is kept as typed, unread.
    pub names: Option<Arc<dyn crate::names::NameCheck>>,
    /// Without one nobody can sign in and notices are only shown in the app.
    pub mailer: Option<Arc<dyn Mailer>>,
    /// Without one, notices reach a guardian in the app and by email only.
    pub pusher: Option<Arc<dyn Pusher>>,
    /// Without one, no browser is reminded of a class.
    pub browsers: Option<Arc<dyn Browsers>>,
    /// Without one, guardians sign in with an emailed code only.
    pub google: Option<Arc<dyn IdentityProvider>>,
    pub github: Option<Arc<dyn CodeProvider>>,
    pub meta: Option<Arc<dyn CodeProvider>>,
    pub apple: Option<Arc<dyn CodeProvider>>,
    /// Sessions the supervisor is reading right now, so a burst of turns
    /// starts one reading, not one per turn.
    pub watching: Arc<Mutex<HashSet<Uuid>>>,
    /// Wrong device codes typed by each guardian in the current hour.
    pub claim_attempts: Arc<Mutex<HashMap<Uuid, (u32, std::time::Instant)>>>,
    /// Sign-in codes asked by each client in the current hour, for the callers
    /// that say who their client is (`signin::client_of`). Lost at a restart,
    /// which gives every client its hour again.
    pub code_clients: Arc<Mutex<crate::signin::CodeClients>>,
    /// The engines of the sessions the session engine runs. Each can be
    /// rebuilt from the database, so losing this loses nothing.
    pub engines: crate::engine::Engines,
    /// What a student wants from the session engine, read by Jev where it can
    /// change what the engine does; the engine's own list reads every turn
    /// without the key or with AULE_JEV_INTENT=0.
    pub intents: crate::engine::Intents,
    /// The validated, immutable exercise bank for this deployment.
    pub bank: Option<Arc<aule_core::banco::Banco>>,
    pub first_session: Option<Arc<crate::engine::first::Program>>,
    pub practice_bank: Arc<crate::engine::lesson::Bank>,
    /// What MINEDU's teacher guides say of each skill's likely doubts, from
    /// the content package; empty without one or when it has none.
    pub explanations: Arc<crate::learning::explanations::Explanations>,
    /// How each school method teaches the package's skills, and the methods a
    /// guardian can choose from; empty without a package or when it has none.
    pub methods: Arc<crate::learning::methods::Methods>,
    /// The team console's relying party, for its passkeys. None only if the
    /// library refused the settings config.rs accepted (logged): passkeys
    /// then answer 503, and the emailed code still works.
    pub webauthn: Option<Arc<webauthn_rs::Webauthn>>,
    /// Passkey ceremonies in progress, each for a few minutes and one use.
    /// Losing them costs a press of the button again.
    pub passkey_ceremonies: Arc<Mutex<crate::passkeys::Ceremonies>>,
    /// Ephemeral voice handoffs. Restarting the platform cancels them.
    pub teachers: crate::teacher::Calls,
}

impl AppState {
    pub fn new(pool: PgPool, config: Config) -> Self {
        let payments = config.payments.clone().map(|settings| {
            Arc::new(crate::billing::gateway::MercadoPago::new(settings))
                as Arc<dyn crate::billing::gateway::Gateway>
        });
        let db = sea_orm::SqlxPostgresConnector::from_sqlx_postgres_pool(pool.clone());
        let rooms =
            config.livekit.clone().map(|livekit| Arc::new(LiveKitRooms::new(livekit)) as Arc<dyn Rooms>);
        let llm = config
            .supervisor
            .clone()
            .map(|settings| Arc::new(Anthropic::new(settings, db.clone())) as Arc<dyn Llm>);
        let embedder = config
            .embeddings
            .clone()
            .map(|settings| Arc::new(HttpEmbedder::new(settings)) as Arc<dyn Embedder>);
        let names = crate::names::readers(config.jev_key.clone(), config.supervisor.clone(), db.clone());
        let intents = crate::engine::Intents::new(config.jev_key.clone(), config.jev_intent);
        let mailer = config.mail.clone().and_then(|settings| match SmtpMailer::new(&settings) {
            Ok(mailer) => Some(Arc::new(mailer) as Arc<dyn Mailer>),
            Err(error) => {
                tracing::error!(%error, "mail is off: the SMTP settings could not be used");
                None
            }
        });
        let pusher = config.fcm_service_account.as_deref().and_then(|path| {
            let account = std::fs::read_to_string(path)
                .map_err(|error| error.to_string())
                .and_then(|text| {
                    serde_json::from_str::<ServiceAccount>(&text).map_err(|error| error.to_string())
                })
                .and_then(|account| Fcm::new(account).map_err(|error| error.to_string()));
            match account {
                Ok(fcm) => Some(Arc::new(fcm) as Arc<dyn Pusher>),
                Err(error) => {
                    tracing::error!(%error, "push is off: AULE_FCM_SERVICE_ACCOUNT could not be used");
                    None
                }
            }
        });
        // The reminders are the mail's too, whose page is also the contact the push services are given.
        let browsers = config.web_push_key.as_deref().zip(config.mail.as_ref()).and_then(|(key, mail)| {
            WebPush::new(key, &mail.public_url)
                .inspect_err(|error| {
                    tracing::error!(%error, "browsers are not reminded: AULE_WEB_PUSH_KEY could not be used")
                })
                .ok()
                .map(|push| Arc::new(push) as Arc<dyn Browsers>)
        });
        let google =
            config.google_client_id.clone().map(|id| Arc::new(Google::new(id)) as Arc<dyn IdentityProvider>);
        let github = config
            .github
            .clone()
            .map(|app| Arc::new(Github::new(app.client_id, app.client_secret)) as Arc<dyn CodeProvider>);
        let meta = config
            .meta
            .clone()
            .map(|app| Arc::new(Meta::new(app.client_id, app.client_secret)) as Arc<dyn CodeProvider>);
        // The settings already checked the key, so this only fails if that check is wrong.
        let apple = config.apple.clone().and_then(|apple| {
            Apple::new(apple.services_id, apple.team_id, apple.key_id, &apple.key_pem)
                .inspect_err(
                    |error| tracing::error!(%error, "sign-in with Apple is off: its key could not be used"),
                )
                .ok()
                .map(|apple| Arc::new(apple) as Arc<dyn CodeProvider>)
        });
        let webauthn = crate::passkeys::relying_party(&config.admin_passkeys)
            .inspect_err(
                |error| tracing::error!(%error, "passkeys are off: the relying party could not be made"),
            )
            .ok()
            .map(Arc::new);
        Self {
            db,
            pool,
            payments,
            config: Arc::new(config),
            rooms,
            llm,
            embedder,
            names,
            mailer,
            pusher,
            browsers,
            google,
            github,
            meta,
            apple,
            watching: Arc::default(),
            claim_attempts: Arc::default(),
            code_clients: Arc::default(),
            engines: Arc::default(),
            intents,
            bank: None,
            first_session: None,
            practice_bank: Arc::default(),
            explanations: Arc::default(),
            methods: Arc::default(),
            webauthn,
            passkey_ceremonies: Arc::default(),
            teachers: Default::default(),
        }
    }
}
