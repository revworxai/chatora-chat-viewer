"""Unit tests for helpers/chat_loader.py (TDD + T13 hardening regressions)."""

from __future__ import annotations

from collections import OrderedDict
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import types
from types import SimpleNamespace
import unittest
from unittest import mock

_PLUGIN_DIR = Path(__file__).resolve().parent.parent


def _load_helper(name: str):
    spec = importlib.util.spec_from_file_location(
        f"chatora_test_{name}", _PLUGIN_DIR / "helpers" / f"{name}.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


chat_loader = _load_helper("chat_loader")
ChatDataError = chat_loader.ChatDataError
ChatFileTooLargeError = chat_loader.ChatFileTooLargeError
load_chat_data = chat_loader.load_chat_data
validate_ctxid = chat_loader.validate_ctxid


class _FakeLogItem:
    def __init__(self, payload: dict):
        self._payload = payload

    def output(self) -> dict:
        return dict(self._payload)


class ValidateCtxidTests(unittest.TestCase):
    def test_accepts_valid_alphanumeric_dash_underscore_ids(self):
        for valid in ("yrHMKYKZ", "chat_123", "a-b_C-9", "a" * 64):
            self.assertEqual(validate_ctxid(valid), valid)

    def test_rejects_empty_non_string_traversal_and_oversized_ids(self):
        invalid_cases = [
            "",
            None,
            123,
            "   ",
            "../etc/passwd",
            "..\\secret",
            "foo/bar",
            "foo\\bar",
            "abc\x00def",
            "abc\ndef",
            "abc def",
            "chat.json",
            "a" * 65,
        ]
        for bad in invalid_cases:
            self.assertIsNone(validate_ctxid(bad), f"Expected {bad!r} to be rejected")


class LoadChatDataTests(unittest.TestCase):
    def test_invalid_ctxid_raises_value_error(self):
        with self.assertRaises(ValueError):
            load_chat_data("../escape", live_getter=lambda _: None)

    def test_prefers_live_agent_context_over_disk_and_deep_copies_kvps(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            chat_dir = Path(tmpdir) / "liveChat1"
            chat_dir.mkdir()
            (chat_dir / "chat.json").write_text(
                json.dumps({"id": "liveChat1", "name": "Stale Disk", "log": {"guid": "old", "logs": []}}),
                encoding="utf-8",
            )

            live_kvps = OrderedDict([("attachments", ["/a0/usr/uploads/a.pdf"]), ("nested", {"k": "v"})])
            fake_log = SimpleNamespace(
                _lock=threading.RLock(),
                guid="guid-live-1",
                updates=[0, 1, 2],
                logs=[
                    _FakeLogItem({"no": 0, "id": "u0", "type": "user", "heading": "", "content": "Hi", "kvps": live_kvps}),
                    _FakeLogItem({"no": 1, "id": "r1", "type": "response", "heading": "", "content": "Hello!", "kvps": {}}),
                ],
            )
            fake_ctx = SimpleNamespace(
                id="liveChat1",
                name="Live Title",
                created_at=datetime(2026, 12, 12, 10, 30, 0, tzinfo=timezone.utc),
                log=fake_log,
            )

            result = load_chat_data(
                "liveChat1",
                live_getter=lambda cid: fake_ctx if cid == "liveChat1" else None,
                chats_dir=tmpdir,
            )

            # Mutating live kvps after snapshot must not corrupt returned data.
            live_kvps["attachments"].append("/a0/usr/uploads/mutated.pdf")
            live_kvps["nested"]["k"] = "mutated"

            self.assertIsNotNone(result)
            self.assertEqual(result["source"], "live")
            self.assertEqual(result["ctxid"], "liveChat1")
            self.assertEqual(result["name"], "Live Title")
            self.assertIn("2026-12-12", result["created_at"])
            self.assertEqual(result["version"], "guid-live-1:3")
            self.assertEqual(result["total_log_count"], 2)
            self.assertEqual(len(result["logs"]), 2)
            self.assertEqual(result["logs"][0]["kvps"]["attachments"], ["/a0/usr/uploads/a.pdf"])
            self.assertEqual(result["logs"][0]["kvps"]["nested"]["k"], "v")
            self.assertEqual(result["logs"][1]["content"], "Hello!")

    def test_falls_back_to_disk_json_when_not_in_memory(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            chat_dir = Path(tmpdir) / "disk_chat-2"
            chat_dir.mkdir()
            payload = {
                "id": "disk_chat-2",
                "name": "Archived Chat",
                "created_at": "2026-12-10T08:00:00+00:00",
                "log": {
                    "guid": "disk-guid",
                    "logs": [
                        {"no": 0, "id": "m0", "type": "user", "heading": "", "content": "Prompt", "kvps": {}},
                        {"no": 1, "id": "m1", "type": "response", "heading": "", "content": "Answer", "kvps": {}},
                    ],
                },
            }
            (chat_dir / "chat.json").write_text(json.dumps(payload), encoding="utf-8")

            result = load_chat_data("disk_chat-2", live_getter=lambda _: None, chats_dir=tmpdir)

            self.assertIsNotNone(result)
            self.assertEqual(result["source"], "disk")
            self.assertEqual(result["ctxid"], "disk_chat-2")
            self.assertEqual(result["name"], "Archived Chat")
            self.assertEqual(result["created_at"], "2026-12-10T08:00:00+00:00")
            self.assertEqual(result["version"], "disk-guid:2")
            self.assertEqual(result["total_log_count"], 2)
            self.assertEqual(len(result["logs"]), 2)

    def test_returns_none_when_missing_in_memory_and_on_disk(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            result = load_chat_data("missing_id", live_getter=lambda _: None, chats_dir=tmpdir)
            self.assertIsNone(result)

    def test_rejects_symlink_escaping_chats_directory(self):
        with tempfile.TemporaryDirectory() as base, tempfile.TemporaryDirectory() as outside:
            secret = Path(outside) / "chat.json"
            secret.write_text(json.dumps({"id": "escape", "name": "Secret", "log": {"logs": []}}), encoding="utf-8")
            os.symlink(outside, os.path.join(base, "symchat"))

            result = load_chat_data("symchat", live_getter=lambda _: None, chats_dir=base)
            self.assertIsNone(result)

    def test_corrupt_disk_json_raises_chat_data_error(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            chat_dir = Path(tmpdir) / "badjson"
            chat_dir.mkdir()
            (chat_dir / "chat.json").write_text("{not valid json", encoding="utf-8")

            with self.assertRaises(ChatDataError):
                load_chat_data("badjson", live_getter=lambda _: None, chats_dir=tmpdir)

    def test_non_utf8_disk_json_raises_chat_data_error_not_value_error(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            chat_dir = Path(tmpdir) / "badbytes"
            chat_dir.mkdir()
            (chat_dir / "chat.json").write_bytes(b"\xff\xfe\xfa\xfb")

            with self.assertRaises(ChatDataError):
                load_chat_data("badbytes", live_getter=lambda _: None, chats_dir=tmpdir)

    def test_oversized_disk_chat_raises_chat_file_too_large_error(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            chat_dir = Path(tmpdir) / "hugechat"
            chat_dir.mkdir()
            (chat_dir / "chat.json").write_text("x" * 2048, encoding="utf-8")

            with self.assertRaises(ChatFileTooLargeError):
                load_chat_data(
                    "hugechat",
                    live_getter=lambda _: None,
                    chats_dir=tmpdir,
                    max_bytes=1024,
                )

    def test_is_within_dir_does_not_swallow_unexpected_files_helper_errors(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            target = Path(tmpdir) / "chat1"
            target.mkdir()

            broken_files = types.ModuleType("helpers.files")

            def _boom(*_args, **_kwargs):
                raise RuntimeError("unexpected helper error")

            broken_files.is_in_dir = _boom
            fake_helpers = types.ModuleType("helpers")
            fake_helpers.files = broken_files

            with mock.patch.dict(sys.modules, {"helpers": fake_helpers, "helpers.files": broken_files}):
                with self.assertRaises(RuntimeError):
                    chat_loader._is_within_dir(target, Path(tmpdir))


if __name__ == "__main__":
    unittest.main()
