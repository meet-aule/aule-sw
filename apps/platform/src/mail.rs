//! Sending email: sign-in codes and notices to guardians.

use async_trait::async_trait;
use lettre::message::header::ContentType;
use lettre::message::header::{HeaderName, HeaderValue};
use lettre::message::{Mailbox, MultiPart, SinglePart};
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

use crate::config::Mail;

#[derive(Debug, thiserror::Error)]
#[error("the email could not be sent: {0}")]
pub struct MailError(pub String);

#[async_trait]
pub trait Mailer: Send + Sync {
    async fn send(&self, to: &str, subject: &str, body: &str) -> Result<(), MailError>;

    async fn send_notice(
        &self,
        to: &str,
        subject: &str,
        body: &str,
        links: &NoticeLinks,
    ) -> Result<(), MailError> {
        self.send(to, subject, &links.under(body)).await
    }
}

pub struct SmtpMailer {
    transport: AsyncSmtpTransport<Tokio1Executor>,
    from: Mailbox,
}

impl SmtpMailer {
    pub fn new(settings: &Mail) -> Result<Self, MailError> {
        let transport = AsyncSmtpTransport::<Tokio1Executor>::from_url(&settings.smtp_url)
            // The URL holds the password, so the error is not passed on.
            .map_err(|_| MailError("AULE_SMTP_URL is not a usable SMTP URL".into()))?
            .build();
        let from = settings.from.parse().map_err(|_| MailError("AULE_MAIL_FROM is not an address".into()))?;
        Ok(Self { transport, from })
    }
}

/// The colors of a mail's one button.
#[derive(Clone, Copy)]
pub struct Button {
    background: &'static str,
    text: &'static str,
}

impl Button {
    pub const INK: Self = Self { background: "#242521", text: "#f5f4ed" };
    /// The copper of the page's own buttons.
    pub const COPPER: Self = Self { background: "#9d5f33", text: "#fffefa" };
}

/// A small link under the button.
pub struct Link {
    pub label: String,
    pub url: String,
}

/// Links are built by the platform, never taken from a child's words.
pub struct NoticeLinks {
    pub language: String,
    /// Where the mail's one button goes: Aule, or a page of it.
    pub app: String,
    /// The button's words, when it does not just open Aule.
    pub label: Option<String>,
    pub button: Button,
    /// What else the family can do about it, before the way out.
    pub also: Option<Link>,
    /// The way out of these mails, in the mail and in its headers.
    pub unsubscribe: String,
    /// Its words, when it is not the way out of every notice.
    pub unsubscribe_label: Option<String>,
}

impl NoticeLinks {
    fn label(&self) -> &str {
        match (&self.label, self.language.as_str()) {
            (Some(label), _) => label,
            (None, "en") => "Open Aule",
            (None, _) => "Abrir Aule",
        }
    }

    /// The small links, each one's words and where it goes: the way out last.
    fn small(&self) -> Vec<(&str, &str)> {
        let way_out: &str = match (&self.unsubscribe_label, self.language.as_str()) {
            (Some(label), _) => label,
            (None, "en") => "Unsubscribe from email notices",
            (None, _) => "Dejar de recibir avisos por correo",
        };
        let also = self.also.iter().map(|link| (link.label.as_str(), link.url.as_str()));
        also.chain([(way_out, self.unsubscribe.as_str())]).collect()
    }

