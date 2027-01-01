import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  CHATORA_WIDTH_LIMITS_PX,
  DEFAULT_CONFIG,
  DEFAULT_SPLIT_HEIGHT_VH,
  WIDTH_EFFECT_MIN_DELTA_PX,
  applyScrollTops,
  buildSingleMessageMarkdown,
  buildWidthFeedbackMessage,
  buildWidthOptionTooltip,
  captureScrollTops,
  clampFontSize,
  clampSplitHeightVh,
  computeLatestEntryScrollTop,
  computeSplitBoundsPx,
  configSignature,
  createSnapshotRefreshTracker,
  describeWidthAvailability,
  inlineCode,
  measureScrollProseWidth,
  normalizeConfig,
  nudgeSplitHeightVh,
  CANVAS_SURFACE_MODE_DETACHED,
  CANVAS_SURFACE_MODE_DOCKED,
  buildOverlayStyle,
  computeBottomAnchoredScrollTop,
  normalizeSplitAnchor,
  resolveCanvasReturnMode,
  resolveCanvasSplitOrigin,
  resolveEscapeAction,
  resolveInitialScrollAction,
  roleInfoForItem,
  sanitizeFilename,
  scrollRootsToLatestEntry,
  selectActiveRoot,
  shouldOverlayHandleEscape,
  splitHeightFromPointerY,
  widthAvailabilityBand,
} from "../../webui/chatora-utils.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SHELL_CSS_PATH = join(__dirname, "..", "..", "webui", "css", "chatora-shell.css");

describe("normalizeConfig & configSignature", () => {
  it("clamps invalid values to safe defaults and normalizes shortcuts", () => {
    const cfg = normalizeConfig({
      inline_table_wrap: false,
      default_theme: "unknown",
      default_width: "huge",
      default_font_size: 42,
      default_filter: "invalid",
      show_outline: false,
      syntax_highlighting: false,
      auto_refresh: false,
      scroll_to_latest: false,
      canvas_enabled: false,
      toggle_shortcut: "shift+ctrl+k",
    });

    assert.deepEqual(cfg, {
      inline_table_wrap: false,
      default_theme: DEFAULT_CONFIG.default_theme,
      default_width: DEFAULT_CONFIG.default_width,
      default_font_size: 22,
      default_filter: DEFAULT_CONFIG.default_filter,
      show_outline: false,
      syntax_highlighting: false,
      auto_refresh: false,
      scroll_to_latest: false,
      canvas_enabled: false,
      toggle_shortcut: "Ctrl+Shift+K",
    });
    assert.equal(normalizeConfig({}).scroll_to_latest, true);
    assert.equal(clampFontSize(5), 13);
    assert.equal(clampFontSize("NaN"), 16);
    assert.equal(configSignature({ toggle_shortcut: "shift+ctrl+a" }), configSignature({ toggle_shortcut: "Ctrl+Shift+A" }));
  });

  it("allows empty string toggle_shortcut to represent disabled shortcut", () => {
    const cfg = normalizeConfig({ toggle_shortcut: "" });
    assert.equal(cfg.toggle_shortcut, "");
  });
});

describe("selectActiveRoot", () => {
  function makeRoot(mode, { connected = true, width = 800, height = 600 } = {}) {
    return {
      isConnected: connected,
      dataset: { chatoraMode: mode },
      getBoundingClientRect: () => ({ width, height }),
    };
  }

  it("prioritizes overlay root when Presentation Overlay is open even if canvas is mounted first", () => {
    const canvas = makeRoot("canvas");
    const overlay = makeRoot("overlay");
    const chosen = selectActiveRoot([canvas, overlay], { overlayOpen: true, floatingOpen: false });
    assert.equal(chosen, overlay);
  });

  it("prioritizes modal root when Floating Window is open and overlay is closed", () => {
    const canvas = makeRoot("canvas");
    const modal = makeRoot("modal");
    const chosen = selectActiveRoot([canvas, modal], { overlayOpen: false, floatingOpen: true });
    assert.equal(chosen, modal);
  });

  it("falls back to first visible connected root when neither overlay nor modal is open", () => {
    const hidden = makeRoot("canvas", { width: 0, height: 0 });
    const visible = makeRoot("canvas", { width: 640, height: 480 });
    assert.equal(selectActiveRoot([hidden, visible]), visible);
    assert.equal(selectActiveRoot([makeRoot("canvas", { connected: false })]), null);
  });
});

