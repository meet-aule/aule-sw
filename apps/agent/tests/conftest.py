"""The content the tests run on: the contracts' invented maps, never a real package's."""

import os

from aule_agent.events import contracts_dir

os.environ["AULE_CONTENT_DIR"] = str(contracts_dir() / "content" / "examples")
