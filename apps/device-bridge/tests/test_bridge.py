"""The bridge between a fake device and a stand-in tutor, in a real LiveKit room.

The device plays recorded synthetic speech through the talk button; the
stand-in tutor hears it, answers with it, and the device hears that back.
"""

import asyncio
import json
import logging

import pytest
from conftest import EDGE_SECRET
from stub_agent import HEARD_WORDS, VISUAL, StubAgent, rms, tone
from websockets.exceptions import InvalidStatus

from aule_device_bridge.fake_device import FakeDevice, Heard
from aule_device_bridge.server import quiet_libraries


async def joined(livekit, room, *, manual=True) -> StubAgent:
    tutor = StubAgent(manual=manual)
    await tutor.join(livekit.url, livekit.token(room, "agent-tutor", agent=True))
    return tutor


async def device_in(bridge, livekit, room) -> FakeDevice:
    device = FakeDevice(bridge.url, livekit.token(room, "child-device"))
    await device.open()
    return device


def said_back(heard: Heard) -> bool:
    return bool(heard.of("tts", "stop")) and bool(heard.of("custom"))


async def test_a_turn_goes_through_the_tutor_and_its_answer_comes_back(
    bridge, livekit, room, speech, caplog
):
    # The levels the bridge runs at, with its own lines at the most detailed.
    caplog.set_level(logging.INFO)
    caplog.set_level(logging.DEBUG, logger="aule_device_bridge")
    quiet_libraries()
    tutor = await joined(livekit, room)
    device = await device_in(bridge, livekit, room)
    try:
        assert device.hello["audio_params"]["sample_rate"] == 24000
        await asyncio.sleep(0.5)
        released = await device.talk(speech)
        await device.wait_for(said_back, timeout=20)

        # The button became the agent's turn: one press, one release.
        assert tutor.calls == ["start_turn", "end_turn"]
        # The tutor heard the whole line: about its length, and loud.
        heard_seconds = len(tutor.heard) / 2 / 16000
        assert 2.3 < heard_seconds < 3.6, heard_seconds
        assert rms(bytes(tutor.heard)) > 500

        # The device heard it back between tts start and stop, at 24 kHz.
        heard = device.heard
        starts, stops = heard.of("tts", "start"), heard.of("tts", "stop")
        assert len(starts) == 1 and len(stops) == 1
        assert 2.0 < heard.audio_seconds() < 3.8, heard.audio_seconds()
        start_at = next(at for at, m in heard.messages if m.get("state") == "start")
        stop_at = next(at for at, m in heard.messages if m.get("state") == "stop")
        assert all(start_at <= at <= stop_at for at, _ in heard.audio)
        assert start_at - released < 3.0
        loud = b"".join(pcm for _, pcm in heard.audio)
        assert rms(loud) > 300

        # Its words: the child's, once final, and the tutor's sentence by sentence.
        assert [m["text"] for m in heard.of("stt")] == [HEARD_WORDS]
        lines = [m["text"] for m in heard.of("tts", "sentence_start")]
        assert lines == ["Muy bien.", "¿Cuánto es dos más dos?"]
        assert heard.of("custom")[0]["payload"] == {"aule.visual": VISUAL}
        assert all(m.get("session_id") == device.session_id for _, m in heard.messages)
    finally:
        await device.close()
        await tutor.leave()

    # Nothing said and no token reached the log.
    logged = "\n".join(record.getMessage() for record in caplog.records)
    assert "tres cuartos" not in logged and "dos más dos" not in logged
    assert device.token not in logged and HEARD_WORDS not in logged