describe("captureScrollTops & applyScrollTops (behavioral scroll-preservation test)", () => {
  it("captures connected .chatora-scroll positions and restores them instantaneously", () => {
    const calls = [];
    const scroller = {
      isConnected: true,
      scrollTop: 420,
      scrollTo(opts) {
        calls.push(opts);
        this.scrollTop = opts.top;
      },
    };
    const root = {
      isConnected: true,
      querySelector: (sel) => (sel === ".chatora-scroll" ? scroller : null),
    };

    const captured = captureScrollTops([root]);
    assert.equal(captured.get(scroller), 420);

    // Simulate DOM update resetting scroll to 0, then restoring
    scroller.scrollTop = 0;
    applyScrollTops(captured);

    assert.deepEqual(calls, [{ top: 420, behavior: "instant" }]);
    assert.equal(scroller.scrollTop, 420);
  });

  it("skips disconnected roots/scrollers safely", () => {
    const disconnectedScroller = { isConnected: false, scrollTop: 99 };
    const map = new Map([[disconnectedScroller, 250]]);
    applyScrollTops(map);
    assert.equal(disconnectedScroller.scrollTop, 99);
  });
});

describe("roleInfoForItem, inlineCode, buildSingleMessageMarkdown & sanitizeFilename", () => {
  it("distinguishes root Assistant responses from Subordinate responses", () => {
    assert.equal(roleInfoForItem({ type: "response", agentno: 0 }).label, "Assistant");
    assert.equal(roleInfoForItem({ type: "response", agentno: 0 }).isTool, false);
    const sub = roleInfoForItem({ type: "response", agentno: 2, heading: "Audit" });
    assert.equal(sub.label, "Subordinate A2 — Audit");
    assert.equal(sub.isTool, true);
  });

  it("safely wraps attachment paths containing backticks in single-message Markdown", () => {
    assert.equal(inlineCode("a`b"), "``a`b``");
    const md = buildSingleMessageMarkdown("Demo", {
      type: "user",
      content: "Check file",
      kvps: { attachments: ["/tmp/`weird`.txt"] },
    });
    assert.ok(md.includes("- ``/tmp/`weird`.txt``"));
  });

  it("sanitizes filenames including leading/trailing dots and empty inputs", () => {
    assert.equal(sanitizeFilename("My Chat: v2.1!"), "my-chat-v2.1");
    assert.equal(sanitizeFilename("...hidden..."), "hidden");
    assert.equal(sanitizeFilename("..."), "chatora-chat");
    assert.equal(sanitizeFilename(""), "chatora-chat");
  });
});

describe("createSnapshotRefreshTracker", () => {
  it("ignores baseline and mid-stream snapshots, triggers on turn completion, and skips unchanged versions", () => {
    const tracker = createSnapshotRefreshTracker(3);
    const openState = {
      autoRefresh: true,
      isOpen: true,
      mode: "chat",
      ctxid: "ctx1",
      version: "g1:5",
    };

    // Baseline snapshot does not trigger
    assert.equal(
      tracker.evaluate(
        { snapshot: { context: "ctx1", log_progress_active: false, log_version: 5, log_guid: "g1" } },
        openState,
      ),
      null,
    );

    // Mid-stream update never triggers
    assert.equal(
      tracker.evaluate(
        {
          snapshot: { context: "ctx1", log_progress_active: true, log_version: 6, log_guid: "g1" },
          willUpdateMessages: true,
        },
        openState,
      ),
      null,
    );

    // Turn completes (progress true -> false) triggers refresh
    assert.equal(
      tracker.evaluate(
        {
          snapshot: { context: "ctx1", log_progress_active: false, log_version: 7, log_guid: "g1" },
          willUpdateMessages: true,
        },
        openState,
      ),
      "ctx1",
    );

    // Repeat settled snapshot with no version change does not re-trigger
    assert.equal(
      tracker.evaluate(
        {
          snapshot: { context: "ctx1", log_progress_active: false, log_version: 7, log_guid: "g1" },
          willUpdateMessages: false,
        },
        { ...openState, version: "g1:7" },
      ),
      null,
    );

    // Same version already loaded in store does not trigger on settled willUpdateMessages
    assert.equal(
      tracker.evaluate(
        {
          snapshot: { context: "ctx1", log_progress_active: false, log_version: 7, log_guid: "g1" },
          willUpdateMessages: true,
        },
        { ...openState, version: "g1:7" },
      ),
      null,
    );

    // Disabled autoRefresh / closed reader / single-message mode / wrong context all suppress
    assert.equal(
      tracker.evaluate(
        { snapshot: { context: "ctx1", log_progress_active: false, log_version: 8, log_guid: "g1" } },
        { ...openState, autoRefresh: false },
      ),
      null,
    );
    assert.equal(
      tracker.evaluate(
        { snapshot: { context: "ctx1", log_progress_active: false, log_version: 9, log_guid: "g1" } },
        { ...openState, isOpen: false },
      ),
      null,
    );
    assert.equal(
      tracker.evaluate(
        { snapshot: { context: "ctx1", log_progress_active: false, log_version: 10, log_guid: "g1" } },
        { ...openState, mode: "message" },
      ),
      null,
    );
    assert.equal(
      tracker.evaluate(
        { snapshot: { context: "ctx1", log_progress_active: false, log_version: 11, log_guid: "g1" } },
        { ...openState, ctxid: "other" },
      ),
      null,
    );

    // Enforces maxTracked LRU bound
    tracker.evaluate({ snapshot: { context: "ctx2", log_version: 1, log_guid: "g2" } }, openState);
    tracker.evaluate({ snapshot: { context: "ctx3", log_version: 1, log_guid: "g3" } }, openState);
    tracker.evaluate({ snapshot: { context: "ctx4", log_version: 1, log_guid: "g4" } }, openState);
    assert.equal(tracker.size(), 3);
  });
});

