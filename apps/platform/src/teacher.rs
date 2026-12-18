//! Live voice handoff. Only a signed-in teacher can invite and only the existing
//! session agent can accept after the linked learner agrees. The teacher never
//! receives a LiveKit token. Audio is transient and cannot be replayed.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::State;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use sea_orm::EntityTrait;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::auth::{Agent, Input, TeamMember};
use crate::entity::session;
use crate::error::{ApiError, ApiResult};
use crate::families::current_consent;
use crate::state::AppState;

const LEASE: Duration = Duration::from_secs(9);
const INVITE: Duration = Duration::from_secs(40);
const TRANSIT: Duration = Duration::from_secs(4);
const SAMPLES: usize = 16_000 * 10;
pub const BODY_BYTES: usize = (2 * SAMPLES).div_ceil(3) * 4 + 256;
const STALE: ApiError = ApiError::Conflict("voice handoff no longer available");

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    Invite { offer: Uuid },
    Poll { call: Option<Uuid> },
    Accept { call: Uuid },
    Leave { call: Uuid },
    Voice { call: Uuid, audio: String },
}

impl Action {
    fn call(&self) -> Option<Uuid> {
        match self {
            Self::Invite { .. } => None,
            Self::Poll { call } => *call,
            Self::Accept { call } | Self::Leave { call } | Self::Voice { call, .. } => Some(*call),
        }
    }

    fn validate(&self) -> ApiResult<()> {
        if let Self::Voice { audio, .. } = self {
            let valid = audio.len() < BODY_BYTES
                && STANDARD
                    .decode(audio)
                    .is_ok_and(|pcm| (2..=2 * SAMPLES).contains(&pcm.len()) && pcm.len().is_multiple_of(2));
            if !valid {
                return Err(ApiError::bad_request("invalid audio"));
            }
        }
        Ok(())
    }
}

#[derive(Clone, Default)]
pub struct Calls(Arc<Mutex<HashMap<Uuid, Lesson>>>);

struct Lesson {
    offer: Uuid,
    agent_until: Instant,
    call: Option<Call>,
}

// One short-lived slot per direction. A poll consumes the phrase once.
// No history, disk, database, logging or value in an error response.
struct Phrase {
    audio: String,
    until: Instant,
}

struct Call {
    id: Uuid,
    owner: Uuid,
    login: String,
    until: Instant,
    pending_until: Option<Instant>,
    to_agent: Option<Phrase>,
    to_teacher: Option<Phrase>,
}

impl Lesson {
    fn expire(&mut self, now: Instant) {
        let Some(call) = &mut self.call else { return };
        if call.until <= now || call.pending_until.is_some_and(|end| end <= now) {
            self.call = None;
            return;
        }
        call.to_agent.take_if(|phrase| phrase.until <= now);
        call.to_teacher.take_if(|phrase| phrase.until <= now);
    }

    fn exchange(&mut self, who: Option<&TeamMember>, action: Action, now: Instant) -> ApiResult<Value> {
        let teacher = who.is_some();
        if !teacher {
            self.agent_until = now + LEASE;
        }
        if let (Some(member), Action::Invite { offer }) = (who, &action) {
            if self.call.is_some() || self.offer != *offer {
                return Err(STALE);
            }
            self.offer = Uuid::new_v4();
            let id = Uuid::new_v4();
            self.call = Some(Call {
                id,
                owner: member.guardian_id,
                login: member.token_hash.clone(),
                pending_until: Some(now + INVITE),
                until: now + LEASE,
                to_agent: None,
                to_teacher: None,
            });
            return Ok(json!({"state":"pending","call":id}));
        }
        let idle = json!({"state":"idle"});
        let Some(call) = &mut self.call else {
            return if teacher { Err(STALE) } else { Ok(idle) };
        };
        if let Some(member) = who
            && (call.owner != member.guardian_id || member.token_hash != call.login)
        {
            return Err(STALE);
        }
        if action.call() != Some(call.id) {
            // An agent can discover an invitation, never inherit a live call.
            if teacher || !matches!(action, Action::Poll { call: None }) {
                return Err(STALE);
            }
            if call.pending_until.is_none() {
                self.call = None;
                return Ok(idle);
            }
        }
        let mut audio = None;
        match action {
            Action::Leave { .. } => {
                self.call = None;
                return Ok(idle);
            }
            Action::Accept { .. } if !teacher && call.pending_until.is_some() => {
                call.pending_until = None;
            }
            Action::Poll { .. } => {
                if teacher {
                    call.until = now + LEASE;
                }
                let slot = if teacher { &mut call.to_teacher } else { &mut call.to_agent };
                audio = slot.take().map(|phrase| phrase.audio);
            }
            Action::Voice { audio, .. } if call.pending_until.is_none() => {
                let slot = if teacher { &mut call.to_agent } else { &mut call.to_teacher };
                if slot.is_some() {
                    return Err(ApiError::Conflict("previous phrase still in transit"));
                }
                *slot = Some(Phrase { audio, until: now + TRANSIT });
            }
            _ => return Err(STALE),
        }
        let status = if call.pending_until.is_some() { "pending" } else { "active" };
        let mut answer = json!({"state":status,"call":call.id});
        if let Some(pcm) = audio {
            answer["audio"] = json!(pcm);
        }
        Ok(answer)
    }
}

