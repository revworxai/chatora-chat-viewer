// Chatora Chat Viewer — non-jittery turn-complete auto-refresh observer.
// Listens to Agent Zero's `apply_snapshot_before` hook and triggers a debounced
// whole-chat refresh only when Chatora is open for that context, `auto_refresh`
// is enabled, and the agent is not actively streaming a turn.

import { store as chatoraStore } from "/plugins/chatora/webui/chatora-store.js";
import { createSnapshotRefreshTracker } from "/plugins/chatora/webui/chatora-utils.js";

const tracker = createSnapshotRefreshTracker(64);

export default function refreshChatoraOnSnapshot(ctx) {
  const targetCtx = tracker.evaluate(ctx, {
    autoRefresh: Boolean(chatoraStore?.autoRefresh),
    isOpen: Boolean(chatoraStore?.isAnyOpen?.()),
    mode: chatoraStore?.mode || "",
    ctxid: chatoraStore?.ctxid || "",
    version: chatoraStore?.version || "",
  });

  if (targetCtx) {
    chatoraStore.scheduleAutoRefresh(targetCtx);
  }
}