describe("Split-view geometry helpers", () => {
  it("defaults to 80vh and enforces min 25vh and bottom composer clearance bounds", () => {
    assert.equal(DEFAULT_SPLIT_HEIGHT_VH, 80);

    // 900px viewport: min = 225px (25vh), max = 780px (900 - 120)
    const bounds = computeSplitBoundsPx(900);
    assert.equal(bounds.minPx, 225);
    assert.equal(bounds.maxPx, 780);

    // 80vh on 900px = 720px, within [225, 780] -> stays 80
    assert.equal(clampSplitHeightVh(80, 900), 80);

    // Short viewport (500px): min = 125px (25vh), max = 380px (76vh) -> 80vh clamps down to 76vh
    assert.equal(clampSplitHeightVh(80, 500), 76);

    // Too small or invalid values clamp safely
    assert.equal(clampSplitHeightVh(10, 900), 25);
    assert.equal(clampSplitHeightVh(99, 900), 86.7);
    assert.equal(clampSplitHeightVh("bad", 900), 80);
  });

  it("converts pointer Y coordinate into clamped vh and supports keyboard nudging", () => {
    // 1000px viewport: min = 250px (25vh), max = 880px (88vh)
    assert.equal(splitHeightFromPointerY(500, 1000), 50);
    assert.equal(splitHeightFromPointerY(100, 1000), 25);
    assert.equal(splitHeightFromPointerY(960, 1000), 88);

    // Keyboard nudges
    assert.equal(nudgeSplitHeightVh(80, "ArrowUp", 1000), 76);
    assert.equal(nudgeSplitHeightVh(80, "ArrowDown", 1000), 84);
    assert.equal(nudgeSplitHeightVh(80, "Home", 1000), 25);
    assert.equal(nudgeSplitHeightVh(80, "End", 1000), 88);
    assert.equal(nudgeSplitHeightVh(80, "Enter", 1000), null);
  });
});

describe("resolveEscapeAction & shouldOverlayHandleEscape (Option B)", () => {
  it("always closes full-viewport Presentation Overlay on Escape", () => {
    assert.equal(
      resolveEscapeAction({
        overlayOpen: true,
        splitMode: false,
        dockedOpen: false,
        isEditable: true,
        hasActiveOverlayModal: true,
        chatMoreMenuOpen: true,
        commandsMenuVisible: true,
        isRightCanvasResizing: true,
      }),
      "close-overlay",
    );
    assert.equal(
      shouldOverlayHandleEscape({
        overlayOpen: true,
        splitMode: false,
        isEditable: true,
        hasActiveOverlayModal: true,
        chatMoreMenuOpen: true,
      }),
      true,
    );
  });

  it("closes Split View on Escape even when focus is in an editable target such as #chat-input", () => {
    assert.equal(
      resolveEscapeAction({
        overlayOpen: true,
        splitMode: true,
        isEditable: true,
        hasActiveOverlayModal: false,
        chatMoreMenuOpen: false,
        commandsMenuVisible: false,
        isRightCanvasResizing: false,
      }),
      "close-overlay",
    );
    assert.equal(
      shouldOverlayHandleEscape({
        overlayOpen: true,
        splitMode: true,
        isEditable: true,
        hasActiveOverlayModal: false,
        chatMoreMenuOpen: false,
        commandsMenuVisible: false,
      }),
      true,
    );
  });

  it("yields Escape in Split View when an A0 modal, More menu, commands/reference picker, or canvas resize is active", () => {
    assert.equal(
      resolveEscapeAction({
        overlayOpen: true,
        splitMode: true,
        hasActiveOverlayModal: true,
      }),
      null,
    );
    assert.equal(
      resolveEscapeAction({
        overlayOpen: true,
        splitMode: true,
        chatMoreMenuOpen: true,
      }),
      null,
    );
    assert.equal(
      resolveEscapeAction({
        overlayOpen: true,
        splitMode: true,
        commandsMenuVisible: true,
      }),
      null,
    );
    assert.equal(
      resolveEscapeAction({
        overlayOpen: true,
        splitMode: true,
        isRightCanvasResizing: true,
      }),
      null,
    );
    assert.equal(
      shouldOverlayHandleEscape({
        overlayOpen: true,
        splitMode: true,
        commandsMenuVisible: true,
      }),
      false,
    );
    assert.equal(shouldOverlayHandleEscape({ overlayOpen: false, splitMode: true }), false);
  });

  it("closes Docked Right Canvas on Escape even when focus is in #chat-input, while yielding to modals, menus, pickers, and width drag", () => {
    assert.equal(
      resolveEscapeAction({
        overlayOpen: false,
        dockedOpen: true,
        isEditable: true,
      }),
      "close-docked",
    );
    assert.equal(
      resolveEscapeAction({
        overlayOpen: false,
        dockedOpen: true,
        hasActiveOverlayModal: true,
      }),
      null,
    );
    assert.equal(
      resolveEscapeAction({
        overlayOpen: false,
        dockedOpen: true,
        chatMoreMenuOpen: true,
      }),
      null,
    );
    assert.equal(
      resolveEscapeAction({
        overlayOpen: false,
        dockedOpen: true,
        commandsMenuVisible: true,
      }),
      null,
    );
    assert.equal(
      resolveEscapeAction({
        overlayOpen: false,
        dockedOpen: true,
        isRightCanvasResizing: true,
      }),
      null,
    );
    assert.equal(
      resolveEscapeAction({
        overlayOpen: false,
        dockedOpen: false,
      }),
      null,
    );
  });
});

