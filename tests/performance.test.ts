import { expect, test } from "bun:test";
import { PerformanceTracker, outputTokens } from "../src/performance.ts";
import { parseConfig } from "../src/config.ts";
function fixture() {
  let now = 1000;
  const tracker = new PerformanceTracker(10, 2000, () => now);
  tracker.observe("root", 1000, 0);
  return {
    tracker,
    at: (n: number) => {
      now = n;
    },
  };
}
test("rolling estimates count fractional chunks and TTFT includes reasoning; chunks expire", () => {
  const { tracker: t, at } = fixture();
  t.start("root", "r", "build", "p/m", 1000);
  expect(t.snapshot("root")?.status).toBe("waiting");
  at(1200);
  t.delta("root", "r", "e1", 1200, 2);
  t.delta("root", "r", "e2", 1200, 2);
  t.delta("root", "r", "e1", 1200, 2);
  expect(t.snapshot("root")).toMatchObject({
    ttftMs: 200,

    estimatedOutputTokens: 1,
  });
  expect(t.snapshot("root")?.liveTps).toBeUndefined();
  t.delta("root", "r", "e3", 1300, 4);
  at(1800);
  expect(t.snapshot("root")?.liveTps).toBe(10);
  at(3301);
  expect(t.snapshot("root")?.liveTps).toBe(0);
});
test("model averages are duration weighted and exclude tools; lifetime average includes idle", () => {
  const { tracker: t, at } = fixture();
  t.start("root", "one", "build", "p/m", 1000);
  at(2000);
  t.streamed("root", "one", 2000);
  at(9000);
  t.settle("root", "one", 100);
  t.settle("root", "one", 100);
  expect(t.snapshot("root")).toMatchObject({
    modelOutputTokens: 100,
    modelDurationMs: 1000,
    latestRequestTps: 100,
    liveTps: 0,
  });
  t.start("root", "two", "review", "p/new", 9000);
  at(12000);
  t.streamed("root", "two", 12000);
  t.settle("root", "two", 60);
  t.observe("root", 1000, 160);
  expect(t.snapshot("root")).toMatchObject({
    averageModelTps: 40,
    averageSessionTps: 160 / 11,
    completedRequests: 2,
    requestAgent: "review",
    requestModel: "p/new",
  });
  at(17000);
  expect(t.snapshot("root")?.averageSessionTps).toBe(10);
});
test("same named concurrent agents stay separate and foreign requests cannot update output", () => {
  const { tracker: t, at } = fixture();
  t.observe("child", 1000, 0);
  for (const id of ["root", "child"]) t.start(id, id, "build", "p/m", 1000);
  at(1500);
  t.delta("child", "child", "e", 1500, 100);
  t.delta("root", "wrong", "x", 1500, 100);
  expect(t.snapshot("root")?.estimatedOutputTokens).toBe(0);
  expect(t.snapshot("child")?.estimatedOutputTokens).toBe(25);
});
test("missing usage, missing stream end and invalid clocks never invent rates", () => {
  const { tracker: t } = fixture();
  t.start("root", "one", "build", "p/m", 1000);
  t.streamed("root", "one", 1000);
  t.settle("root", "one", 20);
  expect(t.snapshot("root")).toMatchObject({
    partial: true,
    completedRequests: 0,
  });
  expect(t.snapshot("root")?.averageModelTps).toBeUndefined();
  t.start("root", "two", "build", "p/m", 1000);
  t.streamed("root", "two", 2000);
  t.settle("root", "two", undefined);
  expect(t.snapshot("root")?.tokenSource).toBe("unavailable");
  expect(outputTokens({ output: NaN, reasoning: 0 })).toBeUndefined();
});
test("bounded checkpoints restore matched totals and durable deduplication but invalidate live timing", () => {
  const { tracker: t, at } = fixture();
  t.accept("root", 2);
  t.start("root", "one", "build", "p/m", 1000);
  at(2000);
  t.streamed("root", "one", 2000);
  t.settle("root", "one", 50);
  const restored = new PerformanceTracker(1, 2000, () => 5000);
  restored.restore([...t.checkpoint(), { sessionId: "bad" }]);
  expect(restored.accept("root", 2)).toBe(false);
  expect(restored.snapshot("root")).toMatchObject({
    partial: true,
    averageModelTps: 50,
    status: "unavailable",
  });
  expect(restored.snapshot("root")?.ttftMs).toBeUndefined();
  restored.observe("overflow", 0, 0);
  expect(restored.snapshot("overflow")).toBeUndefined();
  restored.gap();
  expect(restored.snapshot("root")?.liveTps).toBeUndefined();
});
test("configuration validates configurable history and bounded sampling windows", () => {
  expect(parseConfig().history).toMatchObject({
    retentionDays: 7,
    maxBytes: 67108864,
    enabled: true,
  });
  expect(
    parseConfig({
      history: { retentionDays: 30, maxBytes: 8192, path: "/tmp/metrics" },
    }).history.retentionDays,
  ).toBe(30);
  for (const value of [
    { history: { retentionDays: 0 } },
    { history: { path: "relative" } },
    { metrics: { sampleIntervalMs: 1000, rollingWindowMs: 500 } },
    { metrics: { rollingWindowMs: 100000 } },
  ])
    expect(() => parseConfig(value)).toThrow();
});

