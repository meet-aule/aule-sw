import numpy as np
import pytest

from aule_device_bridge.opus import Decoder, Encoder, OpusError, available

pytestmark = pytest.mark.skipif(not available(), reason="libopus is not installed")


def sine(rate: int, ms: int, hz: float = 300.0) -> bytes:
    t = np.arange(rate * ms // 1000) / rate
    return (np.sin(2 * np.pi * hz * t) * 10000).astype(np.int16).tobytes()


@pytest.mark.parametrize(("rate", "ms"), [(16000, 60), (24000, 60), (16000, 20)])
def test_a_frame_survives_the_round_trip(rate, ms):
    encoder, decoder = Encoder(rate), Decoder(rate)
    sent = sine(rate, ms)
    # Opus needs a frame or two to settle; the third is compared.
    for _ in range(3):
        packet = encoder.encode(sent)
        back = decoder.decode(packet)
    assert 0 < len(packet) < len(sent) // 4
    assert len(back) == len(sent)
    # Opus delays the signal by a few milliseconds: compare its pitch and loudness.
    a = np.frombuffer(sent, np.int16).astype(float)
    b = np.frombuffer(back, np.int16).astype(float)
    peak = np.argmax(np.abs(np.fft.rfft(b))) * rate / len(b)
    assert abs(peak - 300) <= 1000 / ms + 1
    assert 0.7 < np.sqrt(np.mean(b**2)) / np.sqrt(np.mean(a**2)) < 1.3


def test_a_packet_that_is_not_opus_is_an_error():
    decoder = Decoder(16000)
    with pytest.raises(OpusError):
        decoder.decode(b"")
    with pytest.raises(OpusError):
        decoder.decode(b"\xff" * 4000)
    decoder.close()
    with pytest.raises(OpusError):
        decoder.decode(b"\x00")


def test_a_frame_of_a_length_opus_has_not_is_an_error():
    with pytest.raises(OpusError):
        Encoder(16000).encode(b"\x00" * 1000)
