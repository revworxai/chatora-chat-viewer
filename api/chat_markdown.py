"""Chat Markdown API endpoint for Chatora Chat Viewer.

Exposes POST /api/plugins/chatora/chat_markdown with standard Agent Zero
authentication and CSRF protection. Loads full chat history from live
AgentContext first (with path-safe disk fallback) and returns structured items
plus clean standalone Markdown for reading, copying, and export.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

from helpers.api import ApiHandler, Request, Response

try:
    from usr.plugins.chatora.helpers import chat_formatter, chat_loader
except ImportError:  # pragma: no cover - standalone repo checkout fallback
    from ..helpers import chat_formatter, chat_loader


def _json_error(message: str, status: int) -> Response:
    return Response(
        response=json.dumps({"ok": False, "error": message}),
        status=status,
        mimetype="application/json",
    )


class ChatMarkdown(ApiHandler):
    """Return structured chat items and formatted Markdown for Chatora."""

    async def process(self, input: dict, request: Request) -> dict | Response:
        payload = input if isinstance(input, dict) else {}

        raw_context = payload.get("context")
        ctxid = chat_loader.validate_ctxid(raw_context)
        if ctxid is None:
            return _json_error("Invalid or missing context ID", 400)

        raw_filter = payload.get("filter")
        if raw_filter is None:
            filter_mode = "conversation"
        else:
            filter_mode = chat_formatter.validate_filter(raw_filter)
            if filter_mode is None:
                return _json_error(
                    "Invalid filter mode; expected conversation, assistant, or full",
                    400,
                )

        raw_message_no = payload.get("message_no")
        message_no: int | None = None
        if raw_message_no is not None:
            if (
                isinstance(raw_message_no, bool)
                or not isinstance(raw_message_no, int)
                or raw_message_no < 0
            ):
                return _json_error("Invalid message_no; expected non-negative integer", 400)
            message_no = raw_message_no

        raw_include_markdown = payload.get("include_markdown", True)
        if not isinstance(raw_include_markdown, bool):
            return _json_error("Invalid include_markdown; expected boolean", 400)
        include_markdown = raw_include_markdown

        try:
            chat_data = await asyncio.to_thread(chat_loader.load_chat_data, ctxid)
        except ValueError:
            return _json_error("Invalid or missing context ID", 400)
        except chat_loader.ChatFileTooLargeError:
            return _json_error("Chat file exceeds maximum supported size", 413)
        except chat_loader.ChatDataError:
            return _json_error("Failed to read chat data", 500)
        except Exception:  # noqa: BLE001 - never leak internal paths/details
            return _json_error("Failed to load chat data", 500)

        if chat_data is None:
            return _json_error("Chat not found", 404)

        try:
            result: dict[str, Any] = chat_formatter.format_chat_response(
                chat_data,
                filter_mode=filter_mode,
                message_no=message_no,
                include_markdown=include_markdown,
            )
            return result
        except Exception:  # noqa: BLE001 - safe error boundary
            return _json_error("Failed to format chat data", 500)
