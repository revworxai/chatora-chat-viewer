// Chatora Chat Viewer — pure state, config, formatting, root-selection, and refresh helpers.
// Zero Agent Zero WebUI runtime imports so every helper is directly unit-testable in Node (`node --test`).

import { normalizeShortcut } from "./chatora-shortcuts.js";

export const CHATORA_THEMES = Object.freeze([
  { id: "whitey", label: "Whitey", isDark: false },
  { id: "github", label: "GitHub", isDark: false },
  { id: "gothic", label: "Gothic", isDark: false },
  { id: "newsprint", label: "Newsprint", isDark: false },
  { id: "night", label: "Night", isDark: true },
  { id: "pixyll", label: "Pixyll", isDark: false },
]);

export const CHATORA_WIDTH_LIMITS_PX = Object.freeze({
  paper: 720,
  wide: 1020,
  full: null,
});

export const WIDTH_EFFECT_MIN_DELTA_PX = 24;

export const CHATORA_WIDTHS = Object.freeze([
  { id: "paper", label: "Paper", maxWidthPx: CHATORA_WIDTH_LIMITS_PX.paper },
  { id: "wide", label: "Wide", maxWidthPx: CHATORA_WIDTH_LIMITS_PX.wide },
  { id: "full", label: "Full", maxWidthPx: CHATORA_WIDTH_LIMITS_PX.full },
]);

export const CHATORA_FILTERS = Object.freeze([
  { id: "conversation", label: "Conversation" },
  { id: "assistant", label: "Assistant Only" },
  { id: "full", label: "Full Trace" },
]);

export const DEFAULT_CONFIG = Object.freeze({
  inline_table_wrap: true,
  default_theme: "whitey",
  default_width: "wide",
  default_font_size: 16,
  default_filter: "conversation",
  show_outline: true,
  syntax_highlighting: true,
  auto_refresh: true,
  scroll_to_latest: true,
  canvas_enabled: true,
  toggle_shortcut: "Ctrl+Shift+A",
});

export const VALID_THEME_IDS = new Set(CHATORA_THEMES.map((t) => t.id));
export const VALID_WIDTH_IDS = new Set(CHATORA_WIDTHS.map((w) => w.id));
export const VALID_FILTER_IDS = new Set(CHATORA_FILTERS.map((f) => f.id));

export function clampFontSize(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_CONFIG.default_font_size;
  return Math.min(22, Math.max(13, Math.round(num)));
}

export function normalizeConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    inline_table_wrap: src.inline_table_wrap !== false,
    default_theme: VALID_THEME_IDS.has(src.default_theme)
      ? src.default_theme
      : DEFAULT_CONFIG.default_theme,
    default_width: VALID_WIDTH_IDS.has(src.default_width)
      ? src.default_width
      : DEFAULT_CONFIG.default_width,
    default_font_size: clampFontSize(src.default_font_size),
    default_filter: VALID_FILTER_IDS.has(src.default_filter)
      ? src.default_filter
      : DEFAULT_CONFIG.default_filter,
    show_outline: src.show_outline !== false,
    syntax_highlighting: src.syntax_highlighting !== false,
    auto_refresh: src.auto_refresh !== false,
    scroll_to_latest: src.scroll_to_latest !== false,
    canvas_enabled: src.canvas_enabled !== false,
    toggle_shortcut:
      typeof src.toggle_shortcut === "string"
        ? (src.toggle_shortcut.trim() ? normalizeShortcut(src.toggle_shortcut) : "")
        : DEFAULT_CONFIG.toggle_shortcut,
  };
}

export function configSignature(cfg) {
  const normalized = normalizeConfig(cfg);
  return JSON.stringify(normalized);
}

