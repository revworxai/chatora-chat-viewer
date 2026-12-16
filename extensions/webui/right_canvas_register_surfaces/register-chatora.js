import { store as chatora } from "/plugins/chatora/webui/chatora-store.js";

export default async function registerChatoraSurface(surfaces) {
  const config = await chatora.loadConfig();
  if (!config.canvas_enabled) return;

  surfaces.registerSurface({
    id: "chatora",
    title: "Chatora",
    icon: "menu_book",
    order: 35,
    modalPath: "/plugins/chatora/webui/main.html",
    async open(payload = {}) {
      if (payload?.skipSurfaceLoad || payload?.singleMessage) {
        chatora.scheduleDomEnhance();
        return;
      }
      if (payload?.source === "modal") {
        // Preserve current mode (chat or single message), theme, filter, and content when docking back.
        chatora.scheduleDomEnhance();
        return;
      }
      const targetCtx = String(payload?.ctxid || chatora.getActiveContextId()).trim();
      if (!targetCtx) return;
      if (chatora.mode !== "chat" || chatora.ctxid !== targetCtx || !chatora.renderedItems.length) {
        await chatora.loadChat(targetCtx);
      } else {
        chatora.scheduleDomEnhance();
      }
    },
    close() {},
  });
}