describe("Width preset availability, tooltips, and feedback (Option C)", () => {
  it("uses tightened 720px (Paper) and 1020px (Wide) caps synchronized with chatora-shell.css", () => {
    assert.equal(CHATORA_WIDTH_LIMITS_PX.paper, 720);
    assert.equal(CHATORA_WIDTH_LIMITS_PX.wide, 1020);
    assert.equal(CHATORA_WIDTH_LIMITS_PX.full, null);
    assert.equal(WIDTH_EFFECT_MIN_DELTA_PX, 24);

    // Static sync regression check against chatora-shell.css
    const css = readFileSync(SHELL_CSS_PATH, "utf8");
    const paperMatch = css.match(/\.chatora-article\[data-chatora-width="paper"\]\s*\{[^}]*max-width:\s*(\d+)px;/);
    const wideMatch = css.match(/\.chatora-article\[data-chatora-width="wide"\]\s*\{[^}]*max-width:\s*(\d+)px;/);
    assert.ok(paperMatch, "Expected Paper max-width rule in chatora-shell.css");
    assert.ok(wideMatch, "Expected Wide max-width rule in chatora-shell.css");
    assert.equal(Number(paperMatch[1]), CHATORA_WIDTH_LIMITS_PX.paper);
    assert.equal(Number(wideMatch[1]), CHATORA_WIDTH_LIMITS_PX.wide);

    // 1440px viewport - 240px outline - 72px scroll padding = 1128px available prose width
    const laptopWithOutline = describeWidthAvailability(1128);
    assert.equal(laptopWithOutline.known, true);
    assert.equal(laptopWithOutline.allConstrained, false);
    assert.equal(laptopWithOutline.paperEffective, true);
    assert.equal(laptopWithOutline.wideEffective, true);
    assert.equal(laptopWithOutline.wideMatchesFull, false);
    assert.equal(widthAvailabilityBand(1128), "wide");
  });

  it("measures inner prose width from scroll element subtracting horizontal padding", () => {
    assert.equal(measureScrollProseWidth(null), null);
    assert.equal(measureScrollProseWidth({ isConnected: false, clientWidth: 800 }), null);
    assert.equal(measureScrollProseWidth({ isConnected: true, clientWidth: 0 }), null);

    const scrollEl = { isConnected: true, clientWidth: 1028 };
    const measured = measureScrollProseWidth(scrollEl, () => ({
      paddingLeft: "36px",
      paddingRight: "36px",
    }));
    assert.equal(measured, 956);

    // Falls back gracefully if computed style throws or is absent
    assert.equal(
      measureScrollProseWidth(scrollEl, () => {
        throw new Error("detached");
      }),
      1028,
    );
    // Rejects padding exceeding clientWidth
    assert.equal(
      measureScrollProseWidth(
        { isConnected: true, clientWidth: 60 },
        () => ({ paddingLeft: "36px", paddingRight: "36px" }),
      ),
      null,
    );
  });

  it("classifies unknown, sub-pixel, invalid, narrow, boundary, and middle-band pane widths accurately", () => {
    for (const invalid of [null, undefined, 0, -50, 0.4, NaN, Infinity, true, false, ""]) {
      const res = describeWidthAvailability(invalid);
      assert.equal(res.known, false, `Expected known=false for ${String(invalid)}`);
      assert.equal(res.availableWidthPx, null);
      assert.equal(res.allConstrained, false);
      assert.equal(res.wideMatchesFull, false);
      assert.equal(widthAvailabilityBand(invalid), "unknown");
    }

    // Default docked Right Canvas (~540px inner prose width)
    const narrow = describeWidthAvailability(540);
    assert.equal(narrow.known, true);
    assert.equal(narrow.allConstrained, true);
    assert.equal(narrow.paperEffective, false);
    assert.equal(narrow.wideEffective, false);
    assert.equal(narrow.wideMatchesFull, false);
    assert.equal(widthAvailabilityBand(540), "constrained");

    // Boundary: 720 + 24 = 744 is still constrained; 745 activates Paper
    assert.equal(describeWidthAvailability(744).allConstrained, true);
    assert.equal(widthAvailabilityBand(744), "constrained");
    assert.equal(describeWidthAvailability(745).allConstrained, false);
    assert.equal(describeWidthAvailability(745).wideMatchesFull, true);
    assert.equal(widthAvailabilityBand(745), "middle");

    // Middle band: 1040px floating modal without outline (~968px inner width)
    const middle = describeWidthAvailability(968);
    assert.equal(middle.allConstrained, false);
    assert.equal(middle.paperEffective, true);
    assert.equal(middle.wideEffective, false);
    assert.equal(middle.wideMatchesFull, true);
    assert.equal(widthAvailabilityBand(968), "middle");

    // Boundary: 1020 + 24 = 1044 still has wide matching full; 1045 separates all three
    assert.equal(describeWidthAvailability(1044).wideMatchesFull, true);
    assert.equal(widthAvailabilityBand(1044), "middle");
    assert.equal(describeWidthAvailability(1045).wideMatchesFull, false);
    assert.equal(widthAvailabilityBand(1045), "wide");
  });

  it("builds accurate dynamic tooltips per width band, panel mode, and Outline state", () => {
    assert.match(buildWidthOptionTooltip("paper", null, "canvas"), /720px/);
    assert.match(buildWidthOptionTooltip("wide", null, "canvas"), /1020px/);
    assert.match(buildWidthOptionTooltip("full", null, "canvas"), /100%/);

    // Narrow docked canvas advises widening or Split / Present, mentioning Outline only when shown
    const narrowCanvasNoOutline = buildWidthOptionTooltip("paper", 540, "canvas", { showOutline: false });
    assert.match(narrowCanvasNoOutline, /540px/);
    assert.match(narrowCanvasNoOutline, /Split|Present/i);
    assert.doesNotMatch(narrowCanvasNoOutline, /hide the Outline/i);

    const narrowModalWithOutline = buildWidthOptionTooltip("paper", 716, "modal", { showOutline: true });
    assert.match(narrowModalWithOutline, /716px/);
    assert.match(narrowModalWithOutline, /hide the Outline/i);
    assert.match(narrowModalWithOutline, /Split|Present/i);

    // Narrow overlay does not tell the user to open Split/Present, and mentions Outline only if shown
    const narrowOverlayWithOutline = buildWidthOptionTooltip("paper", 540, "overlay", { showOutline: true });
    assert.match(narrowOverlayWithOutline, /540px/);
    assert.match(narrowOverlayWithOutline, /hide the Outline/i);
    assert.doesNotMatch(narrowOverlayWithOutline, /Split|Present/i);

    const narrowOverlayNoOutline = buildWidthOptionTooltip("paper", 540, "overlay", { showOutline: false });
    assert.doesNotMatch(narrowOverlayNoOutline, /hide the Outline/i);
    assert.doesNotMatch(narrowOverlayNoOutline, /Split|Present/i);

    // Middle band: Paper stays crisp without caveat; Wide & Full explain they currently match
    const midPaperTip = buildWidthOptionTooltip("paper", 968, "modal", { showOutline: false });
    assert.equal(midPaperTip, "Paper (max 720px)");
    assert.match(buildWidthOptionTooltip("wide", 968, "modal"), /matches Full/i);
    assert.match(buildWidthOptionTooltip("full", 968, "modal"), /matches Wide/i);

    const midOverlayNoOutline = buildWidthOptionTooltip("wide", 968, "overlay", { showOutline: false });
    assert.match(midOverlayNoOutline, /matches Full/i);
    assert.doesNotMatch(midOverlayNoOutline, /hide the Outline/i);
    assert.doesNotMatch(midOverlayNoOutline, /Split|Present/i);

    // Wide band: concise preset caps without constraint caveats
    const wideBandTip = buildWidthOptionTooltip("wide", 1128, "overlay", { showOutline: true });
    assert.equal(wideBandTip, "Wide (max 1020px)");
  });

  it("emits click feedback only when the selected preset produces no visible width change", () => {
    // Unknown width or invalid width ID -> never emit misleading feedback
    assert.equal(buildWidthFeedbackMessage("paper", "wide", null, "canvas"), null);
    assert.equal(buildWidthFeedbackMessage("invalid", "wide", 540, "canvas"), null);

    // Wide band (1128px) -> every switch produces a visible change -> no toast
    assert.equal(buildWidthFeedbackMessage("paper", "wide", 1128, "overlay"), null);
    assert.equal(buildWidthFeedbackMessage("wide", "full", 1128, "overlay"), null);
    assert.equal(buildWidthFeedbackMessage("full", "paper", 1128, "overlay"), null);

    // Narrow band (540px) -> switching or re-clicking emits clear guidance
    const narrowMsg = buildWidthFeedbackMessage("paper", "wide", 540, "canvas", { showOutline: false });
    assert.ok(narrowMsg);
    assert.match(narrowMsg, /Paper/);
    assert.match(narrowMsg, /720px/);
    assert.match(narrowMsg, /540px/);
    assert.match(narrowMsg, /Split|Present/i);
    assert.doesNotMatch(narrowMsg, /hide the Outline/i);

    const narrowModalOutlineMsg = buildWidthFeedbackMessage("paper", "wide", 716, "modal", { showOutline: true });
    assert.ok(narrowModalOutlineMsg);
    assert.match(narrowModalOutlineMsg, /hide the Outline/i);

    const narrowReclick = buildWidthFeedbackMessage("paper", "paper", 540, "canvas");
    assert.ok(narrowReclick);

    const narrowOverlayMsg = buildWidthFeedbackMessage("wide", "paper", 540, "overlay", { showOutline: false });
    assert.ok(narrowOverlayMsg);
    assert.doesNotMatch(narrowOverlayMsg, /open Split/i);
    assert.doesNotMatch(narrowOverlayMsg, /hide the Outline/i);

    // Middle band (968px) -> Paper <-> Wide/Full visibly changes (no feedback), Wide <-> Full matches (feedback!)
    assert.equal(buildWidthFeedbackMessage("paper", "wide", 968, "modal"), null);
    assert.equal(buildWidthFeedbackMessage("wide", "paper", 968, "modal"), null);
    assert.equal(buildWidthFeedbackMessage("paper", "full", 968, "modal"), null);
    assert.equal(buildWidthFeedbackMessage("full", "paper", 968, "modal"), null);
    assert.equal(buildWidthFeedbackMessage("paper", "paper", 968, "modal"), null);

    const midWideToFull = buildWidthFeedbackMessage("full", "wide", 968, "modal");
    assert.ok(midWideToFull);
    assert.match(midWideToFull, /Full/);
    assert.match(midWideToFull, /968px/);

    const midFullToWide = buildWidthFeedbackMessage("wide", "full", 968, "modal");
    assert.ok(midFullToWide);
    assert.match(midFullToWide, /Wide/);
    assert.match(midFullToWide, /1020px/);

    // Middle-band re-clicks on Wide/Full also clarify why nothing moved
    assert.ok(buildWidthFeedbackMessage("wide", "wide", 968, "modal"));
    assert.ok(buildWidthFeedbackMessage("full", "full", 968, "modal"));

    // Middle-band overlay copy reflects showOutline cleanly
    const midOverlayWithOutline = buildWidthFeedbackMessage("full", "wide", 968, "overlay", { showOutline: true });
    assert.ok(midOverlayWithOutline);
    assert.match(midOverlayWithOutline, /hide the Outline/i);
    assert.doesNotMatch(midOverlayWithOutline, /Split|Present/i);
  });
});

