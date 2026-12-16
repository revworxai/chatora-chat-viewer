"""Unit tests for api/chat_markdown.py (TDD + real framework ApiHandler verification)."""

from __future__ import annotations

import asyncio
import importlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from usr.plugins.chatora.api import chat_markdown as api_mod
from helpers.api import ApiHandler, Response


def _decode_result(result):
    if isinstance(result, Response):
        return result.status_code, json.loads(result.get_data(as_text=True))
    return 200, result


class ChatMarkdownApiTests(unittest.TestCase):
    def setUp(self):
        self.mod = api_mod
        self.handler = self.mod.ChatMarkdown.__new__(self.mod.ChatMarkdown)

    def _call(self, payload):
        raw = asyncio.run(self.handler.process(payload, None))
        return _decode_result(raw)

    def test_handler_inherits_real_api_handler_and_preserves_security_defaults(self):
        self.assertTrue(issubclass(self.mod.ChatMarkdown, ApiHandler))
        self.assertTrue(self.mod.ChatMarkdown.requires_auth())
        self.assertTrue(self.mod.ChatMarkdown.requires_csrf())
        self.assertEqual(self.mod.ChatMarkdown.get_methods(), ["POST"])
        # Ensure we use standard package imports without importlib loader hacks.
        self.assertFalse(hasattr(self.mod, "_load_helper"))
        self.assertIs(self.mod.chat_loader, importlib.import_module("usr.plugins.chatora.helpers.chat_loader"))
        self.assertIs(self.mod.chat_formatter, importlib.import_module("usr.plugins.chatora.helpers.chat_formatter"))

    def test_rejects_missing_or_invalid_context_with_400(self):
        for payload in ({}, {"context": ""}, {"context": "../etc/passwd"}, {"context": 123}):
            status, body = self._call(payload)
            self.assertEqual(status, 400, f"Expected 400 for {payload!r}")
            self.assertFalse(body["ok"])
            self.assertIn("error", body)

    def test_rejects_invalid_filter_with_400(self):
        status, body = self._call({"context": "valid_ctx", "filter": "invalid"})
        self.assertEqual(status, 400)
        self.assertFalse(body["ok"])
        self.assertIn("filter", body["error"].lower())

    def test_rejects_invalid_message_no_with_400(self):
        for bad_no in (-1, "5", True, 1.5):
            status, body = self._call({"context": "valid_ctx", "message_no": bad_no})
            self.assertEqual(status, 400, f"Expected 400 for message_no={bad_no!r}")
            self.assertFalse(body["ok"])

    def test_rejects_non_boolean_include_markdown_with_400(self):
        for bad_flag in ("false", 0, 1, None):
            status, body = self._call({"context": "valid_ctx", "include_markdown": bad_flag})
            self.assertEqual(status, 400, f"Expected 400 for include_markdown={bad_flag!r}")
            self.assertFalse(body["ok"])

    def test_returns_404_when_chat_not_found(self):
        with mock.patch.object(self.mod.chat_loader, "load_chat_data", return_value=None):
            status, body = self._call({"context": "nonexistent_ctx"})
        self.assertEqual(status, 404)
        self.assertEqual(body, {"ok": False, "error": "Chat not found"})

    def test_returns_413_when_disk_chat_exceeds_size_limit(self):
        with mock.patch.object(
            self.mod.chat_loader,
            "load_chat_data",
            side_effect=self.mod.chat_loader.ChatFileTooLargeError("too big"),
        ):
            status, body = self._call({"context": "huge_ctx"})
        self.assertEqual(status, 413)
        self.assertFalse(body["ok"])
        self.assertIn("size", body["error"].lower())

    def test_returns_200_with_spec_payload_for_valid_chat_and_optional_include_markdown(self):
        sample_chat = {
            "source": "live",
            "ctxid": "chat_ok_1",
            "name": "Table Demo",
            "created_at": "2026-12-12T12:00:00+00:00",
            "version": "g1:2",
            "total_log_count": 2,
            "logs": [
                {"no": 0, "id": "u0", "type": "user", "heading": "", "content": "Show table", "kvps": {}},
                {"no": 1, "id": "r1", "type": "response", "heading": "", "content": "| A | B |\n| - | - |\n| 1 | 2 |", "kvps": {}},
            ],
        }
        with mock.patch.object(self.mod.chat_loader, "load_chat_data", return_value=sample_chat):
            status, body = self._call({"context": "chat_ok_1", "filter": "assistant"})
            status_slim, body_slim = self._call(
                {"context": "chat_ok_1", "filter": "assistant", "include_markdown": False}
            )

        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        self.assertEqual(body["ctxid"], "chat_ok_1")
        self.assertEqual(body["name"], "Table Demo")
        self.assertEqual(body["version"], "g1:2")
        self.assertEqual(body["total_log_count"], 2)
        self.assertEqual(len(body["items"]), 1)
        self.assertEqual(body["items"][0]["no"], 1)
        self.assertIn("| A | B |", body["markdown"])

        self.assertEqual(status_slim, 200)
        self.assertEqual(len(body_slim["items"]), 1)
        self.assertEqual(body_slim["markdown"], "")

    def test_supports_disk_fallback_end_to_end_and_message_no(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            chat_dir = Path(tmpdir) / "disk123"
            chat_dir.mkdir()
            (chat_dir / "chat.json").write_text(
                json.dumps(
                    {
                        "id": "disk123",
                        "name": "Persisted Chat",
                        "created_at": "2026-12-11T09:00:00Z",
                        "log": {
                            "guid": "dguid",
                            "logs": [
                                {"no": 0, "id": "u0", "type": "user", "heading": "", "content": "Q1", "kvps": {}},
                                {"no": 1, "id": "r1", "type": "response", "heading": "", "content": "A1", "kvps": {}},
                            ],
                        },
                    }
                ),
                encoding="utf-8",
            )
            orig_load = self.mod.chat_loader.load_chat_data
            with mock.patch.object(
                self.mod.chat_loader,
                "load_chat_data",
                side_effect=lambda ctxid: orig_load(ctxid, live_getter=lambda _: None, chats_dir=tmpdir),
            ):
                status, body = self._call({"context": "disk123", "filter": "conversation", "message_no": 1})

        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        self.assertEqual(len(body["items"]), 1)
        self.assertEqual(body["items"][0]["content"], "A1")

    def test_returns_500_for_non_utf8_disk_chat_end_to_end(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            chat_dir = Path(tmpdir) / "badbytes"
            chat_dir.mkdir()
            (chat_dir / "chat.json").write_bytes(b"\xff\xfe\x00\x80")

            orig_load = self.mod.chat_loader.load_chat_data
            with mock.patch.object(
                self.mod.chat_loader,
                "load_chat_data",
                side_effect=lambda ctxid: orig_load(ctxid, live_getter=lambda _: None, chats_dir=tmpdir),
            ):
                status, body = self._call({"context": "badbytes"})

        self.assertEqual(status, 500)
        self.assertFalse(body["ok"])

    def test_returns_500_without_leaking_internals_on_corrupt_chat_data(self):
        with mock.patch.object(
            self.mod.chat_loader,
            "load_chat_data",
            side_effect=self.mod.chat_loader.ChatDataError("corrupt /secret/path/chat.json"),
        ):
            status, body = self._call({"context": "broken_chat"})
        self.assertEqual(status, 500)
        self.assertFalse(body["ok"])
        self.assertNotIn("/secret/path", body["error"])


if __name__ == "__main__":
    unittest.main()
