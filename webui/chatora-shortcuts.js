/**
 * Chatora Chat Viewer — pure keyboard shortcut utilities (zero DOM side effects).
 * Canonical format: [Ctrl+][Alt+][Shift+][Meta+]<Key>
 */

export const DEFAULT_TOGGLE_SHORTCUT = "Ctrl+Shift+A";

const MODIFIER_ALIASES = new Map([
  ["ctrl", "ctrl"],
  ["control", "ctrl"],
  ["ctl", "ctrl"],
  ["alt", "alt"],
  ["option", "alt"],
  ["opt", "alt"],
  ["shift", "shift"],
  ["meta", "meta"],
  ["cmd", "meta"],
  ["command", "meta"],
  ["super", "meta"],
  ["win", "meta"],
  ["os", "meta"],
]);

const MODIFIER_ONLY_KEYS = new Set([
  "control",
  "ctrl",
  "shift",
  "alt",
  "option",
  "meta",
  "os",
  "super",
  "command",
  "altgraph",
  "dead",
  "process",
  "unidentified",
]);

const NAMED_KEY_MAP = new Map([
  [" ", "Space"],
  ["space", "Space"],
  ["spacebar", "Space"],
  ["enter", "Enter"],
  ["return", "Enter"],
  ["tab", "Tab"],
  ["escape", "Escape"],
  ["esc", "Escape"],
  ["backspace", "Backspace"],
  ["delete", "Delete"],
  ["del", "Delete"],
  ["insert", "Insert"],
  ["home", "Home"],
  ["end", "End"],
  ["pageup", "PageUp"],
  ["pagedown", "PageDown"],
  ["arrowup", "ArrowUp"],
  ["up", "ArrowUp"],
  ["arrowdown", "ArrowDown"],
  ["down", "ArrowDown"],
  ["arrowleft", "ArrowLeft"],
  ["left", "ArrowLeft"],
  ["arrowright", "ArrowRight"],
  ["right", "ArrowRight"],
  ["plus", "+"],
  ["minus", "-"],
]);

const CODE_PUNCTUATION_MAP = new Map([
  ["Backslash", "\\"],
  ["Slash", "/"],
  ["Minus", "-"],
  ["Equal", "="],
  ["BracketLeft", "["],
  ["BracketRight", "]"],
  ["Semicolon", ";"],
  ["Quote", "'"],
  ["Comma", ","],
  ["Period", "."],
  ["Backquote", "`"],
  ["Space", "Space"],
  ["NumpadAdd", "+"],
  ["NumpadSubtract", "-"],
  ["NumpadMultiply", "*"],
  ["NumpadDivide", "/"],
  ["NumpadDecimal", "."],
  ["NumpadEnter", "Enter"],
]);

const FUNCTION_KEY_RE = /^f([1-9]|1[0-2])$/i;

function normalizeKeyToken(rawKey) {
  if (typeof rawKey !== "string") return null;
  const trimmed = rawKey === " " ? " " : rawKey.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (MODIFIER_ONLY_KEYS.has(lower)) return null;

  if (NAMED_KEY_MAP.has(lower)) {
    return NAMED_KEY_MAP.get(lower);
  }

  if (FUNCTION_KEY_RE.test(trimmed)) {
    return trimmed.toUpperCase();
  }

  if (trimmed.length === 1) {
    return /^[a-z]$/i.test(trimmed) ? trimmed.toUpperCase() : trimmed;
  }

  return null;
}

function isFunctionKey(key) {
  return typeof key === "string" && FUNCTION_KEY_RE.test(key);
}

/**
 * Parse a human-authored shortcut string into a normalized descriptor.
 * Returns null if empty, malformed, modifier-only, or unsafe (bare letter / Shift+letter).
 */
export function parseShortcut(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Split on "+" while allowing a literal "+" as the final key token (e.g. "Ctrl++")
  const tokens = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "+" && current.trim().length > 0) {
      tokens.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) {
    tokens.push(current.trim());
  }

  if (!tokens.length) return null;

  const state = {
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
    key: null,
  };

  for (const token of tokens) {
    const mod = MODIFIER_ALIASES.get(token.toLowerCase());
    if (mod) {
      state[mod] = true;
      continue;
    }
    if (state.key !== null) {
      // Multiple non-modifier keys in one shortcut are invalid.
      return null;
    }
    const normalized = normalizeKeyToken(token);
    if (!normalized) return null;
    state.key = normalized;
  }

  if (!state.key) return null;

  const hasPrimaryModifier = state.ctrl || state.alt || state.meta;
  if (!hasPrimaryModifier && !isFunctionKey(state.key)) {
    // Disallow bare letters, digits, punctuation, or Shift+letter which hijack typing.
    return null;
  }

  return state;
}