describe("Initial scroll to latest entry (Option A)", () => {
  it("resolves initial scroll policy across activation, refresh, target message, and single-message modes", () => {
    // Whole-chat activation with scroll_to_latest enabled -> latest
    assert.equal(
      resolveInitialScrollAction({
        preserveScroll: false,
        targetMessageNo: null,
        scrollToLatest: true,
        mode: "chat",
        itemCount: 4,
      }),
      "latest",
    );

    // Setting disabled -> top
    assert.equal(
      resolveInitialScrollAction({
        preserveScroll: false,
        targetMessageNo: null,
        scrollToLatest: false,
        mode: "chat",
        itemCount: 4,
      }),
      "top",
    );

    // Refresh / auto-refresh always preserves scroll even when scrollToLatest is true
    assert.equal(
      resolveInitialScrollAction({
        preserveScroll: true,
        targetMessageNo: null,
        scrollToLatest: true,
        mode: "chat",
        itemCount: 4,
      }),
      "preserve",
    );

    // View in full chat targeting a specific message wins over scrollToLatest
    assert.equal(
      resolveInitialScrollAction({
        preserveScroll: false,
        targetMessageNo: 7,
        scrollToLatest: true,
        mode: "chat",
        itemCount: 12,
      }),
      "message",
    );
    assert.equal(
      resolveInitialScrollAction({
        preserveScroll: false,
        targetMessageNo: 0,
        scrollToLatest: true,
        mode: "chat",
        itemCount: 3,
      }),
      "message",
    );

    // Single-message view and empty chats stay at top
    assert.equal(
      resolveInitialScrollAction({
        preserveScroll: false,
        targetMessageNo: null,
        scrollToLatest: true,
        mode: "message",
        itemCount: 1,
      }),
      "top",
    );
    assert.equal(
      resolveInitialScrollAction({
        preserveScroll: false,
        targetMessageNo: null,
        scrollToLatest: true,
        mode: "chat",
        itemCount: 0,
      }),
      "top",
    );
  });

  it("computes scrollTop aligned to the top of the latest turn with breathing room and clamping", () => {
    // Long latest entry (starts at y=2400 inside a 5000px document, 800px viewport -> maxScrollTop 4200)
    const longLatestScroller = {
      isConnected: true,
      scrollTop: 0,
      scrollHeight: 5000,
      clientHeight: 800,
      getBoundingClientRect: () => ({ top: 100 }),
      querySelectorAll: (sel) =>
        sel === ".chatora-turn"
          ? [
              { getBoundingClientRect: () => ({ top: 180 }) },
              { getBoundingClientRect: () => ({ top: 2500 }) },
            ]
          : [],
    };
    // 0 + (2500 - 100) - 16 = 2384
    assert.equal(computeLatestEntryScrollTop(longLatestScroller, 16), 2384);

    // Short latest entry near bottom (starts at y=2900 inside a 3200px document, 800px viewport -> maxScrollTop 2400)
    const shortLatestScroller = {
      isConnected: true,
      scrollTop: 100,
      scrollHeight: 3200,
      clientHeight: 800,
      getBoundingClientRect: () => ({ top: 50 }),
      querySelectorAll: (sel) =>
        sel === ".chatora-turn"
          ? [
              { getBoundingClientRect: () => ({ top: 60 }) },
              { getBoundingClientRect: () => ({ top: 2850 }) },
            ]
          : [],
    };
    // raw = 100 + (2850 - 50) - 16 = 2884, clamped to maxScrollTop = 2400
    assert.equal(computeLatestEntryScrollTop(shortLatestScroller, 16), 2400);

    // Single-turn chat stays at 0 so the document title header stays visible
    const singleTurnScroller = {
      isConnected: true,
      scrollTop: 0,
      scrollHeight: 2000,
      clientHeight: 800,
      getBoundingClientRect: () => ({ top: 100 }),
      querySelectorAll: (sel) =>
        sel === ".chatora-turn" ? [{ getBoundingClientRect: () => ({ top: 220 }) }] : [],
    };
    assert.equal(computeLatestEntryScrollTop(singleTurnScroller, 16), 0);

    // Disconnected or empty scroller returns null
    assert.equal(computeLatestEntryScrollTop(null), null);
    assert.equal(computeLatestEntryScrollTop({ isConnected: false }), null);
    assert.equal(
      computeLatestEntryScrollTop({
        isConnected: true,
        scrollTop: 0,
        getBoundingClientRect: () => ({ top: 0 }),
        querySelectorAll: () => [],
      }),
      null,
    );
  });

  it("scrolls connected roots instantaneously to the latest entry and invokes onScrolled callback", () => {
    const scrollCalls = [];
    const notified = [];
    const scroller = {
      isConnected: true,
      scrollTop: 0,
      scrollHeight: 4000,
      clientHeight: 800,
      getBoundingClientRect: () => ({ top: 50 }),
      querySelectorAll: (sel) =>
        sel === ".chatora-turn"
          ? [
              { getBoundingClientRect: () => ({ top: 120 }) },
              { getBoundingClientRect: () => ({ top: 1850 }) },
            ]
          : [],
      scrollTo(opts) {
        scrollCalls.push(opts);
        this.scrollTop = opts.top;
      },
    };
    const root = {
      isConnected: true,
      querySelector: (sel) => (sel === ".chatora-scroll" ? scroller : null),
    };
    const disconnectedRoot = {
      isConnected: false,
      querySelector: () => {
        throw new Error("should not query disconnected root");
      },
    };

    const count = scrollRootsToLatestEntry([disconnectedRoot, root], {
      marginPx: 16,
      onScrolled: (el) => notified.push(el),
    });

    assert.equal(count, 1);
    assert.deepEqual(scrollCalls, [{ top: 1784, behavior: "instant" }]);
    assert.equal(scroller.scrollTop, 1784);
    assert.deepEqual(notified, [scroller]);
  });
});

