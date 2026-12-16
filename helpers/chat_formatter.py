"""Pure filtering and Markdown formatting for Chatora Chat Viewer."""

from __future__ import annotations

import json
import re
from typing import Any

VALID_FILTERS = ("conversation", "assistant", "full")
_ICON_PREFIX_RE = re.compile(r"icon://\S+\s*")
_BACKTICK_RUN_RE = re.compile(r"`+")
_SKIP_FULL_TYPES = frozenset({"progress"})


def validate_filter(filter_mode: Any) -> str | None:
    """Return canonical filter mode or None when invalid."""
    if isinstance(filter_mode, str) and filter_mode in VALID_FILTERS:
        return filter_mode
    return None


def clean_heading(heading: Any) -> str:
    """Remove icon:// markers and normalize whitespace in log headings."""
    if not heading:
        return ""
    return _ICON_PREFIX_RE.sub("", str(heading)).strip()


def _safe_fence(text: str) -> str:
    """Return a backtick fence longer than any backtick run inside text."""
    longest = max((len(m.group(0)) for m in _BACKTICK_RUN_RE.finditer(text)), default=0)
    return "`" * max(3, longest + 1)


def _inline_code(text: str) -> str:
    """Wrap text in a CommonMark-safe inline code span even if text contains backticks."""
    longest = max((len(m.group(0)) for m in _BACKTICK_RUN_RE.finditer(text)), default=0)
    ticks = "`" * (longest + 1)
    needs_pad = text.startswith("`") or text.endswith("`") or (text.startswith(" ") and text.endswith(" "))
    return f"{ticks} {text} {ticks}" if needs_pad else f"{ticks}{text}{ticks}"


def _extract_attachments(kvps: dict[str, Any]) -> list[str]:
    raw = kvps.get("attachments")
    if not isinstance(raw, (list, tuple)):
        return []
    return [str(item).strip() for item in raw if str(item).strip()]


def _extract_agent_content(content: str) -> str:
    stripped = content.strip()
    if not stripped:
        return ""
    try:
        parsed = json.loads(stripped)
    except (json.JSONDecodeError, TypeError):
        return stripped

    if not isinstance(parsed, dict):
        return stripped

    parts: list[str] = []
    headline = parsed.get("headline")
    if isinstance(headline, str) and headline.strip():
        parts.append(f"**{headline.strip()}**")

    thoughts = parsed.get("thoughts")
    if isinstance(thoughts, list):
        thought_lines = [str(t).strip() for t in thoughts if str(t).strip()]
        if thought_lines:
            parts.append("*Thoughts:*\n" + "\n".join(f"- {line}" for line in thought_lines[:10]))
    elif isinstance(thoughts, str) and thoughts.strip():
        parts.append(f"*Thoughts:* {thoughts.strip()}")

    tool_name = parsed.get("tool_name")
    if isinstance(tool_name, str) and tool_name.strip():
        parts.append(f"**Tool:** `{tool_name.strip()}`")
        tool_args = parsed.get("tool_args")
        if tool_args:
            try:
                args_json = json.dumps(tool_args, indent=2, ensure_ascii=False)
            except (TypeError, ValueError):
                args_json = str(tool_args)
            fence = _safe_fence(args_json)
            parts.append(f"{fence}json\n{args_json}\n{fence}")

    return "\n\n".join(parts) if parts else stripped


def _normalize_item(entry: dict[str, Any], fallback_no: int) -> dict[str, Any]:
    raw_no = entry.get("no")
    no = raw_no if isinstance(raw_no, int) and not isinstance(raw_no, bool) else fallback_no
    raw_agentno = entry.get("agentno", 0)
    agentno = (
        raw_agentno
        if isinstance(raw_agentno, int) and not isinstance(raw_agentno, bool) and raw_agentno >= 0
        else 0
    )
    kvps = entry.get("kvps") if isinstance(entry.get("kvps"), dict) else {}
    return {
        "no": no,
        "id": str(entry.get("id") or ""),
        "type": str(entry.get("type") or ""),
        "agentno": agentno,
        "heading": clean_heading(entry.get("heading")),
        "content": str(entry.get("content") or ""),
        "kvps": kvps,
        "temp": bool(entry.get("temp", False)),
    }


