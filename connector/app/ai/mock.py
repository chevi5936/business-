from __future__ import annotations

import hashlib
import json
from pathlib import Path

from .base import ParsedForm

MOCK_DIR = Path(__file__).resolve().parent.parent.parent / "samples" / "mock_ai"


class MockReader:
    """Offline reader for tests and demos: returns samples/mock_ai/<sha256>.json or default.json.
    It never reads the image content, so results are clearly marked as MOCK in the UI."""
    name = "mock"

    def read(self, image_jpeg: bytes) -> ParsedForm:
        digest = hashlib.sha256(image_jpeg).hexdigest()
        for p in (MOCK_DIR / f"{digest}.json", MOCK_DIR / "default.json"):
            if p.exists():
                return ParsedForm.from_dict(json.loads(p.read_text(encoding="utf-8")), model="MOCK")
        return ParsedForm(model="MOCK")