impl Calls {
    fn with<T>(&self, now: Instant, f: impl FnOnce(&mut HashMap<Uuid, Lesson>) -> T) -> T {
        let mut lessons = self.0.lock().unwrap_or_else(|poison| poison.into_inner());
        lessons.retain(|_, lesson| {
            lesson.expire(now);
            lesson.agent_until > now
        });
        f(&mut lessons)
    }

    pub fn offer(&self, session: Uuid) -> Option<Uuid> {
        self.with(Instant::now(), |lessons| {
            let lesson = lessons.get(&session)?;
            lesson.call.is_none().then_some(lesson.offer)
        })
    }

    fn session_for(&self, member: &TeamMember, action: &Action, now: Instant) -> ApiResult<Uuid> {
        self.with(now, |lessons| {
            lessons
                .iter()
                .find_map(|(id, lesson)| {
                    let matches = match (action, &lesson.call) {
                        (Action::Invite { offer }, None) => *offer == lesson.offer,
                        (_, Some(call)) => {
                            action.call() == Some(call.id)
                                && member.guardian_id == call.owner
                                && member.token_hash == call.login
                        }
                        _ => false,
                    };
                    matches.then_some(*id)
                })
                .ok_or(STALE)
        })
    }

    fn exchange(
        &self,
        id: Uuid,
        member: Option<&TeamMember>,
        action: Action,
        now: Instant,
    ) -> ApiResult<Value> {
        action.validate()?;
        self.with(now, |lessons| {
            if member.is_none() && matches!(action, Action::Poll { call: None }) {
                lessons.entry(id).or_insert_with(|| Lesson {
                    offer: Uuid::new_v4(),
                    agent_until: now + LEASE,
                    call: None,
                });
            }
            if let Some(member) = member
                && matches!(action, Action::Invite { .. })
                && lessons.values().any(|l| l.call.as_ref().is_some_and(|c| c.owner == member.guardian_id))
            {
                return Err(STALE);
            }
            lessons.get_mut(&id).ok_or(STALE)?.exchange(member, action, now)
        })
    }

    fn forget(&self, id: Uuid) {
        self.with(Instant::now(), |lessons| lessons.remove(&id));
    }

    fn reap(&self, id: Uuid, call: Uuid) {
        let calls = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(1)).await;
                let live = calls.with(Instant::now(), |lessons| {
                    lessons.get(&id).and_then(|lesson| lesson.call.as_ref()).is_some_and(|c| c.id == call)
                });
                if !live {
                    break;
                }
            }
        });
    }
}

async fn eligible(state: &AppState, session: &crate::auth::Session) -> ApiResult<()> {
    if session.status == "active"
        && session.audience == "child"
        && session.surface.teacher_handoff()
        && !session.first_session
        && !state.config.teacher_emails.is_empty()
        && let Some(child) = session.child_id
        && current_consent(&state.db, child).await?["voice"]
    {
        return Ok(());
    }
    state.teachers.forget(session.id);
    Err(STALE)
}

pub async fn console(
    member: TeamMember,
    State(state): State<AppState>,
    Input(action): Input<Action>,
) -> ApiResult<Json<Value>> {
    if !state.config.teacher_emails.contains(&member.email) {
        return Err(ApiError::Forbidden("teacher access required"));
    }
    let id = state.teachers.session_for(&member, &action, Instant::now())?;
    let row = session::Entity::find_by_id(id).one(&state.db).await?.ok_or(STALE)?;
    eligible(&state, &row.into()).await?;
    let invite = matches!(action, Action::Invite { .. });
    let value = state.teachers.exchange(id, Some(&member), action, Instant::now())?;
    if invite && let Some(call) = value["call"].as_str().and_then(|s| s.parse().ok()) {
        state.teachers.reap(id, call);
    }
    Ok(Json(value))
}

