// Entry for the native busy-subagents fixture only. Never bundled by scripts/build.ts.
import ui from "@opencode/ui";
import plugin from "@opencode/plugin";
import { setup } from "./window.ts";
import type { SnapshotReadResult } from "../src/snapshot-types.ts";

declare const PREVIEW_BATCH: SnapshotReadResult;
const batch = PREVIEW_BATCH;
export default plugin.defineWindow((ctx) => {
  let samples = 0;
  setup(ctx, ui, task, async (_rpc, _method, input) => {
    const row = batch.upserts[0];
    if (!row?.measurement) throw new Error("Missing preview measurement");
    const measurement = row.measurement;
    samples++;
    const upserts = input.sessionIds.map((sessionId, i) => ({
      ...row,
      sessionId,
      agent:
        ctx.GetService("Sessions").Get(sessionId)?.agent ??
        (i === 2 ? "Review" : "Explore"),
      measurement: {
        ...measurement,
        tokens: samples * 100 + ([0, 135, 360, 460][i] ?? 0),
      },
    }));
    return { ok: true, status: 200, json: { ...batch, upserts } };
  });
  // Allow the scene to register session commands before the next frame.
  task.delay(0.25, () => {
    if (!ctx.GetService("Commands").Run("context-guard.show"))
      throw new Error("Context Guard command unavailable");
  });
});
