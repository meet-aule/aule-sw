//! Sign-in for guardians, without passwords: a code sent to their email, or
//! their Google, GitHub, Meta or Apple account where the installation has set
//! that up.
//!
//! Asking for a code answers the same way whether or not the address has an
//! account, a code works once and for ten minutes, a few wrong guesses burn
//! it, and an address only gets a few codes an hour. A new address becomes a
//! new family when its first code is confirmed, and keeps the link it came
//! from when the page passes one on.
//!
//! The platform is reached by Aule's own services, never by a person's
//! browser, so it cannot tell one client from another. A service that can says
//! who its client is (`client_of`), and a client then gets only so many codes
//! an hour, whatever the addresses it asks them for. Named, a client also
//! spends only its own share of an address's codes, and does not replace a
//! code another client is waiting to type (`send_code`): a stranger who knows
//! a family's address cannot keep its code from it.
//!
//! The team's console signs Aule's team in with codes of its own
//! (`team_start`, `team_verify`): kept apart from a family's, they leave
//! nothing a family's sign-in can read, and the session they open lasts hours,
//! not a family's days. They are longer than a family's (`team_code`), and the
//! team is mailed whenever one opens a session.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::State;
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode};
use rand::{Rng, RngExt};
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, ExprTrait};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseTransaction, DbBackend, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect, Statement, TransactionTrait,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::auth::{Guardian, Input, bearer, bearer_in, same_token, token_hash};
use crate::entity::{child, device, family, guardian, guardian_session, login_code, notice};
use crate::error::{ApiError, ApiResult};
use crate::google::{Identity, IdentityError};
use crate::mail::Mailer;
use crate::oauth::CodeProvider;
use crate::state::AppState;

const CODE_MINUTES: i32 = 10;
const MAX_ATTEMPTS: i32 = 5;
/// The codes an address gets in an hour when nobody says who asks, and the
/// codes one named client may ask for an address in an hour.
const MAX_CODES_PER_HOUR: i32 = 5;
/// The codes an address gets in an hour from named clients, all together:
/// three clients' worth. The family's own five still go out after a stranger
/// has used up its own, and after a second one has; an address is still
/// mailed only so often by people who are not its owner.
const MAX_CODES_PER_ADDRESS_HOUR: i32 = 15;
/// The codes one client may ask for in an hour, whatever the addresses: room
/// for the families behind one shared address, and an end to a script that
/// has Aule mail codes without one.
const MAX_CODES_PER_CLIENT_HOUR: u32 = 30;
/// The team's code: twelve characters of the alphabet a device's code uses,
/// which has no look-alikes. That is 32^12, about 1.2 x 10^18 codes. At the
/// limits that stand (five tries a code, five codes an hour for an address)
/// an address can be guessed at 219,000 times in a year, so a year of nothing
/// but guessing finds a code about once in 5 x 10^12 years; six digits gave
/// one chance in five. Twelve is what a person still copies from a mail in
/// three groups of four; digits alone would need eighteen for the same.
const TEAM_CODE_CHARS: usize = 12;
const TEAM_CODE_GROUP: usize = 4;
/// The header in which a service that knows its client names it (`client_of`).
const CLIENT_HEADER: &str = "x-aule-client";
const MAX_CLIENT_CHARS: usize = 128;
/// The clients remembered before those whose hour is over are dropped.
const CLIENTS_PRUNED_AT: usize = 4096;
const HOUR: Duration = Duration::from_secs(3600);

/// For each client of this hour, by the hash of its name: the codes it asked
/// for and when its hour started.
pub type CodeClients = HashMap<[u8; 32], (u32, Instant)>;
/// A family's session lasts this long from its last use (`auth::Caller` renews it).
pub(crate) const SESSION_DAYS: i32 = 30;
/// A session the team's console opens lasts this long, as the console's own does.
pub(crate) const TEAM_SESSION_HOURS: i32 = 12;
const MAX_SOURCE_CHARS: usize = 24;
/// The most characters a family's and a guardian's name have; the checks on
/// both tables (`families_name_check`, `guardians_name_check`) also refuse an
/// empty one.
const MAX_NAME_CHARS: usize = 120;

pub fn normalized_email(email: &str) -> ApiResult<String> {
    let email = email.trim().to_lowercase();
    let mut parts = email.split('@');
    let valid = matches!((parts.next(), parts.next(), parts.next()), (Some(local), Some(domain), None)
        if !local.is_empty() && domain.contains('.') && !domain.starts_with('.') && !domain.ends_with('.'));
    if !valid || email.len() > 254 || email.chars().any(char::is_whitespace) {
        return Err(ApiError::bad_request("email is not an email address"));
    }
    Ok(email)
}

/// The link a new family came from, when it is one: a short code of lower-case
/// letters, digits and hyphens that starts with a letter, like `cesar` or
/// `colegio-2`. Anything else is dropped, never refused: a sign-in does not
/// fail over the address it was reached from.
pub fn source_code(source: Option<&str>) -> Option<String> {
    let source = source?;
    let valid = source.len() <= MAX_SOURCE_CHARS
        && source.starts_with(|c: char| c.is_ascii_lowercase())
        && source.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    valid.then(|| source.to_string())
}

/// Whether the link a family came from is a campaign's: a Facebook group's post
/// (`fb01`) or a WhatsApp group's (`wa01`), two digits each, the rule the page's
/// `web/src/campaign.ts` tells them apart by. Such a family's first session may
/// be its first hour (`AULE_FIRST_HOUR_MINUTES`, `plans::first_hour_left`).
pub fn is_campaign(source: &str) -> bool {
    match source.as_bytes() {
        [b'f', b'b', tens, units] | [b'w', b'a', tens, units] => {
            tens.is_ascii_digit() && units.is_ascii_digit()
        }
        _ => false,
    }
}

/// What a new account is named when nobody gave a name: its address's local
/// part, cleaned as a name is and cut to `MAX_NAME_CHARS`, since a family and
/// a guardian must have one. Empty only for an address cleaning leaves nothing of.
fn address_name(email: &str) -> String {
    let local = email.split('@').next().unwrap_or_default();
    crate::typed::clean(local).chars().take(MAX_NAME_CHARS).collect()
}