pub async fn agent(
    Agent(session): Agent,
    State(state): State<AppState>,
    Input(action): Input<Action>,
) -> ApiResult<Json<Value>> {
    eligible(&state, &session).await?;
    Ok(Json(state.teachers.exchange(session.id, None, action, Instant::now())?))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Synthetic login and PCM. The clock is an input to the in-memory exchange.
    fn teacher() -> TeamMember {
        TeamMember {
            guardian_id: Uuid::new_v4(),
            email: "teacher@example.org".into(),
            token_hash: "synthetic".into(),
            recent: true,
        }
    }

    fn offer(calls: &Calls, lesson: Uuid, now: Instant) -> Uuid {
        calls.exchange(lesson, None, Action::Poll { call: None }, now).unwrap();
        calls.offer(lesson).unwrap()
    }

    fn request(calls: &Calls, lesson: Uuid, t: &TeamMember, now: Instant) -> Uuid {
        let action = Action::Invite { offer: offer(calls, lesson, now) };
        let pending = calls.exchange(lesson, Some(t), action, now).unwrap();
        pending["call"].as_str().unwrap().parse().unwrap()
    }

    #[test]
    fn voice_is_one_complete_bounded_mono_buffer() {
        let check = |audio| Action::Voice { call: Uuid::new_v4(), audio }.validate();
        for bad in ["", "!!!!", "AA==", "AAAA", "AAABAA==\n"] {
            assert!(check(bad.to_owned()).is_err());
        }
        assert!(check(STANDARD.encode([0, 0])).is_ok());
        assert!(check(STANDARD.encode(vec![0; SAMPLES * 2])).is_ok());
        assert!(check(STANDARD.encode(vec![0; SAMPLES * 2 + 2])).is_err());
    }

    #[test]
    fn a_login_cannot_lead_two_lessons_or_replay_an_offer() {
        let calls = Calls::default();
        let now = Instant::now();
        let student = Uuid::new_v4();
        let other = Uuid::new_v4();
        let mut t = teacher();
        let original = offer(&calls, student, now);
        let call = request(&calls, student, &t, now);
        let second = offer(&calls, other, now);
        assert!(calls.exchange(other, Some(&t), Action::Invite { offer: second }, now).is_err());
        t.token_hash = "different".into();
        assert!(calls.exchange(student, Some(&t), Action::Leave { call }, now).is_err());
        calls.exchange(student, None, Action::Leave { call }, now).unwrap();
        assert!(calls.exchange(student, Some(&t), Action::Invite { offer: original }, now).is_err());
        assert!(
            calls.exchange(student, None, Action::Accept { call }, now).is_ok_and(|r| r["state"] == "idle")
        );
        assert_ne!(calls.offer(student), Some(original));
    }

    #[test]
    fn a_late_poll_drops_the_phrase_and_a_restarted_agent_drops_the_call() {
        let calls = Calls::default();
        let now = Instant::now();
        let lesson = Uuid::new_v4();
        let t = teacher();
        let call = request(&calls, lesson, &t, now);
        let voice = || Action::Voice { call, audio: "AAA=".into() };
        let poll = || Action::Poll { call: Some(call) };
        calls.exchange(lesson, None, Action::Accept { call }, now).unwrap();
        assert!(calls.exchange(lesson, None, Action::Accept { call }, now).is_err());
        calls.exchange(lesson, Some(&t), voice(), now).unwrap();
        assert!(calls.exchange(lesson, Some(&t), voice(), now).is_err());
        let late = now + TRANSIT;
        let answer = calls.exchange(lesson, None, poll(), late).unwrap();
        assert!(answer.get("audio").is_none());
        calls.exchange(lesson, None, voice(), late).unwrap();
        let reply = calls.exchange(lesson, None, Action::Poll { call: None }, late).unwrap();
        assert_eq!(reply, json!({"state":"idle"}));
        assert!(calls.exchange(lesson, Some(&t), poll(), late).is_err());
    }

    #[test]
    fn losing_either_side_or_letting_the_prompt_expire_releases_the_class() {
        for who in [0, 1, 2] {
            let calls = Calls::default();
            let now = Instant::now();
            let lesson = Uuid::new_v4();
            let t = teacher();
            let call = request(&calls, lesson, &t, now);
            let poll = || Action::Poll { call: Some(call) };
            for seconds in 1..=40 {
                let at = now + Duration::from_secs(seconds);
                if who != 0 {
                    let _ = calls.exchange(lesson, Some(&t), poll(), at);
                }
                if who != 1 {
                    let _ = calls.exchange(lesson, None, poll(), at);
                }
                let end = if who == 2 { INVITE } else { LEASE };
                assert_eq!(calls.session_for(&t, &poll(), at).is_ok(), at < now + end);
            }
        }
    }
}
