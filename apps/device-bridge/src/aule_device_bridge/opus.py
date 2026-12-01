"""Opus, through the system's libopus.

The device sends and plays Opus frames. LiveKit's SDK decodes Opus inside its
own media stack and offers no codec of its own, so the bridge calls libopus
(``libopus0`` on Debian, ``opus`` in Homebrew) directly: a decoder for what
the device says and an encoder for what the tutor says.
"""

import ctypes
import ctypes.util
from collections.abc import Callable

# opus_defines.h
_OK = 0
_APPLICATION_VOIP = 2048
# The longest frame Opus allows, 120 ms, and the most bytes one frame may take.
_MAX_FRAME_MS = 120
_MAX_PACKET_BYTES = 1275 * 3


class OpusError(Exception):
    """libopus refused a frame or a setting."""


def _load() -> ctypes.CDLL:
    candidates = [
        ctypes.util.find_library("opus"),
        "libopus.so.0",
        "/opt/homebrew/lib/libopus.0.dylib",
        "/usr/local/lib/libopus.0.dylib",
    ]
    for name in candidates:
        if not name:
            continue
        try:
            library = ctypes.CDLL(name)
        except OSError:
            continue
        _declare(library)
        return library
    raise OpusError("libopus was not found: install libopus0 (Debian) or opus (Homebrew)")


def _declare(library: ctypes.CDLL) -> None:
    pointer, size = ctypes.c_void_p, ctypes.c_int32
    library.opus_decoder_create.argtypes = [size, ctypes.c_int, ctypes.POINTER(ctypes.c_int)]
    library.opus_decoder_create.restype = pointer
    library.opus_decode.argtypes = [
        pointer,
        ctypes.c_char_p,
        size,
        ctypes.POINTER(ctypes.c_int16),
        ctypes.c_int,
        ctypes.c_int,
    ]
    library.opus_decode.restype = ctypes.c_int
    library.opus_decoder_destroy.argtypes = [pointer]
    library.opus_encoder_create.argtypes = [
        size,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.POINTER(ctypes.c_int),
    ]
    library.opus_encoder_create.restype = pointer
    library.opus_encode.argtypes = [
        pointer,
        ctypes.POINTER(ctypes.c_int16),
        ctypes.c_int,
        ctypes.c_char_p,
        size,
    ]
    library.opus_encode.restype = size
    library.opus_encoder_destroy.argtypes = [pointer]


_library: ctypes.CDLL | None = None


def _opus() -> ctypes.CDLL:
    global _library
    if _library is None:
        _library = _load()
    return _library


def available() -> bool:
    """Whether libopus can be loaded here."""
    try:
        _opus()
    except OpusError:
        return False
    return True


class _Handle:
    def __init__(self, handle: int, destroy: Callable[[int], None]) -> None:
        self._handle: int | None = handle
        self._destroy = destroy

    @property
    def handle(self) -> int:
        if self._handle is None:
            raise OpusError("already closed")
        return self._handle

    def close(self) -> None:
        if self._handle is not None:
            self._destroy(self._handle)
            self._handle = None

    def __del__(self) -> None:
        self.close()


class Decoder:
    """Opus frames to 16-bit mono PCM at ``sample_rate``."""

    def __init__(self, sample_rate: int) -> None:
        opus = _opus()
        error = ctypes.c_int()
        handle = opus.opus_decoder_create(sample_rate, 1, ctypes.byref(error))
        if error.value != _OK or not handle:
            raise OpusError(f"decoder {sample_rate} Hz: error {error.value}")
        self.sample_rate = sample_rate
        self._state = _Handle(handle, opus.opus_decoder_destroy)
        self._most = sample_rate * _MAX_FRAME_MS // 1000
        self._pcm = (ctypes.c_int16 * self._most)()

    def decode(self, packet: bytes) -> bytes:
        """One frame's samples; raises OpusError for a packet that is not Opus."""
        if not packet or len(packet) > _MAX_PACKET_BYTES:
            raise OpusError("empty or oversized packet")
        samples = _opus().opus_decode(
            self._state.handle, packet, len(packet), self._pcm, self._most, 0
        )
        if samples < 0:
            raise OpusError(f"decode: error {samples}")
        return ctypes.string_at(self._pcm, samples * 2)

    def close(self) -> None:
        self._state.close()


class Encoder:
    """16-bit mono PCM at ``sample_rate`` to Opus frames, for speech."""

    def __init__(self, sample_rate: int) -> None:
        opus = _opus()
        error = ctypes.c_int()
        handle = opus.opus_encoder_create(sample_rate, 1, _APPLICATION_VOIP, ctypes.byref(error))
        if error.value != _OK or not handle:
            raise OpusError(f"encoder {sample_rate} Hz: error {error.value}")
        self.sample_rate = sample_rate
        self._state = _Handle(handle, opus.opus_encoder_destroy)
        self._out = ctypes.create_string_buffer(_MAX_PACKET_BYTES)

    def encode(self, pcm: bytes) -> bytes:
        """One frame: ``pcm`` must hold 2.5, 5, 10, 20, 40, 60, 80, 100 or 120 ms."""
        samples = len(pcm) // 2
        buffer = (ctypes.c_int16 * samples).from_buffer_copy(pcm)
        size = _opus().opus_encode(
            self._state.handle, buffer, samples, self._out, _MAX_PACKET_BYTES
        )
        if size < 0:
            raise OpusError(f"encode: error {size}")
        return self._out.raw[:size]

    def close(self) -> None:
        self._state.close()