export function safeFence(text) {
  const matches = String(text || "").match(/`+/g);
  const longest = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  return "`".repeat(Math.max(3, longest + 1));
}

export function inlineCode(text) {
  const str = String(text || "");
  const matches = str.match(/`+/g);
  const longest = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const ticks = "`".repeat(longest + 1);
  const needsPad =
    str.startsWith("`") || str.endsWith("`") || (str.startsWith(" ") && str.endsWith(" "));
  return needsPad ? `${ticks} ${str} ${ticks}` : `${ticks}${str}${ticks}`;
}

export function extractAttachments(kvps) {
  if (!kvps || !Array.isArray(kvps.attachments)) return [];
  return kvps.attachments.map((v) => String(v || "").trim()).filter(Boolean);
}

export function roleInfoForItem(item) {
  const type = String(item?.type || "").toLowerCase();
  const heading = String(item?.heading || "").trim();
  const agentno = Number(item?.agentno || 0);
  if (type === "user") {
    return { label: "User", badgeClass: "chatora-role-user", isTool: false };
  }
  if (type === "response") {
    if (Number.isInteger(agentno) && agentno > 0) {
      const base = `Subordinate A${agentno}`;
      return {
        label: heading ? `${base} — ${heading}` : base,
        badgeClass: "",
        isTool: true,
      };
    }
    return { label: "Assistant", badgeClass: "chatora-role-response", isTool: false };
  }
  if (type === "warning") {
    return {
      label: heading ? `Warning — ${heading}` : "Warning",
      badgeClass: "chatora-role-warning",
      isTool: true,
    };
  }
  if (type === "error") {
    return {
      label: heading ? `Error — ${heading}` : "Error",
      badgeClass: "chatora-role-error",
      isTool: true,
    };
  }
  const baseLabel =
    type === "code_exe"
      ? "Code Execution"
      : type === "agent"
        ? "Agent"
        : type
            .replace(/_/g, " ")
            .replace(/\b\w/g, (ch) => ch.toUpperCase()) || "Step";
  return {
    label: heading ? `${baseLabel} — ${heading}` : baseLabel,
    badgeClass: "",
    isTool: true,
  };
}

export function itemSourceMarkdown(item) {
  const type = String(item?.type || "").toLowerCase();
  const content = String(item?.content || "").trim();
  const kvps = item?.kvps && typeof item.kvps === "object" ? item.kvps : {};

  if (type === "code_exe" && content) {
    if (/^```/m.test(content)) return content;
    const fence = safeFence(content);
    return `${fence}\n${content}\n${fence}`;
  }
  if (content) return content;
  if (Object.keys(kvps).length > 0 && type !== "user") {
    try {
      const json = JSON.stringify(kvps, null, 2);
      const fence = safeFence(json);
      return `${fence}json\n${json}\n${fence}`;
    } catch {
      return "";
    }
  }
  return "";
}

export function buildSingleMessageMarkdown(chatName, item) {
  const title = (chatName || "").trim() || "Chat Message";
  const role = roleInfoForItem(item);
  const lines = [`# ${title}`, "", `## ${role.label}`, ""];
  const src = itemSourceMarkdown(item);
  if (src) {
    lines.push(src, "");
  }
  const attachments = item?.type === "user" ? extractAttachments(item?.kvps) : [];
  if (attachments.length) {
    lines.push("**Attachments:**");
    for (const att of attachments) {
      lines.push(`- ${inlineCode(att)}`);
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function sanitizeFilename(name) {
  const cleaned = String(name || "chatora-chat")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 80);
  return cleaned || "chatora-chat";
}

export function formatCreatedAt(iso) {
  if (!iso) return "";
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso);
    return dt.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
}

/**
 * Select the active Chatora root element prioritizing the foreground surface:
 * Presentation Overlay -> Floating Window -> first visible mounted root -> any connected root.
 */
export function selectActiveRoot(roots, { overlayOpen = false, floatingOpen = false } = {}) {
  const connected = [];
  for (const root of roots || []) {
    if (root?.isConnected) connected.push(root);
  }
  if (!connected.length) return null;

  if (overlayOpen) {
    const overlayRoot = connected.find((r) => r.dataset?.chatoraMode === "overlay");
    if (overlayRoot) return overlayRoot;
  }

  if (floatingOpen) {
    const modalRoot = connected.find((r) => r.dataset?.chatoraMode === "modal");
    if (modalRoot) return modalRoot;
  }

  for (const root of connected) {
    const rect = typeof root.getBoundingClientRect === "function" ? root.getBoundingClientRect() : null;
    if (rect && rect.width > 0 && rect.height > 0) return root;
  }

  return connected[0];
}

/**
 * Capture and restore `.chatora-scroll` positions across connected roots with instant scroll behavior.
 */
export function captureScrollTops(roots) {
  const map = new Map();
  for (const root of roots || []) {
    if (!root?.isConnected) continue;
    const scroller = root.querySelector?.(".chatora-scroll");
    if (scroller) map.set(scroller, scroller.scrollTop);
  }
  return map;
}

export function applyScrollTops(map) {
  if (!map?.size) return;
  for (const [scroller, top] of map.entries()) {
    if (!scroller?.isConnected) continue;
    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo({ top, behavior: "instant" });
    } else {
      scroller.scrollTop = top;
    }
  }
}

export const LATEST_ENTRY_TOP_MARGIN_PX = 16;

/**
 * Decide which initial scroll action should run after a chat document finishes rendering.
 * Priority: preserveScroll (refresh/auto-refresh) > explicit targetMessageNo > scrollToLatest > top.
 */
export function resolveInitialScrollAction({
  preserveScroll = false,
  targetMessageNo = null,
  scrollToLatest = true,
  mode = "chat",
  itemCount = 0,
} = {}) {
  if (preserveScroll) return "preserve";
  if (targetMessageNo !== null && targetMessageNo !== undefined) return "message";
  if (mode === "chat" && Number(itemCount) > 0 && Boolean(scrollToLatest)) return "latest";
  return "top";
}

/**
 * Compute the scrollTop that aligns the top of the latest `.chatora-turn` to the top of
 * `.chatora-scroll` (with small top breathing room), clamped to `[0, maxScrollTop]`.
 * Single-turn threads stay at `0` so the document title header remains visible.
 */
export function computeLatestEntryScrollTop(scroller, marginPx = LATEST_ENTRY_TOP_MARGIN_PX) {
  if (!scroller || !scroller.isConnected) return null;
  if (typeof scroller.querySelectorAll !== "function") return null;
  const turns = scroller.querySelectorAll(".chatora-turn");
  if (!turns || !turns.length) return null;
  if (turns.length === 1) return 0;

  const scrollHeight = Number(scroller.scrollHeight);
  const clientHeight = Number(scroller.clientHeight);
  if (!Number.isFinite(scrollHeight) || scrollHeight <= 0 || !Number.isFinite(clientHeight) || clientHeight <= 0) {
    return null;
  }

  const lastTurn = turns[turns.length - 1];
  const scrollerRect =
    typeof scroller.getBoundingClientRect === "function" ? scroller.getBoundingClientRect() : null;
  const turnRect =
    typeof lastTurn?.getBoundingClientRect === "function" ? lastTurn.getBoundingClientRect() : null;
  if (!scrollerRect || !turnRect || !Number.isFinite(scrollerRect.top) || !Number.isFinite(turnRect.top)) {
    return null;
  }

  const margin = Number.isFinite(Number(marginPx)) && Number(marginPx) >= 0 ? Number(marginPx) : LATEST_ENTRY_TOP_MARGIN_PX;
  const currentTop = Number.isFinite(Number(scroller.scrollTop)) ? Number(scroller.scrollTop) : 0;
  const maxScrollTop = Math.max(0, scrollHeight - clientHeight);
  const rawTop = Math.round(currentTop + (turnRect.top - scrollerRect.top) - margin);
  return Math.max(0, Math.min(maxScrollTop, rawTop));
}

/**
 * Instantaneously scroll all connected roots with rendered `.chatora-turn` items to the start
 * of the latest entry. Returns the number of scrollers updated.
 */
export function scrollRootsToLatestEntry(
  roots,
  { marginPx = LATEST_ENTRY_TOP_MARGIN_PX, onScrolled = null } = {},
) {
  let updated = 0;
  for (const root of roots || []) {
    if (!root?.isConnected) continue;
    const scroller = root.querySelector?.(".chatora-scroll");
    if (!scroller || !scroller.isConnected) continue;
    const targetTop = computeLatestEntryScrollTop(scroller, marginPx);
    if (targetTop === null) continue;
    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo({ top: targetTop, behavior: "instant" });
    } else {
      scroller.scrollTop = targetTop;
    }
    updated += 1;
    if (typeof onScrolled === "function") {
      onScrolled(scroller);
    }
  }
  return updated;
}

/**
 * Pure turn-complete snapshot tracker for `apply_snapshot_before`.
 * Returns `true` only when a previously observed context settles after streaming or changes version
 * while Chatora is open in whole-chat mode for that exact context.
 */
export function createSnapshotRefreshTracker(maxTracked = 64) {
  const contextState = new Map();

  function remember(contextId, state) {
    if (contextState.has(contextId)) {
      contextState.delete(contextId);
    }
    contextState.set(contextId, state);
    if (contextState.size > maxTracked) {
      const oldestKey = contextState.keys().next().value;
      if (oldestKey !== undefined) {
        contextState.delete(oldestKey);
      }
    }
  }

  return {
    size() {
      return contextState.size;
    },
    clear() {
      contextState.clear();
    },
    evaluate(ctx, storeState) {
      const snapshot = ctx?.snapshot;
      const contextId = String(snapshot?.context || "").trim();
      if (!contextId) return null;

      const progressActive = Boolean(snapshot?.log_progress_active);
      const logVersion = snapshot?.log_version ?? null;
      const logGuid = String(snapshot?.log_guid || "");
      const willUpdateMessages = Boolean(ctx?.willUpdateMessages);

      const prev = contextState.get(contextId) || null;
      remember(contextId, { progressActive, logVersion, logGuid });

      if (!prev) return null;
      if (progressActive) return null;

      const turnJustCompleted = prev.progressActive && !progressActive;
      const versionChanged = logVersion !== prev.logVersion || logGuid !== prev.logGuid;
      const settledUpdate = willUpdateMessages || versionChanged;

      if (!turnJustCompleted && !settledUpdate) return null;

      if (
        !storeState?.autoRefresh ||
        !storeState?.isOpen ||
        storeState.mode !== "chat" ||
        storeState.ctxid !== contextId
      ) {
        return null;
      }

      const snapshotVersionKey = logGuid && logVersion !== null ? `${logGuid}:${logVersion}` : "";
      if (snapshotVersionKey && storeState.version && snapshotVersionKey === storeState.version && !turnJustCompleted) {
        return null;
      }

      return contextId;
    },
  };
}

export const DEFAULT_SPLIT_HEIGHT_VH = 80;
export const MIN_SPLIT_HEIGHT_VH = 25;
export const MIN_COMPOSER_CLEARANCE_PX = 120;

function roundTenths(value) {
  return Math.round(value * 10) / 10;
}

export function computeSplitBoundsPx(viewportHeight = 900) {
  const vh = Number.isFinite(Number(viewportHeight)) && Number(viewportHeight) > 0
    ? Number(viewportHeight)
    : 900;
  const minPx = Math.round((vh * MIN_SPLIT_HEIGHT_VH) / 100);
  const maxPx = Math.max(minPx, Math.round(vh - MIN_COMPOSER_CLEARANCE_PX));
  return {
    minPx,
    maxPx,
    minVh: roundTenths((minPx / vh) * 100),
    maxVh: roundTenths((maxPx / vh) * 100),
  };
}

export function clampSplitHeightVh(value, viewportHeight = 900) {
  const bounds = computeSplitBoundsPx(viewportHeight);
  const num = Number(value);
  const target = Number.isFinite(num) ? num : DEFAULT_SPLIT_HEIGHT_VH;
  const clamped = Math.min(bounds.maxVh, Math.max(bounds.minVh, target));
  return roundTenths(clamped);
}

export function splitHeightFromPointerY(clientY, viewportHeight = 900) {
  const vh = Number.isFinite(Number(viewportHeight)) && Number(viewportHeight) > 0
    ? Number(viewportHeight)
    : 900;
  const y = Number(clientY);
  if (!Number.isFinite(y)) return clampSplitHeightVh(DEFAULT_SPLIT_HEIGHT_VH, vh);
  return clampSplitHeightVh((y / vh) * 100, vh);
}

export function nudgeSplitHeightVh(currentVh, key, viewportHeight = 900, stepVh = 4) {
  const bounds = computeSplitBoundsPx(viewportHeight);
  const base = clampSplitHeightVh(currentVh, viewportHeight);
  if (key === "ArrowUp") return clampSplitHeightVh(base - stepVh, viewportHeight);
  if (key === "ArrowDown") return clampSplitHeightVh(base + stepVh, viewportHeight);
  if (key === "Home") return bounds.minVh;
  if (key === "End") return bounds.maxVh;
  return null;
}

export function resolveEscapeAction({
  overlayOpen = false,
  splitMode = false,
  dockedOpen = false,
  hasActiveOverlayModal = false,
  chatMoreMenuOpen = false,
  commandsMenuVisible = false,
  isRightCanvasResizing = false,
} = {}) {
  const blocked = Boolean(
    hasActiveOverlayModal ||
    chatMoreMenuOpen ||
    commandsMenuVisible ||
    isRightCanvasResizing,
  );
  if (overlayOpen) {
    if (!splitMode) return "close-overlay";
    return blocked ? null : "close-overlay";
  }
  if (dockedOpen) {
    return blocked ? null : "close-docked";
  }
  return null;
}

export function shouldOverlayHandleEscape({
  overlayOpen = false,
  splitMode = false,
  hasActiveOverlayModal = false,
  chatMoreMenuOpen = false,
  commandsMenuVisible = false,
  isRightCanvasResizing = false,
} = {}) {
  return (
    resolveEscapeAction({
      overlayOpen,
      splitMode,
      dockedOpen: false,
      hasActiveOverlayModal,
      chatMoreMenuOpen,
      commandsMenuVisible,
      isRightCanvasResizing,
    }) === "close-overlay"
  );
}

/**
 * Measure the available inner prose width (in px) of a `.chatora-scroll` element
 * by subtracting its computed horizontal padding from `clientWidth`.
 */
export function measureScrollProseWidth(scrollEl, getComputedStyleFn = globalThis.getComputedStyle) {
  if (!scrollEl || !scrollEl.isConnected) return null;
  const clientWidth = scrollEl.clientWidth;
  if (!Number.isFinite(clientWidth) || clientWidth <= 0) return null;
  let padLeft = 0;
  let padRight = 0;
  if (typeof getComputedStyleFn === "function") {
    try {
      const style = getComputedStyleFn(scrollEl);
      padLeft = parseFloat(style?.paddingLeft) || 0;
      padRight = parseFloat(style?.paddingRight) || 0;
    } catch {
      // Ignore computed style errors in detached frames
    }
  }
  const inner = Math.round(clientWidth - padLeft - padRight);
  return inner > 0 ? inner : null;
}

function widthBaseLabel(widthId) {
  if (widthId === "paper") return `Paper (max ${CHATORA_WIDTH_LIMITS_PX.paper}px)`;
  if (widthId === "wide") return `Wide (max ${CHATORA_WIDTH_LIMITS_PX.wide}px)`;
  if (widthId === "full") return "Full (100%)";
  return String(widthId || "");
}

function buildWidthActionHint(panelMode, showOutline, goalPhrase) {
  const isOverlay = panelMode === "overlay";
  if (isOverlay) {
    return showOutline
      ? `Widen the browser window or hide the Outline to ${goalPhrase}.`
      : `Widen the browser window to ${goalPhrase}.`;
  }
  return showOutline
    ? `Widen the panel, hide the Outline, or open Split / Present to ${goalPhrase}.`
    : `Widen the panel or open Split / Present to ${goalPhrase}.`;
}

export function describeWidthAvailability(availableWidthPx) {
  const invalid =
    availableWidthPx === null ||
    availableWidthPx === undefined ||
    availableWidthPx === "" ||
    typeof availableWidthPx === "boolean";
  const num = invalid ? NaN : Number(availableWidthPx);
  const width = Number.isFinite(num) ? Math.round(num) : 0;
  if (width <= 0) {
    return {
      known: false,
      availableWidthPx: null,
      allConstrained: false,
      paperEffective: true,
      wideEffective: true,
      wideMatchesFull: false,
    };
  }
  const paperEffective = width > CHATORA_WIDTH_LIMITS_PX.paper + WIDTH_EFFECT_MIN_DELTA_PX;
  const wideEffective = width > CHATORA_WIDTH_LIMITS_PX.wide + WIDTH_EFFECT_MIN_DELTA_PX;
  const allConstrained = !paperEffective;
  const wideMatchesFull = paperEffective && !wideEffective;
  return {
    known: true,
    availableWidthPx: width,
    allConstrained,
    paperEffective,
    wideEffective,
    wideMatchesFull,
  };
}

export function widthAvailabilityBand(availableWidthPx) {
  const avail = describeWidthAvailability(availableWidthPx);
  if (!avail.known) return "unknown";
  if (avail.allConstrained) return "constrained";
  if (avail.wideMatchesFull) return "middle";
  return "wide";
}

export function buildWidthOptionTooltip(
  widthId,
  availableWidthPx,
  panelMode = "canvas",
  { showOutline = false } = {},
) {
  const base = widthBaseLabel(widthId);
  const avail = describeWidthAvailability(availableWidthPx);
  if (!avail.known) return base;

  if (avail.allConstrained) {
    const actionHint = buildWidthActionHint(panelMode, Boolean(showOutline), "see the effect");
    return `${base} — reading area is ${avail.availableWidthPx}px wide, so all widths currently fill the pane. ${actionHint}`;
  }

  if (avail.wideMatchesFull && (widthId === "wide" || widthId === "full")) {
    const other = widthId === "wide" ? "Full" : "Wide";
    const actionHint = buildWidthActionHint(
      panelMode,
      Boolean(showOutline),
      "separate Wide from Full",
    );
    return `${base} — currently matches ${other} (${avail.availableWidthPx}px reading area). ${actionHint}`;
  }

  return base;
}

export function buildWidthFeedbackMessage(
  nextWidthId,
  prevWidthId,
  availableWidthPx,
  panelMode = "canvas",
  { showOutline = false } = {},
) {
  if (!VALID_WIDTH_IDS.has(nextWidthId)) return null;
  const avail = describeWidthAvailability(availableWidthPx);
  if (!avail.known) return null;

  const base = widthBaseLabel(nextWidthId);

  if (avail.allConstrained) {
    const actionHint = buildWidthActionHint(panelMode, Boolean(showOutline), "see the effect");
    return `Width saved as ${base} — reading area is ${avail.availableWidthPx}px wide, so all widths currently fill the pane. ${actionHint}`;
  }

  if (
    avail.wideMatchesFull &&
    (nextWidthId === "wide" || nextWidthId === "full") &&
    (prevWidthId === "wide" || prevWidthId === "full")
  ) {
    const other = nextWidthId === "wide" ? "Full" : "Wide";
    const actionHint = buildWidthActionHint(panelMode, Boolean(showOutline), "see the difference");
    return `Width saved as ${base} — currently matches ${other} in this ${avail.availableWidthPx}px reading area. ${actionHint}`;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Right-Canvas surface mode & Split View return routing (A0 v2.x & v3.0+)
// ---------------------------------------------------------------------------

export const CANVAS_SURFACE_MODE_DOCKED = "canvas";
export const CANVAS_SURFACE_MODE_DETACHED = "modal";

export function resolveCanvasSplitOrigin({
  sourceMode = null,
  isFloatingOpen = false,
  isDockedOpen = false,
  isCanvasDetached = false,
} = {}) {
  if (sourceMode === "overlay") return null;
  if (sourceMode === "modal") return "modal";
  if (sourceMode === "canvas") {
    return isCanvasDetached ? "canvas-detached" : "canvas";
  }
  if (isFloatingOpen) return "modal";
  if (isDockedOpen) {
    return isCanvasDetached ? "canvas-detached" : "canvas";
  }
  return null;
}

export function resolveCanvasReturnMode(returnSurface) {
  if (returnSurface === "canvas") return CANVAS_SURFACE_MODE_DOCKED;
  if (returnSurface === "canvas-detached") return CANVAS_SURFACE_MODE_DETACHED;
  return null;
}

export const MIN_SPLIT_ANCHOR_WIDTH_PX = 240;

export function normalizeSplitAnchor(anchor) {
  if (!anchor || typeof anchor !== "object") return null;
  const widthPx = Math.round(Number(anchor.widthPx));
  if (!Number.isFinite(widthPx) || widthPx < MIN_SPLIT_ANCHOR_WIDTH_PX) {
    return null;
  }
  const align = anchor.align === "center" ? "center" : "right";
  return { align, widthPx };
}

export function buildOverlayStyle({
  splitMode = false,
  splitHeightVh = DEFAULT_SPLIT_HEIGHT_VH,
  viewportHeightPx = 900,
  splitAnchor = null,
} = {}) {
  if (!splitMode) return "";
  const clamped = clampSplitHeightVh(splitHeightVh, viewportHeightPx);
  const anchor = normalizeSplitAnchor(splitAnchor);
  if (!anchor) {
    return `height: ${clamped}vh;`;
  }
  if (anchor.align === "center") {
    return `height: ${clamped}vh; left: 50%; right: auto; transform: translateX(-50%); width: min(${anchor.widthPx}px, 100vw);`;
  }
  return `height: ${clamped}vh; left: auto; right: 0; width: min(${anchor.widthPx}px, 100vw);`;
}

export function computeBottomAnchoredScrollTop({
  prevScrollTop = 0,
  prevClientHeight = 0,
  prevScrollHeight = null,
  nextClientHeight = 0,
  nextScrollHeight = null,
  bottomTolerancePx = 2,
} = {}) {
  const baseTop = Number.isFinite(prevScrollTop) ? Math.max(0, prevScrollTop) : 0;
  const hasNextScrollHeight = Number.isFinite(nextScrollHeight) && nextScrollHeight >= 0;
  const hasNextClientHeight = Number.isFinite(nextClientHeight) && nextClientHeight > 0;
  const maxNext =
    hasNextScrollHeight && hasNextClientHeight
      ? Math.max(0, nextScrollHeight - nextClientHeight)
      : null;

  if (!Number.isFinite(prevClientHeight) || prevClientHeight <= 0 || !hasNextClientHeight) {
    return maxNext !== null ? Math.min(baseTop, maxNext) : baseTop;
  }

  const hasPrevScrollHeight = Number.isFinite(prevScrollHeight) && prevScrollHeight >= 0;
  if (hasPrevScrollHeight && maxNext !== null) {
    const prevMax = Math.max(0, prevScrollHeight - prevClientHeight);
    if (prevMax - baseTop <= bottomTolerancePx) {
      return maxNext;
    }
  }

  const anchored = baseTop + (prevClientHeight - nextClientHeight);
  if (maxNext !== null) {
    return Math.max(0, Math.min(maxNext, anchored));
  }
  return Math.max(0, anchored);
}
