//! Settings, read from the environment once at start. Every problem is
//! reported together and the process does not start with one.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;

use webauthn_rs::prelude::Url;

#[derive(Clone, Debug)]
pub struct Config {
    pub database_url: String,
    pub addr: SocketAddr,
    /// Bearer token of the operator API. Stands in for family sign-in, which
    /// is not built yet.
    pub admin_token: String,
    pub livekit: Option<LiveKit>,
    pub agent_name: String,
    /// The speech recognition provider the agent hears through unless the
    /// team chose another for a family (`hearing`): the agent's own `AULE_STT`,
    /// which it reads and checks itself. Kept here only so the team's console
    /// can name it; none when this process is not told it, or does not know
    /// the name.
    pub agent_hearing: Option<String>,
    pub session_minutes: u32,
    pub agent_max_minutes: Option<u32>,
    /// How long a campaign family's first session lasts, its first hour
    /// (`sessions::SessionPace`); none when it lasts as any other. Never past
    /// `agent_max_minutes`, the ceiling at which the agent ends every session.
    pub first_hour_minutes: Option<u32>,
    /// Run the package's first meeting and follow-up measurement.
    pub first_session: bool,
    /// Offer authored skill practice after onboarding.
    pub skill_practice: bool,
    /// Minutes of work after which a break is offered.
    pub break_every_minutes: u32,
    /// Hours a transcript is kept when the guardian agreed to keep it.
    pub transcript_hours: u32,
    /// What a session the engine runs may do with a photo of the homework, at
    /// most: 0 nothing, 1 the photo sets the homework's level. The agent says
    /// what it can do when it starts the session, and gets the lesser.
    pub engine_homework: u8,
    /// The installed, read-only curriculum and exercise package.
    pub content_dir: Option<PathBuf>,
    pub supervisor: Option<Supervisor>,
    pub embeddings: Option<Embeddings>,
    /// The physical-safety gate's key (`TYPESAFE_API_KEY`): with it, a
    /// child's name is read before it is kept, by Jev and, when the
    /// supervisor's key is set too, by the platform's model (`names`); and Jev
    /// reads what a student wants from the session engine (`jev_intent`).
    pub jev_key: Option<String>,
    /// Whether Jev reads what a student wants from the session engine, where
    /// the engine's list of words read it before (`engine::intent`,
    /// `AULE_JEV_INTENT`): on unless it is 0, and only with `jev_key`.
    pub jev_intent: bool,
    pub mail: Option<Mail>,
    pub events_webhook: Option<EventsWebhook>,
    /// How push notifications are sent. Without it there are none.
    pub fcm: Option<FcmAccess>,
    /// The Google client that guardians' sign-ins must have been issued for.
    /// Without one, the emailed code is the only way in.
    pub google_client_id: Option<String>,
    /// The addresses of Aule's team: a session of theirs also reaches the
    /// team's routes, which the team's console calls, and only they get the
    /// console's codes (`signin::team_start`).
    pub admin_emails: Vec<String>,
    /// The subset of console sign-ins allowed to request voice handoff.
    pub teacher_emails: Vec<String>,
    /// Guardian addresses approved for unlimited internal testing.
    pub developer_emails: Vec<String>,
    /// The team's console as a WebAuthn relying party: its passkeys are made
    /// for this RP id and accepted only from this origin (`passkeys`).
    pub admin_passkeys: AdminPasskeys,
    /// Temporarily allow free sessions without plan quotas or trial expiry.
    pub free_access: bool,
    /// The beta is closed: a family the team has not accepted waits, with no
    /// session, payment or trial (`plans::waiting`). It comes before free access.
    pub closed_beta: bool,
    /// How many sessions may be open at once across the service; none is no
    /// ceiling. The operator's own sessions are never refused (`plans::hold`).
    pub max_open_sessions: Option<u32>,
    /// How many sessions a family may open in a day while access is free;
    /// none is no ceiling.
    pub free_sessions_per_day: Option<u32>,
    /// How many minutes the sessions of every family without a plan, paid or
    /// granted, may take in a day, all together: the trial's and free
    /// access's. None is no ceiling (`plans::hold`).
    pub unpaid_minutes_per_day: Option<u32>,
    /// Payments are unavailable until the complete server-side configuration exists.
    pub payments: Option<Payments>,
    /// GitHub's OAuth app, Meta's app and Apple's Services ID for sign-in.
    /// Each provider is offered only when all its settings are there.
    pub github: Option<OAuthApp>,
    pub meta: Option<OAuthApp>,
    pub apple: Option<AppleSignIn>,
    /// Minutes east of UTC of the deployment's local time: day boundaries,
    /// reports and alerts. Devices are always told UTC (`devices::check_in`).
    pub timezone_offset_minutes: i32,
    /// Where a linked device opens its voice WebSocket (the device bridge, as
    /// devices reach it), sent at check-in. None sends no address, and a device
    /// keeps the one it saved.
    pub device_websocket_url: Option<String>,
    /// The secret the devices' Worker adds to every request it forwards
    /// (`X-Edge-Secret`). Set, the device routes answer nothing without it
    /// (`devices::ThroughEdge`); None keeps them open to whoever reaches the
    /// platform's port.
    pub device_edge_secret: Option<String>,
    /// The commit the image was built from (see [`commit`]).
    pub commit: String,
}

#[derive(Clone)]
pub struct Payments {
    pub access_token: String,
    pub webhook_secret: String,
    pub collector_id: u64,
    pub live_mode: bool,
    pub public_url: String,
    pub store_url: String,
    pub store_token: String,
    /// Device sales stay closed until fulfilment terms have been configured.
    pub device_price_cents: Option<i64>,
    pub shipping_cents: i64,
    pub delivery: String,
    pub orders_email: String,
}

impl std::fmt::Debug for Payments {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Payments").field("live_mode", &self.live_mode).finish_non_exhaustive()
    }
}

#[derive(Clone, Debug)]
pub struct AdminPasskeys {
    /// What the passkeys are made for: the console's host, or a domain it is
    /// under. Changing it strands every passkey made before.
    pub rp_id: String,
    /// The one origin a ceremony is accepted from, like
    /// `https://admin.meetaule.com`: the console's own ADMIN_PUBLIC_URL, with
    /// no other subdomain or port.
    pub origin: String,
}

#[derive(Clone, Debug)]
pub struct OAuthApp {
    pub client_id: String,
    pub client_secret: String,
}

#[derive(Clone, Debug)]
pub struct AppleSignIn {
    pub services_id: String,
    pub team_id: String,
    pub key_id: String,
    /// The `.p8` file Apple gave for Sign in with Apple.
    pub key_pem: Vec<u8>,
}

#[derive(Clone, Debug)]
pub struct Mail {
    /// For example `smtps://user:password@smtp.example.org:465`.
    pub smtp_url: String,
    pub from: String,
    /// Public family page, including its base path, for email actions.
    pub public_url: String,
}

/// How pushes reach Firebase Cloud Messaging.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FcmAccess {
    /// As the Google Cloud machine this runs on, to this project: no key is kept.
    ThisMachine { project_id: String },
    /// With a service account's key, in the file at this path.
    KeyFile(String),
}

/// Where events are delivered outside the platform, signed with the secret.
#[derive(Clone, Debug)]
pub struct EventsWebhook {
    pub url: String,
    pub secret: String,
}

#[derive(Clone, Debug)]
pub struct LiveKit {
    /// URL the person's browser or device connects to.
    pub public_url: String,
    /// Where the platform calls LiveKit's server API to open a session's
    /// room: the agent's `LIVEKIT_URL`, as http:// or https://.
    pub service_url: String,
    pub dispatch_key: Option<crate::livekit::DispatchKey>,
    pub trial_agent: Option<TrialAgent>,
    pub api_key: String,
    pub api_secret: String,
}

impl LiveKit {
    /// What seals a dispatch for this agent.
    pub fn dispatch_key_for(&self, agent_name: &str) -> Option<&crate::livekit::DispatchKey> {
        match &self.trial_agent {
            Some(trial) if trial.name == agent_name => Some(&trial.dispatch_key),
            _ => self.dispatch_key.as_ref(),
        }
    }
}