test("live TPS excludes initial wait, tool calls and time since the latest output", () => {
  const { tracker: t, at } = fixture();
  t.start("root", "r", "build", "p/m", 1000);
  t.delta("root", "r", "a", 4000, 80);
  t.delta("root", "r", "b", 4200, 40);
  at(4400);
  expect(t.snapshot("root")?.liveTps).toBe(50);
  t.toolCalled("root", "other", 4400);
  expect(t.snapshot("root")?.liveTps).toBe(50);
  t.toolCalled("root", "r", 4400);
  t.delta("root", "r", "late", 4300, 4);
  expect(t.snapshot("root")?.liveTps).toBe(0);
  at(5200);
  t.delta("root", "r", "c", 5200, 20);
  expect(t.snapshot("root")?.liveTps).toBeUndefined();
  at(5300);
  t.delta("root", "r", "d", 5300, 40);
  expect(t.snapshot("root")).toMatchObject({
    liveTps: 100,
    ttftMs: 3000,
    estimatedOutputTokens: 46,
  });
});

for (const windowMs of [100, 2000]) {
  test(`rolling TPS uses distinct timestamps within the inclusive ${windowMs} ms window`, () => {
    let now = 1100;
    const t = new PerformanceTracker(1, windowMs, () => now);
    t.observe("s", 1000, 0);
    t.start("s", "r", "build", "p/m", 1000);
    t.delta("s", "r", "last", 1100, 40);
    t.delta("s", "r", "first", 1000, 80);
    t.delta("s", "r", "middle", 1050, 60);
    now = 1000 + windowMs;
    expect(t.snapshot("s")?.liveTps).toBe(250);
    now++;
    expect(t.snapshot("s")?.liveTps).toBe(100);
    now = 1100 + windowMs;
    expect(t.snapshot("s")?.liveTps).toBeUndefined();
    now++;
    expect(t.snapshot("s")?.liveTps).toBe(0);
  });
}
test("decode AVG weights generation intervals, excludes tools and survives restart", () => {
  const { tracker: t, at } = fixture();
  t.start("root", "r", "build", "p/m", 1000);
  t.delta("root", "r", "a", 3000, 40, true);
  t.delta("root", "r", "b", 3500, 120, true);
  t.toolCalled("root", "r", 4000);
  at(8000);
  expect(t.snapshot("root")).toMatchObject({
    ttftMs: 2000,
    pausedTps: 60,
    liveTps: 0,
  });
  t.streamed("root", "r", 9000);
  t.settle("root", "r", 50);
  expect(t.snapshot("root")).toMatchObject({
    averageDecodeTps: 50,
    decodeDurationMs: 1000,
    averageModelTps: 6.25,
  });
  t.start("root", "s", "build", "p/m", 10000);
  t.delta("root", "s", "a", 11000, 16);
  t.delta("root", "s", "b", 11500, 64);
  at(11500);
  expect(t.snapshot("root")).toMatchObject({
    charsPerToken: 3.2,
    liveTps: 40,
    estimatedOutputTokens: 25,
  });
  t.streamed("root", "s", 13000);
  t.settle("root", "s", 25);
  const restored = new PerformanceTracker(1);
  restored.restore(t.checkpoint());
  for (const tracker of [t, restored])
    expect(tracker.snapshot("root")).toMatchObject({
      decodeRequests: 2,
      averageDecodeTps: 25,
      decodeOutputTokens: 75,
      decodeDurationMs: 3000,
    });
  t.start("root", "u", "build", "p/other", 14000);
  expect(t.snapshot("root")).toMatchObject({
    charsPerToken: 4,
    latestDecodeTps: 12.5,
  });
});
test("failed, tool calls without input and missing timing never train or inflate AVG", () => {
  const { tracker: t } = fixture();
  for (const id of ["failed", "tool", "missing"]) {
    t.start("root", id, "build", "p/m", 1000);
    t.delta("root", id, "one", 1200, 240);
    if (id === "tool") t.toolCalled("root", id, 1400);
    if (id !== "missing") t.streamed("root", id, 1500);
    t.settle("root", id, 40, id === "failed");
  }
  t.start("root", "next", "build", "p/m", 2000);
  expect(t.snapshot("root")?.averageDecodeTps).toBeUndefined();
  expect(t.snapshot("root")?.charsPerToken).toBe(4);
});
