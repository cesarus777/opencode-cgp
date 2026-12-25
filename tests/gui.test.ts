import { expect, test } from "bun:test";
import { Panel, details, formatReading, maxHistorySize } from "../gui/panel.ts";
import { fixture } from "./snapshotfixture.ts";
import { metric } from "../src/family.ts";
import { compactionLabel } from "../src/tui/statusformat.ts";

const selection = { server: "local", directory: "/one", sessionId: "root" };
function snapshot() {
  return fixture().store.read({ schemaVersion: 1, sessionIds: ["root"] });
}
const success = (json: unknown) => ({ ok: true, status: 200, json });

test("Desktop uses the TUI capacity, stale boundary and pending admission semantics", () => {
  const row = snapshot().upserts[0]!;
  const pending = {
    ...row,
    compaction: { ...row.compaction, phase: "accepted" as const },
  };
  const tui = {
    snapshot: pending,
    node: { sessionId: "root", status: "idle" as const },
    depth: 0,
    current: true,
    hidden: 0,
    ...metric(pending, 2000, 1000),
  };
  const d = details(pending, 2000, 1000);
  expect(d.utilizationPercent).toBe(12.5);
  expect(d.marker).toBe(12.5);
  expect(d.pressure).toBe("crossed");
  expect(d.stale).toBe(false);
  expect(compactionLabel(tui)).toContain("waiting");
  expect(d.compaction).toContain("pending");
  const stale = details(row, 2001, 1000);
  expect(stale.stale).toBe(true);
  expect(stale.utilizationPercent).toBe(tui.utilizationPercent);
  expect(stale.pressure).toBe("unknown");
  expect(
    details({ ...row, model: "changed" }, 1000, 1000).utilizationPercent,
  ).toBeUndefined();
  expect(details(row, 999, 1000).occupancy).toBe("— / 800");
});

test("missing usage stays unknown and partial performance preserves zeroes", () => {
  const { measurement, ...row } = snapshot().upserts[0]!;
  const d = details(
    {
      ...row,
      performance: {
        observedSince: 0,
        at: 1,
        sessionCreatedAt: 0,
        status: "streaming",
        partial: true,
        estimatedOutputTokens: 0,
        modelOutputTokens: 0,
        modelDurationMs: 0,
        completedRequests: 0,
        tokenSource: "estimated",
        liveTps: 0,
        ttftMs: 0,
      },
    },
    1000,
    1000,
  );
  expect(d.occupancy).toBe("— / 800");
  expect(d.performanceStatus).toBe("streaming · partial · estimated");
  expect(d.performance.slice(0, 3)).toEqual([
    { key: "liveTps", label: "TPS", value: "~0.0" },
    { key: "averageDecodeTps", label: "AVG", value: "—" },
    { key: "ttftMs", label: "TTFT", value: "0 ms" },
  ]);
});

test("manual refresh validates direct and wrapped snapshots and retains suspended enforcement on failure", async () => {
  const batch = snapshot();
  const suspended = {
    ...batch,
    health: {
      ...batch.health,
      enforcement: "suspended",
      reasons: ["event-stream-gap"],
    },
  };
  const replies = [
    success({ output: suspended }),
    { ok: false, status: 500, json: batch },
    success({ ...batch, health: { ...batch.health, enforcement: "private" } }),
    success({ ...batch, upserts: [...batch.upserts, ...batch.upserts] }),
    success({
      ...batch,
      upserts: [{ ...batch.upserts[0], sessionId: "other" }],
    }),
    success(batch),
  ];
  const panel = new Panel(
    async () => replies.shift()!,
    () => {},
  );
  await panel.refresh(selection);
  expect(panel.view(selection)?.row?.sessionId).toBe("root");
  for (let i = 0; i < 4; i++) {
    await panel.refresh(selection);
    const state = panel.view(selection);
    expect(state?.health?.enforcement).toBe("suspended");
    expect(state?.row).toBeUndefined();
    expect(state?.error).toContain("Monitor unavailable");
    expect(JSON.stringify(state)).not.toContain("private");
  }
  await panel.refresh(selection);
  expect(panel.view(selection)?.health?.enforcement).toBe("observing");
  expect(panel.view(selection)?.error).toBeUndefined();
});

test("navigation and close discard late reads, including a return to the same selection", async () => {
  const batch = snapshot();
  let reads = 0;
  const pending = Promise.withResolvers<ReturnType<typeof success>>();
  const panel = new Panel(
    async () => (++reads === 1 ? pending.promise : success(batch)),
    () => {},
  );
  const first = panel.refresh(selection);
  await panel.refresh(selection);
  expect(reads).toBe(1);
  for (const change of [
    { server: "remote" },
    { directory: "/two" },
    { sessionId: "child" },
  ]) {
    expect(panel.view({ ...selection, ...change })).toBeUndefined();
    panel.navigate({ kind: "session", ...selection, ...change });
    expect(panel.view(selection)).toBeUndefined();
    await panel.refresh(selection);
  }
  pending.resolve(success({}));
  await first;
  expect(panel.view(selection)?.row?.sessionId).toBe("root");
  const last = panel.refresh(selection);
  panel.close(selection);
  await last;
  expect(panel.view(selection)).toBeUndefined();
});

