"""WhatsApp Cloud API (official Meta Graph API) - webhook verification, parsing and replies.

We call the official Graph API directly with httpx instead of a wrapper library: it is the
smallest dependency surface and every call is visible here.
"""
from __future__ import annotations

import hashlib
import hmac
import re
from dataclasses import dataclass

import httpx


def verify_signature(app_secret: str, body: bytes, header: str | None) -> bool:
    """X-Hub-Signature-256: sha256=<hex hmac of raw body with the app secret>."""
    if not app_secret or not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(app_secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header.split("=", 1)[1])


def normalize_phone(p: str) -> str:
    digits = re.sub(r"\D", "", p or "")
    if digits.startswith("0"):
        digits = "972" + digits[1:]
    return digits


@dataclass
class Inbound:
    message_id: str
    phone: str
    kind: str                 # image | text | other
    media_id: str | None = None
    mime: str | None = None
    text: str | None = None


def parse_webhook(payload: dict) -> list[Inbound]:
    out: list[Inbound] = []
    for entry in payload.get("entry", []):
        for change in entry.get("changes", []):
            value = change.get("value", {})
            for m in value.get("messages", []) or []:
                kind = m.get("type", "other")
                msg = Inbound(m.get("id", ""), normalize_phone(m.get("from", "")),
                              kind if kind in ("image", "text") else "other")
                if kind == "image":
                    msg.media_id = m["image"].get("id")
                    msg.mime = m["image"].get("mime_type")
                    msg.text = m["image"].get("caption")
                elif kind == "text":
                    msg.text = m.get("text", {}).get("body")
                out.append(msg)
    return out


class CloudAPI:
    def __init__(self, token: str, phone_number_id: str, version: str = "v23.0"):
        self.base = f"https://graph.facebook.com/{version}"
        self.token, self.phone_id = token, phone_number_id

    def _h(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}

    def download_media(self, media_id: str, max_bytes: int) -> bytes:
        with httpx.Client(timeout=30) as c:
            meta = c.get(f"{self.base}/{media_id}", headers=self._h()).raise_for_status().json()
            if int(meta.get("file_size", 0)) > max_bytes:
                raise ValueError("הקובץ גדול מדי")
            data = c.get(meta["url"], headers=self._h()).raise_for_status().content
        if len(data) > max_bytes:
            raise ValueError("הקובץ גדול מדי")
        return data

    def send_text(self, to: str, body: str) -> None:
        with httpx.Client(timeout=30) as c:
            c.post(f"{self.base}/{self.phone_id}/messages", headers=self._h(),
                   json={"messaging_product": "whatsapp", "to": to, "type": "text",
                         "text": {"body": body[:4000]}}).raise_for_status()
