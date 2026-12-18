//! Where a session is operated from: its surface, a web page or an Aule device.
//!
//! The route that opens a session sets it, once: `POST /v1/sessions` opens a
//! web session, whoever calls it and whatever its body says, and a device's
//! signed `POST /ota/session` a device's, the only route that links a device
//! to the session it opens (`sessions::open_session`). A session keeps its
//! surface as that link, so no request and no control on a page changes it.
//! The agent is told it in the session's dispatch, as `surface`.
//!
//! What a session may do follows from what its surface can do, and only here
//! is a surface turned into what it can do: the rest of the platform asks for
//! a capability, never whether a session is a device's. The names and the
//! capabilities are those of `contracts/session/surfaces.json`.

use uuid::Uuid;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Surface {
    /// A web page: the family's page in a browser, on a phone's home screen
    /// or in the browser the family's app opens.
    Web,
    /// An Aule device, signed in with its own key.
    Device,
}

impl Surface {
    /// Every surface, as the contract lists them.
    pub const ALL: [Self; 2] = [Self::Web, Self::Device];

    /// The surface of a session opened by this device, or by none.
    pub fn opened_by(device_id: Option<Uuid>) -> Self {
        if device_id.is_some() { Self::Device } else { Self::Web }
    }

    /// Its name, as the contract and the dispatch write it.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Web => "web",
            Self::Device => "device",
        }
    }

    /// Whether the learner has a screen to accept, decline and end a voice handoff.
    pub fn teacher_handoff(self) -> bool {
        matches!(self, Self::Web)
    }

    /// Whether the student can show the tutor something with a camera, such
    /// as their homework: a page can, and a device has none.
    pub fn camera(self) -> bool {
        match self {
            Self::Web => true,
            Self::Device => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Map, Value, json};

    use super::*;

    #[test]
    fn the_surfaces_and_what_each_can_do_are_the_contracts() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../contracts/session/surfaces.json");
        let contract: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let surfaces: Map<String, Value> = Surface::ALL
            .into_iter()
            .map(|surface| {
                (
                    surface.as_str().to_string(),
                    json!({ "camera": surface.camera(), "teacher_handoff": surface.teacher_handoff() }),
                )
            })
            .collect();
        assert_eq!(contract, json!({ "surfaces": surfaces }));
    }

    #[test]
    fn a_session_is_a_devices_only_when_a_device_opened_it() {
        assert_eq!(Surface::opened_by(None), Surface::Web);
        assert_eq!(Surface::opened_by(Some(Uuid::nil())), Surface::Device);
        assert!(Surface::Web.camera() && !Surface::Device.camera());
    }
}
