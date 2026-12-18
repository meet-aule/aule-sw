# A human teacher by voice

A teacher on the team can ask to lead one running web lesson. The learner decides
whether to let the teacher in. A request does not pause the tutor, release the
student's microphone or reveal past conversation. Only a console sign-in for a
designated teacher can hold a call. A family sign-in, operator token and device
are ineligible. The student's voice permission must still be current.

## Control

All IDs below are synthetic. Only the platform sees the mapping to a session.
The agent makes an eligible lesson available by polling. The console's live list
may then include a single-use `teacher_offer` such as
`11111111-1111-4111-8111-111111111111`. This is neither a session ID nor a
room credential. Use POST JSON throughout. The API exchanges use the same
authentication as the other console and agent routes.

| Caller | Example input | Example reply |
| --- | --- | --- |
| Console, `/v1/admin/teacher` | `{"action":"invite","offer":"11111111-1111-4111-8111-111111111111"}` | `{"state":"pending","call":"22222222-2222-4222-8222-222222222222"}` |
| Agent, `/v1/agent/session/teacher` | `{"action":"poll"}` | `{"state":"pending","call":"22222222-2222-4222-8222-222222222222"}` |
| Learner, LiveKit RPC `teacher_handoff` to the agent | `{"action":"accept","call":"22222222-2222-4222-8222-222222222222"}` | `ok` |
| Agent, only after local acceptance | `{"action":"accept","call":"22222222-2222-4222-8222-222222222222"}` | `{"state":"active","call":"22222222-2222-4222-8222-222222222222"}` |
| Console or agent | `{"action":"poll","call":"22222222-2222-4222-8222-222222222222"}` | `{"state":"active","call":"22222222-2222-4222-8222-222222222222"}` |
| Either party | `{"action":"leave","call":"22222222-2222-4222-8222-222222222222"}` | `{"state":"idle"}` |

The agent advertises `aule.teacher` on its own participant as `pending:<call>`,
`active:<call>` or an empty string. Only the linked learner can answer the RPC.
`leave` also declines a pending invitation. The console cannot accept for the
learner. A different tab or a late action cannot claim the same offer again.
Dropping either heartbeat, leaving, or ending a session withdraws the call.
Returning to the AI requires a fresh invitation before a teacher can hear again.
The platform gives each invitation 40 seconds and each side a nine-second
lease. The agent also stops relaying if it loses confirmation for four seconds.
A teacher checks in by polling. The learner can decline, cancel or leave.
All three actions send `leave` to the linked agent.

During an accepted call the existing `start_turn`, `end_turn` and `cancel_turn`
RPCs carry the current call UUID as the payload. Ordinary AI turns keep the
empty payload. Mismatches are unavailable. The browser releases a long press
after 9.3 seconds so the end of the turn fits within the ten-second limit.

## Voice

The original room stays a two-party room. Only the existing agent bridges live
voice, with model responses paused. The console sends microphone phrases and
receives approved learner phrases. Neither browser receives the other's
credentials. There are no camera frames, stored recordings, names or transcripts
in the exchange. A `voice` action includes `call` and `audio`, a standard Base64
string of mono 16 kHz signed little-endian PCM16, up to ten seconds. An active
poll can carry one such `audio` field from the opposite side. A voice send never
drains the other side. The platform keeps at most one phrase per direction
for up to four seconds. The relay handles one phrase per direction at a time
and allows at most one more waiting in each direction.
A zero-length or malformed payload is not speech.

The agent checks what the learner says with the input gates and what the teacher
says with the output gate. The original voice is heard only after recognition
and approval. A timeout, unrecognized phrase or unavailable gate cannot release
audio. A missing call, a stale response or a change of owner cannot move a
phrase to another call.