/// The name a guardian gave, or None when their account was named after its
/// address (`address_name`): nobody gave that one, so nothing greets them by it.
pub(crate) fn given_name<'a>(name: &'a str, email: &str) -> Option<&'a str> {
    (name != address_name(email)).then_some(name)
}

/// The code is short, so its hash is tied to the address it was sent to.
fn code_hash(email: &str, code: &str) -> String {
    hex::encode(Sha256::digest(format!("{email}:{code}").as_bytes()))
}

fn texts(language: &str, code: &str) -> (String, String) {
    match language {
        "en" => (
            format!("{code} is your Aule code"),
            format!(
                "Your code to sign in to Aule is {code}.\n\nWe send you a code every time you sign in. It is not a password: you do not need to remember it or create one.\n\nIt works for {CODE_MINUTES} minutes. If you did not ask for it, you can ignore this message."
            ),
        ),
        _ => (
            format!("{code} es tu código de Aule"),
            format!(
                "Tu código para entrar a Aule es {code}.\n\nTe enviamos un código cada vez que entras. No es una contraseña: no tienes que recordarlo ni crear una.\n\nVale por {CODE_MINUTES} minutos. Si no lo pediste, puedes ignorar este mensaje."
            ),
        ),
    }
}

/// Who a sign-in request is for, as the service that passes it on says: the
/// `X-Aule-Client` of a request that carries the operator's token, and of no
/// other. The playground holds that token and is told the address a request
/// came from; the platform sees only the playground. A header from anyone else
/// is not read, so nobody names their own client, and without one a request
/// is limited by its address alone, as before. What the service sends is its
/// to choose (an address, or a hash of one): only a hash of it is kept, in
/// memory, and it is never logged.
fn client_of(headers: &HeaderMap, admin_token: &str) -> ApiResult<Option<[u8; 32]>> {
    let Some(client) = headers.get(CLIENT_HEADER) else { return Ok(None) };
    if !bearer_in(headers).is_ok_and(|token| same_token(token, admin_token)) {
        return Ok(None);
    }
    // A caller Aule wrote: a malformed name is its mistake, and is told.
    let client = client.to_str().ok().filter(|client| {
        (1..=MAX_CLIENT_CHARS).contains(&client.len()) && client.bytes().all(|byte| byte.is_ascii_graphic())
    });
    let Some(client) = client else {
        return Err(ApiError::bad_request("X-Aule-Client must be 1 to 128 visible ASCII characters"));
    };
    Ok(Some(Sha256::digest(client.as_bytes()).into()))
}

/// Counts one more code asked under `key`, a client or a client and an
/// address (`asking_for`); false once it has had its hour's worth, `most`.
fn client_may_ask(clients: &mut CodeClients, key: [u8; 32], now: Instant, most: u32) -> bool {
    let over = |since: Instant| now.saturating_duration_since(since) >= HOUR;
    if clients.len() >= CLIENTS_PRUNED_AT {
        clients.retain(|_, (_, since)| !over(*since));
    }
    let asked = clients.entry(key).or_insert((0, now));
    if over(asked.1) {
        *asked = (0, now);
    }
    if asked.0 >= most {
        return false;
    }
    asked.0 += 1;
    true
}

/// What a client's requests for one address are counted under, in the same
/// map as the client's own count: a hash of both, which no client's is.
fn asking_for(client: &[u8; 32], address: &str) -> [u8; 32] {
    let mut pair = Sha256::new();
    pair.update(b"for an address\0");
    pair.update(client);
    pair.update(address.as_bytes());
    pair.finalize().into()
}

/// A family's code: six digits, typed from a mail on any keyboard.
fn family_code() -> String {
    format!("{:06}", rand::rng().random_range(0..1_000_000))
}

/// A code for the team's console (`TEAM_CODE_CHARS`), as it is kept.
fn team_code() -> String {
    let alphabet = crate::devices::CODE_ALPHABET;
    let mut rng = rand::rng();
    (0..TEAM_CODE_CHARS).map(|_| alphabet[rng.random_range(0..alphabet.len())] as char).collect()
}

/// A team's code as it is mailed, in groups to read and type: `K7QF-2MXP-9RTA`.
fn grouped(code: &str) -> String {
    let characters: Vec<char> = code.chars().collect();
    characters
        .chunks(TEAM_CODE_GROUP)
        .map(|group| group.iter().collect::<String>())
        .collect::<Vec<_>>()
        .join("-")
}

/// A team's code as someone typed or pasted it, back to how it is kept: in
/// either case, with or without the hyphens, and with spaces. None for what
/// is not twelve characters of the alphabet: that is no guess at a code, and
/// costs the pending one no try.
fn typed_team_code(typed: &str) -> Option<String> {
    let code: String =
        typed.chars().filter(|c| !c.is_whitespace() && *c != '-').map(|c| c.to_ascii_uppercase()).collect();
    let shaped = code.len() == TEAM_CODE_CHARS
        && code.bytes().all(|byte| crate::devices::CODE_ALPHABET.contains(&byte));
    shaped.then_some(code)
}

#[derive(Deserialize)]
pub struct StartInput {
    email: String,
    #[serde(default)]
    language: Option<String>,
}

