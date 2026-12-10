import hashlib
import hmac

import pytest

from app import imaging
from app.security import RateLimiter, hash_password, verify_password
from app.whatsapp import normalize_phone, parse_webhook, verify_signature


def test_password_hash_roundtrip():
    h = hash_password("correct horse battery")
    assert verify_password("correct horse battery", h)
    assert not verify_password("wrong password!", h)
    with pytest.raises(ValueError):
        hash_password("short")


def test_signature():
    body = b'{"x":1}'
    sig = "sha256=" + hmac.new(b"secret", body, hashlib.sha256).hexdigest()
    assert verify_signature("secret", body, sig)
    assert not verify_signature("secret", body + b" ", sig)
    assert not verify_signature("secret", body, None)
    assert not verify_signature("", body, sig)


def test_parse_webhook_and_phone():
    payload = {"entry": [{"changes": [{"value": {"messages": [
        {"id": "wamid.1", "from": "972501234567", "type": "image", "image": {"id": "MEDIA", "mime_type": "image/jpeg"}},
        {"id": "wamid.2", "from": "972501234567", "type": "text", "text": {"body": "שלום"}}]}}]}]}
    msgs = parse_webhook(payload)
    assert [m.kind for m in msgs] == ["image", "text"] and msgs[0].media_id == "MEDIA"
    assert normalize_phone("050-123-4567") == "972501234567"


def test_rate_limiter():
    rl = RateLimiter(2, 60)
    assert rl.allow("a") and rl.allow("a") and not rl.allow("a") and rl.allow("b")


def test_image_rejects_non_images(form_jpeg):
    with pytest.raises(imaging.ImageRejected):
        imaging.sanitize(b"MZ\x90\x00 executable", 10_000_000)
    with pytest.raises(imaging.ImageRejected):
        imaging.sanitize(form_jpeg, 100)
    jpeg, sha = imaging.sanitize(form_jpeg, 10_000_000)
    assert jpeg.startswith(b"\xff\xd8") and len(sha) == 64
    assert imaging.enhance(jpeg).startswith(b"\xff\xd8")
