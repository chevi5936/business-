import json

import pytest
from google.genai import errors

from app.ai.gemini import GeminiReader


class _Resp:
    text = json.dumps({"customer_name": "לקוח בדיקה", "account_key": "", "form_number": "0999", "lines": []})


class _Models:
    def __init__(self, fail_models, fail_times):
        self.calls, self.fail_models, self.fail_times = [], fail_models, fail_times

    def generate_content(self, model, **kw):
        self.calls.append(model)
        if model in self.fail_models and self.calls.count(model) <= self.fail_times:
            raise errors.ServerError(503, {"error": {"code": 503, "message": "busy", "status": "UNAVAILABLE"}})
        return _Resp()


def _reader(models):
    r = GeminiReader.__new__(GeminiReader)
    r._client = type("C", (), {"models": models})()
    r.model, r.fallback_model, r.attempts, r._sleep = "main", "backup", 3, lambda s: None
    return r


def test_retries_then_succeeds_on_main_model():
    m = _Models({"main"}, 2)
    f = _reader(m).read(b"x")
    assert m.calls == ["main", "main", "main"] and f.form_number == "0999"


def test_falls_back_when_main_model_stays_busy():
    m = _Models({"main"}, 99)
    _reader(m).read(b"x")
    assert m.calls == ["main"] * 3 + ["backup"]


def test_gives_clear_error_when_everything_busy():
    m = _Models({"main", "backup"}, 99)
    with pytest.raises(RuntimeError, match="עמוס"):
        _reader(m).read(b"x")


def test_non_retryable_error_is_raised_immediately():
    class Bad(_Models):
        def generate_content(self, model, **kw):
            self.calls.append(model)
            raise errors.ClientError(400, {"error": {"code": 400, "message": "bad", "status": "INVALID_ARGUMENT"}})
    m = Bad(set(), 0)
    with pytest.raises(errors.ClientError):
        _reader(m).read(b"x")
    assert m.calls == ["main"]