    /// The plain text of a notice: its body, then the links.
    fn under(&self, body: &str) -> String {
        let action = self.label.as_deref().unwrap_or("Aule");
        let small: String = self.small().iter().map(|(label, url)| format!("\n{label}: {url}")).collect();
        format!("{body}\n\n{action}: {}{small}", self.app)
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

/// Table layout and inline styles work without scripts, remote fonts or tracking pixels.
pub fn html(subject: &str, body: &str, links: Option<&NoticeLinks>) -> String {
    let subject = escape(subject);
    let paragraphs = body
        .split("\n\n")
        .map(|text| {
            format!(
                "<p style=\"margin:0 0 20px;font:17px/1.65 Arial,sans-serif;color:#33352f\">{}</p>",
                escape(text).replace('\n', "<br>")
            )
        })
        .collect::<String>();
    let (language, actions) = links.map_or(("und", String::new()), |links| {
        let language = if links.language == "en" { "en" } else { "es" };
        let Button { background, text } = links.button;
        let small: Vec<String> = links
            .small()
            .iter()
            .map(|(label, url)| {
                format!(
                    r#"<a href="{}" style="color:#5d6058;font:13px/1.6 Arial,sans-serif;text-decoration:underline">{}</a>"#,
                    escape(url),
                    escape(label)
                )
            })
            .collect();
        let actions = format!(
            r#"<p style="margin:28px 0"><a href="{}" style="display:inline-block;background:{background};color:{text};padding:15px 24px;border-radius:10px;text-decoration:none;font:16px Arial,sans-serif">{}</a></p><hr style="border:0;border-top:1px solid #deddd5;margin:32px 0"><p style="margin:0">{}</p>"#,
            escape(&links.app),
            escape(links.label()),
            small.join(r#"</p><p style="margin:6px 0 0">"#)
        );
        (language, actions)
    });
    format!(
        r#"<!doctype html><html lang="{language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{subject}</title></head><body style="margin:0;background:#f5f4ed"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f4ed"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px"><tr><td style="padding:24px 20px;font:bold 34px Georgia,serif;color:#242521">Aule</td></tr><tr><td style="background:#fffef9;border-radius:16px;padding:32px 24px"><h1 style="margin:0 0 24px;font:30px/1.2 Georgia,serif;color:#242521">{subject}</h1>{paragraphs}{actions}</td></tr></table></td></tr></table></body></html>"#
    )
}

fn message(
    from: &Mailbox,
    to: &str,
    subject: &str,
    body: &str,
    links: Option<&NoticeLinks>,
) -> Result<Message, MailError> {
    let mut builder = Message::builder()
        .from(from.clone())
        .to(to.parse().map_err(|_| MailError("the recipient is not an address".into()))?)
        .subject(subject);
    let text = if let Some(links) = links {
        builder = builder
            .raw_header(HeaderValue::new(
                HeaderName::new_from_ascii_str("List-Unsubscribe"),
                format!("<{}>", links.unsubscribe),
            ))
            .raw_header(HeaderValue::new(
                HeaderName::new_from_ascii_str("List-Unsubscribe-Post"),
                "List-Unsubscribe=One-Click".into(),
            ));
        links.under(body)
    } else {
        body.to_string()
    };
    builder
        .multipart(
            MultiPart::alternative()
                .singlepart(SinglePart::builder().header(ContentType::TEXT_PLAIN).body(text))
                .singlepart(
                    SinglePart::builder().header(ContentType::TEXT_HTML).body(html(subject, body, links)),
                ),
        )
        .map_err(|error| MailError(error.to_string()))
}

#[async_trait]
impl Mailer for SmtpMailer {
    async fn send(&self, to: &str, subject: &str, body: &str) -> Result<(), MailError> {
        let message = message(&self.from, to, subject, body, None)?;
        self.transport.send(message).await.map_err(|error| MailError(error.to_string()))?;
        Ok(())
    }

    async fn send_notice(
        &self,
        to: &str,
        subject: &str,
        body: &str,
        links: &NoticeLinks,
    ) -> Result<(), MailError> {
        let message = message(&self.from, to, subject, body, Some(links))?;
        self.transport.send(message).await.map_err(|error| MailError(error.to_string()))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mail_says_its_body_is_utf8() {
        let from: Mailbox = "Aule <hola@meetaule.com>".parse().unwrap();
        let sent = message(&from, "familia@example.com", "Tu código", "Tu código es 123456", None).unwrap();
        let raw = String::from_utf8(sent.formatted()).unwrap().to_lowercase();
        assert!(raw.contains("content-type: text/plain; charset=utf-8"), "{raw}");
    }
    #[test]
    fn html_escapes_child_text_and_only_notices_offer_unsubscribe() {
        let from: Mailbox = "Aule <admin@example.org>".parse().unwrap();
        let text = "A <script>alert(1)</script> & an answer.\n\nNext paragraph.";
        let safe = html("<img src=x>", text, None);
        assert!(!safe.contains("<script>"));
        assert!(!safe.contains("<img"));
        assert!(safe.contains("&lt;script&gt;"));
        let code = message(&from, "family@example.org", "Sign in", "123456", None).unwrap();
        let raw = String::from_utf8(code.formatted()).unwrap();
        assert!(raw.contains("multipart/alternative"));
        assert!(raw.contains("text/plain; charset=utf-8"));
        assert!(raw.contains("text/html; charset=utf-8"));
        assert!(!raw.contains("List-Unsubscribe"));
        let mut links = NoticeLinks {
            language: "en".into(),
            app: "https://example.org/session/".into(),
            label: None,
            button: Button::INK,
            also: None,
            unsubscribe: "https://example.org/session/unsubscribe?token=test".into(),
            unsubscribe_label: None,
        };
        let notice = message(&from, "family@example.org", "Session", text, Some(&links)).unwrap();
        let raw = String::from_utf8(notice.formatted()).unwrap();
        assert!(raw.contains("List-Unsubscribe: <https://example.org/session/unsubscribe?token=test>"));
        assert!(raw.contains("List-Unsubscribe-Post: List-Unsubscribe=One-Click"));
        assert!(html("Session", text, Some(&links)).contains("<html lang=\"en\">"));
        let page = html("Session", text, Some(&links));
        assert!(page.contains(">Unsubscribe from email notices</a>"));
        assert!(!page.contains("border:1px solid #77796e"));
        assert!(!page.contains("stay active"));
        assert_eq!(page.matches(">Aule<").count(), 1, "the brand once, above the card");
        // The one button opens Aule, unless the notice names another page of it.
        assert!(
            page.contains(r#"<a href="https://example.org/session/" "#) && page.contains(">Open Aule</a>")
        );
        links.app = "https://example.org/session/?billing=return".into();
        links.label = Some("View plan".into());
        let page = html("Trial", text, Some(&links));
        assert!(page.contains(r#"<a href="https://example.org/session/?billing=return" "#), "{page}");
        assert!(page.contains(">View plan</a>") && !page.contains("Open Aule"));
        assert!(links.under(text).contains("\n\nView plan: https://example.org/session/?billing=return\n"));
    }

    #[test]
    fn a_notice_may_have_a_button_of_its_own_color_and_two_small_links() {
        let mut links = NoticeLinks {
            language: "es".into(),
            app: "https://example.org/session/".into(),
            label: None,
            button: Button::INK,
            also: None,
            unsubscribe: "https://example.org/session/unsubscribe?token=test".into(),
            unsubscribe_label: None,
        };
        let page = html("Aviso", "Texto.", Some(&links));
        assert!(page.contains("background:#242521;color:#f5f4ed;"), "{page}");
        assert_eq!(page.matches("text-decoration:underline").count(), 1, "{page}");

        links.button = Button::COPPER;
        links.also = Some(Link {
            label: "Cambiar los días".into(),
            url: "https://example.org/session/?page=days&student=1".into(),
        });
        links.unsubscribe.push_str("&for=classes");
        links.unsubscribe_label = Some("No recordarme las clases".into());
        let page = html("Aviso", "Texto.", Some(&links));
        assert!(
            page.contains("background:#9d5f33;color:#fffefa;") && !page.contains("#242521;color"),
            "{page}"
        );
        let small: Vec<&str> = page.split("text-decoration:underline\">").skip(1).collect();
        assert_eq!(small.len(), 2, "{page}");
        assert!(small[0].starts_with("Cambiar los días</a>"), "{page}");
        assert!(small[1].starts_with("No recordarme las clases</a>"), "{page}");
        assert!(page.contains("?page=days&amp;student=1\"") && page.contains("&amp;for=classes\""), "{page}");
        assert_eq!(
            links.under("Texto."),
            "Texto.\n\nAule: https://example.org/session/\n\
             Cambiar los días: https://example.org/session/?page=days&student=1\n\
             No recordarme las clases: https://example.org/session/unsubscribe?token=test&for=classes"
        );
        // A mail program's own button takes the same way out.
        let from: Mailbox = "Aule <admin@example.org>".parse().unwrap();
        let sent = message(&from, "family@example.org", "Aviso", "Texto.", Some(&links)).unwrap();
        let header = sent.headers().get_raw("List-Unsubscribe").unwrap();
        assert_eq!(header, "<https://example.org/session/unsubscribe?token=test&for=classes>");
    }
}
