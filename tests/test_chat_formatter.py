"""Unit tests for helpers/chat_formatter.py (TDD + T13 hardening regressions)."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import unittest

_PLUGIN_DIR = Path(__file__).resolve().parent.parent


def _load_helper(name: str):
    spec = importlib.util.spec_from_file_location(
        f"chatora_test_{name}", _PLUGIN_DIR / "helpers" / f"{name}.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


chat_formatter = _load_helper("chat_formatter")
build_markdown_document = chat_formatter.build_markdown_document
filter_chat_items = chat_formatter.filter_chat_items
format_chat_response = chat_formatter.format_chat_response
validate_filter = chat_formatter.validate_filter


SAMPLE_LOGS = [
    {"no": 0, "id": "u0", "type": "user", "heading": "User message", "content": "Compare Python and Rust.", "kvps": {}},
    {"no": 1, "id": "p1", "type": "progress", "heading": "Thinking...", "content": "", "kvps": {}},
    {"no": 2, "id": "ut2", "type": "util", "heading": "", "content": "", "kvps": {"progress": "working"}},
    {
        "no": 3,
        "id": "a3",
        "type": "agent",
        "heading": "icon://psychology Planning",
        "content": json.dumps(
            {
                "headline": "Draft comparison",
                "thoughts": ["Keep it clear", "Add table"],
                "tool_name": "code_execution_tool",
                "tool_args": {"code": "print(1)"},
            }
        ),
        "kvps": {},
    },
    {
        "no": 4,
        "id": "c4",
        "type": "code_exe",
        "heading": "icon://terminal Running check",
        "content": "1\n",
        "kvps": {},
    },
    {
        "no": 5,
        "id": "t5",
        "type": "text_editor",
        "heading": "icon://edit Reading spec",
        "content": "Spec contents...",
        "kvps": {"path": "/a0/spec.md"},
    },
    {
        "no": 6,
        "id": "r6",
        "type": "response",
        "agentno": 0,
        "heading": "",
        "content": "# Comparison\n\n| Lang | Speed |\n| --- | --- |\n| Rust | Fast |",
        "kvps": {},
    },
    {"no": 7, "id": "r7", "type": "response", "heading": "", "content": "   ", "kvps": {}},
    {
        "no": 8,
        "id": "u8",
        "type": "user",
        "heading": "",
        "content": "",
        "kvps": {"attachments": ["/a0/usr/uploads/report.pdf"]},
    },
    {"no": 9, "id": "w9", "type": "warning", "heading": "Heads up", "content": "Rate limit near", "kvps": {}},
    {
        "no": 10,
        "id": "sub10",
        "type": "response",
        "agentno": 1,
        "heading": "Subordinate findings",
        "content": "Subordinate A1 internal summary",
        "kvps": {},
    },
    "malformed-entry",
    None,
]


class ValidateFilterTests(unittest.TestCase):
    def test_accepts_three_canonical_modes(self):
        for mode in ("conversation", "assistant", "full"):
            self.assertEqual(validate_filter(mode), mode)

    def test_rejects_unknown_values(self):
        for bad in ("", None, "all", "clean", "CONVERSATION", 42):
            self.assertIsNone(validate_filter(bad))


class FilterChatItemsTests(unittest.TestCase):
    def test_conversation_mode_keeps_user_and_root_responses_excluding_subordinates(self):
        items = filter_chat_items(SAMPLE_LOGS, "conversation")
        nos = [item["no"] for item in items]
        self.assertEqual(nos, [0, 6, 8])
        self.assertEqual([item["type"] for item in items], ["user", "response", "user"])

    def test_assistant_mode_keeps_only_root_non_empty_responses(self):
        items = filter_chat_items(SAMPLE_LOGS, "assistant")
        self.assertEqual([item["no"] for item in items], [6])
        self.assertEqual(items[0]["type"], "response")
        self.assertEqual(items[0]["agentno"], 0)

    def test_full_mode_includes_tools_agent_and_subordinate_responses(self):
        items = filter_chat_items(SAMPLE_LOGS, "full")
        nos = [item["no"] for item in items]
        # Skips 1 (progress), 2 (progress-only util), 7 (blank response), and malformed entries
        self.assertEqual(nos, [0, 3, 4, 5, 6, 8, 9, 10])

        agent_item = next(i for i in items if i["no"] == 3)
        self.assertEqual(agent_item["heading"], "Planning")
        self.assertIn("Draft comparison", agent_item["content"])
        self.assertIn("code_execution_tool", agent_item["content"])

        code_item = next(i for i in items if i["no"] == 4)
        self.assertEqual(code_item["heading"], "Running check")

        sub_item = next(i for i in items if i["no"] == 10)
        self.assertEqual(sub_item["agentno"], 1)

    def test_message_no_targets_specific_entry(self):
        items = filter_chat_items(SAMPLE_LOGS, "conversation", message_no=6)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["no"], 6)
        self.assertEqual(items[0]["type"], "response")

    def test_message_no_missing_returns_empty_list(self):
        items = filter_chat_items(SAMPLE_LOGS, "conversation", message_no=999)
        self.assertEqual(items, [])

    def test_invalid_filter_raises_value_error(self):
        with self.assertRaises(ValueError):
            filter_chat_items(SAMPLE_LOGS, "invalid")


class BuildMarkdownDocumentTests(unittest.TestCase):
    def test_builds_clean_markdown_with_attachments_subordinates_and_code_blocks(self):
        items = filter_chat_items(SAMPLE_LOGS, "full")
        md = build_markdown_document("My Chat", "2026-12-12T10:00:00Z", items, "full")
        self.assertTrue(md.startswith("# My Chat\n"))
        self.assertIn("2026-12-12T10:00:00Z", md)
        self.assertIn("## User", md)
        self.assertIn("## Assistant", md)
        self.assertIn("## Subordinate A1 — Subordinate findings", md)
        self.assertIn("| Rust | Fast |", md)
        self.assertIn("report.pdf", md)
        self.assertIn("```", md)
        self.assertTrue(md.endswith("\n"))

    def test_safely_fences_attachment_paths_containing_backticks(self):
        items = [
            {
                "no": 0,
                "id": "u0",
                "type": "user",
                "agentno": 0,
                "heading": "",
                "content": "See file",
                "kvps": {"attachments": ["/tmp/my`weird``file.txt"]},
            }
        ]
        md = build_markdown_document("Backtick Test", "", items, "conversation")
        self.assertIn("- ```/tmp/my`weird``file.txt```", md)

    def test_untitled_chat_fallback(self):
        items = filter_chat_items(SAMPLE_LOGS, "assistant")
        md = build_markdown_document("", "", items, "assistant")
        self.assertTrue(md.startswith("# Untitled Chat\n"))


class FormatChatResponseTests(unittest.TestCase):
    def test_returns_spec_compliant_payload(self):
        chat_data = {
            "ctxid": "yrHMKYKZ",
            "name": "Chatora Discussion",
            "created_at": "2026-12-12T10:00:00Z",
            "version": "guid-1:10",
            "total_log_count": len(SAMPLE_LOGS),
            "logs": SAMPLE_LOGS,
        }
        res = format_chat_response(chat_data, filter_mode="conversation")
        self.assertTrue(res["ok"])
        self.assertEqual(res["ctxid"], "yrHMKYKZ")
        self.assertEqual(res["name"], "Chatora Discussion")
        self.assertEqual(res["version"], "guid-1:10")
        self.assertEqual(res["total_log_count"], len(SAMPLE_LOGS))
        self.assertEqual([i["no"] for i in res["items"]], [0, 6, 8])
        self.assertIn("# Chatora Discussion", res["markdown"])

    def test_include_markdown_false_omits_markdown_text(self):
        chat_data = {
            "ctxid": "yrHMKYKZ",
            "name": "Slim Payload",
            "created_at": "",
            "version": "g:1",
            "total_log_count": 1,
            "logs": [SAMPLE_LOGS[0]],
        }
        res = format_chat_response(chat_data, filter_mode="conversation", include_markdown=False)
        self.assertTrue(res["ok"])
        self.assertEqual(len(res["items"]), 1)
        self.assertEqual(res["markdown"], "")


if __name__ == "__main__":
    unittest.main()
