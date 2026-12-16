// Chatora Chat Viewer — live config sync after Plugin Settings save.
// Observes Agent Zero's `fetch_api_call_after` hook and reloads `$store.chatora`
// immediately when `save_config` succeeds for `chatora` from the Plugin Settings UI.

import { store as chatoraStore } from "/plugins/chatora/webui/chatora-store.js";

const PLUGIN_NAME = "chatora";

function parseRequestPayload(body) {
  if (!body) return null;
  if (typeof body === "string") {
    try {
      return JSON.parse(body);
    } catch {
      return null;
    }
  }
  if (typeof body === "object") {
    return body;
  }
  return null;
}

export default async function syncChatoraConfigAfterSave(ctx) {
  if (!ctx || ctx.apiUrl !== "/api/plugins") return;
  if (!ctx.response?.ok) return;

  const payload = parseRequestPayload(ctx.request?.body);
  if (!payload || payload.action !== "save_config" || payload.plugin_name !== PLUGIN_NAME) {
    return;
  }

  // Skip only when the saved settings payload matches an in-flight debounced toolbar save.
  if (chatoraStore?.consumeInternalSaveSignature?.(payload.settings)) {
    return;
  }

  try {
    await chatoraStore?.loadConfig?.(true);
  } catch (error) {
    console.warn("[chatora] failed to sync config after settings save", error);
  }
}
