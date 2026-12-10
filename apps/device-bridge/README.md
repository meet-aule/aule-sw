# Device bridge

Joins an Aule device to its session's LiveKit room. The firmware speaks
xiaozhi's WebSocket protocol (Opus over a WebSocket); the tutor lives in a
LiveKit room. The bridge takes the device's place in the room, as the family's
page takes the child's, and carries the audio, the talk button and the
tutor's words between them. The agent does not change: to it, the device is
one more screen.

```text
device ──wss, Bearer <room token>──▶ device bridge ──LiveKit, same token──▶ room ◀── agent
```

Python 3.13+, `uv`, LiveKit's rtc SDK (the agent's), `websockets`, and the
system's libopus (`libopus0` on Debian, `opus` in Homebrew).

## What it does

- **Credentials.** The device sends the room token `/ota/session` gave it, as
  `Authorization: Bearer <token>`. The bridge joins the room with that token
  and nothing else: it holds no LiveKit key (it refuses to start with
  `LIVEKIT_API_KEY` or `LIVEKIT_API_SECRET` set), so it can do in the room
  what the device may and no more. LiveKit checks the token; a token it does
  not admit closes the socket with 1008 before any hello.
- **Only an open session.** A device keeps its token in RAM and reuses it to
  reconnect for the session's whole length, and LiveKit makes a room for any
  valid token, so a press after the tutor ended the session would put the
  child in an empty room. Before the upgrade the bridge asks the platform
  (`GET /ota/session/check` at `AULE_PLATFORM_URL`, with the edge secret when
  it has one) and answers the upgrade itself unless the session is open: 410
  when it is over, 401 for a token the platform did not give or whose time is
  up, 503 when the platform does not answer. No room is joined or made. A
  refused upgrade fails the firmware's connect, and it drops the token and
  asks `/ota/session` for a new session on the next press (aule-fw,
  `ContinueOpenAudioChannel`). The log says `device refused reason=session_over`
  (or `_refused`, `_unknown`), never the token.
- **Hello.** The device's hello must say Opus, 16 kHz, mono. The bridge
  answers with 24 kHz, mono, 60 ms frames: the board's output rate.
- **The child's voice.** Opus frames from the device are decoded and published
  as the participant's microphone, which is muted except while the child
  holds the button, as the page's microphone is.
- **The talk button.** When the agent advertises `aule.turns=manual`
  (`AULE_PUSH_TO_TALK`), `listen start` becomes the RPC `start_turn`,
  `listen stop` becomes `end_turn` after 200 ms of silence (the page's tail),
  and `abort` becomes `cancel_turn` while a turn is held, or `start_turn` then
  `cancel_turn` while the tutor speaks, which stops it mid-line as a press on
  the page does. Audio that arrives while `start_turn` is in flight waits for
  it, so the turn's first words are not cleared. Without manual turns, audio
  flows while the device listens and the agent's voice detection takes the
  turns.
- **The tutor's voice.** The agent's audio track is resampled to 24 kHz and
  encoded in 60 ms frames. `tts start` goes before the first loud frame (with
  the two frames before it), `tts stop` once the agent's `lk.agent.state` has
  left `speaking` and 300 ms were silent. When the child takes the turn, the
  rest of the tutor's line is not sent.
- **Words for the screen.** `lk.transcription` streams from the agent: the
  child's (they name the bridge's microphone track) become `stt` once final;
  the tutor's become `tts sentence_start`, one per sentence. `aule.visual` and
  `aule.choices` become `custom` messages, `{"payload": {"<topic>": <data>}}`,
  which the firmware ignores until its screen draws them. `aule.board.v1` is
  not registered, so the agent falls back as it does for an older page.
- **Keeping the channel open.** The firmware closes a channel with no traffic
  for 120 s, and WebSocket pings do not count, so after 30 s with nothing sent
  the bridge sends `{"type": "keepalive"}`, which the firmware logs and ignores.
- **Ends.** The device closing leaves the room (the room waits 120 s for a
  rejoin with the same token). The room closing closes the socket with 1000.
- **Logs.** A connection id, how long it lasted, why it ended, byte counts,
  turns and kinds of error. Never a token, audio or words. LiveKit's and
  websockets' own loggers are kept at warnings: at debug they write frames.

## Settings

