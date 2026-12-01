"""The firmware's messages, as aule-fw's ``protocol.cc`` and
``websocket_protocol.cc`` write them."""

import json

import pytest

from aule_device_bridge import protocol

# GetHelloMessage, with the features a board reports.
DEVICE_HELLO = (
    '{"type":"hello","version":1,"features":{"mcp":true,"mcp_20260728":true,"udp_probe":true,'
    '"aec":false,"glyph_push":false},"transport":"websocket","audio_params":{"format":"opus",'
    '"sample_rate":16000,"channels":1,"frame_duration":60}}'
)


def test_the_device_hello_is_read_and_answered_with_24_khz():
    assert protocol.parse_hello(DEVICE_HELLO).frame_ms == 60
    answer = json.loads(protocol.server_hello("abc"))
    # ParseServerHello: transport must be "websocket"; sample_rate and frame_duration are read.
    assert answer["type"] == "hello" and answer["transport"] == "websocket"
    assert answer["session_id"] == "abc"
    assert answer["audio_params"] == {
        "format": "opus",
        "sample_rate": 24000,
        "channels": 1,
        "frame_duration": 60,
    }


@pytest.mark.parametrize(
    "change",
    [
        {"type": "listen"},
        {"transport": "udp"},
        {"audio_params": {"format": "pcm", "sample_rate": 16000}},
        {"audio_params": {"format": "opus", "sample_rate": 24000}},
        {"audio_params": {"format": "opus", "sample_rate": 16000, "channels": 2}},
        {"audio_params": {"format": "opus", "sample_rate": 16000, "frame_duration": 7}},
        {"audio_params": None},
    ],
)
def test_any_other_first_message_is_refused(change):
    with pytest.raises(protocol.ProtocolError):
        protocol.parse_hello(json.dumps({**json.loads(DEVICE_HELLO), **change}))


@pytest.mark.parametrize("raw", ["", "[]", "not json", b"\xff\xfe"])
def test_what_is_not_a_json_object_is_refused(raw):
    with pytest.raises(protocol.ProtocolError):
        protocol.parse_hello(raw)


def test_the_button_and_abort_are_read_and_the_rest_ignored():
    # SendStartListening, SendStopListening and SendAbortSpeaking, as written.
    start = '{"session_id":"abc","type":"listen","state":"start","mode":"manual"}'
    assert protocol.parse_control(start) == protocol.Listen("start", manual=True)
    auto = '{"session_id":"abc","type":"listen","state":"start","mode":"auto"}'
    assert protocol.parse_control(auto) == protocol.Listen("start", manual=False)
    stop = '{"session_id":"abc","type":"listen","state":"stop"}'
    assert protocol.parse_control(stop) == protocol.Listen("stop", manual=False)
    assert protocol.parse_control('{"session_id":"abc","type":"abort"}') == protocol.Abort()
    abort = '{"session_id":"abc","type":"abort","reason":"wake_word_detected"}'
    assert protocol.parse_control(abort) == protocol.Abort()
    detect = '{"session_id":"abc","type":"listen","state":"detect","text":"hola"}'
    assert protocol.parse_control(detect) == protocol.Ignored("listen")
    mcp = '{"session_id":"abc","type":"mcp","payload":{"jsonrpc":"2.0","id":1,"result":{}}}'
    assert protocol.parse_control(mcp) == protocol.Ignored("mcp")
    assert protocol.parse_control('{"type":' + json.dumps("x" * 40) + "}").kind == "unknown"


def test_only_a_bearer_jwt_is_taken_as_a_token():
    token = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJjaGlsZCJ9.c2ln"
    assert protocol.bearer(f"Bearer {token}") == token
    assert protocol.bearer(f"bearer  {token} ") == token
    for header in (None, "", token, f"Basic {token}", "Bearer x", f"Bearer {token} extra"):
        assert protocol.bearer(header) is None
    assert protocol.bearer("Bearer " + "a." * 2 + "a" * 5000) is None


def test_what_the_device_is_sent_is_what_its_application_reads():
    assert json.loads(protocol.tts("s", "start")) == {
        "session_id": "s",
        "type": "tts",
        "state": "start",
    }
    line = json.loads(protocol.sentence("s", "¿Cuánto es?"))
    assert line == {
        "session_id": "s",
        "type": "tts",
        "state": "sentence_start",
        "text": "¿Cuánto es?",
    }
    assert json.loads(protocol.heard("s", "hola")) == {
        "session_id": "s",
        "type": "stt",
        "text": "hola",
    }
    shown = json.loads(protocol.custom("s", "aule.visual", {"kind": "exercise"}))
    assert shown == {
        "session_id": "s",
        "type": "custom",
        "payload": {"aule.visual": {"kind": "exercise"}},
    }
    assert "¿" in protocol.sentence("s", "¿Sí?"), "UTF-8, not escapes: the firmware shows it"


@pytest.mark.parametrize(
    ("text", "done", "rest"),
    [
        ("Muy bien. ¿Cuánto es dos", ["Muy bien."], "¿Cuánto es dos"),
        ("Muy bien. ¿Cuánto es? ", ["Muy bien.", "¿Cuánto es?"], ""),
        ("«Hola.» Sigamos", ["«Hola.»"], "Sigamos"),
        ("Son 3.5 metros", [], "Son 3.5 metros"),
        ("¡Sí!", [], "¡Sí!"),
        ("", [], ""),
    ],
)
def test_the_tutors_words_are_cut_into_sentences(text, done, rest):
    assert protocol.sentences(text) == (done, rest)