function serializeParsed(parsed) {
  if (!parsed || !parsed.key) return "";
  const parts = [];
  if (parsed.ctrl) parts.push("Ctrl");
  if (parsed.alt) parts.push("Alt");
  if (parsed.shift) parts.push("Shift");
  if (parsed.meta) parts.push("Meta");
  parts.push(parsed.key);
  return parts.join("+");
}

/**
 * Normalize a shortcut string to canonical "Ctrl+Alt+Shift+Meta+Key" form,
 * or "" when disabled/invalid.
 */
export function normalizeShortcut(raw) {
  const parsed = parseShortcut(raw);
  return parsed ? serializeParsed(parsed) : "";
}

/**
 * Format a shortcut for UI display.
 */
export function formatShortcut(raw, isMac = false) {
  const parsed = parseShortcut(raw);
  if (!parsed) return "Disabled";
  if (isMac) {
    const parts = [];
    if (parsed.ctrl) parts.push("⌃");
    if (parsed.alt) parts.push("⌥");
    if (parsed.shift) parts.push("⇧");
    if (parsed.meta) parts.push("⌘");
    parts.push(parsed.key);
    return parts.join("");
  }
  return serializeParsed(parsed);
}

/**
 * Extract a normalized key token from a KeyboardEvent-like object.
 * Prefers physical event.code for letters/digits/punctuation so macOS Option
 * and Shift combinations resolve consistently.
 */
function keyFromEvent(event) {
  if (!event || typeof event !== "object") return null;

  const code = typeof event.code === "string" ? event.code : "";
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(3);
  }
  if (/^Digit[0-9]$/.test(code)) {
    return code.slice(5);
  }
  if (/^Numpad[0-9]$/.test(code)) {
    return code.slice(6);
  }
  if (CODE_PUNCTUATION_MAP.has(code)) {
    return CODE_PUNCTUATION_MAP.get(code);
  }
  if (FUNCTION_KEY_RE.test(code)) {
    return code.toUpperCase();
  }

  return normalizeKeyToken(event.key);
}

/**
 * Convert a KeyboardEvent-like object into a canonical shortcut string,
 * or null if the keypress is modifier-only or unsafe as a global shortcut.
 */
export function eventToShortcut(event) {
  if (!event || typeof event !== "object") return null;
  const key = keyFromEvent(event);
  if (!key) return null;

  const parsed = {
    ctrl: Boolean(event.ctrlKey),
    alt: Boolean(event.altKey),
    shift: Boolean(event.shiftKey),
    meta: Boolean(event.metaKey),
    key,
  };

  const hasPrimaryModifier = parsed.ctrl || parsed.alt || parsed.meta;
  if (!hasPrimaryModifier && !isFunctionKey(parsed.key)) {
    return null;
  }

  return serializeParsed(parsed);
}

/**
 * Check whether a KeyboardEvent matches a configured shortcut string.
 */
export function matchesShortcut(event, shortcutString) {
  if (!event || typeof event !== "object") return false;
  if (event.repeat || event.isComposing) return false;

  const target = parseShortcut(shortcutString);
  if (!target) return false;

  const eventKey = keyFromEvent(event);
  if (!eventKey) return false;

  const keyMatches =
    eventKey === target.key ||
    (target.key === "+" && Boolean(event.shiftKey) && event.code === "Equal");

  return (
    Boolean(event.ctrlKey) === target.ctrl &&
    Boolean(event.altKey) === target.alt &&
    Boolean(event.shiftKey) === target.shift &&
    Boolean(event.metaKey) === target.meta &&
    keyMatches
  );
}

/**
 * Detect whether the event target is an editable field where single-key
 * shortcuts should not hijack typing.
 */
export function isEditableTarget(target) {
  if (!target || typeof target !== "object") return false;
  const tag = String(target.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (target.isContentEditable === true) {
    return true;
  }
  if (typeof target.closest === "function") {
    try {
      if (target.closest("[contenteditable]:not([contenteditable='false'])")) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function isMacPlatform() {
  if (typeof navigator === "undefined") return false;
  const platform = String(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || "");
  return /mac|iphone|ipad|ipod/i.test(platform);
}