async def test_letting_go_of_nothing_cancels_the_turn(bridge, livekit, room, speech):
    tutor = await joined(livekit, room)
    device = await device_in(bridge, livekit, room)
    try:
        await asyncio.sleep(0.5)
        await device.press()
        await device.say(speech[: len(speech) // 3])
        await device.abort()
        await asyncio.sleep(1.5)
        assert tutor.calls == ["start_turn", "cancel_turn"]
        assert not device.heard.of("tts")
    finally:
        await device.close()
        await tutor.leave()


async def test_pressing_while_the_tutor_speaks_stops_its_voice(bridge, livekit, room, speech):
    tutor = await joined(livekit, room)
    device = await device_in(bridge, livekit, room)
    try:
        await asyncio.sleep(0.5)
        talking = asyncio.create_task(tutor.say(tone(8.0), "Una explicación muy larga."))
        await device.wait_for(lambda heard: bool(heard.of("tts", "start")), timeout=10)
        await asyncio.sleep(0.6)
        # What the firmware sends when the button is pressed while it speaks.
        await device.abort()
        await device.press()
        await device.wait_for(lambda heard: bool(heard.of("tts", "stop")), timeout=5)
        stopped_at = next(at for at, m in device.heard.messages if m.get("state") == "stop")
        await asyncio.sleep(1.0)
        await talking
        assert tutor.calls[:3] == ["start_turn", "cancel_turn", "start_turn"]
        assert not [at for at, _ in device.heard.audio if at > stopped_at + 0.05]
        assert device.heard.audio_seconds() < 3.0
    finally:
        await device.close()
        await tutor.leave()


async def test_a_tutor_that_takes_turns_itself_gets_audio_only_while_listening(
    bridge, livekit, room, speech
):
    tutor = await joined(livekit, room, manual=False)
    device = await device_in(bridge, livekit, room)
    try:
        await asyncio.sleep(0.5)
        await device.say(speech)  # not listening: dropped
        await asyncio.sleep(0.5)
        assert rms(bytes(tutor.heard)) < 50
        await device.press()
        await device.say(speech)
        await asyncio.sleep(1.0)
        assert tutor.calls == []
        assert rms(bytes(tutor.heard)) > 300
    finally:
        await device.close()
        await tutor.leave()


async def test_the_device_leaving_takes_it_out_of_the_room(bridge, livekit, room):
    tutor = await joined(livekit, room)
    device = await device_in(bridge, livekit, room)
    await asyncio.sleep(0.5)
    await device.close()
    try:
        await asyncio.wait_for(tutor.device_left.wait(), 5)
    finally:
        await tutor.leave()


async def test_the_room_closing_closes_the_device(bridge, livekit, room):
    tutor = await joined(livekit, room)
    device = await device_in(bridge, livekit, room)
    try:
        await asyncio.sleep(0.5)
        await livekit.delete_room(room)
        await asyncio.wait_for(device.closed.wait(), 10)
        assert device.close_code == 1000
    finally:
        await device.close()
        await tutor.leave()


async def test_a_token_livekit_does_not_admit_is_closed_without_a_hello(bridge, livekit, room):
    forged = livekit.token(room, "child-device").rsplit(".", 1)[0] + ".c2lnbmF0dXJl"
    device = FakeDevice(bridge.url, forged)
    with pytest.raises(Exception):  # noqa: B017 - the socket closes before any hello
        await device.open()
    await device.close()


async def test_a_token_whose_session_ended_is_refused_before_any_room_is_made(
    bridge, livekit, platform, room
):
    tutor = await joined(livekit, room)
    device = await device_in(bridge, livekit, room)
    await asyncio.sleep(0.5)
    await device.close()
    # The tutor ends the session: the platform marks it, the room goes.
    platform.ended.add(room)
    await tutor.leave()
    await livekit.delete_room(room)

    # A later press reuses the token, still in its lifetime.
    again = FakeDevice(bridge.url, device.token)
    with pytest.raises(InvalidStatus) as refused:
        await again.open()
    await again.close()
    # Refused at the upgrade, so the firmware's connect fails and it asks for a
    # new session; and LiveKit made no room for nobody.
    assert refused.value.response.status_code == 410
    assert room not in await livekit.rooms()


async def test_no_answer_from_the_platform_is_not_taken_as_an_open_session(
    bridge, livekit, platform, room
):
    platform.down = True
    device = FakeDevice(bridge.url, livekit.token(room, "child-device"))
    with pytest.raises(InvalidStatus) as refused:
        await device.open()
    await device.close()
    assert refused.value.response.status_code == 503
    assert room not in await livekit.rooms()


@pytest.mark.parametrize(
    ("headers", "status"),
    [({}, 401), ({"Authorization": "Bearer not-a-token"}, 401), ({"Protocol-Version": "2"}, 400)],
)
async def test_a_connection_without_a_token_or_in_another_framing_is_refused(
    bridge, livekit, room, headers, status
):
    from websockets.asyncio.client import connect

    if "Authorization" not in headers and status == 400:
        headers = {**headers, "Authorization": f"Bearer {livekit.token(room, 'child-device')}"}
    with pytest.raises(InvalidStatus) as refused:
        await connect(bridge.url, additional_headers=headers)
    assert refused.value.response.status_code == status


async def test_health_answers_with_the_version(bridge):
    from urllib.request import urlopen

    url = bridge.url.replace("ws://", "http://").replace("/v1/", "/healthz")
    body = await asyncio.to_thread(lambda: json.loads(urlopen(url, timeout=5).read()))
    assert body["ok"] is True and body["version"] and body["commit"] == "unknown"


@pytest.mark.parametrize("given", [None, "wrong", EDGE_SECRET[1:], EDGE_SECRET + "x"])
async def test_a_bridge_told_the_edge_secret_refuses_a_socket_without_it(
    guarded_bridge, livekit, room, given
):
    from websockets.asyncio.client import connect

    headers = {"Authorization": f"Bearer {livekit.token(room, 'child-device')}"}
    if given is not None:
        headers["X-Edge-Secret"] = given
    with pytest.raises(InvalidStatus) as refused:
        await connect(guarded_bridge.url, additional_headers=headers)
    # The same answer as an address that is not there.
    assert refused.value.response.status_code == 404


async def test_a_bridge_told_the_edge_secret_takes_the_workers_requests(
    guarded_bridge, livekit, platform, room
):
    from urllib.request import urlopen

    device = FakeDevice(
        guarded_bridge.url, livekit.token(room, "child-device"), edge_secret=EDGE_SECRET
    )
    try:
        hello = await device.open()
        assert hello["audio_params"]["sample_rate"] == 24000
    finally:
        await device.close()
    # It asked the platform as the Worker would, with the same secret.
    assert platform.secrets[-1] == EDGE_SECRET
    # Its health answers this machine's own check, which has no secret.
    url = guarded_bridge.url.replace("ws://", "http://").replace("/v1/", "/healthz")
    body = await asyncio.to_thread(lambda: json.loads(urlopen(url, timeout=5).read()))
    assert body["ok"] is True
