from types import SimpleNamespace

from livekit.rtc._proto import stats_pb2

from aule_agent.link import Link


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
    assert summary["child_audio_packets_lost"] == 30
    assert summary["child_audio_loss_share"] == round(30 / 1000, 4)
    assert summary["child_audio_concealed_share"] == round(4_800 / 240_000, 4)
    assert summary["child_audio_jitter_ms_max"] == 120


def test_what_the_child_lost_of_the_tutors_voice_is_reported_from_its_rtcp():
    link = Link()
    link.take([tutor_voice(7, 3, 0.01, 0.02, 0.08)], [])
    link.take([tutor_voice(7, 25, 0.05, 0.25, 0.31)], [])
    link.take([tutor_voice(7, 26, 0.02, 0.0, 0.09)], [])

    summary = link.summary()
    assert summary["tutor_audio_packets_lost"] == 26
    assert summary["tutor_audio_loss_max"] == 0.25
    assert summary["tutor_audio_jitter_ms_max"] == 50
    assert summary["round_trip_ms_max"] == 310
    assert "child_audio_packets_lost" not in summary


def test_video_and_other_statistics_are_not_counted():
    link = Link()
    # An inbound reading among the tutor's own, and the child's camera.
    link.take(
        [child_microphone(3, 100, 50, 0.5, 0, 0)],
        [child_microphone(4, 100, 50, 0.5, 0, 0, "video")],
    )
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
    assert link.summary()["child_audio_packets_lost"] == 1
