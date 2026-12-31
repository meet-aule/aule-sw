//! Reminders of a class in the browsers their guardians asked for them in,
//! by the Web Push standard (RFC 8030) and a key of the platform's own (VAPID,
//! RFC 8292), with no service in between.
//!
//! The push is empty. It wakes the page's service worker, which has the words:
//! nothing of a family passes through the browser maker's service.

use std::time::Duration;

use async_trait::async_trait;
use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use base64::Engine;
use base64::prelude::{BASE64_STANDARD, BASE64_URL_SAFE_NO_PAD};
use jsonwebtoken::{Algorithm, EncodingKey, Header};
use reqwest::Url;
use reqwest::header::AUTHORIZATION;
use reqwest::redirect::Policy;
use sea_orm::{ColumnTrait, DatabaseConnection, DbErr, EntityTrait, QueryFilter, QuerySelect, QueryTrait};
use serde_json::json;
use uuid::Uuid;

use super::{Delivery, PushError};
use crate::entity::{guardian, push_token};

/// The platform's name for a browser in `push_tokens`, whose token is the
/// address its push service gave it.
pub const PLATFORM: &str = "web";
/// How long a signature serves: the push services take up to a day.
const SIGNED_FOR: i64 = 12 * 60 * 60;

#[async_trait]
pub trait Browsers: Send + Sync {
    /// The key a browser subscribes with, as the page takes it.
    fn public_key(&self) -> &str;
    /// Wakes the page's service worker in this browser. One that cannot be
    /// reached within `lifetime` is not woken later.
    async fn wake(&self, address: &str, lifetime: Duration) -> Result<Delivery, PushError>;
}

/// A browser's address, where it is one of the push services the browsers use.
/// The address comes from whoever registers it: any other would have the
/// platform call a server of their choice.
pub fn address(token: &str) -> Option<Url> {
    let url = Url::parse(token).ok()?;
    let host = url.host_str()?;
    let known = ["fcm.googleapis.com", "updates.push.services.mozilla.com"].contains(&host)
        || [".push.apple.com", ".notify.windows.com"].iter().any(|service| host.ends_with(service));
    let plain = url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none();
    (known && plain).then_some(url)
}

pub struct WebPush {
    client: reqwest::Client,
    key: EncodingKey,
    public_key: String,
    /// Where the push services can reach whoever sends.
    contact: String,
}

impl WebPush {
    /// `key` is a P-256 private key in PKCS#8, as DER in base64.
    pub fn new(key: &str, contact: &str) -> Result<Self, PushError> {
        let unread = || PushError("the key for browsers could not be read".into());
        let der = BASE64_STANDARD.decode(key.trim()).map_err(|_| unread())?;
        let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &der).map_err(|_| unread())?;
        let client = reqwest::Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|error| PushError(error.to_string()))?;
        Ok(Self {
            client,
            key: EncodingKey::from_ec_der(&der),
            public_key: BASE64_URL_SAFE_NO_PAD.encode(pair.public_key().as_ref()),
            contact: contact.to_string(),
        })
    }

    /// What tells a push service that the push is from whom the browser subscribed to.
    fn authorization(&self, address: &Url, now: i64) -> Result<String, PushError> {
        let claims = json!({
            "aud": address.origin().ascii_serialization(),
            "exp": now + SIGNED_FOR,
            "sub": self.contact,
        });
        let token = jsonwebtoken::encode(&Header::new(Algorithm::ES256), &claims, &self.key)
            .map_err(|error| PushError(error.to_string()))?;
        Ok(format!("vapid t={token}, k={}", self.public_key))
    }
}

#[async_trait]
impl Browsers for WebPush {
    fn public_key(&self) -> &str {
        &self.public_key
    }

    async fn wake(&self, token: &str, lifetime: Duration) -> Result<Delivery, PushError> {
        let Some(address) = address(token) else { return Ok(Delivery::Gone) };
        let authorization = self.authorization(&address, crate::when::now().unix_timestamp())?;
        let response = self
            .client
            .post(address)
            .header(AUTHORIZATION, authorization)
            .header("TTL", lifetime.as_secs())
            .header("Urgency", "high")
            .header("Content-Length", 0)
            .send()
            .await
            .map_err(|error| PushError(error.without_url().to_string()))?;
        match response.status().as_u16() {
            200..=299 => Ok(Delivery::Sent),
            404 | 410 => Ok(Delivery::Gone),
            status => Err(PushError(format!("the browser's push service answered {status}"))),
        }
    }
}

