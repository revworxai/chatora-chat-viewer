# Chatora Chat Viewer (`chatora`)

A native, 100% offline, Typora-inspired read-only Markdown reading experience for [Agent Zero](https://github.com/agent0ai/agent-zero).

Read long structured responses, wide Markdown tables, math formulas, and syntax-highlighted code blocks comfortably inside Agent Zero — side-by-side while typing your next prompt, in a floating window, in a clean full-viewport presentation overlay for screen sharing, or popped out into a print-ready browser tab.

---

## Features

- **Inline Chat Table Wrapping (On by Default):** Immediately removes forced `white-space: nowrap` from Markdown tables inside Agent Zero's chat stream so 3–6 column tables wrap naturally without horizontal scrollbars, while very wide matrices continue to scroll cleanly. Toggleable at any time from the Chatora toolbar or Plugin Settings.
- **Flexible Reading Surfaces:**
  - **Right Canvas (Docked):** Read the full conversation beside the live chat composer and keep typing follow-up prompts without losing your place.
  - **Floating Window:** Undock Chatora into a draggable, resizable floating window and dock back cleanly with state preserved.
  - **Full-Viewport Presentation Overlay:** Opaque `100vw × 100vh` Typora-styled page hiding Agent Zero chrome — built for deep reading and Zoom/screen-sharing sessions, complete with a **Zen** mode (`T`) that hides the toolbar until you hover the top edge or press `T` again.
  - **Split View (Reveal Composer):** Click **Split** in Chatora's toolbar from any surface (Overlay, Right Canvas, Detached Canvas, or Floating Window) to lift the bottom edge to `80vh` so you can read the thread while composing your next reply in Agent Zero's input box below. Entering Split View preserves your surface geometry (right-anchored from Docked Right Canvas, center-anchored from Detached Canvas / Floating Window, full-width from Presentation Overlay) and uses bottom-edge scroll anchoring so the visible end of the thread stays aligned with the raised panel edge. Drag the bottom edge handle to resize (`25vh` up to `calc(100vh - 120px)`), double-click the handle to reset to `80vh`, or click **Split** again to return to your prior surface.
  - **Pop-out Browser Tab:** Opens a self-contained, same-origin HTML document in a new tab with native browser `Cmd/Ctrl+F` search, dual-monitor support, and `@media print` styling for crisp PDF export.
- **Per-Message & Full-Chat Reading:**
  - Click the **Read in Chatora** icon on any user or assistant message to inspect that message immediately, then click **View in full chat** to expand the entire thread scrolled directly to that message.
  - Click **Read** in the bottom chat composer bar (next to Export) or the Right-Canvas rail icon to open the full conversation, fetched directly from the backend so messages virtualized out of the DOM are always included. Whole-chat views automatically open at the start of the most recent entry (configurable via **Open at latest entry** in Plugin Settings).
- **Message Scope Filters:** Switch in one click between **Conversation** (User + Assistant), **Assistant Only**, and **Full Trace** (includes collapsible `<details>` tool/code/system blocks).
- **Six Clean-Room Typora-Inspired Themes (100% Offline):**
  - **Whitey** *(default)* — Airy classic light paper with crisp hairline rules
  - **GitHub** — Structured technical documentation style
  - **Gothic** — Modern geometric sans with slate-blue accents
  - **Newsprint** — Warm editorial cream paper with classic serif typography
  - **Night** — Low-glare slate dark mode with muted cyan accents
  - **Pixyll** — High-contrast editorial serif headings with airy body rhythm
- **Reading Comfort & Navigation:**
  - Reading width presets: **Paper** (`~720px`), **Wide** (`~1020px`), and **Full** (`100%`) — with live pane-width awareness (subtle muted cue, dynamic tooltips, and an instant hint if clicked while a narrow pane constrains all presets).
  - Font size stepper (`13px`–`22px`).
  - Collapsible **Outline / Table of Contents** (`H1`–`H4`) with smooth jump navigation.
  - One-click **Copy Markdown**, **Download `.md`**, and per-code-block **Copy** buttons.
- **Rich Content Parity & Security:**
  - Reuses Agent Zero's vendored `marked`, `DOMPurify` (`sanitizeHtml`), `KaTeX` (`<latex>`, `$$...$$`, `\[...\]`, `\(...\)`), and `Ace` static syntax highlighter.
  - Rewrites `img://` and `file://` links to Agent Zero's native authenticated endpoints.
  - Zero external CDNs, zero extra Python or npm runtime dependencies, and zero core Agent Zero file modifications.
- **Non-Jittery Auto-Refresh:** When open in whole-chat mode, Chatora silently refreshes after an agent turn finishes while preserving your exact scroll position — never re-rendering mid-stream.

---

## Keyboard Shortcuts

| Shortcut | Scope | Action |
| --- | --- | --- |
| `Ctrl+Shift+A` *(default, configurable)* | Global (works even inside the chat composer) | Toggle Chatora open or closed |
| `Esc` | Presentation Overlay, Split View, or Docked Right Canvas open | Close Chatora (even when focused in the chat composer); yields first to open Agent Zero modals, the chat More (`+`) menu, the `/` / `@` picker, or an active right-canvas width drag |
| `T` | Presentation Overlay open (non-editable focus) | Toggle Zen mode (hide/show toolbar) |

You can rebind, clear (disable), or reset the global toggle shortcut at any time in **Settings → Plugins → Chatora Chat Viewer** using the interactive **Record** control.

---

## Installation

### Option 1: Agent Zero Plugin Hub (Recommended)

1. Open Agent Zero and go to **Settings → Plugins → Plugin Hub**.
2. Search for **Chatora Chat Viewer**.
3. Click **Install** and enable the plugin.

### Option 2: Install from GitHub URL

1. In Agent Zero, open **Settings → Plugins → Install from URL**.
2. Paste:
   ```text
   https://github.com/revworxai/chatora-chat-viewer
   ```
3. Confirm installation and reload the browser page.

### Option 3: Manual Local Installation

Clone into your Agent Zero user plugins directory as `chatora`:

```bash
git clone https://github.com/revworxai/chatora-chat-viewer.git /a0/usr/plugins/chatora
```

Enable the plugin in **Settings → Plugins** and reload Agent Zero's WebUI.

---

## Configuration

Settings live under **Settings → Plugins → Chatora Chat Viewer** (and are also reachable from the gear icon in Chatora's toolbar). Changes apply live upon saving.

| Key | Default | Values / Range | Description |
| --- | --- | --- | --- |
| `inline_table_wrap` | `true` | `true` / `false` | Wrap Markdown tables inside Agent Zero's inline chat stream |
| `default_theme` | `whitey` | `whitey`, `github`, `gothic`, `newsprint`, `night`, `pixyll` | Default reader theme |
| `default_width` | `wide` | `paper`, `wide`, `full` | Default prose column width |
| `default_font_size` | `16` | `13`–`22` (px) | Default base prose font size |
| `default_filter` | `conversation` | `conversation`, `assistant`, `full` | Default whole-chat message filter |
| `show_outline` | `true` | `true` / `false` | Show collapsible Outline / TOC rail when space allows |
| `syntax_highlighting` | `true` | `true` / `false` | Highlight fenced code blocks offline via vendored Ace |
| `auto_refresh` | `true` | `true` / `false` | Silently refresh open whole-chat views when an agent turn completes |
| `scroll_to_latest` | `true` | `true` / `false` | Automatically open whole-chat views at the start of the most recent entry (`false` opens at top) |
| `canvas_enabled` | `true` | `true` / `false` | Register Chatora in the Right-Canvas rail *(reload page after toggling)* |
| `toggle_shortcut` | `"Ctrl+Shift+A"` | Modifier + key combo, `F1`–`F12`, or `""` | Global toggle shortcut (empty string disables) |

---

## Disabling & Uninstalling

- **Disable:** Toggle **Chatora Chat Viewer** off in **Settings → Plugins** and reload the page. All injected buttons, Right-Canvas registrations, overlay elements, keyboard listeners, stylesheets, and inline chat table overrides are removed cleanly, restoring stock Agent Zero styling.
- **Uninstall:** Remove the plugin from **Settings → Plugins** (or delete `/a0/usr/plugins/chatora/`). Chatora stores only its own plugin configuration (`config.json` inside the plugin directory) and lightweight browser UI preferences; it never modifies chat histories or core Agent Zero files.

---

## Development & Tests

From the Agent Zero root directory (`/a0`):

```bash
# Backend & static contract tests (Python stdlib unittest)
/opt/venv-a0/bin/python -m unittest discover -s usr/plugins/chatora/tests -t /a0 -v

# Pure frontend unit tests (Node built-in test runner)
node --test /a0/usr/plugins/chatora/tests/js/*.test.mjs
```

---

## License

Released under the [MIT License](LICENSE).