pub async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Input(body): Input<StartInput>,
) -> ApiResult<StatusCode> {
    let email = normalized_email(&body.email)?;
    let mailer = state.mailer.as_ref().ok_or(ApiError::Unavailable("sign-in needs mail to be configured"))?;
    let client = client_of(&headers, &state.config.admin_token)?;
    if let Some(client) = &client {
        let (may_ask, may_ask_for_it) = {
            let mut asked = state.code_clients.lock().expect("lock");
            let now = Instant::now();
            // Before the address's own count: a client past its hour uses up nobody's.
            let any = client_may_ask(&mut asked, *client, now, MAX_CODES_PER_CLIENT_HOUR);
            let this =
                any && client_may_ask(&mut asked, asking_for(client, &email), now, MAX_CODES_PER_HOUR as u32);
            (any, this)
        };
        // The refusal is about the client, so it says nothing about any address.
        if !may_ask {
            return Err(ApiError::TooMany("this client has asked for too many codes; try again in an hour"));
        }
        // Its own hour's worth for this address: nothing is sent, and the
        // answer is the one everybody gets.
        if !may_ask_for_it {
            return Ok(StatusCode::NO_CONTENT);
        }
    }
    let language = body.language.as_deref().unwrap_or("es");
    let new = NewCode { key: &email, to: &email, code: family_code(), client: client.map(hex::encode) };
    let sent = send_code(&state, mailer.as_ref(), new, |code| texts(language, code)).await?;
    if sent && !state.config.admin_emails.contains(&email) {
        count_email_access(&state, EmailAccess::Issued).await;
    }
    // The same answer whether a code was sent, a limit was reached, another
    // client's code is still waiting, or the address is new.
    Ok(StatusCode::NO_CONTENT)
}

/// A code to keep and to mail.
struct NewCode<'a> {
    /// What it is kept under: the address, or `team_key` for the console's.
    key: &'a str,
    to: &'a str,
    code: String,
    /// Who asked, when the service that passed the request on named its
    /// client (`client_of`): its hash, in hex.
    client: Option<String>,
}

/// Keeps a new code under its key and mails it, or does neither; the caller
/// answers the same. Returns true when the mail provider accepted the message.
///
/// Asked by nobody in particular (no client named), a key gets
/// `MAX_CODES_PER_HOUR` codes an hour and each replaces the one before, as it
/// always did. Asked by a named client, the hour's ceiling for the key is
/// `MAX_CODES_PER_ADDRESS_HOUR`, since each client has already been held to its
/// own share (`start`), and a code that is still good, neither expired nor
/// burned by wrong tries, is replaced only for the client it was sent for.
/// Another client is sent nothing: the code in the mailbox goes on working, so
/// its owner, asking again from a second device, signs in with that one, and
/// a stranger can neither replace it nor have the address mailed again.
async fn send_code(
    state: &AppState,
    mailer: &dyn Mailer,
    new: NewCode<'_>,
    texts: impl FnOnce(&str) -> (String, String),
) -> ApiResult<bool> {
    let ceiling = if new.client.is_some() { MAX_CODES_PER_ADDRESS_HOUR } else { MAX_CODES_PER_HOUR };

    // One statement decides whether this key may get another code now.
    let allowed = state
        .db
        .query_one_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "insert into login_codes (email, code_hash, expires_at, client)
         values ($1, $2, now() + make_interval(mins => $3), $5)
         on conflict (email) do update set
           code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0,
           client = excluded.client,
           sent_count = case when login_codes.window_started_at < now() - interval '1 hour'
                             then 1 else login_codes.sent_count + 1 end,
           window_started_at = case when login_codes.window_started_at < now() - interval '1 hour'
                                    then now() else login_codes.window_started_at end
         where (login_codes.window_started_at < now() - interval '1 hour' or login_codes.sent_count < $4)
           and ($5::text is null or login_codes.client is not distinct from $5
                or login_codes.expires_at <= now() or login_codes.attempts >= $6)
         returning sent_count",
            [
                new.key.into(),
                code_hash(new.key, &new.code).into(),
                CODE_MINUTES.into(),
                ceiling.into(),
                new.client.into(),
                MAX_ATTEMPTS.into(),
            ],
        ))
        .await?;

    if allowed.is_some() {
        let (subject, text) = texts(&new.code);
        if let Err(error) = mailer.send(new.to, &subject, &text).await {
            tracing::error!(%error, "a sign-in code could not be sent");
            return Err(ApiError::Unavailable("the code could not be sent; try again later"));
        }
    }
    Ok(allowed.is_some())
}

enum EmailAccess {
    Issued,
    Redeemed,
}

/// The sign-in already succeeded. A reporting error must not make the family repeat it.
async fn count_email_access(state: &AppState, outcome: EmailAccess) {
    let (issued, redeemed) = match outcome {
        EmailAccess::Issued => (1_i64, 0_i64),
        EmailAccess::Redeemed => (0_i64, 1_i64),
    };
    let result = state
        .db
        .execute_raw(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "insert into family_access_days (day, issued, redeemed)
         values (((now() at time zone 'UTC') + make_interval(mins => $1))::date, $2, $3)
         on conflict (day) do update set issued = family_access_days.issued + excluded.issued,
                                         redeemed = family_access_days.redeemed + excluded.redeemed",
            [state.config.timezone_offset_minutes.into(), issued.into(), redeemed.into()],
        ))
        .await;
    if result.is_err() {
        tracing::warn!("a daily family sign-in total could not be updated");
    }
}

fn wrong_code() -> ApiError {
    ApiError::Forbidden("that code is wrong or has expired")
}

/// Whether `code` is the one pending under `key`, read in `txn` with its row
/// locked. A wrong one counts against the pending code, and the fifth burns it;
/// the caller commits `txn` so that the count is kept.
async fn right_code(txn: &DatabaseTransaction, key: &str, code: &str) -> ApiResult<bool> {
    let pending = login_code::Entity::find_by_id(key.to_string())
        .filter(Expr::col(login_code::Column::ExpiresAt).gt(Expr::current_timestamp()))
        .lock_exclusive()
        .one(txn)
        .await?;
    let Some(pending) = pending else { return Ok(false) };
    if pending.attempts >= MAX_ATTEMPTS {
        return Ok(false);
    }
    let given = code_hash(key, code.trim());
    if bool::from(given.as_bytes().ct_eq(pending.code_hash.as_bytes())) {
        return Ok(true);
    }
    login_code::Entity::update_many()
        .col_expr(login_code::Column::Attempts, Expr::col(login_code::Column::Attempts).add(1))
        .filter(login_code::Column::Email.eq(key))
        .exec(txn)
        .await?;
    Ok(false)
}

