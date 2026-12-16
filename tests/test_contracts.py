"""Static manifest, configuration, asset, CSS-token, and security contract tests for Chatora."""

from __future__ import annotations

import json
import re
import shutil
import struct
import subprocess
import unittest
from pathlib import Path

import yaml

PLUGIN_DIR = Path(__file__).resolve().parent.parent
EXPECTED_THEMES = {"whitey", "github", "gothic", "newsprint", "night", "pixyll"}
EXPECTED_WIDTHS = {"paper", "wide", "full"}
EXPECTED_FILTERS = {"conversation", "assistant", "full"}
MAX_THUMBNAIL_BYTES = 20 * 1024


def _iter_source_files(*suffixes: str) -> list[Path]:
    roots = ("api", "helpers", "extensions", "webui")
    found: list[Path] = []
    for root in roots:
        base = PLUGIN_DIR / root
        if not base.exists():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file():
                continue
            if "__pycache__" in path.parts:
                continue
            if not suffixes or path.suffix.lower() in suffixes:
                found.append(path)
    return found


def _read_png_dimensions(path: Path) -> tuple[int, int]:
    data = path.read_bytes()
    if len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n":
        raise AssertionError(f"{path} is not a valid PNG file")
    if data[12:16] != b"IHDR":
        raise AssertionError(f"{path} missing PNG IHDR chunk")
    width, height = struct.unpack(">II", data[16:24])
    return width, height


