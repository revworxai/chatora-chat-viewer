import { store as chatoraStore } from "/plugins/chatora/webui/chatora-store.js";
import {
  matchesShortcut,
  isEditableTarget,
} from "/plugins/chatora/webui/chatora-shortcuts.js";
import { shouldOverlayHandleEscape } from "/plugins/chatora/webui/chatora-utils.js";

const KEYDOWN_GUARD_KEY = "__chatoraKeydownListener";
const OVERLAY_HOST_ID = "chatora-overlay-host";
const OVERLAY_COMPONENT_PATH = "/plugins/chatora/webui/chatora-overlay.html";

function mountOverlayHost() {
  if (typeof document === "undefined" || !document.body) return;
  if (document.getElementById(OVERLAY_HOST_ID)) return;
  const host = document.createElement("x-component");
  host.id = OVERLAY_HOST_ID;
  host.setAttribute("path", OVERLAY_COMPONENT_PATH);
  document.body.appendChild(host);
}

function hasActiveA0OverlayModal() {
  if (typeof document === "undefined") return false;
  if (document.querySelector(".modal.show:not(.surface-modal-parked):not(.modal-surface-parked)")) {
    return true;
  }
  const fullScreenModal = document.querySelector(".modal-overlay .full-screen-input-modal");
  if (fullScreenModal) {
    const overlay = fullScreenModal.closest(".modal-overlay");
    if (overlay && getComputedStyle(overlay).display !== "none") {
      return true;
    }
  }
  return false;
}

function isChatMoreMenuOpen() {
  try {
    return Boolean(window.Alpine?.store?.("chatInput")?.chatMoreMenuOpen);
  } catch {
    return false;
  }
}

function handleGlobalKeydown(event) {
  if (!event || event.isComposing) return;
  if (chatoraStore.isRecordingShortcut) return;

  // 1. Presentation Overlay-specific keys take priority over underlying A0 modals
  //    (in Split mode, Escape passes through while typing or when an A0 modal/menu is open).
  if (chatoraStore.overlayOpen) {
    if (event.key === "Escape") {
      const shouldHandle = shouldOverlayHandleEscape({
        overlayOpen: chatoraStore.overlayOpen,
        splitMode: chatoraStore.splitMode,
        isEditable: isEditableTarget(event.target),
        hasActiveOverlayModal: hasActiveA0OverlayModal(),
        chatMoreMenuOpen: isChatMoreMenuOpen(),
      });
      if (shouldHandle) {
        event.preventDefault();
        event.stopImmediatePropagation();
        chatoraStore.closeOverlay();
        return;
      }
    }

    if (
      !event.repeat &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      (event.key === "t" || event.key === "T") &&
      !isEditableTarget(event.target)
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      chatoraStore.toggleZenMode();
      return;
    }
  }

  // 2. Global reader toggle shortcut (works even while focused in chat composer).
  const binding = String(chatoraStore.toggleShortcut || "").trim();
  if (binding && matchesShortcut(event, binding)) {
    event.preventDefault();
    event.stopImmediatePropagation();
    chatoraStore.toggleReader();
  }
}

function installKeydownListener() {
  if (typeof window === "undefined") return;
  if (window[KEYDOWN_GUARD_KEY]) {
    window.removeEventListener("keydown", window[KEYDOWN_GUARD_KEY], true);
  }
  window[KEYDOWN_GUARD_KEY] = handleGlobalKeydown;
  window.addEventListener("keydown", handleGlobalKeydown, true);
}

export default async function initChatora() {
  installKeydownListener();
  mountOverlayHost();
  await chatoraStore.loadConfig();
}