#[derive(Deserialize)]
pub struct VerifyInput {
    email: String,
    code: String,
    /// The guardian's name, kept the first time an address signs in; without
    /// one the account is named after the address (`enter`).
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    language: Option<String>,
    /// The link a new family came from (`source_code`); kept only when the
    /// address is new.
    #[serde(default)]
    source: Option<String>,
}

pub async fn verify(
    State(state): State<AppState>,
    Input(body): Input<VerifyInput>,
) -> ApiResult<Json<Value>> {
    let email = normalized_email(&body.email)?;

    let txn = state.db.begin().await?;
    if !right_code(&txn, &email, &body.code).await? {
        txn.commit().await?;
        return Err(wrong_code());
    }

    let account = enter(
        &txn,
        &email,
        body.name.as_deref(),
        body.language.as_deref(),
        body.source.as_deref(),
        !state.config.closed_beta,
    )
    .await?;
    login_code::Entity::delete_by_id(email.clone()).exec(&txn).await?;
    txn.commit().await?;
    if !state.config.admin_emails.contains(&email) {
        count_email_access(&state, EmailAccess::Redeemed).await;
    }
    Ok(Json(account))
}

/// Opens a session for an address that has just been proven, by a code or by
/// a provider. An address seen for the first time becomes a new family, named
/// as its guardian says or, when they say nothing, after the address
/// (`address_name`); the family keeps the link it came from. A family that
/// signs up while the beta is open (`in_beta`) is in it, so closing the beta
/// later does not lock it out.
async fn enter(
    db: &impl ConnectionTrait,
    email: &str,
    name: Option<&str>,
    language: Option<&str>,
    source: Option<&str>,
    in_beta: bool,
) -> ApiResult<Value> {
    let existing: Option<(Uuid, Uuid)> = guardian::Entity::find()
        .filter(guardian::Column::Email.eq(email))
        .select_only()
        .column(guardian::Column::Id)
        .column(guardian::Column::FamilyId)
        .into_tuple()
        .one(db)
        .await?;
    let (guardian_id, family_id, new_account) = match existing {
        Some((guardian_id, family_id)) => (guardian_id, family_id, false),
        None => {
            // Cleaned, it is one line (`typed::clean`): a control character could
            // make the name read as something else where it is shown, such as a
            // dialog of the team's console. Nobody has to give one (the owner's
            // decision of 16 Dec 2026): without it the account is named after
            // its address, which `given_name` tells apart from a name given.
            let name = name
                .map(crate::typed::clean)
                .filter(|name| !name.is_empty() && name.chars().count() <= MAX_NAME_CHARS)
                .unwrap_or_else(|| address_name(email));
            // Only an address that cleaning leaves nothing of has no name to take.
            if name.is_empty() {
                return Err(ApiError::bad_request("name is needed to create the account"));
            }
            let language = language.filter(|language| ["es", "en"].contains(language)).unwrap_or("es");
            let (family_id, guardian_id) = (Uuid::now_v7(), Uuid::now_v7());
            family::Entity::insert(family::ActiveModel {
                id: Set(family_id),
                name: Set(name.clone()),
                source: Set(source_code(source)),
                beta_accepted_at: Set(in_beta.then(crate::when::now)),
                ..Default::default()
            })
            .exec_without_returning(db)
            .await?;
            guardian::Entity::insert(guardian::ActiveModel {
                id: Set(guardian_id),
                family_id: Set(family_id),
                email: Set(email.to_string()),
                name: Set(name),
                language: Set(language.to_string()),
                ..Default::default()
            })
            .exec_without_returning(db)
            .await?;
            (guardian_id, family_id, true)
        }
    };

    let token = open_session(db, guardian_id, SESSION_DAYS, 0, None).await?;
    Ok(json!({
        "token": token,
        "guardian_id": guardian_id,
        "family_id": family_id,
        "new_account": new_account,
        "expires_in_days": SESSION_DAYS,
    }))
}

/// A new session for a guardian, `days` and `hours` long: its token, of which
/// only the hash is kept. `passkey` is the team passkey that signed it in, if
/// one did: deleting that passkey ends the session.
pub(crate) async fn open_session(
    db: &impl ConnectionTrait,
    guardian_id: Uuid,
    days: i32,
    hours: i32,
    passkey: Option<Uuid>,
) -> ApiResult<String> {
    let mut secret = [0u8; 32];
    rand::rng().fill_bytes(&mut secret);
    let token = hex::encode(secret);
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "insert into guardian_sessions (token_hash, guardian_id, expires_at, passkey_id)
         values ($1, $2, now() + make_interval(days => $3, hours => $4), $5)",
        [token_hash(&token).into(), guardian_id.into(), days.into(), hours.into(), passkey.into()],
    ))
    .await?;
    Ok(token)
}

/// The key a code for the team's console is kept under in `login_codes`. A
/// family's key is its address, and an address never has a space
/// (`normalized_email`), so the two never meet: a code the console asks for
/// leaves nothing a family's sign-in reads, and has its own codes an hour.
fn team_key(email: &str) -> String {
    format!("team {email}")
}

fn team_texts(code: &str) -> (String, String) {
    (
        format!("{code} es tu código del panel del equipo de Aule"),
        format!(
            "Tu código para entrar al panel del equipo de Aule es {code}.\n\nVale por {CODE_MINUTES} minutos. Si no lo pediste, puedes ignorar este mensaje."
        ),
    )
}

#[derive(Deserialize)]
pub struct TeamStartInput {
    email: String,
}

