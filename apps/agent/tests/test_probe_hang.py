import os
import subprocess
import sys
from pathlib import Path


def test_probe():
    out = []
    for context, mode in (
        ("forkserver", "old"),
        ("forkserver", "new"),
        ("forkserver", "moved"),
        ("spawn", "old"),
        ("spawn", "new"),
    ):
        ran = subprocess.run(
            [sys.executable, str(Path(__file__).with_name("probe_hang.py")), context],
            env={**os.environ, "MODE": mode, "LIVEKIT_AGENTS_PRELOAD_LOCAL_INFERENCE": "0"},
            capture_output=True,
            text=True,
            timeout=100,
        )
        out.append(f"=== {context} {mode}\n{ran.stdout[-2500:]}\n--- stderr\n{ran.stderr[-3500:]}")
    raise AssertionError("PROBE\n" + "\n".join(out))