def filter_chat_items(
    logs: list[Any],
    filter_mode: str = "conversation",
    message_no: int | None = None,
) -> list[dict[str, Any]]:
    """Filter raw Agent Zero log entries according to Chatora's filter mode."""
    mode = validate_filter(filter_mode)
    if mode is None:
        raise ValueError(f"Invalid filter mode: {filter_mode!r}")

    if message_no is not None:
        if isinstance(message_no, bool) or not isinstance(message_no, int) or message_no < 0:
            raise ValueError("Invalid message_no")

    items: list[dict[str, Any]] = []
    if not isinstance(logs, list):
        return items

    for idx, raw_entry in enumerate(logs):
        if not isinstance(raw_entry, dict):
            continue

        item = _normalize_item(raw_entry, idx)
        if message_no is not None and item["no"] != message_no:
            continue

        entry_type = item["type"]
        agentno = item["agentno"]
        content_stripped = item["content"].strip()
        attachments = _extract_attachments(item["kvps"])

        if mode == "assistant":
            if entry_type != "response" or agentno > 0 or not content_stripped:
                continue
            items.append(item)
            continue

        if mode == "conversation":
            if entry_type == "user":
                if not content_stripped and not attachments:
                    continue
                items.append(item)
            elif entry_type == "response":
                if agentno > 0 or not content_stripped:
                    continue
                items.append(item)
            continue

        # mode == "full"
        if entry_type in _SKIP_FULL_TYPES:
            continue

        if entry_type == "util":
            if not content_stripped and (not item["heading"] or "progress" in item["kvps"]):
                continue

        if entry_type == "user":
            if not content_stripped and not attachments:
                continue
            items.append(item)
            continue

        if entry_type == "response":
            if not content_stripped:
                continue
            items.append(item)
            continue

        if entry_type == "agent":
            formatted = _extract_agent_content(item["content"])
            if not formatted.strip() and not item["heading"]:
                continue
            item["content"] = formatted
            items.append(item)
            continue

        # Tool, code execution, browser, mcp, subagent, warning, error, info, etc.
        if not content_stripped and not item["heading"] and not item["kvps"]:
            continue
        items.append(item)

    return items


def _label_for_item(item: dict[str, Any]) -> str:
    entry_type = item["type"]
    heading = item["heading"]
    agentno = item.get("agentno", 0)
    if entry_type == "user":
        return "User"
    if entry_type == "response":
        if isinstance(agentno, int) and agentno > 0:
            base = f"Subordinate A{agentno}"
            return f"{base} — {heading}" if heading else base
        return "Assistant"
    if entry_type == "agent":
        return f"Agent — {heading}" if heading else "Agent"
    if entry_type == "code_exe":
        return f"Code Execution — {heading}" if heading else "Code Execution"
    pretty_type = entry_type.replace("_", " ").strip().title() or "Step"
    return f"{pretty_type} — {heading}" if heading else pretty_type


def build_markdown_document(
    name: str,
    created_at: str,
    items: list[dict[str, Any]],
    filter_mode: str = "conversation",
) -> str:
    """Assemble clean standalone Markdown for Copy Markdown and Download .md."""
    del filter_mode  # Kept for signature compatibility.
    title = (name or "").strip() or "Untitled Chat"
    lines: list[str] = [f"# {title}", ""]

    if created_at:
        lines.append(f"*Created: {created_at}*")
        lines.append("")

    lines.append("---")
    lines.append("")

    for item in items:
        entry_type = item.get("type", "")
        content = str(item.get("content") or "").strip()
        kvps = item.get("kvps") if isinstance(item.get("kvps"), dict) else {}
        attachments = _extract_attachments(kvps)

        lines.append(f"## {_label_for_item(item)}")
        lines.append("")

        if entry_type == "code_exe" and content:
            fence = _safe_fence(content)
            lines.append(fence)
            lines.append(content)
            lines.append(fence)
            lines.append("")
            continue

        if content:
            lines.append(content)
            lines.append("")

        if entry_type == "user" and attachments:
            lines.append("**Attachments:**")
            for path in attachments:
                lines.append(f"- {_inline_code(path)}")
            lines.append("")
        elif not content and kvps:
            try:
                kvps_json = json.dumps(kvps, indent=2, ensure_ascii=False)
            except (TypeError, ValueError):
                kvps_json = str(kvps)
            fence = _safe_fence(kvps_json)
            lines.append(f"{fence}json")
            lines.append(kvps_json)
            lines.append(fence)
            lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def format_chat_response(
    chat_data: dict[str, Any],
    *,
    filter_mode: str = "conversation",
    message_no: int | None = None,
    include_markdown: bool = True,
) -> dict[str, Any]:
    """Build the full JSON payload returned by POST /api/plugins/chatora/chat_markdown."""
    items = filter_chat_items(
        chat_data.get("logs") or [],
        filter_mode=filter_mode,
        message_no=message_no,
    )
    name = str(chat_data.get("name") or "")
    created_at = str(chat_data.get("created_at") or "")
    markdown = (
        build_markdown_document(name, created_at, items, filter_mode=filter_mode)
        if include_markdown
        else ""
    )
    total_log_count = int(chat_data.get("total_log_count", len(chat_data.get("logs") or [])))

    return {
        "ok": True,
        "ctxid": str(chat_data.get("ctxid") or ""),
        "name": name,
        "created_at": created_at,
        "version": str(chat_data.get("version") or ""),
        "total_log_count": total_log_count,
        "items": items,
        "markdown": markdown,
    }