describe("v3.0 canvas surface mode & split return helpers", () => {
  it("exports docked ('canvas') and detached ('modal') surface mode constants", () => {
    assert.equal(CANVAS_SURFACE_MODE_DOCKED, "canvas");
    assert.equal(CANVAS_SURFACE_MODE_DETACHED, "modal");
  });

  it("records docked vs detached canvas origin when entering Split View", () => {
    assert.equal(
      resolveCanvasSplitOrigin({ sourceMode: "canvas", isCanvasDetached: false }),
      "canvas",
    );
    assert.equal(
      resolveCanvasSplitOrigin({ sourceMode: "canvas", isCanvasDetached: true }),
      "canvas-detached",
    );
    assert.equal(
      resolveCanvasSplitOrigin({ sourceMode: "modal", isCanvasDetached: false }),
      "modal",
    );
    assert.equal(
      resolveCanvasSplitOrigin({ sourceMode: "overlay", isDockedOpen: true, isCanvasDetached: true }),
      null,
    );
    assert.equal(
      resolveCanvasSplitOrigin({ isDockedOpen: true, isCanvasDetached: true }),
      "canvas-detached",
    );
    assert.equal(
      resolveCanvasSplitOrigin({ isDockedOpen: true, isCanvasDetached: false }),
      "canvas",
    );
    assert.equal(
      resolveCanvasSplitOrigin({ isFloatingOpen: true, isDockedOpen: true }),
      "modal",
    );
  });

  it("maps splitReturnSurface back to the matching rightCanvasStore.open mode", () => {
    assert.equal(resolveCanvasReturnMode("canvas"), "canvas");
    assert.equal(resolveCanvasReturnMode("canvas-detached"), "modal");
    assert.equal(resolveCanvasReturnMode("modal"), null);
    assert.equal(resolveCanvasReturnMode(null), null);
  });
});

