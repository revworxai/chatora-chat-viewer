// Chatora Chat Viewer — Alpine store ($store.chatora)
// Manages plugin settings, active chat/message rendering, themes, width/font controls,
// Outline/TOC state, Copy/Download Markdown, and surface coordination.

import { createStore } from "/js/AlpineStore.js";
import { callJsonApi } from "/js/api.js";
import { store as rightCanvasStore } from "/components/canvas/right-canvas-store.js";
import { store as chatsStore } from "/components/sidebar/chats/chats-store.js";
import { store as pluginSettingsStore } from "/components/plugins/plugin-settings-store.js";
import {
  store as notificationStore,
  toastFrontendInfo,
  toastFrontendSuccess,
  toastFrontendWarning,
  toastFrontendError,
} from "/components/notifications/notification-store.js";
import { copyToClipboard } from "/components/messages/action-buttons/simple-action-buttons.js";
import { setupFloatingSurfaceModalChrome } from "/js/surfaces.js";
import {
  renderMarkdownToSafeHtml,
  assignHeadingIdsInHtml,
  enhanceRenderedContainer,
} from "/plugins/chatora/webui/chatora-render.js";
import {
  DEFAULT_TOGGLE_SHORTCUT,
  eventToShortcut,
  formatShortcut,
  isMacPlatform,
  normalizeShortcut,
} from "/plugins/chatora/webui/chatora-shortcuts.js";
import {
  CHATORA_THEMES,
  CHATORA_WIDTHS,
  CHATORA_FILTERS,
  DEFAULT_CONFIG,
  DEFAULT_SPLIT_HEIGHT_VH,
  CANVAS_SURFACE_MODE_DOCKED,
  CANVAS_SURFACE_MODE_DETACHED,
  VALID_THEME_IDS,
  VALID_WIDTH_IDS,
  VALID_FILTER_IDS,
  clampFontSize,
  clampSplitHeightVh,
  splitHeightFromPointerY,
  nudgeSplitHeightVh,
  measureScrollProseWidth,
  describeWidthAvailability,
  widthAvailabilityBand,
  buildWidthOptionTooltip,
  buildWidthFeedbackMessage,
  normalizeConfig,
  configSignature,
  extractAttachments,
  roleInfoForItem,
  itemSourceMarkdown,
  buildSingleMessageMarkdown,
  sanitizeFilename,
  formatCreatedAt,
  selectActiveRoot,
  captureScrollTops,
  applyScrollTops,
  buildOverlayStyle,
  computeBottomAnchoredScrollTop,
  normalizeSplitAnchor,
  resolveCanvasSplitOrigin,
  resolveCanvasReturnMode,
  resolveInitialScrollAction,
  scrollRootsToLatestEntry,
} from "/plugins/chatora/webui/chatora-utils.js";

export {
  CHATORA_THEMES,
  CHATORA_WIDTHS,
  CHATORA_FILTERS,
  DEFAULT_CONFIG,
};

export const PLUGIN_NAME = "chatora";
export const SURFACE_ID = "chatora";
export const MODAL_PATH = "/plugins/chatora/webui/main.html";
export const INLINE_WRAP_CLASS = "chatora-inline-table-wrap";
const STORAGE_PREFIX = "chatora.";
const CONFIG_STORAGE_KEY = `${STORAGE_PREFIX}config_cache`;
const WIDTH_HINT_TOAST_GROUP = "chatora-width-hint";
const WIDTH_SAME_BAND_DEBOUNCE_MS = 120;
const MAX_RENDER_CACHE_ENTRIES = 500;

