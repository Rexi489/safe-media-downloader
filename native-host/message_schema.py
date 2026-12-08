"""Strict Native Messaging JSON request schema validation."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from filename_sanitizer import sanitize_filename_stem
from url_validator import validate_media_url

REQUEST_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
MAX_TITLE_LENGTH = 300

def _mp4_capped_selector(limit: int) -> str:
    return (
        f"bestvideo[height<={limit}][ext=mp4]+bestaudio[ext=m4a]/"
        f"bestvideo[width<={limit}][ext=mp4]+bestaudio[ext=m4a]/"
        f"bestvideo[height<={limit}]+bestaudio/"
        f"bestvideo[width<={limit}]+bestaudio/"
        f"best[height<={limit}]/best[width<={limit}]/"
        "bestvideo+bestaudio/best[ext=mp4]/best/bestvideo"
    )


FORMAT_SPECS: dict[str, dict[str, str]] = {
    "best_mp4": {
        "ytdlp_format": "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best[ext=mp4]/best/bestvideo",
        "merge_ext": "mp4",
        "mode": "video",
    },
    "1080p_mp4": {
        "ytdlp_format": _mp4_capped_selector(1080),
        "merge_ext": "mp4",
        "mode": "video",
    },
    "720p_mp4": {
        "ytdlp_format": _mp4_capped_selector(720),
        "merge_ext": "mp4",
        "mode": "video",
    },
    "480p_mp4": {
        "ytdlp_format": _mp4_capped_selector(480),
        "merge_ext": "mp4",
        "mode": "video",
    },
    "audio_m4a": {
        "ytdlp_format": "bestaudio[ext=m4a]/bestaudio/best",
        "merge_ext": "m4a",
        "mode": "audio",
    },
    "audio_mp3": {
        "ytdlp_format": "bestaudio/best",
        "merge_ext": "mp3",
        "mode": "audio",
    },
    "best_webm": {
        "ytdlp_format": "bestvideo[ext=webm]+bestaudio[ext=webm]/bestvideo+bestaudio/best[ext=webm]/best/bestvideo",
        "merge_ext": "webm",
        "mode": "video",
    },
}


@dataclass(frozen=True)
class ValidatedNativeRequest:
    action: str
    request_id: str
    url: str = ""
    safe_stem: str = "media_download"
    format_id: str = "best_mp4"
    allow_http: bool = False
    target_request_id: str = ""


@dataclass(frozen=True)
class SchemaValidationError(Exception):
    code: str
    message: str
    request_id: str = "unknown"


def _require_exact_keys(payload: dict[str, Any], allowed: set[str], request_id: str) -> None:
    if set(payload.keys()) != allowed:
        raise SchemaValidationError(
            "INVALID_MESSAGE",
            "Request contains unexpected or missing fields.",
            request_id,
        )


def parse_native_request(
    raw: Any,
    resolve_dns: bool = True,
) -> ValidatedNativeRequest:
    """Validate an incoming Native Messaging JSON object against a strict allowlist schema."""
    if not isinstance(raw, dict):
        raise SchemaValidationError("INVALID_MESSAGE", "Message must be a JSON object.")

    request_id = raw.get("requestId")
    if not isinstance(request_id, str) or not REQUEST_ID_RE.match(request_id):
        raise SchemaValidationError("INVALID_MESSAGE", "Invalid or missing requestId.")

    action = raw.get("action")
    if not isinstance(action, str):
        raise SchemaValidationError("INVALID_MESSAGE", "Invalid or missing action.", request_id)

    if action == "ping":
        _require_exact_keys(raw, {"action", "requestId"}, request_id)
        return ValidatedNativeRequest(action="ping", request_id=request_id)

    if action == "cancel":
        _require_exact_keys(raw, {"action", "requestId", "targetRequestId"}, request_id)
        target_id = raw.get("targetRequestId")
        if not isinstance(target_id, str) or not REQUEST_ID_RE.match(target_id):
            raise SchemaValidationError("INVALID_MESSAGE", "Invalid targetRequestId.", request_id)
        return ValidatedNativeRequest(
            action="cancel", request_id=request_id, target_request_id=target_id
        )

    if action == "probe":
        _require_exact_keys(raw, {"action", "requestId", "url", "allowHttp"}, request_id)
        allow_http = raw.get("allowHttp")
        if not isinstance(allow_http, bool):
            raise SchemaValidationError("INVALID_MESSAGE", "allowHttp must be boolean.", request_id)
        url_check = validate_media_url(
            raw.get("url", ""), allow_http=allow_http, resolve_dns=resolve_dns
        )
        if not url_check.ok:
            raise SchemaValidationError(url_check.code, url_check.reason, request_id)
        return ValidatedNativeRequest(
            action="probe",
            request_id=request_id,
            url=url_check.normalized_url,
            allow_http=allow_http,
        )

    if action == "download":
        _require_exact_keys(
            raw,
            {"action", "requestId", "url", "title", "formatId", "allowHttp"},
            request_id,
        )
        allow_http = raw.get("allowHttp")
        if not isinstance(allow_http, bool):
            raise SchemaValidationError("INVALID_MESSAGE", "allowHttp must be boolean.", request_id)

        format_id = raw.get("formatId")
        if not isinstance(format_id, str) or format_id not in FORMAT_SPECS:
            raise SchemaValidationError("INVALID_MESSAGE", "Unsupported formatId.", request_id)

        title = raw.get("title")
        if not isinstance(title, str):
            raise SchemaValidationError("INVALID_MESSAGE", "title must be a string.", request_id)

        url_check = validate_media_url(
            raw.get("url", ""), allow_http=allow_http, resolve_dns=resolve_dns
        )
        if not url_check.ok:
            raise SchemaValidationError(url_check.code, url_check.reason, request_id)

        safe_stem = sanitize_filename_stem(title[:MAX_TITLE_LENGTH])
        return ValidatedNativeRequest(
            action="download",
            request_id=request_id,
            url=url_check.normalized_url,
            safe_stem=safe_stem,
            format_id=format_id,
            allow_http=allow_http,
        )

    raise SchemaValidationError("INVALID_MESSAGE", f"Unsupported action '{action}'.", request_id)