test("unmonitored sessions and rejected reads have distinct safe states", async () => {
  const batch = fixture().store.read({
    schemaVersion: 1,
    sessionIds: ["other"],
  });
  const other = { ...selection, sessionId: "other" };
  let calls = 0;
  const panel = new Panel(
    async () => {
      if (calls++) throw new Error("private");
      return success(batch);
    },
    () => {},
  );
  await panel.refresh(other);
  expect(panel.view(other)?.error).toContain("not monitored");
  await panel.refresh(other);
  expect(panel.view(other)?.error).toContain("Monitor unavailable");
  expect(panel.view(other)?.error).not.toContain("private");
});

test("focus and retry issue only directory-scoped monitor reads for the selected server", async () => {
  const calls: unknown[] = [];
  const panel = new Panel(
    async (...args) => {
      calls.push(args);
      return success(snapshot());
    },
    () => {},
  );
  await panel.refresh({ ...selection, directory: "" });
  expect(calls).toHaveLength(0);
  await panel.refresh(selection);
  await panel.refresh(selection);
  const read = [
    "context-guard.monitor.v2",
    "read",
    { schemaVersion: 1, sessionIds: ["root"] },
    { server: "local", directory: "/one", timeout: 5 },
  ];
  expect(calls).toEqual([read, read]);
});

test("Desktop pressure follows the policy comparison and freshness", () => {
  const row = snapshot().upserts[0]!;
  function read(tokens: number, comparison: ">" | ">=" = ">=", now = 1000) {
    return details(
      {
        ...row,
        measurement: { ...row.measurement!, tokens },
        policy: { ...row.policy, comparison },
      },
      now,
      1000,
    );
  }
  expect(read(89)).toMatchObject({
    pressure: "normal",
  });
  expect(read(90).pressure).toBe("near");
  expect(read(100, ">")).toMatchObject({
    pressure: "near",
  });
  expect(read(100)).toMatchObject({
    pressure: "crossed",
  });
  expect(read(810)).toMatchObject({
    utilizationPercent: 101.25,
  });
  expect(read(110, ">=", 2001)).toMatchObject({
    pressure: "unknown",
    stale: true,
  });
});

test("Desktop retains bounded history beyond 60 refreshes, excludes stale context and resets on model or epoch changes", async () => {
  const batch = snapshot();
  const row = batch.upserts[0]!;
  let model = row.model;
  let epoch = batch.epoch;
  let generatedAt = batch.generatedAt;
  const panel = new Panel(
    async () =>
      success({
        ...batch,
        epoch,
        generatedAt,
        upserts: [{ ...row, model }],
      }),
    () => {},
  );
  for (let i = 0; i < maxHistorySize + 1; i++) await panel.refresh(selection);
  expect(panel.view(selection)?.samples).toHaveLength(maxHistorySize);
  panel.dispatch(selection, "context");
  panel.dispatch(selection, { chart: "context", limit: 120 });
  generatedAt += batch.health.staleMs + 1;
  await panel.refresh(selection);
  expect(panel.view(selection)?.samples?.at(-1)).toEqual({});
  expect(panel.view(selection)?.chartLimits?.context).toBe(120);
  epoch += "-new";
  await panel.refresh(selection);
  expect(panel.view(selection)?.samples).toHaveLength(1);
  expect(panel.view(selection)?.chartLimits).toBeUndefined();
  await panel.refresh(selection);
  model = "another/model";
  await panel.refresh(selection);
  expect(panel.view(selection)?.samples).toHaveLength(1);
});

test("Desktop keeps several charts open with independent zoom and drops hidden detail charts on collapse", async () => {
  const panel = new Panel(
    async () => success(snapshot()),
    () => {},
  );
  await panel.refresh(selection);
  for (const key of ["liveTps", "ttftMs", "context"] as const)
    panel.dispatch(selection, key);
  expect(panel.view(selection)?.charts).toEqual([
    "liveTps",
    "ttftMs",
    "context",
  ]);
  panel.dispatch(selection, { chart: "liveTps", limit: 30 });
  panel.dispatch(selection, { chart: "ttftMs", limit: 8 });
  panel.dispatch(selection, { chart: "context", limit: 4 });
  expect(panel.view(selection)?.chartLimits).toEqual({
    liveTps: 30,
    ttftMs: 8,
    context: 4,
  });
  panel.dispatch(selection, "ttftMs");
  expect(panel.view(selection)?.charts).toEqual(["liveTps", "context"]);
  panel.dispatch(selection, { chart: "ttftMs", limit: 2 });
  expect(panel.view(selection)?.chartLimits?.ttftMs).toBe(8);
  panel.dispatch(selection, "ttftMs");
  panel.dispatch(selection, "performance");
  panel.dispatch(selection, "averageModelTps");
  expect(panel.view(selection)?.charts).toContain("averageModelTps");
  panel.dispatch(selection, "performance");
  expect(panel.view(selection)?.charts?.sort()).toEqual([
    "context",
    "liveTps",
    "ttftMs",
  ]);
  expect(panel.view(selection)?.chartLimits).toEqual({
    liveTps: 30,
    ttftMs: 8,
    context: 4,
  });
});

test("Desktop shortens counts and durations without changing the context percentage", () => {
  const row = snapshot().upserts[0]!;
  const d = details(
    {
      ...row,
      capacityTokens: 492288,
      measurement: { ...row.measurement!, tokens: 73262 },
    },
    1000,
    1000,
  );
  expect(d.occupancy).toBe("73.2k / 492k");
  expect(d.utilizationPercent).toBeCloseTo(14.882);
  expect(formatReading("ttftMs", 999)).toBe("999 ms");
  expect(formatReading("ttftMs", 1044)).toBe("1 s");
  expect(formatReading("ttftMs", 1250)).toBe("1.3 s");
});