| Variable | Default | |
|---|---|---|
| `AULE_BRIDGE_ADDR` | `127.0.0.1:8095` | Where devices connect: path `/v1/`; `GET /healthz` answers the version |
| `LIVEKIT_URL` | `ws://127.0.0.1:7880` | LiveKit as this machine reaches it |
| `AULE_PLATFORM_URL` | `http://127.0.0.1:8091` | The platform as this machine reaches it: asked whether a token's session is open |
| `AULE_BRIDGE_MAX_CONNECTIONS` | `20` | Devices at once; more get 503 |
| `AULE_DEVICE_EDGE_SECRET` | unset | The secret the devices' Worker adds as `X-Edge-Secret`; set, a socket without it gets 404 (`/healthz` does not need it). At least 32 printable characters |
| `AULE_COMMIT` | `unknown` | Set by the image build |

In production the compose file fixes `AULE_BRIDGE_ADDR` to `127.0.0.1:8095` and `AULE_PLATFORM_URL` to `http://127.0.0.1:8091`, and gives the bridge its own env file with `AULE_DEVICE_EDGE_SECRET` and, for hosted rooms, the same `LIVEKIT_URL` that the platform and agent use (`infra/server/README.md`, «Device bridge»). Devices reach it at `wss://device.meetaule.com/v1/` through the devices' Worker (`infra/edge/README.md`, «Devices»).

## Run and test

```bash
cd apps/device-bridge
uv sync --locked
uv run ruff check . && uv run ruff format --check .
uv run pytest
uv run aule-device-bridge
```

The tests in `tests/test_bridge.py` start LiveKit's own server
(`livekit-server`, 1.13.11 as in production: `brew install livekit`, or
`LIVEKIT_SERVER=/path/to/livekit-server`) on free loopback ports, the bridge in
front of it, a fake device (`aule_device_bridge.fake_device`, the firmware's
side of the protocol) and a stand-in tutor (`tests/stub_agent.py`, the agent's
turn RPCs, attributes and text streams). The device plays a recorded synthetic
child (`tests/fixtures/child-line-16k.wav`: «Hola Aule, la respuesta es tres
cuartos», Piper's open es_MX voice raised to a child's pitch). Without
`livekit-server` those tests are skipped; CI sets
`AULE_BRIDGE_REQUIRE_LIVEKIT=1`, which makes that a failure.

## End-to-end check on the server

A fake device talks to the real tutor through the bridge, with the test child.
It needs no board and changes nothing deployed: the bridge runs as a
throwaway container on loopback. Once the bridge runs in compose, port 8095 is taken: skip
the throwaway container and run only the check, against the running bridge. The
check sends `AULE_DEVICE_EDGE_SECRET` from the env file as the devices' Worker
would, to the platform's `/ota/session` and to the bridge. On the server, from a checkout of the branch
(not the deployed copy):

```bash
git clone --depth 1 --branch feat/device-bridge https://github.com/meet-aule/aule-sw /tmp/aule-bridge-e2e
cd /tmp/aule-bridge-e2e
docker build -f apps/device-bridge/Dockerfile -t aule-device-bridge:e2e .

# The bridge, on loopback, with no LiveKit key: only where LiveKit is.
docker run -d --rm --name aule-device-bridge-e2e --network host \
  -e LIVEKIT_URL=ws://127.0.0.1:7880 -e AULE_BRIDGE_ADDR=127.0.0.1:8095 \
  aule-device-bridge:e2e
curl -s http://127.0.0.1:8095/healthz

# The check: an operator session on the test child (AULE_ADMIN_TOKEN and
# PLAYGROUND_CHILD_ID from the server's environment), the greeting, one
# spoken turn through the talk button, the answer, the end of the session,
# and the same token again after the end, which the bridge must refuse (410).
sudo -n -u aule-admin docker run --rm --network host --env-file /etc/aule/aule.env \
  -v /tmp/aule-bridge-e2e/apps/device-bridge:/check:ro \
  aule-device-bridge:e2e python /check/scripts/e2e_check.py

docker logs aule-device-bridge-e2e     # one "device joined", one "device left ... turns=1"
                                       # and one "device refused reason=session_over"
docker stop aule-device-bridge-e2e && docker image rm aule-device-bridge:e2e
rm -rf /tmp/aule-bridge-e2e
```

It prints a JSON report and exits 0 when the hello said 24 kHz, the tutor
answered the spoken turn, more than half a second of its answer reached
the device, and after the session was ended the same token was refused
(`"rejoin_after_end": 410`). `reply_seconds` is from letting go of the button to the answer's
first audio. Add `--show-words` to see what the tutor heard and said. With a
linked test device, `--serial <serial> --key-file <file with its key in hex>`
opens the session the way the device does (`/ota/session`) instead. The check
makes real calls to the tutor's speech and model providers, like one short
session.
