import { parseConfig } from "../src/config.ts";
import { ContextMonitor } from "../src/monitor.ts";
import { CompactionScheduler } from "../src/scheduler.ts";
import { SnapshotStore } from "../src/snapshot.ts";
export function fixture(
  threshold: { type: "tokens" | "ratio" | "remaining"; value: number } = {
    type: "tokens",
    value: 100,
  },
) {
  let now = 1000;
  const config = parseConfig({
    mode: "observe",
    safety: { minReclaimTokens: 1 },
    defaults: { threshold },
    telemetry: { enabled: false },
  });
  const sink = { emit() {} };
  const monitor = new ContextMonitor(
    config,
    new CompactionScheduler(
      config,
      { compact: async () => {} },
      sink,
      () => now,
    ),
    sink,
    () => now,
  );
  const s = monitor.touch(
    { sessionId: "root", model: "local/model" },
    { context: 1000, input: 800, output: 100 },
  )!;
  monitor.measure(s, {
    tokens: 100,
    at: now,
    model: "local/model",
    provenance: "provider-normalized",
    confidence: "reported",
    scope: "completed-request",
  });
  s.usage.cumulative = {
    input: 9000000,
    output: 30,
    reasoning: 40,
    cache: { read: 20, write: 10 },
  };
  const store = new SnapshotStore(
    config,
    () => monitor.sessions,
    () => now,
    "epoch",
  );
  return {
    config,
    monitor,
    s,
    store,
    advance(n: number) {
      now += n;
    },
  };
}