/// A code for the team's console (`apps/admin`), mailed only to an address in
/// `AULE_ADMIN_EMAILS` that has a guardian account. Every address gets the
/// same 204; the console answers its visitor before it asks, and asks only for
/// the team's addresses.
pub async fn team_start(
    State(state): State<AppState>,
    Input(body): Input<TeamStartInput>,
) -> ApiResult<StatusCode> {
    let email = normalized_email(&body.email)?;
    let mailer = state.mailer.as_ref().ok_or(ApiError::Unavailable("sign-in needs mail to be configured"))?;
    // Passkeys are optional: a team member who has one still gets codes
    // (tests/api.rs a_team_member_with_a_passkey_still_gets_codes). Making them
    // required is the owner's decision; it is made here and in team_verify.
    if !state.config.admin_emails.contains(&email) {
        // The console's list and this one differ until both are restarted.
        tracing::warn!("a team code was asked for an address that is not on the team");
        return Ok(StatusCode::NO_CONTENT);
    }
    let accounts =
        guardian::Entity::find().filter(guardian::Column::Email.eq(&email)).count(&state.db).await?;
    if accounts == 0 {
        tracing::warn!("a team address has no guardian account, so no code was sent");
        return Ok(StatusCode::NO_CONTENT);
    }
    let key = team_key(&email);
    let new = NewCode { key: &key, to: &email, code: team_code(), client: None };
    send_code(&state, mailer.as_ref(), new, |code| team_texts(&grouped(code))).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct TeamVerifyInput {
    email: String,
    code: String,
}

/// A session for a team member who has the code `team_start` mailed. It lasts
/// `TEAM_SESSION_HOURS`, and nothing here makes an account: anything else is
/// the same 403.
pub async fn team_verify(
    State(state): State<AppState>,
    Input(body): Input<TeamVerifyInput>,
) -> ApiResult<Json<Value>> {
    let email = normalized_email(&body.email)?;
    // Passkeys are optional (see team_start): a code still opens a session for
    // a team member who has one.
    if !state.config.admin_emails.contains(&email) {
        return Err(wrong_code());
    }
    // What is not shaped like a team's code is no guess at one.
    let Some(code) = typed_team_code(&body.code) else { return Err(wrong_code()) };
    let key = team_key(&email);
    let txn = state.db.begin().await?;
    if !right_code(&txn, &key, &code).await? {
        txn.commit().await?;
        return Err(wrong_code());
    }
    let guardian_id: Option<Uuid> = guardian::Entity::find()
        .filter(guardian::Column::Email.eq(&email))
        .select_only()
        .column(guardian::Column::Id)
        .into_tuple()
        .one(&txn)
        .await?;
    // A code goes only to an address with an account, which may have been erased since.
    let Some(guardian_id) = guardian_id else { return Err(wrong_code()) };
    let token = open_session(&txn, guardian_id, 0, TEAM_SESSION_HOURS, None).await?;
    login_code::Entity::delete_by_id(key).exec(&txn).await?;
    // With the session, so the team is told of every one that opens.
    crate::alerts::console_opened(&txn, guardian_id, false).await?;
    txn.commit().await?;
    Ok(Json(json!({ "token": token, "expires_in_hours": TEAM_SESSION_HOURS })))
}

const NO_GOOGLE: ApiError = ApiError::Unavailable("sign-in with Google is not set up here");

/// The client an app must ask Google to issue credentials for. It is not a
/// secret: it is part of every sign-in page.
pub async fn google_client(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let client_id = state.config.google_client_id.as_deref().ok_or(NO_GOOGLE)?;
    Ok(Json(json!({ "client_id": client_id })))
}

#[derive(Deserialize)]
pub struct GoogleInput {
    /// The ID token Google gave the app.
    credential: String,
    /// Used instead of the name in the Google account, for a new address.
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    language: Option<String>,
    /// The link a new family came from, as for a code.
    #[serde(default)]
    source: Option<String>,
}

pub async fn google(
    State(state): State<AppState>,
    Input(body): Input<GoogleInput>,
) -> ApiResult<Json<Value>> {
    let provider = state.google.as_ref().ok_or(NO_GOOGLE)?;
    if body.credential.len() > 4096 {
        return Err(ApiError::bad_request("credential is not a Google ID token"));
    }
    let identity = provider.identify(&body.credential).await.map_err(|error| match error {
        IdentityError::Refused(reason) => {
            tracing::info!(%reason, "a Google sign-in was refused");
            ApiError::Forbidden("that Google sign-in could not be confirmed")
        }
        IdentityError::Unreachable(reason) => {
            tracing::error!(%reason, "Google could not be asked about a sign-in");
            ApiError::Unavailable("Google could not be reached; try again later")
        }
    })?;
    entered(&state, identity, body.name.as_deref(), body.language.as_deref(), body.source.as_deref()).await
}

/// A session for someone a provider has vouched for.
async fn entered(
    state: &AppState,
    identity: Identity,
    name: Option<&str>,
    language: Option<&str>,
    source: Option<&str>,
) -> ApiResult<Json<Value>> {
    let email = normalized_email(&identity.email)?;
    let name = name.map(str::trim).filter(|name| !name.is_empty()).or(identity.name.as_deref());

    let txn = state.db.begin().await?;
    let account = enter(&txn, &email, name, language, source, !state.config.closed_beta).await?;
    txn.commit().await?;
    Ok(Json(account))
}

/// The public ids the page needs to send someone to each provider; a provider
/// that is not set up here is null. `email` says whether a code can be emailed.
pub async fn providers(State(state): State<AppState>) -> Json<Value> {
    let id = |provider: &Option<std::sync::Arc<dyn CodeProvider>>| {
        provider.as_ref().map(|provider| provider.client_id().to_string())
    };
    Json(json!({
        "google": state.config.google_client_id,
        "github": id(&state.github),
        "meta": id(&state.meta),
        "apple": id(&state.apple),
        "email": state.mailer.is_some(),
        // Whether a new family waits for the team (`AULE_CLOSED_BETA`): the page then
        // offers no free session to someone who has not signed in.
        "closed_beta": state.config.closed_beta,
        // How many minutes a campaign family's first session lasts
        // (`AULE_FIRST_HOUR_MINUTES`), null when there is no first hour: what the
        // page may offer someone who came from a campaign's link.
        "first_hour": state.config.first_hour_minutes,
    }))
}

#[derive(Deserialize)]
pub struct CodeInput {
    /// The one-time code the provider sent back to the page.
    code: String,
    /// Where the page asked the provider to send it; the provider checks it.
    redirect_uri: String,
    /// Used instead of the name in the account, for a new address. Apple gives
    /// the name only to the page, and only the first time.
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    language: Option<String>,
    /// The link a new family came from, as for a code.
    #[serde(default)]
    source: Option<String>,
}

pub async fn github(State(state): State<AppState>, Input(body): Input<CodeInput>) -> ApiResult<Json<Value>> {
    let provider = state.github.clone();
    by_code(&state, provider.as_deref(), "github", body).await
}

pub async fn meta(State(state): State<AppState>, Input(body): Input<CodeInput>) -> ApiResult<Json<Value>> {
    let provider = state.meta.clone();
    by_code(&state, provider.as_deref(), "meta", body).await
}

pub async fn apple(State(state): State<AppState>, Input(body): Input<CodeInput>) -> ApiResult<Json<Value>> {
    let provider = state.apple.clone();
    by_code(&state, provider.as_deref(), "apple", body).await
}

async fn by_code(
    state: &AppState,
    provider: Option<&dyn CodeProvider>,
    label: &'static str,
    body: CodeInput,
) -> ApiResult<Json<Value>> {
    let provider = provider.ok_or(ApiError::Unavailable("sign-in with that provider is not set up here"))?;
    if body.code.is_empty() || body.code.len() > 2048 {
        return Err(ApiError::bad_request("code is not a sign-in code"));
    }
    let redirect = &body.redirect_uri;
    if redirect.len() > 512 || !(redirect.starts_with("https://") || redirect.starts_with("http://127.0.0.1"))
    {
        return Err(ApiError::bad_request("redirect_uri must be an https:// URL"));
    }
    let identity = provider.identify(&body.code, redirect).await.map_err(|error| match error {
        IdentityError::Refused(reason) => {
            tracing::info!(provider = label, %reason, "a sign-in was refused");
            ApiError::Forbidden("that sign-in could not be confirmed")
        }
        IdentityError::Unreachable(reason) => {
            tracing::error!(provider = label, %reason, "a sign-in provider could not be asked");
            ApiError::Unavailable("the sign-in provider could not be reached; try again later")
        }
    })?;
    // Apple gives the name only the first time, and a person may not share it:
    // a new family is then named after the address, as by any way in (`enter`).
    entered(state, identity, body.name.as_deref(), body.language.as_deref(), body.source.as_deref()).await
}

/// Ends the session this request was made with.
pub async fn sign_out(_: Guardian, State(state): State<AppState>, parts: Parts) -> ApiResult<StatusCode> {
    guardian_session::Entity::delete_by_id(token_hash(bearer(&parts)?)).exec(&state.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn me(guardian: Guardian, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let me = guardian::Entity::find_by_id(guardian.id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    let (email, name, language, notices_by_email, notices_by_push, class_reminders) =
        (me.email, me.name, me.language, me.notices_by_email, me.notices_by_push, me.class_reminders);
    // A name nobody gave is still sent, for an app that reads only `name`.
    let name_given = given_name(&name, &email).is_some();
    let children: Vec<(Uuid, String)> = child::Entity::find()
        .filter(child::Column::FamilyId.eq(guardian.family_id))
        .order_by_asc(child::Column::CreatedAt)
        .select_only()
        .column(child::Column::Id)
        .column(child::Column::Nickname)
        .into_tuple()
        .all(&state.db)
        .await?;
    let ids: Vec<Uuid> = children.iter().map(|(id, _)| *id).collect();
    let class_plans = crate::class_days::plans(&state.db, &ids, crate::when::now()).await?;
    let unread = notice::Entity::find()
        .filter(notice::Column::FamilyId.eq(guardian.family_id))
        .filter(notice::Column::ReadAt.is_null())
        .count(&state.db)
        .await?;
    Ok(Json(json!({
        "guardian": { "id": guardian.id, "email": email, "name": name, "name_given": name_given, "language": language, "notices_by_email": notices_by_email, "notices_by_push": notices_by_push, "class_reminders": class_reminders },
        "family_id": guardian.family_id,
        "children": children.into_iter().map(|(id, nickname)| json!({ "id": id, "nickname": nickname, "class_plan": class_plans.get(&id) })).collect::<Vec<_>>(),
        "unread_notices": unread,
        // What a browser subscribes with to be reminded of a class; null where none is.
        "web_push_key": state.browsers.as_ref().map(|browsers| browsers.public_key()),
        // What a family can ask to reinforce: the page offers exactly these.
        "subjects": crate::families::SUBJECTS,
        // The methods a guardian can say a child's school teaches with, by subject.
        "school_methods": crate::families::school_methods_offered(&state.methods),
    })))
}

#[derive(Deserialize)]
pub struct SettingsInput {
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    notices_by_email: Option<bool>,
    #[serde(default)]
    notices_by_push: Option<bool>,
    #[serde(default)]
    class_reminders: Option<bool>,
}

pub async fn update_me(
    guardian: Guardian,
    State(state): State<AppState>,
    Input(body): Input<SettingsInput>,
) -> ApiResult<StatusCode> {
    if body.language.as_deref().is_some_and(|language| !["es", "en"].contains(&language)) {
        return Err(ApiError::bad_request("language must be es or en"));
    }
    // Left out, a setting keeps its value.
    let mut update = guardian::Entity::update_many().filter(guardian::Column::Id.eq(guardian.id));
    let mut changed = false;
    if let Some(language) = body.language {
        update = update.col_expr(guardian::Column::Language, Expr::value(language));
        changed = true;
    }
    if let Some(by_email) = body.notices_by_email {
        update = update.col_expr(guardian::Column::NoticesByEmail, Expr::value(by_email));
        changed = true;
    }
    if let Some(by_push) = body.notices_by_push {
        update = update.col_expr(guardian::Column::NoticesByPush, Expr::value(by_push));
        changed = true;
    }
    if let Some(reminders) = body.class_reminders {
        update = update.col_expr(guardian::Column::ClassReminders, Expr::value(reminders));
        changed = true;
    }
    if changed {
        update.exec(&state.db).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct EraseInput {
    /// The guardian's own email, typed again, so this cannot happen by accident.
    confirm_email: String,
}

/// Erases the family: its guardians, children and everything derived from
/// them, the events written about them and their pending sign-in codes
/// included. Devices go back to unclaimed.
///
/// Two things stay, on purpose:
///
/// - The consent records (`consent_records`), as the proof of what a guardian
///   agreed to while the data existed. A row has the purpose, the answer, the
///   policy version, the locale, how it was given and when, and the ids of the
///   family, the child and the guardian, which name nobody once those rows are
///   gone: no name, no address, nothing said. The table has no link to them
///   and refuses any delete or change, so that the proof cannot be edited.
/// - The accounting and delivery records of what was paid (`billing`), with
///   the family's link and the plan's contact cleared.
pub async fn erase_family(
    guardian: Guardian,
    State(state): State<AppState>,
    Input(body): Input<EraseInput>,
) -> ApiResult<StatusCode> {
    let email =
        guardian::Entity::find_by_id(guardian.id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?.email;
    if normalized_email(&body.confirm_email)? != email {
        return Err(ApiError::bad_request("confirm_email must be the address you signed in with"));
    }
    let _billing_lock = crate::billing::family_lock(&state, guardian.family_id).await?;
    crate::billing::cancel_family(&state, guardian.family_id).await?;
    let txn = state.db.begin().await?;
    device::Entity::update_many()
        .col_expr(device::Column::ClaimedAt, Expr::value(None::<time::OffsetDateTime>))
        .filter(device::Column::FamilyId.eq(guardian.family_id))
        .exec(&txn)
        .await?;
    // Accounting/delivery records survive account erasure, but recurring billing
    // has stopped and no learner data or guardian contact stays on plan or month receipts.
    crate::entity::billing_checkout::Entity::update_many()
        .col_expr(crate::entity::billing_checkout::Column::Buyer, Expr::value(serde_json::json!({})))
        .filter(crate::entity::billing_checkout::Column::FamilyId.eq(guardian.family_id))
        .filter(crate::entity::billing_checkout::Column::Kind.is_in(["plan", "month"]))
        .exec(&txn)
        .await?;
    // While the family's rows still say which events and codes are its own.
    crate::events::forget_family(&txn, guardian.family_id).await?;
    txn.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        // A code asked for and never used, a family's or the console's, is
        // kept under the address: it goes now, not when it expires.
        "delete from login_codes
         where email::text in (select email::text from guardians where family_id = $1)
            or email::text in (select 'team ' || email::text from guardians where family_id = $1)",
        [guardian.family_id.into()],
    ))
    .await?;
    family::Entity::delete_by_id(guardian.family_id).exec(&txn).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emails_are_normalized_and_checked() {
        assert_eq!(normalized_email("  Ana@Example.ORG ").unwrap(), "ana@example.org");
        for bad in [
            "",
            "ana",
            "ana@",
            "@example.org",
            "ana@example",
            "a b@example.org",
            "a@b@example.org",
            "ana@.org",
        ] {
            assert!(normalized_email(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_client_is_named_only_by_a_caller_with_the_operators_token() {
        const ADMIN: &str = "0123456789abcdef0123456789abcdef";
        let headers = |pairs: &[(&'static str, &str)]| {
            let mut headers = HeaderMap::new();
            for (name, value) in pairs {
                headers.insert(*name, value.parse().unwrap());
            }
            headers
        };
        let operator = format!("Bearer {ADMIN}");
        let named = |client: &str| headers(&[("authorization", operator.as_str()), (CLIENT_HEADER, client)]);

        let client = client_of(&named("203.0.113.7"), ADMIN).unwrap().expect("a client");
        assert_eq!(client_of(&named("203.0.113.7"), ADMIN).unwrap(), Some(client));
        assert_ne!(client_of(&named("203.0.113.8"), ADMIN).unwrap(), Some(client));
        // Nobody else's header is read: no token, a family's, or a wrong one.
        assert_eq!(client_of(&headers(&[(CLIENT_HEADER, "203.0.113.7")]), ADMIN).unwrap(), None);
        for other in ["Bearer 0123456789abcdef0123456789abcdee", "Bearer ", ADMIN] {
            let asked = headers(&[("authorization", other), (CLIENT_HEADER, "203.0.113.7")]);
            assert_eq!(client_of(&asked, ADMIN).unwrap(), None, "{other}");
        }
        // Without the header there is no client, whoever asks.
        assert_eq!(client_of(&headers(&[("authorization", operator.as_str())]), ADMIN).unwrap(), None);
        // The operator's own mistake is told.
        for bad in ["", "two words", &"a".repeat(MAX_CLIENT_CHARS + 1)] {
            assert!(client_of(&named(bad), ADMIN).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_client_gets_its_codes_for_the_hour_and_then_none() {
        let mut clients = CodeClients::new();
        let (one, other) = ([1u8; 32], [2u8; 32]);
        let start = Instant::now();
        const MOST: u32 = MAX_CODES_PER_CLIENT_HOUR;
        for _ in 0..MOST {
            assert!(client_may_ask(&mut clients, one, start, MOST));
        }
        assert!(!client_may_ask(&mut clients, one, start + Duration::from_secs(3599), MOST));
        // Another client has its own hour, and the first gets a new one in time.
        assert!(client_may_ask(&mut clients, other, start, MOST));
        assert!(client_may_ask(&mut clients, one, start + HOUR, MOST));
        // A client's requests for one address are counted apart: from its
        // own total, from another address's, and from another client's.
        let pair = asking_for(&one, "ana@example.org");
        assert_ne!(pair, one);
        assert_ne!(pair, asking_for(&one, "luis@example.org"));
        assert_ne!(pair, asking_for(&other, "ana@example.org"));
        assert_eq!(pair, asking_for(&one, "ana@example.org"));
        for _ in 0..MAX_CODES_PER_HOUR {
            assert!(client_may_ask(&mut clients, pair, start, MAX_CODES_PER_HOUR as u32));
        }
        assert!(!client_may_ask(&mut clients, pair, start, MAX_CODES_PER_HOUR as u32));

        // The clients whose hour is over are forgotten once there are many.
        let mut clients = CodeClients::new();
        for index in 0..CLIENTS_PRUNED_AT {
            let mut client = [0u8; 32];
            client[..8].copy_from_slice(&(index as u64).to_be_bytes());
            assert!(client_may_ask(&mut clients, client, start, MOST));
        }
        assert_eq!(clients.len(), CLIENTS_PRUNED_AT);
        assert!(client_may_ask(&mut clients, [9u8; 32], start + HOUR, MOST));
        assert_eq!(clients.len(), 1);
    }

    #[test]
    fn the_teams_code_is_twelve_characters_with_no_look_alikes_typed_in_any_form() {
        let code = team_code();
        assert_eq!(code.len(), TEAM_CODE_CHARS);
        assert!(code.bytes().all(|byte| crate::devices::CODE_ALPHABET.contains(&byte)), "{code}");
        assert_ne!(code, team_code());
        // Mailed in groups of four, and read back however it was typed.
        assert_eq!(grouped("K7QF2MXP9RTA"), "K7QF-2MXP-9RTA");
        for typed in
            ["K7QF-2MXP-9RTA", "k7qf-2mxp-9rta", " K7QF 2MXP 9RTA\n", "K7QF2MXP9RTA", "k7qf2mxp-9rta"]
        {
            assert_eq!(typed_team_code(typed).as_deref(), Some("K7QF2MXP9RTA"), "{typed}");
        }
        assert_eq!(typed_team_code(&grouped(&code)), Some(code));
        // Not a team's code: a family's six digits, a look-alike, too short, too long, other signs.
        for typed in [
            "123456",
            "K7QF-2MXP-9RT0",
            "K7QF-2MXP-9RTI",
            "K7QF-2MXP-9RT",
            "K7QF-2MXP-9RTAB",
            "K7QF_2MXP_9RTA",
            "",
        ] {
            assert_eq!(typed_team_code(typed), None, "{typed}");
        }
        // A family's code stays six digits.
        let family = family_code();
        assert!(family.len() == 6 && family.bytes().all(|byte| byte.is_ascii_digit()), "{family}");
    }

    #[test]
    fn a_team_code_is_never_kept_under_an_address_a_family_can_sign_in_with() {
        let key = team_key("ana@example.org");
        assert!(normalized_email(&key).is_err(), "{key}");
        assert_ne!(code_hash(&key, "123456"), code_hash("ana@example.org", "123456"));
    }

    #[test]
    fn only_a_short_lower_case_code_is_kept_as_the_link_a_family_came_from() {
        for good in ["cesar", "pucp", "colegio-2", "a", "wsp-padres-1", "abcdefghijklmnopqrstuvwx"] {
            assert_eq!(source_code(Some(good)).as_deref(), Some(good), "{good}");
        }
        for bad in [
            "",
            "Cesar",
            "CESAR",
            "2cesar",
            "-cesar",
            "ce sar",
            "ce_sar",
            "césar",
            "cesar/../x",
            "<b>cesar</b>",
            "abcdefghijklmnopqrstuvwxy",
        ] {
            assert_eq!(source_code(Some(bad)), None, "{bad}");
        }
        assert_eq!(source_code(None), None);
    }

    #[test]
    fn a_campaign_is_a_facebook_or_whatsapp_groups_code_fb_or_wa_and_two_digits_and_nothing_else() {
        // The examples of the page's test/campaign.test.ts, which keeps the same rule.
        for code in ["fb01", "fb21", "wa07", "fb99"] {
            assert!(is_campaign(code), "{code}");
            // Each is a code a new family keeps.
            assert_eq!(source_code(Some(code)).as_deref(), Some(code), "{code}");
        }
        for code in
            ["piloto-docentes", "cesar", "fb1", "fb001", "FB01", "ig01", "fb-01", "wa", "xfb01", "fb01x", ""]
        {
            assert!(!is_campaign(code), "{code}");
        }
    }

    #[test]
    fn an_account_nobody_named_is_named_after_its_address_and_that_name_is_not_one_given() {
        assert_eq!(address_name("luz.rojas+aule@example.org"), "luz.rojas+aule");
        let long = format!("{}@example.org", "a".repeat(200));
        assert_eq!(address_name(&long), "a".repeat(MAX_NAME_CHARS));
        // Nobody gave the name an account took from its address, cut or not.
        assert_eq!(given_name("luz.rojas+aule", "luz.rojas+aule@example.org"), None);
        assert_eq!(given_name(&address_name(&long), &long), None);
        // Any other name was given, the same letters in capitals too.
        assert_eq!(given_name("Luz Rojas", "luz.rojas@example.org"), Some("Luz Rojas"));
        assert_eq!(given_name("Luz", "luz@example.org"), Some("Luz"));
        assert_eq!(given_name("luz", "luz.rojas@example.org"), Some("luz"));
    }

    #[test]
    fn a_code_only_matches_for_the_address_it_was_sent_to() {
        assert_eq!(code_hash("a@example.org", "123456"), code_hash("a@example.org", "123456"));
        assert_ne!(code_hash("a@example.org", "123456"), code_hash("b@example.org", "123456"));
    }

    #[test]
    fn the_message_is_in_the_guardians_language() {
        assert!(texts("en", "123456").0.starts_with("123456 is your"));
        assert!(texts("es", "123456").1.contains("123456"));
        assert!(texts("fr", "1").0.contains("código"));
    }

    #[test]
    fn the_message_says_the_code_comes_every_time_and_is_not_a_password() {
        // AUL-10, feedback from the pilot: the code was taken for a password to keep.
        assert!(texts("es", "123456").1.contains(
            "\n\nTe enviamos un código cada vez que entras. No es una contraseña: no tienes que recordarlo ni crear una.\n\n"
        ));
        assert!(texts("en", "123456").1.contains(
            "\n\nWe send you a code every time you sign in. It is not a password: you do not need to remember it or create one.\n\n"
        ));
    }
}