/// A tutor on trial, such as one hosted elsewhere: it takes the sessions of a
/// few internal testers in place of `Config::agent_name`.
#[derive(Clone, Debug)]
pub struct TrialAgent {
    pub name: String,
    /// Guardian addresses, all of them among `Config::developer_emails`: a
    /// family's session never goes to a tutor on trial.
    pub emails: Vec<String>,
    /// Its own, so that it cannot open the dispatch of a family's session.
    pub dispatch_key: crate::livekit::DispatchKey,
}

#[derive(Clone, Debug)]
pub struct Supervisor {
    pub api_key: String,
    /// Plans and reviews: runs outside the conversation, so it can think.
    pub model: String,
    /// Guidance during a session: has to keep up with the conversation.
    pub live_model: String,
}

#[derive(Clone, Debug)]
pub struct Embeddings {
    /// Base URL of an OpenAI-compatible embeddings API, e.g. a local Ollama.
    pub url: String,
    pub model: String,
    pub api_key: Option<String>,
}

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct ConfigError(pub String);

pub const MIN_ADMIN_TOKEN_LENGTH: usize = 32;

/// The commit the image was built from: `AULE_COMMIT`, a build argument, when
/// it is a commit's hex digits, and "unknown" otherwise. Read on its own, so
/// that `aule-platform version` needs no other setting.
pub fn commit(env: &HashMap<String, String>) -> String {
    env.get("AULE_COMMIT")
        .map(|value| value.trim())
        .filter(|value| (7..=40).contains(&value.len()))
        .filter(|value| value.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')))
        .unwrap_or("unknown")
        .to_string()
}

/// An HTTPS address with a host and no credentials, query or fragment.
fn plain_https(text: &str) -> bool {
    Url::parse(text).ok().is_some_and(|url| {
        url.scheme() == "https"
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
    })
}

/// The console's origin as a passkey's is checked: `https://<host>[:<port>]`,
/// or `http://localhost:<port>` to work locally, with no path. The console's
/// own ADMIN_PUBLIC_URL takes the same, and 127.0.0.1 besides, which is no
/// relying party: WebAuthn takes no IP address as an RP id.
fn passkey_origin(text: &str) -> Option<Url> {
    let port = |port: &str| (1..=5).contains(&port.len()) && port.bytes().all(|byte| byte.is_ascii_digit());
    let valid = if let Some(rest) = text.strip_prefix("https://") {
        let (host, at) = rest.split_once(':').map_or((rest, None), |(host, at)| (host, Some(at)));
        !host.is_empty()
            && host
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || b".-".contains(&byte))
            && at.is_none_or(port)
    } else {
        text.strip_prefix("http://localhost:").is_some_and(port)
    };
    // A port past 65535 is still refused here.
    valid.then(|| Url::parse(text).ok()).flatten()
}

impl Config {
    /// A duration edited in the team console must work with both tutoring modes.
    pub fn primary_ceiling_minutes(&self) -> u32 {
        self.session_minutes
            .min(self.agent_max_minutes.unwrap_or(self.session_minutes))
            .min(crate::engine::MAX_SESSION_MINUTES)
    }

