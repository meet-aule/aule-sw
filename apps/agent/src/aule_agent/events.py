"""Where the shared contracts are read from.

The schemas in ``contracts/`` are the source of truth shared with the platform.
"""

import os
from pathlib import Path


def contracts_dir() -> Path:
    """``AULE_CONTRACTS_DIR``, or ``contracts/`` at the repository root."""
    configured = os.environ.get("AULE_CONTRACTS_DIR")
    return Path(configured) if configured else Path(__file__).resolve().parents[4] / "contracts"
