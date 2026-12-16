"""Safe chat loading for Chatora Chat Viewer.

Loads full chat logs from live AgentContext first (immune to frontend DOM
virtualization and up to date for in-flight chats), with a strict path-safe
fallback to persisted `usr/chats/<ctxid>/chat.json`.
"""

from __future__ import annotations

from contextlib import nullcontext
import copy
from datetime import datetime
import json
import os
from pathlib import Path
import re
from typing import Any, Callable

CTXID_PATTERN = re.compile(r"\A[A-Za-z0-9_-]{1,64}\Z")
CHAT_FILE_NAME = "chat.json"
CHATS_REL_DIR = "usr/chats"
MAX_CHAT_FILE_BYTES = 25 * 1024 * 1024


class ChatDataError(Exception):
    """Raised when a chat exists on disk but cannot be decoded safely."""


class ChatFileTooLargeError(ChatDataError):
    """Raised when a persisted chat file exceeds MAX_CHAT_FILE_BYTES."""


def validate_ctxid(ctxid: Any) -> str | None:
    """Return ctxid if it matches the strict allowlist, otherwise None."""
    if not isinstance(ctxid, str):
        return None
    if not CTXID_PATTERN.fullmatch(ctxid):
        return None
    return ctxid


def _serialize_timestamp(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


def _default_live_getter(ctxid: str) -> Any:
    try:
        from agent import AgentContext
    except Exception:
        return None
    return AgentContext.get(ctxid)


def _default_chats_dir() -> str:
    try:
        from helpers import files as a0_files

        return a0_files.get_abs_path(CHATS_REL_DIR)
    except Exception:
        return os.path.abspath(CHATS_REL_DIR)


def _is_within_dir(candidate: Path, base_dir: Path) -> bool:
    try:
        real_base = os.path.realpath(str(base_dir))
        real_candidate = os.path.realpath(str(candidate))
        if os.path.commonpath([real_base, real_candidate]) != real_base:
            return False
    except (OSError, ValueError):
        return False

    try:
        from helpers import files as a0_files

        return bool(a0_files.is_in_dir(real_candidate, real_base))
    except ImportError:
        return True


def _snapshot_log_item(item: Any) -> dict[str, Any]:
    raw: dict[str, Any] | None = None
    if hasattr(item, "output") and callable(item.output):
        candidate = item.output()
        if isinstance(candidate, dict):
            raw = candidate
    elif isinstance(item, dict):
        raw = item

    if raw is None:
        return {}

    snapshot = dict(raw)
    if "kvps" in snapshot and snapshot["kvps"] is not None:
        try:
            snapshot["kvps"] = copy.deepcopy(snapshot["kvps"])
        except Exception:
            snapshot["kvps"] = dict(snapshot["kvps"]) if isinstance(snapshot["kvps"], dict) else {}
    return snapshot


def _extract_live_chat(ctxid: str, context: Any) -> dict[str, Any]:
    log_obj = getattr(context, "log", None)
    lock = getattr(log_obj, "_lock", None) if log_obj is not None else None
    lock_ctx = lock if lock is not None else nullcontext()

    with lock_ctx:
        raw_logs = list(getattr(log_obj, "logs", []) or []) if log_obj is not None else []
        guid = str(getattr(log_obj, "guid", "") or "") if log_obj is not None else ""
        updates = getattr(log_obj, "updates", None) if log_obj is not None else None
        update_count = len(updates) if isinstance(updates, (list, tuple)) else len(raw_logs)
        logs = [_snapshot_log_item(item) for item in raw_logs]

    return {
        "source": "live",
        "ctxid": ctxid,
        "name": str(getattr(context, "name", "") or ""),
        "created_at": _serialize_timestamp(getattr(context, "created_at", "")),
        "version": f"{guid}:{update_count}",
        "total_log_count": len(logs),
        "logs": logs,
    }


def _load_disk_chat(
    ctxid: str,
    chats_dir: str | Path,
    *,
    max_bytes: int = MAX_CHAT_FILE_BYTES,
) -> dict[str, Any] | None:
    base_dir = Path(chats_dir)
    chat_dir = base_dir / ctxid
    chat_file = chat_dir / CHAT_FILE_NAME

    if not _is_within_dir(chat_dir, base_dir) or not _is_within_dir(chat_file, base_dir):
        return None
    if not chat_file.is_file():
        return None

    try:
        file_size = chat_file.stat().st_size
    except OSError as exc:
        raise ChatDataError("Unable to read persisted chat data") from exc

    if file_size > max_bytes:
        raise ChatFileTooLargeError(
            f"Persisted chat file exceeds maximum supported size ({max_bytes} bytes)"
        )

    try:
        raw_text = chat_file.read_text(encoding="utf-8")
        data = json.loads(raw_text)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ChatDataError("Unable to read persisted chat data") from exc

    if not isinstance(data, dict):
        raise ChatDataError("Persisted chat data has invalid structure")

    log_obj = data.get("log") if isinstance(data.get("log"), dict) else {}
    raw_logs = log_obj.get("logs") if isinstance(log_obj.get("logs"), list) else []
    guid = str(log_obj.get("guid") or "")

    return {
        "source": "disk",
        "ctxid": ctxid,
        "name": str(data.get("name") or ""),
        "created_at": _serialize_timestamp(data.get("created_at")),
        "version": f"{guid}:{len(raw_logs)}",
        "total_log_count": len(raw_logs),
        "logs": raw_logs,
    }


def load_chat_data(
    ctxid: Any,
    *,
    live_getter: Callable[[str], Any] | None = None,
    chats_dir: str | Path | None = None,
    max_bytes: int = MAX_CHAT_FILE_BYTES,
) -> dict[str, Any] | None:
    """Load chat metadata and logs from live AgentContext or persisted disk JSON.

    Raises:
        ValueError: if ctxid fails strict allowlist validation.
        ChatFileTooLargeError: if a persisted chat file exceeds max_bytes.
        ChatDataError: if a persisted chat file exists but cannot be decoded.
    """
    valid_ctxid = validate_ctxid(ctxid)
    if valid_ctxid is None:
        raise ValueError("Invalid context ID")

    getter = live_getter if live_getter is not None else _default_live_getter
    live_context = getter(valid_ctxid)
    if live_context is not None:
        return _extract_live_chat(valid_ctxid, live_context)

    resolved_chats_dir = chats_dir if chats_dir is not None else _default_chats_dir()
    return _load_disk_chat(valid_ctxid, resolved_chats_dir, max_bytes=max_bytes)