describe("Canvas-anchored Split View geometry helpers", () => {
  it("normalizes valid right/center split anchors and rejects invalid or tiny widths", () => {
    assert.deepEqual(normalizeSplitAnchor({ align: "right", widthPx: 719.6 }), {
      align: "right",
      widthPx: 720,
    });
    assert.deepEqual(normalizeSplitAnchor({ align: "center", widthPx: 980.2 }), {
      align: "center",
      widthPx: 980,
    });
    assert.deepEqual(normalizeSplitAnchor({ align: "unknown", widthPx: 600 }), {
      align: "right",
      widthPx: 600,
    });
    assert.equal(normalizeSplitAnchor(null), null);
    assert.equal(normalizeSplitAnchor({ align: "right", widthPx: 0 }), null);
    assert.equal(normalizeSplitAnchor({ align: "right", widthPx: 120 }), null);
    assert.equal(normalizeSplitAnchor({ align: "right", widthPx: Number.NaN }), null);
  });

  it("builds full-width, right-anchored, and center-anchored split overlay styles", () => {
    assert.equal(
      buildOverlayStyle({
        splitMode: false,
        splitHeightVh: 80,
        viewportHeightPx: 1000,
        splitAnchor: { align: "right", widthPx: 720 },
      }),
      "",
    );

    assert.equal(
      buildOverlayStyle({
        splitMode: true,
        splitHeightVh: 80,
        viewportHeightPx: 1000,
        splitAnchor: null,
      }),
      "height: 80vh;",
    );

    assert.equal(
      buildOverlayStyle({
        splitMode: true,
        splitHeightVh: 80,
        viewportHeightPx: 1000,
        splitAnchor: { align: "right", widthPx: 720 },
      }),
      "height: 80vh; left: auto; right: 0; width: min(720px, 100vw);",
    );

    assert.equal(
      buildOverlayStyle({
        splitMode: true,
        splitHeightVh: 80,
        viewportHeightPx: 1000,
        splitAnchor: { align: "center", widthPx: 1040 },
      }),
      "height: 80vh; left: 50%; right: auto; transform: translateX(-50%); width: min(1040px, 100vw);",
    );
  });

  it("computes bottom-anchored scrollTop when entering and exiting Split View", () => {
    // At bottom of 100vh canvas (scrollH=2000, clientH=900, scrollTop=1100) -> 80vh split (clientH=720)
    assert.equal(
      computeBottomAnchoredScrollTop({
        prevScrollTop: 1100,
        prevClientHeight: 900,
        prevScrollHeight: 2000,
        nextClientHeight: 720,
        nextScrollHeight: 2000,
      }),
      1280,
    );

    // At bottom with minor content reflow (nextScrollHeight grew by 24px) -> stays flush at absolute bottom
    assert.equal(
      computeBottomAnchoredScrollTop({
        prevScrollTop: 1100,
        prevClientHeight: 900,
        prevScrollHeight: 2000,
        nextClientHeight: 720,
        nextScrollHeight: 2024,
      }),
      1304,
    );

    // Mid-thread reading (bottom edge at 1400) -> keeps bottom edge at 1400 after shrinking to 720
    assert.equal(
      computeBottomAnchoredScrollTop({
        prevScrollTop: 500,
        prevClientHeight: 900,
        prevScrollHeight: 2000,
        nextClientHeight: 720,
        nextScrollHeight: 2000,
      }),
      680,
    );

    // Exiting Split (720 -> 900) reverses cleanly back to 500
    assert.equal(
      computeBottomAnchoredScrollTop({
        prevScrollTop: 680,
        prevClientHeight: 720,
        prevScrollHeight: 2000,
        nextClientHeight: 900,
        nextScrollHeight: 2000,
      }),
      500,
    );

    // Short thread that fit in 900px but overflows 720px -> aligns bottom of thread with bottom of panel
    assert.equal(
      computeBottomAnchoredScrollTop({
        prevScrollTop: 0,
        prevClientHeight: 900,
        prevScrollHeight: 850,
        nextClientHeight: 720,
        nextScrollHeight: 850,
      }),
      130,
    );

    // Very short thread (fits inside both) -> clamps to 0
    assert.equal(
      computeBottomAnchoredScrollTop({
        prevScrollTop: 0,
        prevClientHeight: 900,
        prevScrollHeight: 400,
        nextClientHeight: 720,
        nextScrollHeight: 400,
      }),
      0,
    );

    // Invalid heights fall back safely to clamped prevScrollTop
    assert.equal(
      computeBottomAnchoredScrollTop({
        prevScrollTop: 320,
        prevClientHeight: 0,
        nextClientHeight: 720,
      }),
      320,
    );
  });
});