    pub(crate) fn quota_exempt_emails(&self) -> String {
        self.admin_emails
            .iter()
            .chain(&self.developer_emails)
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join(",")
    }

    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_map(&std::env::vars().collect())
    }

    pub fn from_map(env: &HashMap<String, String>) -> Result<Self, ConfigError> {
        let get = |name: &str| env.get(name).map(|value| value.trim()).filter(|value| !value.is_empty());
        let mut problems: Vec<String> = Vec::new();

        let database_url = get("DATABASE_URL").unwrap_or_default().to_string();
        if !database_url.starts_with("postgres://") && !database_url.starts_with("postgresql://") {
            problems.push("DATABASE_URL must be a postgres:// URL".into());
        }

        let addr = get("AULE_PLATFORM_ADDR").unwrap_or("127.0.0.1:8091");
        let addr = addr.parse::<SocketAddr>().unwrap_or_else(|_| {
            problems.push("AULE_PLATFORM_ADDR must look like 127.0.0.1:8091".into());
            SocketAddr::from(([127, 0, 0, 1], 8091))
        });

        let admin_token = get("AULE_ADMIN_TOKEN").unwrap_or_default().to_string();
        if admin_token.len() < MIN_ADMIN_TOKEN_LENGTH {
            problems.push(format!("AULE_ADMIN_TOKEN must have at least {MIN_ADMIN_TOKEN_LENGTH} characters"));
        }

        let mut whole = |name: &str, default: u32, min: u32, max: u32| {
            let value = get(name).map_or(Some(default), |raw| raw.parse::<u32>().ok());
            match value {
                Some(value) if (min..=max).contains(&value) => value,
                _ => {
                    problems.push(format!("{name} must be a whole number from {min} to {max}"));
                    default
                }
            }
        };
        let session_minutes = whole("AULE_SESSION_MINUTES", 20, 1, 120);
        let agent_max_minutes =
            get("AULE_SESSION_MAX_MINUTES").map(|_| whole("AULE_SESSION_MAX_MINUTES", 120, 1, 120));
        // Left out, there is no first hour; at most as long as the engine runs a session.
        let first_hour_minutes = get("AULE_FIRST_HOUR_MINUTES")
            .map(|_| whole("AULE_FIRST_HOUR_MINUTES", 60, 1, crate::engine::MAX_SESSION_MINUTES));
        let break_every_minutes = whole("AULE_BREAK_EVERY_MINUTES", 30, 5, 120);
        let transcript_hours = whole("AULE_TRANSCRIPT_HOURS", 24, 1, 24);
        let engine_homework = whole("AULE_ENGINE_HOMEWORK", 0, 0, 1) as u8;
        // Left out, no ceiling exists: a ceiling of none is not written as 0.
        let max_open_sessions =
            get("AULE_MAX_OPEN_SESSIONS").map(|_| whole("AULE_MAX_OPEN_SESSIONS", 1, 1, 10_000));
        let free_sessions_per_day =
            get("AULE_FREE_SESSIONS_PER_DAY").map(|_| whole("AULE_FREE_SESSIONS_PER_DAY", 1, 1, 1_000));
        let unpaid_minutes_per_day =
            get("AULE_UNPAID_MINUTES_PER_DAY").map(|_| whole("AULE_UNPAID_MINUTES_PER_DAY", 1, 1, 1_000_000));
        let free_access = match get("AULE_FREE_ACCESS") {
            None | Some("0") => false,
            Some("1") => true,
            _ => {
                problems.push("AULE_FREE_ACCESS must be 1, 0 or left out".into());
                false
            }
        };
        let skill_practice = match get("AULE_SKILL_PRACTICE") {
            None | Some("0") => false,
            Some("1") => true,
            _ => {
                problems.push("AULE_SKILL_PRACTICE must be 1, 0 or left out".into());
                false
            }
        };
        let first_session = match get("AULE_FIRST_SESSION") {
            None | Some("0") => false,
            Some("1") => true,
            _ => {
                problems.push("AULE_FIRST_SESSION must be 1, 0 or left out".into());
                false
            }
        };
        let jev_intent = match get("AULE_JEV_INTENT") {
            None | Some("1") => true,
            Some("0") => false,
            _ => {
                problems.push("AULE_JEV_INTENT must be 1, 0 or left out".into());
                true
            }
        };
        let closed_beta = match get("AULE_CLOSED_BETA") {
            None | Some("0") => false,
            Some("1") => true,
            _ => {
                problems.push("AULE_CLOSED_BETA must be 1, 0 or left out".into());
                false
            }
        };

        let mut livekit = match (get("LIVEKIT_API_KEY"), get("LIVEKIT_API_SECRET")) {
            (Some(api_key), Some(api_secret)) => {
                let public_url = get("AULE_LIVEKIT_PUBLIC_URL").or(get("LIVEKIT_URL")).unwrap_or_default();
                if !public_url.starts_with("ws://") && !public_url.starts_with("wss://") {
                    problems.push(
                        "AULE_LIVEKIT_PUBLIC_URL (or LIVEKIT_URL) must be a ws:// or wss:// URL".into(),
                    );
                }
                // The same server, at the address the agent uses: ws:// is http:// to its API.
                // The platform hands LiveKit the agent's token there, so there is no falling
                // back to the public address, which may go through a proxy.
                let service_url = get("LIVEKIT_URL").unwrap_or_default().trim_end_matches('/');
                let service_url = match service_url.strip_prefix("ws") {
                    Some(rest) => format!("http{rest}"),
                    None => service_url.to_string(),
                };
                if !service_url.starts_with("http://") && !service_url.starts_with("https://") {
                    problems.push(
                        "LIVEKIT_URL, the address the agent connects to, must be set with the LiveKit keys, \
                         as a ws://, wss://, http:// or https:// URL"
                            .into(),
                    );
                }
                let cloud =
                    [public_url, &service_url].iter().filter_map(|url| Url::parse(url).ok()).any(|url| {
                        url.host_str().is_some_and(|host| {
                            let host = host.trim_end_matches('.');
                            host == "livekit.cloud" || host.ends_with(".livekit.cloud")
                        })
                    });
                if cloud && (!public_url.starts_with("wss://") || !service_url.starts_with("https://")) {
                    problems.push("LiveKit Cloud requires secure LiveKit URLs".into());
                }
                let raw_key = get("AULE_DISPATCH_KEY");
                let dispatch_key = raw_key.and_then(crate::livekit::DispatchKey::from_hex);
                if raw_key.is_some_and(|key| key == api_secret) {
                    problems.push("AULE_DISPATCH_KEY must be independent of LIVEKIT_API_SECRET".into());
                }
                if (cloud || raw_key.is_some()) && dispatch_key.is_none() {
                    problems.push(
                        "AULE_DISPATCH_KEY must contain 32 bytes in hex for private agent dispatch".into(),
                    );
                }
                Some(LiveKit {
                    dispatch_key,
                    trial_agent: None,
                    public_url: public_url.to_string(),
                    service_url,
                    api_key: api_key.to_string(),
                    api_secret: api_secret.to_string(),
                })
            }
            (None, None) => None,
            _ => {
                problems.push("LIVEKIT_API_KEY and LIVEKIT_API_SECRET must be set together".into());
                None
            }
        };

        let supervisor = get("ANTHROPIC_API_KEY").map(|api_key| Supervisor {
            api_key: api_key.to_string(),
            // Haiku 5.5 thinks on its own, at the effort each request asks for
            // (`supervisor`): measured against the earlier model on 2026-12-01.
            model: get("AULE_SUPERVISOR_MODEL").unwrap_or("claude-haiku-5-5").to_string(),
            live_model: get("AULE_SUPERVISOR_LIVE_MODEL").unwrap_or("claude-haiku-5-5").to_string(),
        });

        let embeddings = get("AULE_EMBEDDINGS_URL").map(|url| Embeddings {
            url: url.trim_end_matches('/').to_string(),
            model: get("AULE_EMBEDDINGS_MODEL").unwrap_or("bge-m3").to_string(),
            api_key: get("AULE_EMBEDDINGS_API_KEY").map(str::to_string),
        });
        if let Some(embeddings) = &embeddings
            && !embeddings.url.starts_with("http://")
            && !embeddings.url.starts_with("https://")
        {
            problems.push("AULE_EMBEDDINGS_URL must be an http:// or https:// URL".into());
        }

        let mail = match (get("AULE_SMTP_URL"), get("AULE_MAIL_FROM")) {
            (Some(smtp_url), Some(from)) => {
                if !smtp_url.starts_with("smtp://") && !smtp_url.starts_with("smtps://") {
                    problems.push("AULE_SMTP_URL must be an smtp:// or smtps:// URL".into());
                }
                if !from.contains('@') {
                    problems.push("AULE_MAIL_FROM must be an email address".into());
                }
                let public_url = get("AULE_MAIL_PUBLIC_URL")
                    .unwrap_or("https://playground.meetaule.com/session")
                    .trim_end_matches('/');
                if !plain_https(public_url) {
                    problems.push(
                        "AULE_MAIL_PUBLIC_URL must be an HTTPS URL without credentials, query or fragment"
                            .into(),
                    );
                }
                Some(Mail {
                    smtp_url: smtp_url.to_string(),
                    from: from.to_string(),
                    public_url: public_url.to_string(),
                })
            }
            (None, None) => None,
            _ => {
                problems.push("AULE_SMTP_URL and AULE_MAIL_FROM must be set together".into());
                None
            }
        };

        let events_webhook = match (get("AULE_EVENTS_WEBHOOK_URL"), get("AULE_EVENTS_WEBHOOK_SECRET")) {
            (Some(url), Some(secret)) => {
                if !url.starts_with("https://") && !url.starts_with("http://127.0.0.1") {
                    problems.push("AULE_EVENTS_WEBHOOK_URL must be https:// (or http://127.0.0.1)".into());
                }
                if secret.len() < 32 {
                    problems.push("AULE_EVENTS_WEBHOOK_SECRET must have at least 32 characters".into());
                }
                Some(EventsWebhook { url: url.to_string(), secret: secret.to_string() })
            }
            (None, None) => None,
            _ => {
                problems.push(
                    "AULE_EVENTS_WEBHOOK_URL and AULE_EVENTS_WEBHOOK_SECRET must be set together".into(),
                );
                None
            }
        };

        // Lima, where Aule is made, unless told otherwise.
        let timezone_offset_minutes = match get("AULE_TIMEZONE_OFFSET_MINUTES").map(str::parse::<i32>) {
            None => -300,
            Some(Ok(minutes)) if (-720..=840).contains(&minutes) => minutes,
            Some(_) => {
                problems.push("AULE_TIMEZONE_OFFSET_MINUTES must be a whole number from -720 to 840".into());
                -300
            }
        };

        let fcm = match (get("AULE_FCM_PROJECT"), get("AULE_FCM_SERVICE_ACCOUNT")) {
            (Some(_), Some(_)) => {
                problems.push(
                    "AULE_FCM_PROJECT sends pushes with no key and AULE_FCM_SERVICE_ACCOUNT with one: set only one"
                        .into(),
                );
                None
            }
            (Some(project), None) => {
                if !crate::push::is_project_id(project) {
                    problems.push("AULE_FCM_PROJECT must be a Google Cloud project's id".into());
                }
                Some(FcmAccess::ThisMachine { project_id: project.to_string() })
            }
            (None, Some(path)) => Some(FcmAccess::KeyFile(path.to_string())),
            (None, None) => None,
        };

        let google_client_id = get("AULE_GOOGLE_CLIENT_ID").map(str::to_string);
        if google_client_id.as_deref().is_some_and(|id| !crate::google::is_client_id(id)) {
            problems.push("AULE_GOOGLE_CLIENT_ID must end in .apps.googleusercontent.com".into());
        }

        let mut email_list = |name| {
            let emails: Vec<String> = get(name)
                .unwrap_or_default()
                .split(',')
                .map(|email| email.trim().to_lowercase())
                .filter(|email| !email.is_empty())
                .collect();
            if emails.iter().any(|email| crate::signin::normalized_email(email).is_err()) {
                problems.push(format!("{name} must be email addresses separated by commas"));
            }
            emails
        };
        let admin_emails = email_list("AULE_ADMIN_EMAILS");
        let teacher_emails = email_list("AULE_TEACHER_EMAILS");
        let developer_emails = email_list("AULE_DEVELOPER_EMAILS");
        let trial_emails = email_list("AULE_TRIAL_AGENT_EMAILS");
        if !teacher_emails.iter().all(|teacher| admin_emails.contains(teacher)) {
            problems.push("AULE_TEACHER_EMAILS must be a subset of AULE_ADMIN_EMAILS".into());
        }

        let agent_name = get("AULE_AGENT_NAME").unwrap_or("aule-tutor").to_string();
        let trial_name = get("AULE_TRIAL_AGENT_NAME");
        let trial_key = get("AULE_TRIAL_AGENT_DISPATCH_KEY");
        if trial_name.is_some() || trial_key.is_some() || !trial_emails.is_empty() {
            let shared = [get("AULE_DISPATCH_KEY"), get("LIVEKIT_API_SECRET")];
            let own_key = trial_key
                .filter(|key| !shared.iter().flatten().any(|other| other.eq_ignore_ascii_case(key)))
                .and_then(crate::livekit::DispatchKey::from_hex);
            let testers = !trial_emails.is_empty()
                && trial_emails.iter().all(|tester| developer_emails.contains(tester));
            match (trial_name.filter(|name| *name != agent_name), own_key, livekit.as_mut()) {
                (Some(name), Some(dispatch_key), Some(livekit)) if testers => {
                    livekit.trial_agent =
                        Some(TrialAgent { name: name.to_string(), emails: trial_emails, dispatch_key });
                }
                _ => problems.push(
                    "AULE_TRIAL_AGENT_NAME, AULE_TRIAL_AGENT_EMAILS and AULE_TRIAL_AGENT_DISPATCH_KEY go \
                     together and need LiveKit: a name other than AULE_AGENT_NAME, addresses that are in \
                     AULE_DEVELOPER_EMAILS, and a key of its own, 32 bytes in hex"
                        .into(),
                ),
            }
        }

        // The production console's, unless told otherwise, so the server's
        // settings need nothing new.
        let rp_id = get("AULE_ADMIN_PASSKEY_RP_ID").unwrap_or("admin.meetaule.com").to_string();
        let origin = get("AULE_ADMIN_PASSKEY_ORIGIN").unwrap_or("https://admin.meetaule.com");
        let origin = origin.trim_end_matches('/').to_string();
        match passkey_origin(&origin) {
            // The library's own rule: the origin's host, or a domain it is
            // under. An IP address has no domain, so it is never one.
            Some(url) if webauthn_rs::WebauthnBuilder::new(&rp_id, &url).is_err() => problems.push(
                "AULE_ADMIN_PASSKEY_RP_ID must be the host of AULE_ADMIN_PASSKEY_ORIGIN, or a domain it is under"
                    .into(),
            ),
            Some(_) => {}
            None => problems.push(
                "AULE_ADMIN_PASSKEY_ORIGIN must be the console's https:// origin, like \
                 https://admin.meetaule.com, or http://localhost:<port> to work locally"
                    .into(),
            ),
        }
        let admin_passkeys = AdminPasskeys { rp_id, origin };

        let mut app = |id: &str, secret: &str| match (get(id), get(secret)) {
            (Some(client_id), Some(client_secret)) => {
                Some(OAuthApp { client_id: client_id.to_string(), client_secret: client_secret.to_string() })
            }
            (None, None) => None,
            _ => {
                problems.push(format!("{id} and {secret} must be set together"));
                None
            }
        };
        let github = app("AULE_GITHUB_CLIENT_ID", "AULE_GITHUB_CLIENT_SECRET");
        let meta = app("AULE_META_APP_ID", "AULE_META_APP_SECRET");

        const APPLE: [&str; 4] =
            ["AULE_APPLE_SERVICES_ID", "AULE_APPLE_TEAM_ID", "AULE_APPLE_KEY_ID", "AULE_APPLE_PRIVATE_KEY"];
        let apple = match APPLE.map(get) {
            [Some(services_id), Some(team_id), Some(key_id), Some(key)] => {
                if !crate::oauth::is_services_id(services_id) {
                    problems.push("AULE_APPLE_SERVICES_ID must look like com.example.signin".into());
                }
                if !crate::oauth::is_apple_id(team_id) || !crate::oauth::is_apple_id(key_id) {
                    problems.push(
                        "AULE_APPLE_TEAM_ID and AULE_APPLE_KEY_ID must be ten letters and digits".into(),
                    );
                }
                // The .p8 file in base64, so that it fits on one line.
                use base64::Engine as _;
                let key_pem = base64::engine::general_purpose::STANDARD.decode(key).unwrap_or_default();
                if jsonwebtoken::EncodingKey::from_ec_pem(&key_pem).is_err() {
                    problems.push("AULE_APPLE_PRIVATE_KEY must be the .p8 key file in base64".into());
                }
                Some(AppleSignIn {
                    services_id: services_id.to_string(),
                    team_id: team_id.to_string(),
                    key_id: key_id.to_string(),
                    key_pem,
                })
            }
            [None, None, None, None] => None,
            _ => {
                problems.push(format!("{} must be set together", APPLE.join(", ")));
                None
            }
        };

        let payment_names = [
            "AULE_MP_ACCESS_TOKEN",
            "AULE_MP_WEBHOOK_SECRET",
            "AULE_MP_COLLECTOR_ID",
            "AULE_PAYMENTS_PUBLIC_URL",
            "AULE_STORE_URL",
            "AULE_STORE_TOKEN",
        ];
        let payments = if payment_names.iter().any(|name| get(name).is_some()) {
            for name in payment_names {
                if get(name).is_none() {
                    problems.push(format!("{name} is required when payments are configured"));
                }
            }
            let collector_id = get("AULE_MP_COLLECTOR_ID")
                .and_then(|v| v.parse::<u64>().ok())
                .filter(|v| *v > 0)
                .unwrap_or_else(|| {
                    problems.push("AULE_MP_COLLECTOR_ID must be a positive integer".into());
                    0
                });
            let live_mode = match get("AULE_MP_LIVE_MODE") {
                Some("1") => true,
                None | Some("0") => false,
                _ => {
                    problems.push("AULE_MP_LIVE_MODE must be 0 or 1".into());
                    false
                }
            };
            let public_url =
                get("AULE_PAYMENTS_PUBLIC_URL").unwrap_or_default().trim_end_matches('/').to_string();
            let store_url = get("AULE_STORE_URL").unwrap_or_default().trim_end_matches('/').to_string();
            for (name, value) in [("AULE_PAYMENTS_PUBLIC_URL", &public_url), ("AULE_STORE_URL", &store_url)] {
                if !plain_https(value) {
                    problems
                        .push(format!("{name} must be an HTTPS URL without credentials, query or fragment"));
                }
            }
            let store_token = get("AULE_STORE_TOKEN").unwrap_or_default().to_string();
            if store_token.len() < 32 {
                problems.push("AULE_STORE_TOKEN must have at least 32 characters".into());
            }
            let device_price_cents = get("AULE_DEVICE_PRICE_CENTS").map(|v| {
                v.parse::<i64>().ok().filter(|n| *n > 0 && *n <= 100_000_000).unwrap_or_else(|| {
                    problems.push("AULE_DEVICE_PRICE_CENTS must be positive integer cents".into());
                    0
                })
            });
            let shipping_cents = get("AULE_DEVICE_SHIPPING_CENTS")
                .unwrap_or("0")
                .parse::<i64>()
                .ok()
                .filter(|n| *n >= 0 && *n <= 100_000_000)
                .unwrap_or_else(|| {
                    problems.push("AULE_DEVICE_SHIPPING_CENTS must be nonnegative integer cents".into());
                    0
                });
            let delivery = get("AULE_DEVICE_DELIVERY").unwrap_or_default().to_string();
            if device_price_cents.is_some() && (delivery.is_empty() || delivery.len() > 500) {
                problems.push("AULE_DEVICE_DELIVERY must describe delivery before device sales open".into());
            }
            let orders_email = get("AULE_ORDERS_EMAIL").unwrap_or_default().to_string();
            if device_price_cents.is_some() && crate::signin::normalized_email(&orders_email).is_err() {
                problems.push("AULE_ORDERS_EMAIL is required for device sales".into());
            }
            Some(Payments {
                orders_email,
                access_token: get("AULE_MP_ACCESS_TOKEN").unwrap_or_default().into(),
                webhook_secret: get("AULE_MP_WEBHOOK_SECRET").unwrap_or_default().into(),
                collector_id,
                live_mode,
                public_url,
                store_url,
                store_token,
                device_price_cents,
                shipping_cents,
                delivery,
            })
        } else {
            None
        };

        // A device sends its session's room token on this connection, so only TLS,
        // except to a bridge on this machine while testing.
        let device_websocket_url = get("AULE_DEVICE_WEBSOCKET_URL").map(str::to_string);
        if let Some(url) = &device_websocket_url {
            let local = ["ws://127.0.0.1:", "ws://localhost:"].iter().any(|prefix| url.starts_with(prefix));
            let plain = url.len() <= 200 && !url.chars().any(|c| c.is_whitespace() || c.is_control());
            if !((url.starts_with("wss://") || local) && plain) {
                problems.push("AULE_DEVICE_WEBSOCKET_URL must be a wss:// URL".into());
            }
        }

        // Compared with what the devices' Worker adds; as long as the admin token.
        let device_edge_secret = get("AULE_DEVICE_EDGE_SECRET").map(str::to_string);
        if let Some(secret) = &device_edge_secret
            && (secret.len() < MIN_ADMIN_TOKEN_LENGTH || !secret.chars().all(|c| c.is_ascii_graphic()))
        {
            problems.push(format!(
                "AULE_DEVICE_EDGE_SECRET must have at least {MIN_ADMIN_TOKEN_LENGTH} printable characters and no spaces"
            ));
        }

        // The agent ends every session at its own ceiling, which it reads from the
        // same setting (15 minutes outside primary when left out): a first hour
        // past it would be cut short.
        if first_hour_minutes.is_some_and(|minutes| agent_max_minutes.is_none_or(|max| max < minutes)) {
            problems.push("AULE_SESSION_MAX_MINUTES must be set to AULE_FIRST_HOUR_MINUTES or more".into());
        }

        if !problems.is_empty() {
            return Err(ConfigError(problems.join("; ")));
        }
        Ok(Self {
            database_url,
            addr,
            admin_token,
            livekit,
            agent_name,
            agent_hearing: get("AULE_STT")
                .and_then(|name| crate::hearing::provider(&name.to_ascii_lowercase()))
                .map(str::to_string),
            session_minutes,
            agent_max_minutes,
            first_hour_minutes,
            first_session,
            skill_practice,
            break_every_minutes,
            transcript_hours,
            engine_homework,
            content_dir: env
                .get("AULE_CONTENT_DIR")
                .filter(|path| !path.trim().is_empty())
                .map(PathBuf::from),
            supervisor,
            embeddings,
            jev_key: get("TYPESAFE_API_KEY").map(str::to_string),
            jev_intent,
            mail,
            events_webhook,
            fcm,
            google_client_id,
            admin_emails,
            teacher_emails,
            developer_emails,
            admin_passkeys,
            free_access,
            closed_beta,
            max_open_sessions,
            free_sessions_per_day,
            unpaid_minutes_per_day,
            payments,
            github,
            meta,
            apple,
            timezone_offset_minutes,
            device_websocket_url,
            device_edge_secret,
            commit: commit(env),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn complete() -> HashMap<String, String> {
        [
            ("DATABASE_URL", "postgres://aule@localhost/aule"),
            ("AULE_ADMIN_TOKEN", "0123456789abcdef0123456789abcdef"),
        ]
        .into_iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
    }

    #[test]
    fn primary_settings_only_offer_durations_supported_by_the_deployment() {
        let mut env = complete();
        assert_eq!(Config::from_map(&env).unwrap().primary_ceiling_minutes(), 20);
        env.insert("AULE_SESSION_MINUTES".into(), "120".into());
        assert_eq!(Config::from_map(&env).unwrap().primary_ceiling_minutes(), 90);
        env.insert("AULE_SESSION_MAX_MINUTES".into(), "45".into());
        assert_eq!(Config::from_map(&env).unwrap().primary_ceiling_minutes(), 45);
        env.insert("AULE_SESSION_MINUTES".into(), "12".into());
        assert_eq!(Config::from_map(&env).unwrap().primary_ceiling_minutes(), 12);
    }

    #[test]
    fn practice_is_an_independent_opt_in() {
        let mut env = complete();
        assert!(!Config::from_map(&env).unwrap().skill_practice);
        env.insert("AULE_SKILL_PRACTICE".into(), "1".into());
        assert!(Config::from_map(&env).unwrap().skill_practice);
        assert!(!Config::from_map(&env).unwrap().first_session);
        env.insert("AULE_SKILL_PRACTICE".into(), "on".into());
        assert!(Config::from_map(&env).is_err());
    }

    #[test]
    fn a_guided_meeting_is_explicit_and_off_by_default() {
        let mut env = complete();
        assert!(!Config::from_map(&env).unwrap().first_session);
        env.insert("AULE_FIRST_SESSION".into(), "1".into());
        assert!(Config::from_map(&env).unwrap().first_session);
        env.insert("AULE_FIRST_SESSION".into(), "enable".into());
        assert!(Config::from_map(&env).is_err());
    }

    #[test]
    fn a_first_hour_is_off_unless_set_and_never_past_the_agents_ceiling_or_the_engines() {
        let mut env = complete();
        assert_eq!(Config::from_map(&env).unwrap().first_hour_minutes, None);

        // The agent ends a session at its own ceiling: without one, or with a lower one, nothing starts.
        env.insert("AULE_FIRST_HOUR_MINUTES".into(), "60".into());
        let refused = "AULE_SESSION_MAX_MINUTES must be set to AULE_FIRST_HOUR_MINUTES or more";
        assert!(Config::from_map(&env).unwrap_err().to_string().contains(refused));
        env.insert("AULE_SESSION_MAX_MINUTES".into(), "45".into());
        assert!(Config::from_map(&env).unwrap_err().to_string().contains(refused));
        env.insert("AULE_SESSION_MAX_MINUTES".into(), "60".into());
        let config = Config::from_map(&env).unwrap();
        assert_eq!(config.first_hour_minutes, Some(60));
        // Every other session is as long as it was.
        assert_eq!((config.session_minutes, config.primary_ceiling_minutes()), (20, 20));

        // No longer than the engine runs a session, in whole minutes; empty is left out.
        env.insert("AULE_SESSION_MAX_MINUTES".into(), "120".into());
        for odd in ["91", "0", "-1", "una hora"] {
            env.insert("AULE_FIRST_HOUR_MINUTES".into(), odd.into());
            let message = Config::from_map(&env).unwrap_err().to_string();
            assert!(
                message.contains("AULE_FIRST_HOUR_MINUTES must be a whole number from 1 to 90"),
                "{odd}: {message}"
            );
        }
        env.insert("AULE_FIRST_HOUR_MINUTES".into(), "90".into());
        assert_eq!(Config::from_map(&env).unwrap().first_hour_minutes, Some(90));
        env.insert("AULE_FIRST_HOUR_MINUTES".into(), " ".into());
        assert_eq!(Config::from_map(&env).unwrap().first_hour_minutes, None);
    }

    #[test]
    fn pushes_are_sent_as_this_machine_or_with_a_key_and_never_both() {
        let mut env = complete();
        assert_eq!(Config::from_map(&env).unwrap().fcm, None);
        env.insert("AULE_FCM_SERVICE_ACCOUNT".into(), "/run/secrets/firebase.json".into());
        assert_eq!(
            Config::from_map(&env).unwrap().fcm,
            Some(FcmAccess::KeyFile("/run/secrets/firebase.json".into()))
        );
        env.insert("AULE_FCM_PROJECT".into(), "example-12345".into());
        assert!(Config::from_map(&env).unwrap_err().to_string().contains("set only one"));
        env.remove("AULE_FCM_SERVICE_ACCOUNT");
        assert_eq!(
            Config::from_map(&env).unwrap().fcm,
            Some(FcmAccess::ThisMachine { project_id: "example-12345".into() })
        );
        env.insert("AULE_FCM_PROJECT".into(), "example/../other".into());
        assert!(Config::from_map(&env).unwrap_err().to_string().contains("AULE_FCM_PROJECT"));
    }

    #[test]
    fn the_minimum_is_a_database_and_an_admin_token() {
        let config = Config::from_map(&complete()).unwrap();

        assert_eq!(config.addr.to_string(), "127.0.0.1:8091");
        assert_eq!(config.agent_name, "aule-tutor");
        assert_eq!((config.session_minutes, config.transcript_hours), (20, 24));
        assert!(config.livekit.is_none() && config.supervisor.is_none() && config.embeddings.is_none());
        assert!(config.mail.is_none() && config.events_webhook.is_none());
        assert!(config.github.is_none() && config.meta.is_none() && config.apple.is_none());
        assert!(config.admin_emails.is_empty());
        assert!(config.teacher_emails.is_empty());
        assert!(config.developer_emails.is_empty());
        assert!(!config.free_access);
        assert_eq!((config.max_open_sessions, config.free_sessions_per_day), (None, None));
        assert_eq!(config.unpaid_minutes_per_day, None);
        assert_eq!(config.engine_homework, 0);

        let mut env = complete();
        env.insert("AULE_FREE_ACCESS".into(), "1".into());
        assert!(Config::from_map(&env).unwrap().free_access);
        env.insert("AULE_FREE_ACCESS".into(), "yes".into());
        assert!(Config::from_map(&env).unwrap_err().to_string().contains("AULE_FREE_ACCESS"));
        env.insert("AULE_FREE_ACCESS".into(), "0".into());
        assert!(!Config::from_map(&env).unwrap().free_access);
        assert!(!config.closed_beta);
        // Jev reads what a student wants unless told not to; a key is still needed.
        assert!(config.jev_intent);
        env.insert("AULE_JEV_INTENT".into(), "0".into());
        assert!(!Config::from_map(&env).unwrap().jev_intent);
        env.insert("AULE_JEV_INTENT".into(), "1".into());
        assert!(Config::from_map(&env).unwrap().jev_intent);
        env.insert("AULE_JEV_INTENT".into(), "off".into());
        assert!(Config::from_map(&env).unwrap_err().to_string().contains("AULE_JEV_INTENT"));
        env.remove("AULE_JEV_INTENT");
        env.insert("AULE_CLOSED_BETA".into(), "1".into());
        assert!(Config::from_map(&env).unwrap().closed_beta);
        env.insert("AULE_CLOSED_BETA".into(), "true".into());
        assert!(Config::from_map(&env).unwrap_err().to_string().contains("AULE_CLOSED_BETA"));
        env.insert("AULE_CLOSED_BETA".into(), "0".into());
        assert!(!Config::from_map(&env).unwrap().closed_beta);
        env.insert("AULE_ADMIN_EMAILS".into(), " Admin@Example.org, gonzalo@example.org ,".into());
        assert_eq!(
            Config::from_map(&env).unwrap().admin_emails,
            ["admin@example.org", "gonzalo@example.org"]
        );
        env.insert("AULE_TEACHER_EMAILS".into(), " Admin@Example.org ".into());
        assert_eq!(Config::from_map(&env).unwrap().teacher_emails, ["admin@example.org"]);
        env.insert("AULE_TEACHER_EMAILS".into(), "other@example.org".into());
        assert!(Config::from_map(&env).unwrap_err().to_string().contains("AULE_TEACHER_EMAILS"));
        env.remove("AULE_TEACHER_EMAILS");
        env.insert("AULE_DEVELOPER_EMAILS".into(), " Tester@Example.org, ".into());
        let config = Config::from_map(&env).unwrap();
        assert_eq!(config.developer_emails, ["tester@example.org"]);
        assert_eq!(config.quota_exempt_emails(), "admin@example.org,gonzalo@example.org,tester@example.org");
        env.insert("AULE_DEVELOPER_EMAILS".into(), "example.org".into());
        assert!(Config::from_map(&env).unwrap_err().to_string().contains("AULE_DEVELOPER_EMAILS"));
        env.remove("AULE_DEVELOPER_EMAILS");
        env.insert("AULE_ADMIN_EMAILS".into(), "admin@example.org; nobody".into());
        assert!(Config::from_map(&env).unwrap_err().to_string().contains("AULE_ADMIN_EMAILS"));
        assert_eq!(config.timezone_offset_minutes, -300);
        assert_eq!(config.device_websocket_url, None);
        assert_eq!(config.device_edge_secret, None);
    }

    #[test]
    fn the_device_routes_secret_is_long_and_plain() {
        for (secret, ok) in [
            ("ed".repeat(32), true),
            ("x".repeat(32), true),
            ("x".repeat(31), false),
            (format!("{} {}", "x".repeat(16), "x".repeat(16)), false),
            (format!("{}\u{e9}", "x".repeat(32)), false),
        ] {
            let mut env = complete();
            env.insert("AULE_DEVICE_EDGE_SECRET".into(), secret.clone());
            match Config::from_map(&env) {
                Ok(config) => {
                    assert!(ok, "{secret}");
                    assert_eq!(config.device_edge_secret.as_deref(), Some(secret.as_str()));
                }
                Err(problem) => {
                    assert!(!ok, "{secret}");
                    assert!(problem.to_string().contains("AULE_DEVICE_EDGE_SECRET"));
                }
            }
        }
    }

    #[test]
    fn devices_are_sent_to_a_bridge_over_tls_or_on_this_machine() {
        for (url, ok) in [
            ("wss://bridge.example.org/v1/", true),
            ("ws://127.0.0.1:8095/v1/", true),
            ("ws://bridge.example.org/v1/", false),
            ("https://bridge.example.org/v1/", false),
            ("wss://bridge.example.org/v1/ x", false),
        ] {
            let mut env = complete();
            env.insert("AULE_DEVICE_WEBSOCKET_URL".into(), url.into());
            match Config::from_map(&env) {
                Ok(config) => {
                    assert!(ok, "{url}");
                    assert_eq!(config.device_websocket_url.as_deref(), Some(url));
                }
                Err(problem) => {
                    assert!(!ok, "{url}");
                    assert!(problem.to_string().contains("AULE_DEVICE_WEBSOCKET_URL"));
                }
            }
        }
    }

    #[test]
    fn the_agents_hearing_is_named_only_when_it_is_told_and_known() {
        assert_eq!(Config::from_map(&complete()).unwrap().agent_hearing, None);
        for (told, named) in [
            ("deepgram", Some("deepgram")),
            (" AssemblyAI ", Some("assemblyai")),
            ("openai", Some("openai")),
            // The agent refuses to start with a name it does not know; here it is only not named.
            ("whisper", None),
        ] {
            let mut env = complete();
            env.insert("AULE_STT".into(), told.into());
            assert_eq!(Config::from_map(&env).unwrap().agent_hearing.as_deref(), named, "{told}");
        }
    }

    #[test]
    fn a_ceiling_on_sessions_exists_only_when_it_is_set() {
        let mut env = complete();
        env.insert("AULE_MAX_OPEN_SESSIONS".into(), "9".into());
        env.insert("AULE_FREE_SESSIONS_PER_DAY".into(), "6".into());
        env.insert("AULE_UNPAID_MINUTES_PER_DAY".into(), "2400".into());
        let config = Config::from_map(&env).unwrap();
        assert_eq!((config.max_open_sessions, config.free_sessions_per_day), (Some(9), Some(6)));
        assert_eq!(config.unpaid_minutes_per_day, Some(2400));
        // No ceiling is the setting left out, never a 0 that refuses everyone.
        for (name, odd) in [
            ("AULE_MAX_OPEN_SESSIONS", "0"),
            ("AULE_MAX_OPEN_SESSIONS", "-1"),
            ("AULE_MAX_OPEN_SESSIONS", "many"),
            ("AULE_FREE_SESSIONS_PER_DAY", "0"),
            ("AULE_FREE_SESSIONS_PER_DAY", "1001"),
            ("AULE_UNPAID_MINUTES_PER_DAY", "0"),
            ("AULE_UNPAID_MINUTES_PER_DAY", "1000001"),
            ("AULE_UNPAID_MINUTES_PER_DAY", "40h"),
        ] {
            let mut env = complete();
            env.insert(name.into(), odd.into());
            let message = Config::from_map(&env).unwrap_err().to_string();
            assert!(
                message.contains(&format!("{name} must be a whole number from 1 to")),
                "{odd}: {message}"
            );
        }
    }

    #[test]
    fn the_engine_reads_a_photo_of_the_homework_only_when_told_to() {
        let mut env = complete();
        env.insert("AULE_ENGINE_HOMEWORK".into(), "1".into());
        assert_eq!(Config::from_map(&env).unwrap().engine_homework, 1);
        env.insert("AULE_ENGINE_HOMEWORK".into(), "0".into());
        assert_eq!(Config::from_map(&env).unwrap().engine_homework, 0);
        // Working through the homework itself is not there yet.
        for odd in ["2", "-1", "yes"] {
            env.insert("AULE_ENGINE_HOMEWORK".into(), odd.into());
            let message = Config::from_map(&env).unwrap_err().to_string();
            assert!(
                message.contains("AULE_ENGINE_HOMEWORK must be a whole number from 0 to 1"),
                "{odd}: {message}"
            );
        }
    }

    #[test]
    fn the_commit_is_the_one_the_image_was_given_or_unknown() {
        let mut env = complete();
        assert_eq!(Config::from_map(&env).unwrap().commit, "unknown");
        env.insert("AULE_COMMIT".into(), " 0123456789ab ".into());
        assert_eq!(Config::from_map(&env).unwrap().commit, "0123456789ab");
        env.insert("AULE_COMMIT".into(), "a".repeat(40));
        assert_eq!(commit(&env), "a".repeat(40));
        // It is shown as it is, so anything that is not a commit is not taken.
        for odd in ["", "abc12", "0123456789AB", "\"><script>", "0123456789ab-dirty", &"a".repeat(41)] {
            env.insert("AULE_COMMIT".into(), odd.into());
            assert_eq!(Config::from_map(&env).unwrap().commit, "unknown", "{odd}");
        }
        assert_eq!(
            crate::version_line("0123456789ab"),
            format!("aule-platform {} (0123456789ab)", crate::VERSION)
        );
    }

    #[test]
    fn the_consoles_passkeys_are_for_its_own_origin() {
        let passkeys =
            |env: &HashMap<String, String>| Config::from_map(env).map(|config| config.admin_passkeys);
        // Production's, unless told otherwise.
        let default = passkeys(&complete()).unwrap();
        assert_eq!(
            (default.rp_id.as_str(), default.origin.as_str()),
            ("admin.meetaule.com", "https://admin.meetaule.com")
        );

        let mut env = complete();
        let mut set = |rp_id: &str, origin: &str| {
            env.insert("AULE_ADMIN_PASSKEY_RP_ID".into(), rp_id.into());
            env.insert("AULE_ADMIN_PASSKEY_ORIGIN".into(), origin.into());
            passkeys(&env)
        };
        // To work locally; and a domain the console's host is under.
        let local = set("localhost", "http://localhost:8092/").unwrap();
        assert_eq!((local.rp_id.as_str(), local.origin.as_str()), ("localhost", "http://localhost:8092"));
        assert!(set("meetaule.com", "https://admin.meetaule.com").is_ok());
        assert!(set("admin.example.org", "https://admin.example.org:8443").is_ok());

        for (rp_id, origin, setting) in [
            // An RP id that is not the origin's host, nor a domain it is under.
            ("admin.meetaule.com", "https://playground.meetaule.com", "AULE_ADMIN_PASSKEY_RP_ID must be"),
            ("eetaule.com", "https://admin.meetaule.com", "AULE_ADMIN_PASSKEY_RP_ID must be"),
            ("evil.example", "https://admin.meetaule.com", "AULE_ADMIN_PASSKEY_RP_ID must be"),
            ("Admin.MeetAule.com", "https://admin.meetaule.com", "AULE_ADMIN_PASSKEY_RP_ID must be"),
            // No IP address is an RP id.
            ("127.0.0.1", "https://127.0.0.1", "AULE_ADMIN_PASSKEY_RP_ID must be"),
            ("127.0.0.1", "http://127.0.0.1:8092", "AULE_ADMIN_PASSKEY_ORIGIN must be"),
            // http:// only to this machine, and only with its port.
            ("admin.meetaule.com", "http://admin.meetaule.com", "AULE_ADMIN_PASSKEY_ORIGIN must be"),
            ("localhost", "http://localhost", "AULE_ADMIN_PASSKEY_ORIGIN must be"),
            // An origin, not a page: no path, query or user.
            ("admin.meetaule.com", "https://admin.meetaule.com/panel", "AULE_ADMIN_PASSKEY_ORIGIN must be"),
            ("admin.meetaule.com", "https://admin.meetaule.com?x=1", "AULE_ADMIN_PASSKEY_ORIGIN must be"),
            ("admin.meetaule.com", "https://ana@admin.meetaule.com", "AULE_ADMIN_PASSKEY_ORIGIN must be"),
            ("admin.meetaule.com", "https://admin.meetaule.com:99999", "AULE_ADMIN_PASSKEY_ORIGIN must be"),
            ("admin.meetaule.com", "https://admin.meetaule.com:", "AULE_ADMIN_PASSKEY_ORIGIN must be"),
            ("admin.meetaule.com", "admin.meetaule.com", "AULE_ADMIN_PASSKEY_ORIGIN must be"),
        ] {
            let message = set(rp_id, origin).unwrap_err().to_string();
            assert!(message.contains(setting), "{rp_id} {origin}: {message}");
        }
    }

    #[test]
    fn a_sign_in_provider_needs_all_its_settings() {
        let mut env = complete();
        env.insert("AULE_GITHUB_CLIENT_ID".into(), "Ov23liExample".into());
        env.insert("AULE_APPLE_SERVICES_ID".into(), "com.example.signin".into());
        let message = Config::from_map(&env).unwrap_err().to_string();
        assert!(message.contains("AULE_GITHUB_CLIENT_ID and AULE_GITHUB_CLIENT_SECRET"), "{message}");
        assert!(message.contains("AULE_APPLE_PRIVATE_KEY must be set together"), "{message}");

        env.insert("AULE_GITHUB_CLIENT_SECRET".into(), "secret".into());
        env.insert("AULE_APPLE_TEAM_ID".into(), "TEAM123456".into());
        env.insert("AULE_APPLE_KEY_ID".into(), "KEY1234567".into());
        env.insert("AULE_APPLE_PRIVATE_KEY".into(), "bm90IGEga2V5".into());
        let message = Config::from_map(&env).unwrap_err().to_string();
        assert!(message.contains("AULE_APPLE_PRIVATE_KEY must be the .p8 key file"), "{message}");

        env.remove("AULE_APPLE_SERVICES_ID");
        env.remove("AULE_APPLE_TEAM_ID");
        env.remove("AULE_APPLE_KEY_ID");
        env.remove("AULE_APPLE_PRIVATE_KEY");
        let config = Config::from_map(&env).unwrap();
        assert_eq!(config.github.unwrap().client_id, "Ov23liExample");
        assert!(config.apple.is_none());
    }

    #[test]
    fn every_problem_is_reported_at_once() {
        let env = [
            ("AULE_ADMIN_TOKEN", "short"),
            ("LIVEKIT_API_KEY", "key"),
            ("AULE_TRANSCRIPT_HOURS", "72"),
            ("AULE_SMTP_URL", "smtps://mail.example.org"),
            ("AULE_EVENTS_WEBHOOK_URL", "http://example.org/hook"),
            ("AULE_EVENTS_WEBHOOK_SECRET", "short"),
        ]
        .into_iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect();

        let message = Config::from_map(&env).unwrap_err().to_string();

        for expected in [
            "DATABASE_URL",
            "AULE_ADMIN_TOKEN must have at least 32",
            "must be set together",
            "AULE_TRANSCRIPT_HOURS must be a whole number from 1 to 24",
            "AULE_SMTP_URL and AULE_MAIL_FROM must be set together",
            "AULE_EVENTS_WEBHOOK_URL must be https://",
            "AULE_EVENTS_WEBHOOK_SECRET must have at least 32",
        ] {
            assert!(message.contains(expected), "{expected} not in {message}");
        }
    }

    #[test]
    fn mail_links_need_a_safe_public_url() {
        let mut env = complete();
        env.insert("AULE_SMTP_URL".into(), "smtps://smtp.example.org".into());
        env.insert("AULE_MAIL_FROM".into(), "admin@example.org".into());
        for bad in [
            "http://example.org/session",
            "https://user:secret@example.org",
            "https://example.org/?token=secret",
            "https://example.org/#fragment",
            "javascript:alert(1)",
        ] {
            env.insert("AULE_MAIL_PUBLIC_URL".into(), bad.into());
            assert!(Config::from_map(&env).is_err(), "{bad}");
        }
        env.insert("AULE_MAIL_PUBLIC_URL".into(), "https://example.org/session/".into());
        assert_eq!(Config::from_map(&env).unwrap().mail.unwrap().public_url, "https://example.org/session");
    }

    #[test]
    fn optional_parts_turn_on_with_their_settings() {
        let mut env = complete();
        for (name, value) in [
            ("LIVEKIT_URL", "ws://127.0.0.1:7880"),
            ("AULE_LIVEKIT_PUBLIC_URL", "wss://live.example.org"),
            ("LIVEKIT_API_KEY", "key"),
            ("LIVEKIT_API_SECRET", "secret"),
            ("ANTHROPIC_API_KEY", "sk-test"),
            ("AULE_EMBEDDINGS_URL", "http://127.0.0.1:11434/v1/"),
        ] {
            env.insert(name.to_string(), value.to_string());
        }

        let config = Config::from_map(&env).unwrap();

        let livekit = config.livekit.unwrap();
        assert_eq!(livekit.public_url, "wss://live.example.org");
        // Rooms are opened where the agent connects, not through the public address.
        assert_eq!(livekit.service_url, "http://127.0.0.1:7880");
        let supervisor = config.supervisor.unwrap();
        assert_eq!(
            (supervisor.model.as_str(), supervisor.live_model.as_str()),
            ("claude-haiku-5-5", "claude-haiku-5-5")
        );
        let embeddings = config.embeddings.unwrap();
        assert_eq!(
            (embeddings.url.as_str(), embeddings.model.as_str()),
            ("http://127.0.0.1:11434/v1", "bge-m3")
        );
    }

    #[test]
    fn a_tutor_on_trial_takes_only_testers_and_has_a_key_of_its_own() {
        let mut env = complete();
        env.insert("LIVEKIT_API_KEY".into(), "example".into());
        env.insert("LIVEKIT_API_SECRET".into(), "secret".into());
        env.insert("LIVEKIT_URL".into(), "wss://voice.livekit.cloud".into());
        env.insert("AULE_DISPATCH_KEY".into(), "ab".repeat(32));
        env.insert("AULE_DEVELOPER_EMAILS".into(), "tester@example.org,other@example.org".into());
        assert!(Config::from_map(&env).unwrap().livekit.unwrap().trial_agent.is_none());

        env.insert("AULE_TRIAL_AGENT_NAME".into(), "aule-tutor-trial".into());
        env.insert("AULE_TRIAL_AGENT_EMAILS".into(), " Tester@Example.org ".into());
        env.insert("AULE_TRIAL_AGENT_DISPATCH_KEY".into(), "cd".repeat(32));
        let livekit = Config::from_map(&env).unwrap().livekit.unwrap();
        let trial = livekit.trial_agent.as_ref().unwrap();
        assert_eq!(
            (trial.name.as_str(), trial.emails.as_slice()),
            ("aule-tutor-trial", &["tester@example.org".to_string()][..])
        );
        let key = |agent| livekit.dispatch_key_for(agent).unwrap() as *const _;
        assert!(std::ptr::eq(key("aule-tutor-trial"), &trial.dispatch_key));
        assert!(std::ptr::eq(key("aule-tutor"), livekit.dispatch_key.as_ref().unwrap()));

        // Any one of them missing, or not what it must be, is said at start.
        let families = "AB".repeat(32);
        for (name, value) in [
            ("AULE_TRIAL_AGENT_NAME", ""),
            ("AULE_TRIAL_AGENT_NAME", "aule-tutor"),
            ("AULE_TRIAL_AGENT_EMAILS", ""),
            ("AULE_TRIAL_AGENT_EMAILS", "tester@example.org,family@example.org"),
            ("AULE_TRIAL_AGENT_DISPATCH_KEY", ""),
            ("AULE_TRIAL_AGENT_DISPATCH_KEY", "invalid"),
            ("AULE_TRIAL_AGENT_DISPATCH_KEY", families.as_str()),
        ] {
            let mut env = env.clone();
            env.insert(name.into(), value.into());
            assert!(
                Config::from_map(&env).unwrap_err().0.contains("AULE_TRIAL_AGENT_NAME"),
                "{name}={value}"
            );
        }
    }

    #[test]
    fn hosted_rooms_require_tls_and_an_independent_dispatch_key() {
        let mut env = complete();
        env.insert("LIVEKIT_API_KEY".into(), "example".into());
        env.insert("LIVEKIT_API_SECRET".into(), "secret".into());
        env.insert("LIVEKIT_URL".into(), "wss://voice.livekit.cloud:443/".into());
        assert!(Config::from_map(&env).unwrap_err().0.contains("AULE_DISPATCH_KEY"));
        env.insert("AULE_DISPATCH_KEY".into(), "invalid".into());
        assert!(Config::from_map(&env).unwrap_err().0.contains("AULE_DISPATCH_KEY"));
        env.insert("AULE_DISPATCH_KEY".into(), "ab".repeat(32));
        env.insert("LIVEKIT_API_SECRET".into(), "ab".repeat(32));
        assert!(Config::from_map(&env).unwrap_err().0.contains("independent"));
        env.insert("LIVEKIT_API_SECRET".into(), "secret".into());
        assert!(Config::from_map(&env).unwrap().livekit.unwrap().dispatch_key.is_some());
        env.insert("LIVEKIT_URL".into(), "ws://VOICE.livekit.cloud/".into());
        assert!(Config::from_map(&env).unwrap_err().0.contains("secure LiveKit URLs"));
    }

    #[test]
    fn livekit_s_server_api_is_where_the_agent_connects() {
        let mut env = complete();
        env.insert("LIVEKIT_API_KEY".into(), "key".into());
        env.insert("LIVEKIT_API_SECRET".into(), "secret".into());
        let service_url =
            |env: &HashMap<String, String>| Config::from_map(env).unwrap().livekit.unwrap().service_url;

        // With one address for everyone, the API is that address.
        env.insert("LIVEKIT_URL".into(), "wss://live.example.org/".into());
        assert_eq!(service_url(&env), "https://live.example.org");
        env.insert("AULE_LIVEKIT_PUBLIC_URL".into(), "wss://live.example.org".into());
        env.insert("LIVEKIT_URL".into(), "http://127.0.0.1:7880".into());
        assert_eq!(service_url(&env), "http://127.0.0.1:7880");

        // The public address is never used instead: the agent's token is sent there.
        let refused = |env: &HashMap<String, String>| Config::from_map(env).unwrap_err().to_string();
        let expected = "LIVEKIT_URL, the address the agent connects to, must be set with the LiveKit keys";
        env.remove("LIVEKIT_URL");
        let message = refused(&env);
        assert!(message.contains(expected), "{message}");
        env.insert("LIVEKIT_URL".into(), "livekit:7880".into());
        let message = refused(&env);
        assert!(message.contains(expected), "{message}");
    }
}
