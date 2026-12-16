// Chatora Chat Viewer — injects a per-message "Read in Chatora" button on response and user turns.
// Uses set_messages_after_loop: context.results[] = { args, result: { element, virtualized, ... } }

import { createActionButton } from "/components/messages/action-buttons/simple-action-buttons.js";
import { store as chatora } from "/plugins/chatora/webui/chatora-store.js";
import { extractAttachments } from "/plugins/chatora/webui/chatora-utils.js";

const TARGET_TYPES = new Set(["response", "user"]);

function buildOpenHandler(args) {
  const entry = {
    no: args.no,
    id: args.id || "",
    type: args.type,
    agentno: Number(args.agentno || 0),
    heading: args.heading || "",
    content: String(args.content ?? ""),
    kvps: args.kvps && typeof args.kvps === "object" ? args.kvps : {},
    temp: Boolean(args.temp),
  };
  return () => chatora.openSingleMessage(entry);
}

export default async function injectChatoraButtons(context) {
  if (!context?.results?.length) return;

  for (const item of context.results) {
    const args = item?.args;
    const result = item?.result;

    // Guard against virtualized offscreen entries or missing DOM elements
    if (!args || !result || result.virtualized || !result.element) continue;
    if (!TARGET_TYPES.has(args.type)) continue;
    // Subordinate agent responses render as process steps; keep Read button on root turns
    if (args.type === "response" && Number(args.agentno) > 0) continue;

    const hasContent = Boolean(String(args.content ?? "").trim());
    const hasAttachments = args.type === "user" && extractAttachments(args.kvps).length > 0;
    if (!hasContent && !hasAttachments) continue;

    const handler = buildOpenHandler(args);

    for (const bar of result.element.querySelectorAll(".step-action-buttons")) {
      // Never inject into nested code-block or table copy action bars
      if (bar.closest(".markdown-block-wrap")) continue;

      const existing = bar.querySelector(".action-menu_book");
      if (existing) {
        // Refresh handler in-place so streamed updates always open latest content without duplicates
        existing.__actionHandler = handler;
        continue;
      }

      bar.appendChild(createActionButton("menu_book", "Read in Chatora", handler));
    }
  }
}