/// The browsers of this family's guardians that asked for the reminders.
pub async fn of_family(db: &DatabaseConnection, family_id: Uuid) -> Result<Vec<String>, DbErr> {
    let guardians = guardian::Entity::find()
        .select_only()
        .column(guardian::Column::Id)
        .filter(guardian::Column::FamilyId.eq(family_id))
        .into_query();
    push_token::Entity::find()
        .select_only()
        .column(push_token::Column::Token)
        .filter(push_token::Column::Platform.eq(PLATFORM))
        .filter(push_token::Column::GuardianId.in_subquery(guardians))
        .into_tuple()
        .all(db)
        .await
}

/// Wakes these browsers, and forgets those whose guardian took the permission back.
pub async fn wake_all(
    db: &DatabaseConnection,
    browsers: &dyn Browsers,
    addresses: &[String],
    lifetime: Duration,
) -> Result<(), DbErr> {
    for address in addresses {
        match browsers.wake(address, lifetime).await {
            Ok(Delivery::Sent) => {}
            Ok(Delivery::Gone) => {
                push_token::Entity::delete_by_id(address.clone()).exec(db).await?;
            }
            // The class is soon, so it is not tried again.
            Err(error) => tracing::warn!(%error, "a browser was not reminded of a class"),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use aws_lc_rs::rand::SystemRandom;
    use jsonwebtoken::{DecodingKey, Validation};
    use serde_json::Value;

    use super::*;

    #[test]
    fn only_a_browsers_push_service_is_an_address() {
        for good in [
            "https://fcm.googleapis.com/fcm/send/abc:123",
            "https://updates.push.services.mozilla.com/wpush/v2/abc",
            "https://web.push.apple.com/abc",
            "https://wns2-bl2p.notify.windows.com/w/?token=abc",
        ] {
            assert!(address(good).is_some(), "{good}");
        }
        for bad in [
            "abc",
            "http://fcm.googleapis.com/fcm/send/abc",
            "https://fcm.googleapis.com:8443/fcm/send/abc",
            "https://ana:key@fcm.googleapis.com/fcm/send/abc",
            "https://fcm.googleapis.com.example.org/abc",
            "https://example.org/?https://web.push.apple.com/abc",
            "https://push.apple.com.example.org/abc",
            "https://evilpush.apple.com/abc",
            "https://127.0.0.1/abc",
            "https://localhost/abc",
        ] {
            assert!(address(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn a_push_is_signed_for_its_service_alone_with_the_key_the_page_subscribes_with() {
        let der =
            EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new()).unwrap();
        let push = WebPush::new(&BASE64_STANDARD.encode(der.as_ref()), "https://example.org").unwrap();
        let public = BASE64_URL_SAFE_NO_PAD.decode(push.public_key()).unwrap();
        assert_eq!((public.len(), public[0]), (65, 4), "a point as the browsers take it");

        let now = crate::when::now().unix_timestamp();
        let signed = push.authorization(&address("https://web.push.apple.com/abc").unwrap(), now).unwrap();
        let (token, key) = signed.strip_prefix("vapid t=").unwrap().split_once(", k=").unwrap();
        assert_eq!(key, push.public_key());
        let mut check = Validation::new(Algorithm::ES256);
        check.set_audience(&["https://web.push.apple.com"]);
        let read =
            jsonwebtoken::decode::<Value>(token, &DecodingKey::from_ec_der(&public), &check).unwrap().claims;
        assert_eq!(read["sub"], "https://example.org");
        assert!(read["exp"].as_i64().unwrap() - now <= 24 * 60 * 60);

        assert!(WebPush::new("not a key", "https://example.org").is_err());
        assert!(WebPush::new("", "https://example.org").is_err());
    }
}
