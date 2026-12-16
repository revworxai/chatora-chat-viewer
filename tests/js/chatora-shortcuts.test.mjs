import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_TOGGLE_SHORTCUT,
  parseShortcut,
  normalizeShortcut,
  formatShortcut,
  eventToShortcut,
  matchesShortcut,
  isEditableTarget,
} from "../../webui/chatora-shortcuts.js";

test("DEFAULT_TOGGLE_SHORTCUT is Ctrl+Shift+A", () => {
  assert.equal(DEFAULT_TOGGLE_SHORTCUT, "Ctrl+Shift+A");
});

test("parseShortcut parses standard modifier combinations", () => {
  const parsed = parseShortcut("Ctrl+Shift+A");
  assert.deepEqual(parsed, {
    ctrl: true,
    alt: false,
    shift: true,
    meta: false,
    key: "A",
  });

  const reordered = parseShortcut("shift + meta + alt + k");
  assert.deepEqual(reordered, {
    ctrl: false,
    alt: true,
    shift: true,
    meta: true,
    key: "K",
  });
});

test("parseShortcut handles aliases, literal +, and special keys", () => {
  assert.deepEqual(parseShortcut("Control+Option+Space"), {
    ctrl: true,
    alt: true,
    shift: false,
    meta: false,
    key: "Space",
  });
  assert.deepEqual(parseShortcut("Cmd+Shift+Enter"), {
    ctrl: false,
    alt: false,
    shift: true,
    meta: true,
    key: "Enter",
  });
  assert.deepEqual(parseShortcut("Ctrl+Shift++"), {
    ctrl: true,
    alt: false,
    shift: true,
    meta: false,
    key: "+",
  });
  assert.deepEqual(parseShortcut("F9"), {
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
    key: "F9",
  });
});

test("parseShortcut returns null for empty, modifier-only, or bare single-letter bindings", () => {
  assert.equal(parseShortcut(""), null);
  assert.equal(parseShortcut("   "), null);
  assert.equal(parseShortcut(null), null);
  assert.equal(parseShortcut("Ctrl"), null);
  assert.equal(parseShortcut("Ctrl+Shift"), null);
  assert.equal(parseShortcut("a"), null);
  assert.equal(parseShortcut("K"), null);
  assert.equal(parseShortcut("Shift+A"), null);
});

test("normalizeShortcut produces canonical order Ctrl+Alt+Shift+Meta+Key", () => {
  assert.equal(normalizeShortcut("shift+ctrl+a"), "Ctrl+Shift+A");
  assert.equal(normalizeShortcut("Meta+Alt+Shift+Ctrl+r"), "Ctrl+Alt+Shift+Meta+R");
  assert.equal(normalizeShortcut("ctrl+shift+\\"), "Ctrl+Shift+\\");
  assert.equal(normalizeShortcut("ctrl+shift++"), "Ctrl+Shift++");
  assert.equal(normalizeShortcut(""), "");
  assert.equal(normalizeShortcut("   "), "");
  assert.equal(normalizeShortcut("Ctrl+Shift"), "");
  assert.equal(normalizeShortcut("a"), "");
});

test("formatShortcut formats cleanly for Windows/Linux vs macOS", () => {
  assert.equal(formatShortcut("Ctrl+Shift+A", false), "Ctrl+Shift+A");
  assert.equal(formatShortcut("Ctrl+Shift+A", true), "⌃⇧A");
  assert.equal(formatShortcut("Meta+Alt+Shift+K", true), "⌥⇧⌘K");
  assert.equal(formatShortcut("", false), "Disabled");
  assert.equal(formatShortcut("", true), "Disabled");
});

test("eventToShortcut builds canonical string from KeyboardEvent shapes including Numpad", () => {
  assert.equal(
    eventToShortcut({
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
      key: "A",
      code: "KeyA",
    }),
    "Ctrl+Shift+A",
  );

  // macOS Option+A often produces e.key === "å" while e.code === "KeyA"
  assert.equal(
    eventToShortcut({
      ctrlKey: false,
      shiftKey: false,
      altKey: true,
      metaKey: true,
      key: "å",
      code: "KeyA",
    }),
    "Alt+Meta+A",
  );

  // Digit key with Shift produces "!" as key, "Digit1" as code
  assert.equal(
    eventToShortcut({
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
      key: "!",
      code: "Digit1",
    }),
    "Ctrl+Shift+1",
  );

  // Numpad keys resolve cleanly
  assert.equal(
    eventToShortcut({
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      key: "5",
      code: "Numpad5",
    }),
    "Ctrl+5",
  );
  assert.equal(
    eventToShortcut({
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      key: "+",
      code: "NumpadAdd",
    }),
    "Ctrl++",
  );

  // Modifier-only press returns null
  assert.equal(
    eventToShortcut({
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      key: "Control",
      code: "ControlLeft",
    }),
    null,
  );

  // Bare letter without Ctrl/Alt/Meta returns null
  assert.equal(
    eventToShortcut({
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      key: "a",
      code: "KeyA",
    }),
    null,
  );

  // Shift+letter alone returns null (would hijack typing capitals)
  assert.equal(
    eventToShortcut({
      ctrlKey: false,
      shiftKey: true,
      altKey: false,
      metaKey: false,
      key: "A",
      code: "KeyA",
    }),
    null,
  );
});

test("matchesShortcut matches exact modifiers, Ctrl+Shift++ on Equal key, and ignores repeat/composing/disabled", () => {
  const ev = {
    ctrlKey: true,
    shiftKey: true,
    altKey: false,
    metaKey: false,
    key: "a",
    code: "KeyA",
    repeat: false,
    isComposing: false,
  };
  assert.equal(matchesShortcut(ev, "Ctrl+Shift+A"), true);
  assert.equal(matchesShortcut(ev, "shift+ctrl+a"), true);
  assert.equal(matchesShortcut(ev, "Ctrl+A"), false);
  assert.equal(matchesShortcut(ev, ""), false);
  assert.equal(matchesShortcut(ev, null), false);

  assert.equal(matchesShortcut({ ...ev, repeat: true }, "Ctrl+Shift+A"), false);
  assert.equal(matchesShortcut({ ...ev, isComposing: true }, "Ctrl+Shift+A"), false);
  assert.equal(matchesShortcut({ ...ev, altKey: true }, "Ctrl+Shift+A"), false);
  assert.equal(matchesShortcut({ ...ev, metaKey: true }, "Ctrl+Shift+A"), false);

  // Shift + Equal produces "+" on US keyboards
  assert.equal(
    matchesShortcut(
      {
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        metaKey: false,
        key: "+",
        code: "Equal",
        repeat: false,
        isComposing: false,
      },
      "Ctrl+Shift++",
    ),
    true,
  );
});

test("isEditableTarget detects form controls and contenteditable elements", () => {
  assert.equal(isEditableTarget(null), false);
  assert.equal(isEditableTarget({ tagName: "DIV", isContentEditable: false }), false);
  assert.equal(isEditableTarget({ tagName: "INPUT" }), true);
  assert.equal(isEditableTarget({ tagName: "TEXTAREA" }), true);
  assert.equal(isEditableTarget({ tagName: "SELECT" }), true);
  assert.equal(isEditableTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(
    isEditableTarget({
      tagName: "SPAN",
      isContentEditable: false,
      closest: (sel) => (sel.includes("contenteditable") ? {} : null),
    }),
    true,
  );
});