class ChatoraContractTests(unittest.TestCase):
    def test_manifest_fields_and_directory_name(self):
        manifest_path = PLUGIN_DIR / "plugin.yaml"
        self.assertTrue(manifest_path.is_file(), "plugin.yaml must exist")
        manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
        self.assertIsInstance(manifest, dict)

        for field in ("name", "title", "description", "version"):
            self.assertIn(field, manifest, f"Missing required manifest field: {field}")
            self.assertTrue(str(manifest[field]).strip(), f"Empty manifest field: {field}")

        self.assertEqual(manifest["name"], PLUGIN_DIR.name)
        self.assertEqual(manifest["name"], "chatora")
        self.assertEqual(manifest["title"], "Chatora Chat Viewer")
        self.assertLessEqual(len(manifest["description"]), 500)
        self.assertEqual(manifest.get("settings_sections"), [])
        self.assertIs(manifest.get("always_enabled"), False)

    def test_required_community_files_and_gitignore(self):
        for rel in ("LICENSE", "README.md", ".gitignore", "default_config.yaml"):
            path = PLUGIN_DIR / rel
            self.assertTrue(path.is_file(), f"Missing required community file: {rel}")
            self.assertGreater(path.stat().st_size, 0, f"{rel} must not be empty")

        license_text = (PLUGIN_DIR / "LICENSE").read_text(encoding="utf-8")
        self.assertIn("MIT License", license_text)

        gitignore_lines = {
            line.strip()
            for line in (PLUGIN_DIR / ".gitignore").read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.strip().startswith("#")
        }
        for required_entry in ("config.json", "__pycache__/", ".env", ".env.*", ".toggle-0", ".toggle-1"):
            self.assertIn(required_entry, gitignore_lines)

    def test_default_config_matches_config_html_and_js_defaults(self):
        defaults_path = PLUGIN_DIR / "default_config.yaml"
        config_html_path = PLUGIN_DIR / "webui" / "config.html"
        defaults = yaml.safe_load(defaults_path.read_text(encoding="utf-8"))
        self.assertIsInstance(defaults, dict)

        html = config_html_path.read_text(encoding="utf-8")
        bound_keys = set(re.findall(r"\b(?:config|cfg)\.([a-zA-Z0-9_]+)\b", html))
        default_keys = set(defaults.keys())

        self.assertEqual(
            bound_keys,
            default_keys,
            f"config.html bindings {sorted(bound_keys)} != default_config.yaml keys {sorted(default_keys)}",
        )

        # Validate default value domains
        self.assertIsInstance(defaults["inline_table_wrap"], bool)
        self.assertIsInstance(defaults["scroll_to_latest"], bool)
        self.assertIs(defaults["scroll_to_latest"], True)
        self.assertIn(defaults["default_theme"], EXPECTED_THEMES)
        self.assertIn(defaults["default_width"], EXPECTED_WIDTHS)
        self.assertIn(defaults["default_filter"], EXPECTED_FILTERS)
        self.assertIsInstance(defaults["default_font_size"], int)
        self.assertGreaterEqual(defaults["default_font_size"], 13)
        self.assertLessEqual(defaults["default_font_size"], 22)
        self.assertIsInstance(defaults["toggle_shortcut"], str)

        # Verify JS DEFAULT_CONFIG matches default_config.yaml exactly.
        node = shutil.which("node")
        if node:
            utils_url = (PLUGIN_DIR / "webui" / "chatora-utils.js").as_uri()
            proc = subprocess.run(
                [
                    node,
                    "--input-type=module",
                    "-e",
                    f"import {{ DEFAULT_CONFIG }} from {json.dumps(utils_url)}; console.log(JSON.stringify(DEFAULT_CONFIG));",
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, f"Failed to import chatora-utils.js: {proc.stderr}")
            js_defaults = json.loads(proc.stdout)
            self.assertEqual(js_defaults, defaults)

    def test_all_referenced_chatora_css_tokens_exist_in_all_themes(self):
        themes_css = (PLUGIN_DIR / "webui" / "css" / "chatora-themes.css").read_text(encoding="utf-8")
        block_re = re.compile(
            r'\.chatora-theme-scope\[data-chatora-theme="([a-z0-9_-]+)"\]\s*\{([^}]*)\}',
            re.DOTALL,
        )
        theme_vars: dict[str, set[str]] = {}
        for theme_id, body in block_re.findall(themes_css):
            theme_vars.setdefault(theme_id, set()).update(re.findall(r"(--chatora-[a-z0-9-]+)\s*:", body))

        self.assertEqual(set(theme_vars.keys()), EXPECTED_THEMES)

        # --chatora-font-size is set dynamically via inline style on .chatora-root / popout body.
        dynamic_vars = {"--chatora-font-size"}
        referenced_vars: set[str] = set()
        for rel in ("webui/config.html", "webui/css/chatora-shell.css", "webui/chatora-popout.js"):
            text = (PLUGIN_DIR / rel).read_text(encoding="utf-8")
            referenced_vars.update(re.findall(r"var\(\s*(--chatora-[a-z0-9-]+)", text))

        referenced_vars -= dynamic_vars
        self.assertGreater(len(referenced_vars), 0)

        for theme_id in sorted(EXPECTED_THEMES):
            missing = referenced_vars - theme_vars[theme_id]
            self.assertEqual(
                missing,
                set(),
                f"Theme '{theme_id}' is missing CSS custom properties: {sorted(missing)}",
            )

    def test_thumbnail_is_square_png_within_size_limit(self):
        thumb = PLUGIN_DIR / "webui" / "thumbnail.png"
        self.assertTrue(thumb.is_file(), "webui/thumbnail.png must exist")
        size_bytes = thumb.stat().st_size
        self.assertGreater(size_bytes, 0)
        self.assertLessEqual(
            size_bytes,
            MAX_THUMBNAIL_BYTES,
            f"Thumbnail is {size_bytes} bytes; must be <= {MAX_THUMBNAIL_BYTES} bytes (20 KB)",
        )
        width, height = _read_png_dimensions(thumb)
        self.assertEqual(width, height, f"Thumbnail must be square, got {width}x{height}")
        self.assertGreaterEqual(width, 128, f"Thumbnail too small: {width}x{height}")

    def test_no_window_alert_confirm_or_prompt_in_frontend(self):
        forbidden = re.compile(r"\b(?:window\.)?(?:alert|confirm|prompt)\s*\(")
        for path in _iter_source_files(".js", ".html"):
            text = path.read_text(encoding="utf-8")
            match = forbidden.search(text)
            self.assertIsNone(
                match,
                f"Forbidden browser dialog call in {path.relative_to(PLUGIN_DIR)}: {match.group(0) if match else ''}",
            )

    def test_no_external_cdn_or_remote_asset_urls(self):
        cdn_re = re.compile(
            r"https?://(?:[^\s\"'<>]*(?:cdn|unpkg\.com|jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com|cloudflare\.com))",
            re.IGNORECASE,
        )
        remote_tag_re = re.compile(
            r"(?:src|href)\s*=\s*[\"']https?://|@import\s+(?:url\()?[\"']https?://",
            re.IGNORECASE,
        )
        for path in _iter_source_files(".js", ".html", ".css", ".py"):
            text = path.read_text(encoding="utf-8")
            m_cdn = cdn_re.search(text)
            self.assertIsNone(
                m_cdn,
                f"External CDN URL in {path.relative_to(PLUGIN_DIR)}: {m_cdn.group(0) if m_cdn else ''}",
            )
            m_tag = remote_tag_re.search(text)
            self.assertIsNone(
                m_tag,
                f"Remote asset import/tag in {path.relative_to(PLUGIN_DIR)}: {m_tag.group(0) if m_tag else ''}",
            )

    def test_no_raw_fetch_calls_in_frontend_js(self):
        raw_fetch_re = re.compile(r"(?<![.\w])fetch\s*\(")
        for path in _iter_source_files(".js"):
            text = path.read_text(encoding="utf-8")
            stripped = re.sub(r"//.*", "", text)
            match = raw_fetch_re.search(stripped)
            self.assertIsNone(
                match,
                f"Raw fetch() call found in {path.relative_to(PLUGIN_DIR)}; use callJsonApi/fetchApi instead",
            )

    def test_no_sys_path_or_importlib_loader_hacks_in_python_sources(self):
        for path in _iter_source_files(".py"):
            text = path.read_text(encoding="utf-8")
            self.assertNotIn(
                "sys.path",
                text,
                f"sys.path manipulation forbidden in {path.relative_to(PLUGIN_DIR)}",
            )
            self.assertNotIn(
                "spec_from_file_location",
                text,
                f"Dynamic spec_from_file_location forbidden in {path.relative_to(PLUGIN_DIR)}",
            )

    def test_no_private_workspace_paths_in_plugin_docs(self):
        for rel in ("README.md", "AGENTS.md", "plugin.yaml"):
            text = (PLUGIN_DIR / rel).read_text(encoding="utf-8")
            self.assertNotIn("agent_zero_config", text, f"Private workspace path leaked into {rel}")

    def test_canvas_surface_order_matches_spec(self):
        reg_js = (
            PLUGIN_DIR
            / "extensions"
            / "webui"
            / "right_canvas_register_surfaces"
            / "register-chatora.js"
        ).read_text(encoding="utf-8")
        self.assertIn("order: 35", reg_js)

    def test_all_referenced_plugin_static_assets_exist(self):
        asset_re = re.compile(r"/plugins/chatora/(webui/[A-Za-z0-9_./-]+)")
        for path in _iter_source_files(".js", ".html", ".css"):
            text = path.read_text(encoding="utf-8")
            for rel in asset_re.findall(text):
                target = PLUGIN_DIR / rel
                self.assertTrue(
                    target.is_file(),
                    f"Referenced asset /plugins/chatora/{rel} (from {path.relative_to(PLUGIN_DIR)}) does not exist",
                )

    def test_all_six_themes_and_inline_table_scope_present(self):
        themes_css = (PLUGIN_DIR / "webui" / "css" / "chatora-themes.css").read_text(encoding="utf-8")
        for theme in EXPECTED_THEMES:
            selector = f'.chatora-theme-scope[data-chatora-theme="{theme}"]'
            self.assertIn(selector, themes_css, f"Missing theme selector: {selector}")

        inline_css = (PLUGIN_DIR / "webui" / "css" / "chatora-inline-tables.css").read_text(encoding="utf-8")
        self.assertIn("body.chatora-inline-table-wrap", inline_css)

    def test_all_javascript_files_pass_node_syntax_check(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node executable not available")
        js_files = _iter_source_files(".js")
        self.assertGreater(len(js_files), 0)
        for js_file in js_files:
            proc = subprocess.run(
                [node, "--check", str(js_file)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(
                proc.returncode,
                0,
                f"node --check failed for {js_file.relative_to(PLUGIN_DIR)}:\n{proc.stderr}",
            )


if __name__ == "__main__":
    unittest.main()