function readLocalConfigCache() {
  try {
    const raw = window.localStorage?.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeLocalConfigCache(cfg) {
  try {
    window.localStorage?.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore private-mode / quota errors.
  }
}

function applyInlineTableWrapClass(enabled) {
  if (typeof document === "undefined" || !document.body) return;
  document.body.classList.toggle(INLINE_WRAP_CLASS, Boolean(enabled));
}

const _mountedRoots = new Set();
const _floatingCleanups = new WeakMap();
const _panelResizeCleanups = new WeakMap();
const _itemRenderCache = new Map();
const _pendingInternalSaveSignatures = new Map();

let _loadRequestSeq = 0;
let _renderRevSeq = 0;
let _configLoadPromise = null;
let _persistTimer = null;
let _refreshTimer = null;
let _enhanceTimer = null;
let _scrollSpyRaf = null;
let _pendingScrollEl = null;
let _pendingScrollSyncOutline = false;
let _pendingScrollRestore = null;
let _pendingScrollToLatest = false;
let _pendingHandoffScroll = null;
let _priorFocusEl = null;

function captureScrollHandoff(scroller, anchor = "top") {
  if (!scroller) return null;
  const scrollTop = scroller.scrollTop;
  if (typeof scrollTop !== "number" || !Number.isFinite(scrollTop)) return null;
  return {
    scrollTop,
    clientHeight: Number.isFinite(scroller.clientHeight) ? scroller.clientHeight : 0,
    scrollHeight: Number.isFinite(scroller.scrollHeight) ? scroller.scrollHeight : null,
    anchor,
  };
}

function resolveScrollHandoffTop(scroller, handoff) {
  if (!scroller || !handoff) return null;
  if (typeof handoff === "number") {
    return Number.isFinite(handoff) ? Math.max(0, handoff) : null;
  }
  if (handoff.anchor === "bottom") {
    return computeBottomAnchoredScrollTop({
      prevScrollTop: handoff.scrollTop,
      prevClientHeight: handoff.clientHeight,
      prevScrollHeight: handoff.scrollHeight,
      nextClientHeight: scroller.clientHeight,
      nextScrollHeight: scroller.scrollHeight,
    });
  }
  return Number.isFinite(handoff.scrollTop) ? Math.max(0, handoff.scrollTop) : null;
}
let _priorBodyOverflow = null;
let _splitResizeCleanup = null;

function rememberRenderedItem(cacheKey, entry) {
  if (_itemRenderCache.has(cacheKey)) {
    _itemRenderCache.delete(cacheKey);
  }
  _itemRenderCache.set(cacheKey, entry);
  if (_itemRenderCache.size > MAX_RENDER_CACHE_ENTRIES) {
    const oldestKey = _itemRenderCache.keys().next().value;
    if (oldestKey !== undefined) {
      _itemRenderCache.delete(oldestKey);
    }
  }
}

function addInternalSaveSignature(sig) {
  _pendingInternalSaveSignatures.set(sig, (_pendingInternalSaveSignatures.get(sig) || 0) + 1);
}

function removeInternalSaveSignature(sig) {
  const count = _pendingInternalSaveSignatures.get(sig) || 0;
  if (count <= 1) {
    _pendingInternalSaveSignatures.delete(sig);
  } else {
    _pendingInternalSaveSignatures.set(sig, count - 1);
  }
}

const model = {
  themes: CHATORA_THEMES,
  widths: CHATORA_WIDTHS,
  filters: CHATORA_FILTERS,

  config: { ...DEFAULT_CONFIG },
  configLoaded: false,

  // Active reader controls
  theme: DEFAULT_CONFIG.default_theme,
  width: DEFAULT_CONFIG.default_width,
  fontSize: DEFAULT_CONFIG.default_font_size,
  filter: DEFAULT_CONFIG.default_filter,
  showOutline: DEFAULT_CONFIG.show_outline,
  syntaxHighlighting: DEFAULT_CONFIG.syntax_highlighting,
  autoRefresh: DEFAULT_CONFIG.auto_refresh,
  scrollToLatest: DEFAULT_CONFIG.scroll_to_latest,
  inlineTableWrap: DEFAULT_CONFIG.inline_table_wrap,
  canvasEnabled: DEFAULT_CONFIG.canvas_enabled,
  toggleShortcut: DEFAULT_CONFIG.toggle_shortcut,

  // Shortcut recorder coordination (pauses global listener while capturing in Settings)
  isRecordingShortcut: false,

  // Loaded chat / message document state
  mode: "chat", // "chat" | "message"
  ctxid: "",
  chatName: "",
  createdAt: "",
  version: "",
  totalLogCount: 0,
  items: [],
  renderedItems: [],
  markdown: "",
  headings: [],
  activeHeadingId: "",
  targetMessageNo: null,
  renderEpoch: 0,

  loading: false,
  error: "",

  // Full-Viewport Presentation Overlay, Split & Zen state
  overlayOpen: false,
  splitMode: false,
  splitHeightVh: DEFAULT_SPLIT_HEIGHT_VH,
  splitReturnSurface: null,
  splitAnchor: null,
  isResizingSplit: false,
  zenMode: false,
  zenRevealed: false,

  init() {
    const cached = readLocalConfigCache();
    if (cached) {
      this._applyConfigObject(normalizeConfig(cached), { applyUserPrefs: true });
    } else {
      applyInlineTableWrapClass(this.inlineTableWrap);
    }
    if (typeof window !== "undefined" && !window.__chatoraSplitResizeBound) {
      window.__chatoraSplitResizeBound = true;
      window.addEventListener("resize", () => {
        if (this.overlayOpen && this.splitMode) {
          this.splitHeightVh = clampSplitHeightVh(this.splitHeightVh, this._viewportHeight());
        }
      });
    }
  },

  isDarkTheme() {
    return this.theme === "night";
  },

  getActiveContextId() {
    return String(globalThis.getContext?.() || chatsStore?.selected || "").trim();
  },

  isDockedOpen() {
    return Boolean(rightCanvasStore?.isSurfaceVisible?.(SURFACE_ID));
  },

  isFloatingOpen() {
    return Boolean(globalThis.isModalOpen?.(MODAL_PATH));
  },

  isAnyOpen() {
    return Boolean(this.overlayOpen || this.isDockedOpen() || this.isFloatingOpen());
  },

  formattedCreatedAt() {
    return formatCreatedAt(this.createdAt);
  },

  itemCountLabel() {
    if (this.mode === "message") return "Single message view";
    const count = this.renderedItems.length;
    if (count === 0) return "No matching messages";
    return count === 1 ? "1 message" : `${count} messages`;
  },

  shortcutTooltip(baseText = "Open in Chatora") {
    const sc = String(this.toggleShortcut || "").trim();
    return sc ? `${baseText} (${sc})` : baseText;
  },

  _applyConfigObject(normalized, { applyUserPrefs = true } = {}) {
    this.config = { ...normalized };
    this.inlineTableWrap = normalized.inline_table_wrap;
    this.syntaxHighlighting = normalized.syntax_highlighting;
    this.autoRefresh = normalized.auto_refresh;
    this.scrollToLatest = normalized.scroll_to_latest;
    this.canvasEnabled = normalized.canvas_enabled;
    this.toggleShortcut = normalized.toggle_shortcut;

    if (applyUserPrefs) {
      this.theme = normalized.default_theme;
      this.width = normalized.default_width;
      this.fontSize = normalized.default_font_size;
      this.filter = normalized.default_filter;
      this.showOutline = normalized.show_outline;
    }

    applyInlineTableWrapClass(this.inlineTableWrap);
    writeLocalConfigCache(normalized);
  },

  _cancelPendingPersist() {
    if (_persistTimer) {
      clearTimeout(_persistTimer);
      _persistTimer = null;
    }
  },

  async loadConfig(force = false) {
    if (force) {
      this._cancelPendingPersist();
    } else if (this.configLoaded) {
      return this.config;
    } else if (_configLoadPromise) {
      return _configLoadPromise;
    }

    const promise = (async () => {
      try {
        const response = await callJsonApi("/plugins", {
          action: "get_config",
          plugin_name: PLUGIN_NAME,
        });
        const raw = response?.ok && response.data ? response.data : {};
        const normalized = normalizeConfig(raw);
        const prevFilter = this.filter;
        const prevSyntax = this.syntaxHighlighting;
        this._applyConfigObject(normalized, { applyUserPrefs: true });
        this.configLoaded = true;

        if (force && this.isAnyOpen() && this.ctxid) {
          if (this.mode === "chat" && prevFilter !== this.filter) {
            await this.loadChat(this.ctxid, { silent: true });
          } else if (prevSyntax !== this.syntaxHighlighting && this.items.length) {
            _itemRenderCache.clear();
            await this._renderItems(this.items, null, { forceFreshKeys: true });
          }
        }
        return this.config;
      } catch (error) {
        console.warn("[chatora] failed to load plugin config; using defaults", error);
        this.configLoaded = true;
        applyInlineTableWrapClass(this.inlineTableWrap);
        return this.config;
      } finally {
        if (_configLoadPromise === promise) {
          _configLoadPromise = null;
        }
      }
    })();

    _configLoadPromise = promise;
    return promise;
  },

  _persistConfigDebounced() {
    const nextConfig = normalizeConfig({
      ...this.config,
      inline_table_wrap: this.inlineTableWrap,
      default_theme: this.theme,
      default_width: this.width,
      default_font_size: this.fontSize,
      default_filter: this.filter,
      show_outline: this.showOutline,
      syntax_highlighting: this.syntaxHighlighting,
      auto_refresh: this.autoRefresh,
      scroll_to_latest: this.scrollToLatest,
      canvas_enabled: this.canvasEnabled,
      toggle_shortcut: this.toggleShortcut,
    });
    this.config = nextConfig;
    writeLocalConfigCache(nextConfig);

    if (!this.configLoaded) return;

    this._cancelPendingPersist();
    const signature = configSignature(nextConfig);
    _persistTimer = setTimeout(async () => {
      _persistTimer = null;
      addInternalSaveSignature(signature);
      try {
        await callJsonApi("/plugins", {
          action: "save_config",
          plugin_name: PLUGIN_NAME,
          project_name: "",
          agent_profile: "",
          settings: nextConfig,
        });
      } catch (error) {
        removeInternalSaveSignature(signature);
        console.warn("[chatora] failed to persist config to server; kept in localStorage", error);
      } finally {
        // Safety cleanup in case fetch_api_call_after was not invoked (e.g. mocked transport).
        setTimeout(() => removeInternalSaveSignature(signature), 2000);
      }
    }, 350);
  },

  consumeInternalSaveSignature(settings) {
    if (!settings || typeof settings !== "object") return false;
    const sig = configSignature(settings);
    if ((_pendingInternalSaveSignatures.get(sig) || 0) > 0) {
      removeInternalSaveSignature(sig);
      return true;
    }
    return false;
  },

  // -------------------------------------------------------------------------
  // Shortcut Recorder & Formatting Helpers (used by webui/config.html)
  // -------------------------------------------------------------------------

  defaultToggleShortcut: DEFAULT_TOGGLE_SHORTCUT,

  formatShortcutDisplay(raw) {
    const normalized = normalizeShortcut(raw);
    if (!normalized) return "Disabled";
    return formatShortcut(normalized, isMacPlatform());
  },

  startShortcutRecording() {
    this.isRecordingShortcut = true;
  },

  stopShortcutRecording() {
    this.isRecordingShortcut = false;
  },

  captureShortcutFromEvent(event) {
    if (!event) return { status: "ignore" };
    if (event.key === "Escape") {
      this.isRecordingShortcut = false;
      return { status: "cancelled" };
    }
    const captured = eventToShortcut(event);
    if (!captured) {
      return { status: "incomplete" };
    }
    this.isRecordingShortcut = false;
    return { status: "captured", shortcut: captured };
  },

  // -------------------------------------------------------------------------
  // Toolbar & Reader Controls
  // -------------------------------------------------------------------------

  setTheme(themeId) {
    if (!VALID_THEME_IDS.has(themeId)) return;
    this.theme = themeId;
    this._persistConfigDebounced();
  },

  _outlineAffectsProseWidth() {
    if (!this.showOutline) return false;
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 900px)").matches
    ) {
      return false;
    }
    return true;
  },

  setWidth(widthId, context = null) {
    if (!VALID_WIDTH_IDS.has(widthId)) return;
    const prevWidth = this.width;
    this.width = widthId;
    if (prevWidth !== widthId) {
      this._persistConfigDebounced();
    }
    if (context && typeof context === "object") {
      const explicitScrollEl = context.rootEl?.querySelector?.(".chatora-scroll") || null;
      const liveMeasured = measureScrollProseWidth(explicitScrollEl);
      const cachedWidth =
        Number.isFinite(Number(context.availableWidthPx)) && Number(context.availableWidthPx) > 0
          ? Number(context.availableWidthPx)
          : null;
      const measured =
        liveMeasured ??
        cachedWidth ??
        measureScrollProseWidth(this._activeVisibleRoot()?.querySelector?.(".chatora-scroll") || null);
      const hint = buildWidthFeedbackMessage(
        widthId,
        prevWidth,
        measured,
        context.panelMode || "canvas",
        { showOutline: this._outlineAffectsProseWidth() },
      );
      if (hint) {
        toastFrontendInfo(hint, "Chatora", 5, WIDTH_HINT_TOAST_GROUP, undefined, true);
      } else {
        this._dismissWidthHintToast();
      }
    }
  },

  _dismissWidthHintToast() {
    const stack = notificationStore?.toastStack;
    if (!Array.isArray(stack) || !stack.length) return;
    const matches = stack.filter((t) => t?.group === WIDTH_HINT_TOAST_GROUP);
    for (const toast of matches) {
      if (toast?.toastId && typeof notificationStore.removeFromToastStack === "function") {
        notificationStore.removeFromToastStack(toast.toastId);
      }
    }
  },

  isWidthGroupConstrained(availableWidthPx) {
    return describeWidthAvailability(availableWidthPx).allConstrained;
  },

  isWidthOptionEquivalent(widthId, availableWidthPx) {
    const avail = describeWidthAvailability(availableWidthPx);
    return avail.wideMatchesFull && (widthId === "wide" || widthId === "full");
  },

  widthOptionTooltip(widthId, availableWidthPx, panelMode = "canvas") {
    return buildWidthOptionTooltip(widthId, availableWidthPx, panelMode, {
      showOutline: this._outlineAffectsProseWidth(),
    });
  },

  adjustFontSize(delta) {
    const next = clampFontSize(this.fontSize + Number(delta || 0));
    if (next === this.fontSize) return;
    this.fontSize = next;
    this._persistConfigDebounced();
  },

  toggleOutline() {
    this.showOutline = !this.showOutline;
    if (!this.showOutline) {
      this._dismissWidthHintToast();
    }
    this._persistConfigDebounced();
  },

  toggleInlineTableWrap() {
    this.inlineTableWrap = !this.inlineTableWrap;
    applyInlineTableWrapClass(this.inlineTableWrap);
    this._persistConfigDebounced();
    toastFrontendInfo(
      this.inlineTableWrap
        ? "Inline chat table wrapping enabled."
        : "Inline chat table wrapping disabled (stock Agent Zero tables).",
      "Chatora",
    );
  },

  async setFilter(filterMode) {
    if (!VALID_FILTER_IDS.has(filterMode) || this.filter === filterMode) return;
    this.filter = filterMode;
    this._persistConfigDebounced();
    if (this.mode === "chat" && this.ctxid) {
      await this.loadChat(this.ctxid);
    }
  },

  // -------------------------------------------------------------------------
  // Panel Lifecycle & Floating Modal Chrome
  // -------------------------------------------------------------------------

  onPanelMount(el, mode = "canvas", onProseWidthChange = null) {
    if (!el) return;
    _mountedRoots.add(el);

    if (typeof onProseWidthChange === "function") {
      const priorResizeCleanup = _panelResizeCleanups.get(el);
      if (priorResizeCleanup) {
        priorResizeCleanup();
        _panelResizeCleanups.delete(el);
      }
      const scrollEl = el.querySelector?.(".chatora-scroll") || null;
      if (scrollEl) {
        let lastEmittedWidth = undefined;
        let lastEmittedBand = undefined;
        let debounceTimer = null;
        let disposed = false;

        const commitWidth = (width, band) => {
          if (debounceTimer !== null) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
          }
          lastEmittedWidth = width;
          lastEmittedBand = band;
          onProseWidthChange(width);
        };

        const emitWidth = () => {
          if (disposed) return;
          const width = measureScrollProseWidth(scrollEl);
          const band = widthAvailabilityBand(width);

          // Emit immediately on first observation or whenever crossing an availability band.
          if (lastEmittedBand === undefined || band !== lastEmittedBand) {
            commitWidth(width, band);
            return;
          }

          // Within the unrestricted wide band, neither classes nor tooltips vary by exact px.
          if (band === "wide" || width === lastEmittedWidth) {
            if (debounceTimer !== null) {
              clearTimeout(debounceTimer);
              debounceTimer = null;
            }
            return;
          }

          // Debounce same-band pixel updates in constrained/middle bands to avoid tooltip churn.
          if (debounceTimer !== null) {
            clearTimeout(debounceTimer);
          }
          debounceTimer = setTimeout(() => {
            debounceTimer = null;
            if (disposed) return;
            const latestWidth = measureScrollProseWidth(scrollEl);
            const latestBand = widthAvailabilityBand(latestWidth);
            if (latestWidth !== lastEmittedWidth || latestBand !== lastEmittedBand) {
              commitWidth(latestWidth, latestBand);
            }
          }, WIDTH_SAME_BAND_DEBOUNCE_MS);
        };

        emitWidth();
        const rafId =
          typeof requestAnimationFrame === "function" ? requestAnimationFrame(emitWidth) : null;
        let ro = null;
        let onWinResize = null;
        if (typeof ResizeObserver === "function") {
          ro = new ResizeObserver(emitWidth);
          ro.observe(scrollEl);
        } else if (typeof window !== "undefined") {
          onWinResize = () => emitWidth();
          window.addEventListener("resize", onWinResize);
        }
        _panelResizeCleanups.set(el, () => {
          disposed = true;
          if (debounceTimer !== null) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
          }
          if (rafId !== null && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(rafId);
          }
          ro?.disconnect();
          if (onWinResize && typeof window !== "undefined") {
            window.removeEventListener("resize", onWinResize);
          }
        });
      }
    }

    if (mode === "modal") {
      const inner = el.closest?.(".modal-inner");
      if (inner && inner.dataset.chatoraModalReady !== "1") {
        inner.dataset.chatoraModalReady = "1";
        inner.classList.add("chatora-modal");
        const cleanup = setupFloatingSurfaceModalChrome({
          root: el,
          modalClass: "chatora-modal",
          minWidth: 540,
          minHeight: 420,
        });
        _floatingCleanups.set(el, () => {
          cleanup?.();
          delete inner.dataset.chatoraModalReady;
          inner.classList.remove("chatora-modal", "is-focus-mode");
        });
      }
    }

    const hadHandoffScroll = _pendingHandoffScroll !== null;

    if (mode === "overlay") {
      queueMicrotask(() => {
        const scrollEl = el.querySelector?.(".chatora-scroll");
        if (scrollEl) {
          if (_pendingHandoffScroll !== null) {
            const handoff = _pendingHandoffScroll;
            _pendingHandoffScroll = null;
            this._applyScrollHandoffToElement(scrollEl, handoff);
          } else if (_pendingScrollToLatest && this.renderedItems.length && !this.loading) {
            this._scrollSingleRootToLatest(el);
          }
          if (!this.splitMode && typeof scrollEl.focus === "function") {
            try {
              scrollEl.focus({ preventScroll: true });
            } catch {
              // Ignore focus capture errors
            }
          }
        }
      });
    } else if (_pendingHandoffScroll !== null) {
      const handoff = _pendingHandoffScroll;
      _pendingHandoffScroll = null;
      queueMicrotask(() => {
        const scrollEl = el.querySelector?.(".chatora-scroll");
        if (scrollEl) {
          this._applyScrollHandoffToElement(scrollEl, handoff);
        }
      });
    } else if (_pendingScrollToLatest && this.renderedItems.length && !this.loading) {
      queueMicrotask(() => {
        this._scrollSingleRootToLatest(el);
      });
    }

    if (!this.configLoaded) {
      this.loadConfig();
    }

    if (this.renderedItems.length) {
      if (mode === "modal" && this.mode === "chat" && !hadHandoffScroll) {
        const activeCtx = this.getActiveContextId();
        if (activeCtx && activeCtx !== this.ctxid && !this.loading) {
          this.loadChat(activeCtx);
        } else if (this.scrollToLatest && !this.loading) {
          this.scheduleScrollToLatest();
        } else {
          this.scheduleDomEnhance();
        }
      } else {
        this.scheduleDomEnhance();
      }
    } else if (!this.loading && this.mode === "chat") {
      const activeCtx = this.getActiveContextId();
      if (activeCtx && activeCtx !== this.ctxid) {
        this.loadChat(activeCtx);
      }
    }
  },

  onPanelDestroy(el) {
    if (!el) return;
    _mountedRoots.delete(el);
    const resizeCleanup = _panelResizeCleanups.get(el);
    if (resizeCleanup) {
      resizeCleanup();
      _panelResizeCleanups.delete(el);
    }
    const cleanup = _floatingCleanups.get(el);
    if (cleanup) {
      cleanup();
      _floatingCleanups.delete(el);
    }
    if (_mountedRoots.size === 0) {
      this._dismissWidthHintToast();
    }
  },

  // -------------------------------------------------------------------------
  // Loading & Rendering
  // -------------------------------------------------------------------------

  async loadChat(ctxid = null, options = {}) {
    const targetCtx = String(ctxid || this.ctxid || this.getActiveContextId()).trim();
    if (!targetCtx) {
      this.ctxid = "";
      this.chatName = "";
      this.items = [];
      this.renderedItems = [];
      this.headings = [];
      this.markdown = "";
      this.error = "";
      this.loading = false;
      return false;
    }

    const reqId = ++_loadRequestSeq;
    const preserveScroll = Boolean(options.preserveScroll);
    const sameLoadedChat =
      this.ctxid === targetCtx && this.renderedItems.length > 0 && !this.error;
    const scrollPositions = preserveScroll ? this._captureScrollTops() : null;
    if (!preserveScroll) {
      _pendingScrollRestore = null;
      _pendingScrollToLatest = false;
    }

    if (!options.silent && !(preserveScroll && sameLoadedChat)) {
      this.loading = true;
    }
    this.error = "";
    this.mode = "chat";
    this.ctxid = targetCtx;
    if (options.targetMessageNo !== undefined) {
      this.targetMessageNo = options.targetMessageNo;
    }

    try {
      const data = await callJsonApi("/plugins/chatora/chat_markdown", {
        context: targetCtx,
        filter: this.filter,
        message_no: null,
      });

      if (reqId !== _loadRequestSeq) return false;

      if (!data?.ok) {
        this.error = data?.error || "Failed to load chat.";
        this.loading = false;
        return false;
      }

      this.ctxid = data.ctxid || targetCtx;
      this.chatName = data.name || "Untitled Chat";
      this.createdAt = data.created_at || "";
      this.version = data.version || "";
      this.totalLogCount = Number(data.total_log_count || 0);
      this.items = Array.isArray(data.items) ? data.items : [];
      this.markdown = String(data.markdown || "");

      await this._renderItems(this.items, reqId);
      if (reqId !== _loadRequestSeq) return false;

      this.loading = false;

      const scrollAction = resolveInitialScrollAction({
        preserveScroll: Boolean(preserveScroll && scrollPositions),
        targetMessageNo: this.targetMessageNo,
        scrollToLatest: this.scrollToLatest,
        mode: this.mode,
        itemCount: this.renderedItems.length,
      });

      if (scrollAction === "preserve") {
        _pendingScrollRestore = scrollPositions;
        this._restoreScrollTops(scrollPositions);
      } else if (scrollAction === "message") {
        const targetNo = this.targetMessageNo;
        this.targetMessageNo = null;
        this.scheduleScrollToMessage(targetNo);
      } else if (scrollAction === "latest") {
        this.scheduleScrollToLatest();
      } else if (scrollAction === "top") {
        this._resetScrollToTop();
      }
      return true;
    } catch (error) {
      if (reqId !== _loadRequestSeq) return false;
      this.loading = false;
      this.error = error?.message || "Failed to load chat.";
      return false;
    }
  },

  async _renderItems(items, reqId = null, { forceFreshKeys = false } = {}) {
    const rendered = [];
    const allHeadings = [];
    const nextEpoch = this.renderEpoch + 1;

    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx];
      const no = item?.no ?? idx;
      const role = roleInfoForItem(item);
      const sourceMd = itemSourceMarkdown(item);
      const attachments = item?.type === "user" ? extractAttachments(item?.kvps) : [];
      const cacheKey = `${no}\u0000${item?.id || ""}\u0000${item?.type || ""}\u0000${role.isTool ? "1" : "0"}\u0000${sourceMd}`;

      let cached = !forceFreshKeys ? _itemRenderCache.get(cacheKey) : null;
      if (!cached) {
        let safeHtml = "";
        let itemHeadings = [];
        if (sourceMd) {
          const rawHtml = await renderMarkdownToSafeHtml(sourceMd);
          if (reqId !== null && reqId !== _loadRequestSeq) return;
          if (role.isTool) {
            safeHtml = rawHtml;
          } else {
            const assigned = assignHeadingIdsInHtml(rawHtml, no);
            safeHtml = assigned.html;
            itemHeadings = assigned.headings;
          }
        }
        cached = {
          rev: ++_renderRevSeq,
          html: safeHtml,
          headings: itemHeadings,
        };
        rememberRenderedItem(cacheKey, cached);
      } else {
        // Refresh LRU order
        rememberRenderedItem(cacheKey, cached);
      }

      allHeadings.push(...cached.headings);
      rendered.push({
        key: `${no}-${item?.id || idx}-${cached.rev}`,
        no,
        id: String(item?.id || ""),
        type: String(item?.type || ""),
        roleLabel: role.label,
        roleClass: role.badgeClass,
        isTool: role.isTool,
        html: cached.html,
        attachments,
      });
    }

    if (reqId !== null && reqId !== _loadRequestSeq) return;
    this.renderEpoch = nextEpoch;
    this.renderedItems = rendered;
    this.headings = allHeadings;
    if (!allHeadings.some((h) => h.id === this.activeHeadingId)) {
      this.activeHeadingId = allHeadings[0]?.id || "";
    }
    this.scheduleDomEnhance();
  },

  scheduleDomEnhance() {
    if (_enhanceTimer) clearTimeout(_enhanceTimer);
    _enhanceTimer = setTimeout(() => {
      _enhanceTimer = null;
      const opts = {
        isDarkTheme: this.isDarkTheme(),
        syntaxHighlighting: this.syntaxHighlighting,
      };
      for (const root of _mountedRoots) {
        if (!root?.isConnected) {
          _mountedRoots.delete(root);
          continue;
        }
        const article = root.querySelector(".chatora-article");
        if (article) {
          enhanceRenderedContainer(article, opts);
        }
      }
      if (_pendingScrollRestore) {
        const pending = _pendingScrollRestore;
        _pendingScrollRestore = null;
        this._applyScrollTops(pending);
      } else if (_pendingScrollToLatest && this.mode === "chat" && this.renderedItems.length && !this.loading) {
        const updated = this._applyScrollToLatest();
        if (updated > 0) {
          requestAnimationFrame(() => {
            if (_pendingScrollToLatest) {
              this._applyScrollToLatest();
              _pendingScrollToLatest = false;
            }
          });
        }
      }
    }, 24);
  },

  _captureScrollTops() {
    return captureScrollTops(_mountedRoots);
  },

  _applyScrollTops(map) {
    applyScrollTops(map);
  },

  _restoreScrollTops(map) {
    if (!map?.size) return;
    requestAnimationFrame(() => {
      this._applyScrollTops(map);
    });
  },

  _syncOutlineActiveIntoView(scroller) {
    const root = scroller?.closest?.(".chatora-root");
    const outlineList = root?.querySelector?.(".chatora-outline-list");
    const activeLink = outlineList?.querySelector?.(".chatora-toc-link.is-active");
    if (!outlineList || !activeLink) return;
    const listRect = outlineList.getBoundingClientRect();
    const linkRect = activeLink.getBoundingClientRect();
    if (linkRect.top < listRect.top) {
      outlineList.scrollTop -= listRect.top - linkRect.top + 8;
    } else if (linkRect.bottom > listRect.bottom) {
      outlineList.scrollTop += linkRect.bottom - listRect.bottom + 8;
    }
  },

  _applyScrollToLatest(roots = _mountedRoots) {
    return scrollRootsToLatestEntry(roots, {
      onScrolled: (scroller) => {
        this.onScrollBody(scroller, { syncOutlineScroll: true });
      },
    });
  },

  _scrollSingleRootToLatest(root) {
    if (!root?.isConnected) return;
    this._applyScrollToLatest([root]);
    requestAnimationFrame(() => {
      if (root?.isConnected && _pendingScrollToLatest) {
        this._applyScrollToLatest([root]);
      }
    });
  },

  scheduleScrollToLatest() {
    _pendingScrollToLatest = true;
    requestAnimationFrame(() => {
      if (_pendingScrollToLatest && this.mode === "chat" && this.renderedItems.length && !this.loading) {
        this._applyScrollToLatest();
      }
    });
    this.scheduleDomEnhance();
  },

  _resetScrollToTop() {
    _pendingScrollToLatest = false;
    const targets = new Map();
    for (const root of _mountedRoots) {
      if (!root?.isConnected) continue;
      const scroller = root.querySelector?.(".chatora-scroll");
      if (scroller) targets.set(scroller, 0);
    }
    if (targets.size) {
      this._applyScrollTops(targets);
      requestAnimationFrame(() => this._applyScrollTops(targets));
    }
  },

  _applyScrollHandoffToElement(scroller, handoff) {
    if (!scroller || !handoff) return;
    const apply = () => {
      if (!scroller.isConnected) return;
      const top = resolveScrollHandoffTop(scroller, handoff);
      if (top !== null) {
        this._applyScrollTops(new Map([[scroller, top]]));
      }
    };
    apply();
    requestAnimationFrame(() => apply());
  },

  _applyHandoffScrollToActiveRoot() {
    if (_pendingHandoffScroll === null) return;
    const handoff = _pendingHandoffScroll;
    const attempt = (triesLeft) => {
      const root = this._activeVisibleRoot();
      const scroller = root?.querySelector?.(".chatora-scroll");
      if (scroller) {
        _pendingHandoffScroll = null;
        this._applyScrollHandoffToElement(scroller, handoff);
        return;
      }
      if (triesLeft > 0) {
        setTimeout(() => attempt(triesLeft - 1), 40);
      }
    };
    setTimeout(() => attempt(6), 20);
  },

  // -------------------------------------------------------------------------
  // Navigation, Outline & Scroll-to-Message
  // -------------------------------------------------------------------------

  scrollToHeading(headingId, triggerEl = null) {
    if (!headingId) return;
    _pendingScrollToLatest = false;
    this.activeHeadingId = headingId;
    const hostRoot = triggerEl?.closest?.(".chatora-root") || this._activeVisibleRoot();
    if (!hostRoot) return;
    const target = hostRoot.querySelector(`#${CSS.escape(headingId)}`);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  },

  onScrollBody(scrollEl, { syncOutlineScroll = false } = {}) {
    if (!scrollEl || !this.headings.length) return;
    _pendingScrollEl = scrollEl;
    if (syncOutlineScroll) {
      _pendingScrollSyncOutline = true;
    }
    if (_scrollSpyRaf !== null) return;
    _scrollSpyRaf = requestAnimationFrame(() => {
      _scrollSpyRaf = null;
      const elToMeasure = _pendingScrollEl;
      const shouldSyncOutline = _pendingScrollSyncOutline;
      _pendingScrollEl = null;
      _pendingScrollSyncOutline = false;
      if (!elToMeasure?.isConnected || !this.headings.length) return;
      const scrollRect = elToMeasure.getBoundingClientRect();
      let active = this.headings[0].id;
      for (const h of this.headings) {
        const el = elToMeasure.querySelector(`#${CSS.escape(h.id)}`);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top - scrollRect.top <= 48) {
          active = h.id;
        } else {
          break;
        }
      }
      if (active !== this.activeHeadingId) {
        this.activeHeadingId = active;
      }
      if (shouldSyncOutline) {
        requestAnimationFrame(() => this._syncOutlineActiveIntoView(elToMeasure));
      }
    });
  },

  scheduleScrollToMessage(msgNo) {
    const attempt = (triesLeft) => {
      const hostRoot = this._activeVisibleRoot();
      const target = hostRoot?.querySelector?.(`.chatora-turn[data-log-no="${CSS.escape(String(msgNo))}"]`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        target.classList.add("is-highlighted");
        setTimeout(() => target.classList.remove("is-highlighted"), 2200);
        return;
      }
      if (triesLeft > 0) {
        setTimeout(() => attempt(triesLeft - 1), 80);
      }
    };
    setTimeout(() => attempt(8), 60);
  },

  _activeVisibleRoot() {
    return selectActiveRoot(_mountedRoots, {
      overlayOpen: this.overlayOpen,
      floatingOpen: this.isFloatingOpen(),
    });
  },

  // -------------------------------------------------------------------------
  // Opening / Closing Surfaces (Canvas, Floating, Overlay, Single Message)
  // -------------------------------------------------------------------------

  async openChat(ctxid = null, options = {}) {
    if (!this.configLoaded) {
      await this.loadConfig();
    }
    const targetCtx = String(ctxid || this.getActiveContextId()).trim();
    if (!targetCtx) {
      toastFrontendInfo("Select or start a chat first to read it in Chatora.", "Chatora");
      return false;
    }

    this.mode = "chat";
    this.targetMessageNo = options.targetMessageNo ?? null;

    const useOverlay =
      options.presentation === true ||
      !this.canvasEnabled ||
      Boolean(rightCanvasStore?.isMobileMode) ||
      !rightCanvasStore?.shouldRender?.() ||
      !rightCanvasStore?.getSurface?.(SURFACE_ID);

    if (useOverlay) {
      this.openOverlay();
    } else if (!this.isAnyOpen()) {
      await rightCanvasStore.open(
        SURFACE_ID,
        {
          ctxid: targetCtx,
          skipSurfaceLoad: true,
        },
        CANVAS_SURFACE_MODE_DOCKED,
      );
    }

    return await this.loadChat(targetCtx, {
      targetMessageNo: options.targetMessageNo ?? null,
      silent: Boolean(options.silent),
    });
  },

  async openSingleMessage(entry = {}) {
    if (!this.configLoaded) {
      await this.loadConfig();
    }
    const activeCtx = String(entry.ctxid || this.getActiveContextId()).trim();
    const ctxMeta = chatsStore?.getSelectedContext?.();
    const item = {
      no: entry.no ?? 0,
      id: String(entry.id || ""),
      type: String(entry.type || "response"),
      agentno: Number(entry.agentno || 0),
      heading: String(entry.heading || ""),
      content: String(entry.content || ""),
      kvps: entry.kvps && typeof entry.kvps === "object" ? entry.kvps : {},
      temp: Boolean(entry.temp),
    };

    const reqId = ++_loadRequestSeq;
    _pendingScrollRestore = null;
    _pendingScrollToLatest = false;
    this.mode = "message";
    this.ctxid = activeCtx;
    this.chatName = String(entry.chatName || ctxMeta?.name || "Chat Message");
    this.createdAt = String(entry.createdAt || ctxMeta?.created_at || "");
    this.targetMessageNo = item.no;
    this.items = [item];
    this.markdown = buildSingleMessageMarkdown(this.chatName, item);
    this.error = "";
    this.loading = false;

    await this._renderItems([item], reqId);
    if (reqId !== _loadRequestSeq) return false;

    const useOverlay =
      !this.canvasEnabled ||
      Boolean(rightCanvasStore?.isMobileMode) ||
      !rightCanvasStore?.shouldRender?.() ||
      !rightCanvasStore?.getSurface?.(SURFACE_ID);

    if (useOverlay) {
      this.openOverlay();
    } else if (!this.isAnyOpen()) {
      await rightCanvasStore.open(
        SURFACE_ID,
        {
          ctxid: activeCtx,
          singleMessage: true,
          skipSurfaceLoad: true,
        },
        CANVAS_SURFACE_MODE_DOCKED,
      );
    }
    this._resetScrollToTop();
    return true;
  },

  async viewInFullChat() {
    const targetNo = this.targetMessageNo ?? this.items[0]?.no ?? null;
    const targetCtx = this.ctxid || this.getActiveContextId();
    if (!targetCtx) {
      toastFrontendInfo("No active chat found.", "Chatora");
      return false;
    }
    return await this.loadChat(targetCtx, { targetMessageNo: targetNo });
  },

  async refresh() {
    if (this.mode === "message") {
      await this.viewInFullChat();
      return;
    }
    const targetCtx = this.ctxid || this.getActiveContextId();
    if (!targetCtx) {
      toastFrontendInfo("Select a chat to refresh.", "Chatora");
      return;
    }
    await this.loadChat(targetCtx, { preserveScroll: true });
  },

  scheduleAutoRefresh(ctxid = null) {
    if (!this.autoRefresh || !this.isAnyOpen() || this.mode !== "chat") return;
    const targetCtx = String(ctxid || this.getActiveContextId()).trim();
    if (!targetCtx) return;
    if (this.ctxid && targetCtx !== this.ctxid) return;

    if (_refreshTimer) clearTimeout(_refreshTimer);
    _refreshTimer = setTimeout(() => {
      _refreshTimer = null;
      if (this.autoRefresh && this.isAnyOpen() && this.mode === "chat") {
        this.loadChat(targetCtx, { preserveScroll: true, silent: true });
      }
    }, 350);
  },

  _viewportHeight() {
    if (typeof window === "undefined") return 900;
    return Math.max(window.innerHeight || 0, document.documentElement?.clientHeight || 0) || 900;
  },

  _lockBodyScroll() {
    if (typeof document === "undefined" || !document.body) return;
    if (_priorBodyOverflow === null) {
      _priorBodyOverflow = document.body.style.overflow;
    }
    document.body.style.overflow = "hidden";
  },

  _unlockBodyScroll() {
    if (typeof document === "undefined" || !document.body) return;
    if (_priorBodyOverflow !== null) {
      document.body.style.overflow = _priorBodyOverflow;
      _priorBodyOverflow = null;
    }
  },

  _stopSplitResize() {
    if (typeof _splitResizeCleanup === "function") {
      const cleanup = _splitResizeCleanup;
      _splitResizeCleanup = null;
      cleanup();
    }
    this.isResizingSplit = false;
    if (typeof document !== "undefined" && document.body) {
      document.body.classList.remove("chatora-split-resizing");
    }
  },

  isSplitAnchored() {
    return Boolean(this.splitMode && normalizeSplitAnchor(this.splitAnchor));
  },

  overlayHeightStyle() {
    return buildOverlayStyle({
      splitMode: this.splitMode,
      splitHeightVh: this.splitHeightVh,
      viewportHeightPx: this._viewportHeight(),
      splitAnchor: this.splitAnchor,
    });
  },

  openOverlay(options = {}) {
    const split = Boolean(options.split);
    const returnSurface = options.returnSurface ?? null;
    const splitAnchor = split ? normalizeSplitAnchor(options.splitAnchor) : null;
    let preserveHandoffScroll =
      options.handoffScroll ??
      (typeof options.handoffScrollTop === "number" && Number.isFinite(options.handoffScrollTop)
        ? options.handoffScrollTop
        : null);

    if (options.preserveCurrentScroll && preserveHandoffScroll === null) {
      const scroller = this._activeVisibleRoot()?.querySelector?.(".chatora-scroll");
      preserveHandoffScroll = captureScrollHandoff(scroller, split ? "bottom" : "top");
    }

    if (preserveHandoffScroll !== null) {
      _pendingHandoffScroll = preserveHandoffScroll;
      _pendingScrollToLatest = false;
    }

    if (!this.overlayOpen && typeof document !== "undefined") {
      _priorFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }

    this.splitMode = split;
    this.splitReturnSurface = split ? returnSurface : null;
    this.splitAnchor = splitAnchor;
    if (split) {
      this.splitHeightVh = clampSplitHeightVh(this.splitHeightVh, this._viewportHeight());
      this._unlockBodyScroll();
    } else {
      this._stopSplitResize();
      this._lockBodyScroll();
    }

    this.overlayOpen = true;
    this.zenMode = false;
    this.zenRevealed = false;
    this._dismissWidthHintToast();
    this.scheduleDomEnhance();
  },

  closeOverlay() {
    if (!this.overlayOpen) return;
    this._stopSplitResize();
    this.overlayOpen = false;
    this.splitMode = false;
    this.splitReturnSurface = null;
    this.splitAnchor = null;
    this.zenMode = false;
    this.zenRevealed = false;
    this._unlockBodyScroll();
    if (typeof document !== "undefined") {
      if (_priorFocusEl && _priorFocusEl.isConnected) {
        try {
          _priorFocusEl.focus({ preventScroll: true });
        } catch {
          // Ignore focus restoration errors
        }
      }
      _priorFocusEl = null;
    }
  },

  async toggleSplitMode(sourceMode = null) {
    // 1. Already in overlay: toggle between full-viewport (100vh) and top-anchored split (default 80vh)
    if (this.overlayOpen) {
      const overlayScroller = this._activeVisibleRoot()?.querySelector?.(".chatora-scroll");
      const bottomHandoff = captureScrollHandoff(overlayScroller, "bottom");

      if (this.splitMode) {
        this._stopSplitResize();
        const returnSurface = this.splitReturnSurface;

        const canvasReturnMode = resolveCanvasReturnMode(returnSurface);
        if (
          canvasReturnMode &&
          this.canvasEnabled &&
          (!rightCanvasStore?.isMobileMode || canvasReturnMode === CANVAS_SURFACE_MODE_DETACHED)
        ) {
          _pendingHandoffScroll = bottomHandoff;
          this.closeOverlay();
          await rightCanvasStore.open(
            SURFACE_ID,
            {
              ctxid: this.ctxid || this.getActiveContextId(),
              skipSurfaceLoad: true,
            },
            canvasReturnMode,
          );
          this._applyHandoffScrollToActiveRoot();
          return;
        }

        if (returnSurface === "modal" && typeof globalThis.openModal === "function") {
          _pendingHandoffScroll = bottomHandoff;
          this.closeOverlay();
          // openModal() resolves only when the modal closes, so do not await it here.
          Promise.resolve((globalThis.ensureModalOpen || globalThis.openModal)(MODAL_PATH)).catch(() => {});
          this._applyHandoffScrollToActiveRoot();
          return;
        }

        this.splitMode = false;
        this.splitReturnSurface = null;
        this.splitAnchor = null;
        this._lockBodyScroll();
        if (overlayScroller && bottomHandoff) {
          requestAnimationFrame(() => this._applyScrollHandoffToElement(overlayScroller, bottomHandoff));
        }
        return;
      }

      if (this.isFloatingOpen()) {
        await globalThis.closeModal?.(MODAL_PATH);
      }
      if (this.isDockedOpen()) {
        await rightCanvasStore.close();
      }
      this.splitMode = true;
      this.splitReturnSurface = null;
      this.splitAnchor = null;
      this.splitHeightVh = clampSplitHeightVh(this.splitHeightVh, this._viewportHeight());
      this._unlockBodyScroll();
      if (overlayScroller && bottomHandoff) {
        requestAnimationFrame(() => this._applyScrollHandoffToElement(overlayScroller, bottomHandoff));
      }
      return;
    }

    // 2. Initiated from Docked Right Canvas or Floating Modal -> hand off cleanly to Split Overlay
    const activeRoot = this._activeVisibleRoot();
    const activeScroller = activeRoot?.querySelector?.(".chatora-scroll");
    const handoffScroll = captureScrollHandoff(activeScroller, "bottom");
    const measuredWidth = activeRoot?.getBoundingClientRect?.()?.width;

    const origin = resolveCanvasSplitOrigin({
      sourceMode,
      isFloatingOpen: this.isFloatingOpen(),
      isDockedOpen: this.isDockedOpen(),
      isCanvasDetached: Boolean(rightCanvasStore?.isDetached),
    });

    const splitAnchor =
      origin === "canvas"
        ? normalizeSplitAnchor({ align: "right", widthPx: measuredWidth })
        : origin === "canvas-detached" || origin === "modal"
          ? normalizeSplitAnchor({ align: "center", widthPx: measuredWidth })
          : null;

    if (origin === "modal" && this.isFloatingOpen()) {
      await globalThis.closeModal?.(MODAL_PATH);
    } else if ((origin === "canvas" || origin === "canvas-detached") && this.isDockedOpen()) {
      await rightCanvasStore.close();
    }

    this.openOverlay({
      split: true,
      returnSurface: origin,
      splitAnchor,
      handoffScroll,
    });
  },

  startSplitResize(event) {
    if (!this.overlayOpen || !this.splitMode || !event) return;
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();

    this._stopSplitResize();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const controller = new AbortController();
    const opts = { signal: controller.signal };

    const updateFromEvent = (moveEvent) => {
      if (pointerId !== undefined && moveEvent.pointerId !== undefined && moveEvent.pointerId !== pointerId) {
        return;
      }
      if (moveEvent.buttons === 0 && moveEvent.type === "pointermove") {
        finish();
        return;
      }
      this.splitHeightVh = splitHeightFromPointerY(moveEvent.clientY, this._viewportHeight());
    };

    const finish = (endEvent) => {
      if (
        endEvent?.pointerId !== undefined &&
        pointerId !== undefined &&
        endEvent.pointerId !== pointerId
      ) {
        return;
      }
      controller.abort();
      _splitResizeCleanup = null;
      this.isResizingSplit = false;
      if (typeof document !== "undefined" && document.body) {
        document.body.classList.remove("chatora-split-resizing");
      }
      if (pointerId !== undefined && handle?.hasPointerCapture?.(pointerId)) {
        try {
          handle.releasePointerCapture(pointerId);
        } catch {
          // Ignore pointer capture release errors
        }
      }
    };

    _splitResizeCleanup = () => {
      controller.abort();
      if (pointerId !== undefined && handle?.hasPointerCapture?.(pointerId)) {
        try {
          handle.releasePointerCapture(pointerId);
        } catch {
          // Ignore
        }
      }
    };

    this.isResizingSplit = true;
    if (typeof document !== "undefined" && document.body) {
      document.body.classList.add("chatora-split-resizing");
    }

    globalThis.addEventListener("pointermove", updateFromEvent, opts);
    globalThis.addEventListener("pointerup", finish, opts);
    globalThis.addEventListener("pointercancel", finish, opts);
    globalThis.addEventListener("blur", finish, opts);
    handle?.addEventListener?.("lostpointercapture", finish, opts);

    if (pointerId !== undefined && typeof handle?.setPointerCapture === "function") {
      try {
        handle.setPointerCapture(pointerId);
      } catch {
        // Window listeners handle drag even if pointer capture is unavailable
      }
    }
  },

  nudgeSplitHeight(event) {
    if (!this.overlayOpen || !this.splitMode || !event) return;
    const next = nudgeSplitHeightVh(this.splitHeightVh, event.key, this._viewportHeight());
    if (next === null) return;
    event.preventDefault();
    this.splitHeightVh = next;
  },

  resetSplitHeight() {
    if (!this.overlayOpen || !this.splitMode) return;
    this.splitHeightVh = clampSplitHeightVh(DEFAULT_SPLIT_HEIGHT_VH, this._viewportHeight());
  },

  toggleZenMode() {
    if (!this.overlayOpen) return;
    this.zenMode = !this.zenMode;
    this.zenRevealed = false;
  },

  setZenRevealed(revealed) {
    if (!this.overlayOpen || !this.zenMode) return;
    this.zenRevealed = Boolean(revealed);
  },

  async closeDocked() {
    if (this.isDockedOpen()) {
      await rightCanvasStore.close();
    }
  },

  async toggleReader() {
    if (this.overlayOpen) {
      this.closeOverlay();
      return;
    }
    if (this.isFloatingOpen()) {
      await globalThis.closeModal?.(MODAL_PATH);
      return;
    }
    if (this.isDockedOpen()) {
      await rightCanvasStore.close();
      return;
    }
    await this.openChat();
  },

  // -------------------------------------------------------------------------
  // Export & Settings Actions
  // -------------------------------------------------------------------------

  async copyMarkdown() {
    if (!this.markdown) {
      toastFrontendWarning("Nothing to copy yet.", "Chatora");
      return;
    }
    try {
      await copyToClipboard(this.markdown);
      toastFrontendSuccess("Markdown copied to clipboard.", "Chatora");
    } catch (error) {
      console.error("[chatora] copyMarkdown failed", error);
      toastFrontendError("Could not copy Markdown to clipboard.", "Chatora");
    }
  },

  downloadMarkdown() {
    if (!this.markdown) {
      toastFrontendWarning("Nothing to download yet.", "Chatora");
      return;
    }
    try {
      const blob = new Blob([this.markdown], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${sanitizeFilename(this.chatName)}.md`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toastFrontendSuccess("Markdown file downloaded.", "Chatora");
    } catch (error) {
      console.error("[chatora] downloadMarkdown failed", error);
      toastFrontendError("Failed to download Markdown file.", "Chatora");
    }
  },

  async openPopout() {
    if (!this.renderedItems.length) {
      toastFrontendWarning("Open a chat first to pop out.", "Chatora");
      return;
    }
    try {
      const mod = await import("/plugins/chatora/webui/chatora-popout.js");
      const root = this._activeVisibleRoot();
      const articleEl = root?.querySelector(".chatora-article") || null;
      if (typeof mod.openChatoraPopout === "function") {
        await mod.openChatoraPopout({
          title: this.chatName || "Chatora Chat Viewer",
          theme: this.theme,
          width: this.width,
          fontSize: this.fontSize,
          articleEl,
        });
      }
    } catch (error) {
      console.warn("[chatora] pop-out module failed", error);
      toastFrontendWarning("Could not open pop-out tab. Check popup blocker settings.", "Chatora");
    }
  },

  async openSettings() {
    this._cancelPendingPersist();
    if (this.overlayOpen) {
      this.closeOverlay();
    }
    try {
      await pluginSettingsStore.openConfig(PLUGIN_NAME);
    } catch (error) {
      console.error("[chatora] failed to open settings", error);
      toastFrontendError("Could not open Chatora settings.", "Chatora");
    }
  },
};

export const store = createStore("chatora", model);
