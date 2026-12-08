import json
from types import SimpleNamespace

from livekit.rtc._proto import stats_pb2

from aule_agent.link import ClientLink, Link, client_measures


def child_microphone(ssrc, received, lost, jitter, samples, concealed, kind="audio"):
    stats = stats_pb2.RtcStats()
    rtp = stats.inbound_rtp
    rtp.stream.ssrc = ssrc
    rtp.stream.kind = kind
    rtp.received.packets_received = received
    rtp.received.packets_lost = lost
    rtp.received.jitter = jitter
    rtp.inbound.total_samples_received = samples
    rtp.inbound.concealed_samples = concealed
    return stats


def tutor_voice(ssrc, lost, jitter, fraction_lost, round_trip):
    stats = stats_pb2.RtcStats()
    rtp = stats.remote_inbound_rtp
    rtp.stream.ssrc = ssrc
    rtp.stream.kind = "audio"
    rtp.received.packets_lost = lost
    rtp.received.jitter = jitter
    rtp.remote_inbound.fraction_lost = fraction_lost
    rtp.remote_inbound.round_trip_time = round_trip
    return stats


def test_a_session_without_readings_reports_nothing():
    assert Link().summary() == {}


def test_each_stream_counts_its_latest_reading_and_a_new_stream_adds_to_it():
    link = Link()
    link.take([], [child_microphone(1, 400, 10, 0.02, 96_000, 1_000)])
    # The same stream later: its totals replace the first reading.
    link.take([], [child_microphone(1, 900, 30, 0.01, 192_000, 4_800)])
    # The child joined again: a new stream, summed with the first.
    link.take([], [child_microphone(2, 70, 0, 0.12, 48_000, 0)])

    summary = link.summary()
    assert summary["sfu_in_packets_lost"] == 30
    assert summary["sfu_in_loss_share"] == round(30 / 1000, 4)
    assert summary["sfu_in_concealed_share"] == round(4_800 / 240_000, 4)
    assert summary["sfu_in_jitter_ms_max"] == 120


# Regression: #492, with one peer connection (LiveKit rtc 1.x) the child's microphone is in
# publisher_stats beside the tutor's voice and subscriber_stats is empty: no inbound keys came.
def test_with_one_peer_connection_the_childs_microphone_is_read_from_the_publishers_list():
    link = Link()
    publisher = [tutor_voice(7, 2, 0.01, 0.0, 0.013), child_microphone(1, 500, 5, 0.012, 1000, 10)]
    link.take(publisher, [])

    summary = link.summary()
    assert summary["sfu_in_packets_lost"] == 5
    assert summary["sfu_in_jitter_ms_max"] == 12
    assert summary["sfu_out_packets_lost"] == 2
    assert summary["sfu_rtt_ms_max"] == 13


def test_what_the_sfu_lost_of_the_tutors_voice_is_reported_from_its_rtcp():
    link = Link()
    link.take([tutor_voice(7, 3, 0.01, 0.02, 0.08)], [])
    link.take([tutor_voice(7, 25, 0.05, 0.25, 0.31)], [])
    link.take([tutor_voice(7, 26, 0.02, 0.0, 0.09)], [])

    summary = link.summary()
    assert summary["sfu_out_packets_lost"] == 26
    assert summary["sfu_out_loss_max"] == 0.25
    assert summary["sfu_out_jitter_ms_max"] == 50
    assert summary["sfu_rtt_ms_max"] == 310
    assert "sfu_in_packets_lost" not in summary


def test_video_is_not_counted():
    link = Link()
    link.take([], [child_microphone(4, 100, 50, 0.5, 0, 0, "video")])
    assert link.summary() == {}


async def test_a_reading_that_fails_or_a_closed_room_never_raises():
    class Failing:
        def isconnected(self):
            return True

        async def get_rtc_stats(self):
            raise RuntimeError("engine is closed")

    class Closed:
        def isconnected(self):
            return False

        async def get_rtc_stats(self):
            raise AssertionError("a closed room is not read")

    class Read:
        def isconnected(self):
            return True

        async def get_rtc_stats(self):
            return SimpleNamespace(
                publisher_stats=[], subscriber_stats=[child_microphone(5, 10, 1, 0.0, 480, 0)]
            )

    link = Link()
    await link.read(Failing())
    await link.read(Closed())
    await link.read(Read())
    assert link.summary()["sfu_in_packets_lost"] == 1


# What the page sends (apps/playground/public/link-stats.js linkSummary).
FAMILY = {
    "client_mic_loss_share": 0.031,
    "client_mic_jitter_ms_max": 48,
    "client_rtt_ms_max": 420,
    "client_voice_loss_share": 0.0712,
    "client_voice_concealed_share": 0.09,
    "client_voice_jitter_ms_max": 85,
    "client_voice_buffer_ms": 120,
    "client_browser": "safari",
}


# Regression: #492, what the child heard is measured in their browser (AUL-8).
def test_the_familys_link_is_kept_as_the_page_last_reported_it():
    client = ClientLink()
    assert client.summary() == {}
    assert client.take(json.dumps({**FAMILY, "client_rtt_ms_max": 90})) == "ok"
    assert client.take(json.dumps(FAMILY)) == "ok"
    assert client.summary() == FAMILY
    # Something that is not a report leaves the last one.
    assert client.take("not json") == "ignored"
    assert client.summary() == FAMILY


def test_only_known_numbers_in_range_and_a_browser_family_are_kept():
    kept = client_measures(
        json.dumps(
            {
                "client_mic_loss_share": 1.5,
                "client_voice_loss_share": -0.1,
                "client_voice_concealed_share": 0.123456,
                "client_rtt_ms_max": 60_001,
                "client_voice_jitter_ms_max": 12.6,
                "client_mic_jitter_ms_max": True,
                "client_voice_buffer_ms": "80",
                "client_user_agent": "Mozilla/5.0 (iPad; CPU OS 15_8 like Mac OS X)",
                "client_ip": 3232235777,
                "client_browser": "Mobile Safari 15.8",
            }
        )
    )
    assert kept == {"client_voice_concealed_share": 0.1235, "client_voice_jitter_ms_max": 13}
    assert client_measures(json.dumps({"client_browser": "chrome"})) is None
    assert client_measures("[1, 2]") is None
    # What a page could send to make the reading fail: none of it raises.
    assert client_measures("[" * 1_000) is None
    assert client_measures('{"client_rtt_ms_max": ' + "9" * 400 + "}") is None
    assert client_measures('{"client_rtt_ms_max": 1e999, "client_mic_loss_share": NaN}') is None
    assert client_measures(json.dumps({"client_rtt_ms_max": 1, "pad": "x" * 1_000})) is None
