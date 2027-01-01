# Chatora Chat Viewer (`chatora`) plugin

## Purpose

- Provide a native, offline, Typora-inspired read-only Markdown reading experience inside Agent Zero: docked Right-Canvas / Floating Window, Full-Viewport Presentation Overlay with `80vh` draggable Split View (to reveal the chat composer), print-ready Pop-out Tab, six clean-room themes, configurable keyboard shortcut (`Ctrl+Shift+A`), and toggleable inline chat table wrapping.

## Ownership

- Everything in this plugin repository (`https://github.com/revworxai/chatora-chat-viewer`).
- Not owned here:
  - Core Agent Zero framework and WebUI (never modified by this plugin).

## Local Contracts

- Zero external runtime dependencies and zero external CDNs: reuse Agent Zero's vendored libraries (`marked`, `DOMPurify`, `KaTeX`, `Ace`) and extension points.
- All rendered HTML must pass through Agent Zero's `sanitizeHtml` (`DOMPurify`) before DOM insertion; post-sanitization DOM adjustments (heading IDs, pop-out cloning/rebasing, inline style stripping) must use real DOM APIs and never regex HTML mutation.
- Pop-out tabs enforce a strict `Content-Security-Policy` meta tag with an exact SHA-256 hash for the static Print/Copy script.
- All reader styles stay strictly scoped under `.chatora-*` and `.chatora-theme-scope[data-chatora-theme="..."]`; inline chat table overrides stay strictly under `body.chatora-inline-table-wrap`.
- Backend chat loading validates `ctxid` with `^[A-Za-z0-9_-]{1,64}$`, checks `files.is_in_dir` before touching disk, enforces `MAX_CHAT_FILE_BYTES`, and deep-copies live `kvps` under the context lock.
- Every `config.*` key bound in `webui/config.html` must exist in `default_config.yaml` and match `DEFAULT_CONFIG` in `webui/chatora-utils.js`.
- `config.json`, `.toggle-*`, `.env*`, and `__pycache__/` are local runtime state and are never committed.

## Work Guidance

- Keep backend logic in pure, unit-tested helpers (`helpers/chat_loader.py`, `helpers/chat_formatter.py`); keep `api/chat_markdown.py` as a thin `ApiHandler` shell using standard package imports.
- Keep pure frontend transforms (Markdown preprocessing, TOC extraction, shortcut parsing/matching, config normalization, root selection, scroll capture/restore, bottom-edge scroll anchoring, initial latest-entry scroll policy/positioning, snapshot refresh tracking, Split View bounds/geometry anchoring, Escape action routing, width-preset availability/tooltips/feedback, pop-out assembly) testable in Node (`node --test`).

## Verification

```bash
cd /a0 && /usr/local/bin/python -m unittest discover -s usr/plugins/chatora/tests -t /a0 -v
node --test /a0/usr/plugins/chatora/tests/js/*.test.mjs
```

## Child DOX Index

No children.
