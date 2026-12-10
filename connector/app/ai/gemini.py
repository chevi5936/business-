from __future__ import annotations

import json
import time

from .base import ParsedForm
from .prompt import RESPONSE_SCHEMA, SYSTEM_PROMPT


class GeminiReader:
    """Google Gemini via the official google-genai SDK (Apache-2.0)."""
    name = "gemini"

    RETRY_CODES = {429, 500, 503, 504}

    def __init__(self, api_key: str, model: str, fallback_model: str = "", attempts: int = 3,
                 sleep=time.sleep):
        from google import genai
        from google.genai import types
        # One request = at most 90 s; retries are ours (below), not the SDK's, so waits stay predictable.
        self._client = genai.Client(api_key=api_key, http_options=types.HttpOptions(
            timeout=90_000, retry_options=types.HttpRetryOptions(attempts=1)))
        self.model = model
        self.fallback_model = fallback_model
        self.attempts = attempts
        self._sleep = sleep

    def read(self, image_jpeg: bytes) -> ParsedForm:
        """Busy/overloaded answers (429/5xx) are retried with backoff, then the fallback model is tried."""
        from google.genai import errors
        models = [self.model] + ([self.fallback_model] if self.fallback_model and
                                 self.fallback_model != self.model else [])
        last: Exception | None = None
        for model in models:
            for i in range(self.attempts):
                try:
                    return self._read_once(model, image_jpeg)
                except errors.APIError as e:
                    if getattr(e, "code", None) not in self.RETRY_CODES:
                        raise
                    last = e
                    if i < self.attempts - 1:
                        self._sleep(2 * (2 ** i))
        raise RuntimeError(f"Gemini עמוס כרגע, כדאי לנסות שוב בעוד כמה דקות ({last})")

    def _read_once(self, model: str, image_jpeg: bytes) -> ParsedForm:
        from google.genai import types
        resp = self._client.models.generate_content(
            model=model,
            contents=[types.Part.from_bytes(data=image_jpeg, mime_type="image/jpeg"),
                      "Transcribe this order form."],
            config=types.GenerateContentConfig(
                system_instruction=SYSTEM_PROMPT,
                response_mime_type="application/json",
                response_schema=RESPONSE_SCHEMA,
                temperature=0,
            ),
        )
        data = json.loads(resp.text)
        return ParsedForm.from_dict(data, model=model)
