import { metric } from "../src/family.ts";
import { isPerformanceResult, record } from "../src/monitor-schema.ts";
import type { ContextSnapshot, MonitorHealth } from "../src/snapshot-types.ts";

interface Selection {
  server: string;
  directory: string;
  sessionId: string;
}
interface Response {
  ok: boolean;
  status: number;
  json?: unknown;
}
interface State {
  selection: Selection;
  loading: boolean;
  error?: string;
  health?: MonitorHealth;
  row?: ContextSnapshot;
  generatedAt?: number;
}

function same(a: Selection, b: Selection) {
  return (
    a.server === b.server &&
    a.directory === b.directory &&
    a.sessionId === b.sessionId
  );
}

export class Panel {
  private state: State | undefined;
  constructor(
    private readonly request: (
      rpc: string,
      method: string,
      input: { schemaVersion: 1; sessionIds: string[] },
      options: { server: string; directory: string; timeout: number },
    ) => Promise<Response>,
    private readonly redraw: () => void,
  ) {}
  view(selection: Selection) {
    return this.state && same(this.state.selection, selection)
      ? this.state
      : undefined;
  }
  close(selection: Selection) {
    if (this.view(selection)) this.state = undefined;
  }
  navigate(route: {
    kind: string;
    server?: string;
    directory?: string;
    sessionId?: string;
  }) {
    const s = this.state?.selection;
    if (
      s &&
      (route.kind !== "session" ||
        route.sessionId !== s.sessionId ||
        (route.directory !== undefined && route.directory !== s.directory) ||
        (route.server !== undefined && route.server !== s.server))
    )
      this.state = undefined;
  }
  async refresh(selection: Selection) {
    const previous = this.view(selection);
    if (previous?.loading) return;
    // Keep only the last enforcement notice across retries for this selection.
    const state: State = {
      selection,
      loading: true,
      ...(previous?.health ? { health: previous.health } : {}),
    };
    this.state = state;
    this.redraw();
    try {
      if (!selection.server || !selection.directory || !selection.sessionId) {
        state.error = "Select a connected workspace session.";
        return;
      }
      const response = await this.request(
        "context-guard.monitor.v2",
        "read",
        { schemaVersion: 1, sessionIds: [selection.sessionId] },
        {
          server: selection.server,
          directory: selection.directory,
          timeout: 5,
        },
      );
      if (this.state !== state) return;
      if (!response.ok || response.status !== 200) throw new Error();
      const body = response.json;
      const result = record(body) && "output" in body ? body.output : body;
      if (!isPerformanceResult(result)) throw new Error();
      const row = result.upserts.find(
        (r) => r.sessionId === selection.sessionId,
      );
      const missing = result.unavailable.filter(
        (r) => r.sessionId === selection.sessionId,
      );
      if (
        missing.length !== (row ? 0 : 1) ||
        result.removed.some((r) => r.sessionId === selection.sessionId)
      )
        throw new Error();
      state.health = result.health;
      state.generatedAt = result.generatedAt;
      if (row) state.row = row;
      else state.error = "This session is not monitored.";
    } catch {
      state.error = "Monitor unavailable. Check the server plugin and refresh.";
    } finally {
      if (this.state === state) {
        state.loading = false;
        this.redraw();
      }
    }
  }
}

export function details(row: ContextSnapshot, now: number, staleMs: number) {
  const { freshness, utilizationPercent, pressure, triggerDeltaTokens } =
    metric(row, now, staleMs);
  const m = row.measurement;
  const capacity = row.capacityTokens;
  const used = m && freshness !== "invalid" ? m.tokens : undefined;
  const source = !m
    ? "Usage unknown"
    : freshness === "invalid"
      ? "Usage unavailable"
      : [
          m.confidence === "reported" ? "Provider reported" : "Estimated",
          m.scope === "prepared-request"
            ? "prepared request"
            : "completed request",
          Math.floor((now - m.at) / 1000) + "s old",
          freshness,
        ].join(" · ");
  const t = row.policy.triggerTokens;
  const trigger =
    t === undefined
      ? "Unknown"
      : t <= 0
        ? "Incompatible with capacity"
        : row.policy.comparison + " " + t + " tokens";
  const phase = row.compaction.phase;
  const compaction = [
    phase === "accepted"
      ? "Accepted · pending start"
      : phase.replaceAll("-", " "),
    row.compaction.blockedReason,
  ]
    .filter(Boolean)
    .join(" · ");
  const p = row.performance;
  const performance: { label: string; value: string }[] = [];
  if (p) {
    for (const [label, value] of [
      ["Live", p.liveTps],
      ["Last request", p.latestRequestTps],
      ["Model average", p.averageModelTps],
      ["Session average", p.averageSessionTps],
    ] as const) {
      if (value !== undefined)
        performance.push({ label, value: value.toFixed(1) + " tokens/s" });
    }
    if (p.ttftMs !== undefined)
      performance.push({
        label: "First token",
        value: Math.round(p.ttftMs) + " ms",
      });
  }
  return {
    pressure,
    distance:
      pressure === "unknown" || triggerDeltaTokens === undefined
        ? undefined
        : triggerDeltaTokens === 0
          ? "At threshold"
          : Math.abs(triggerDeltaTokens) +
            (Math.abs(triggerDeltaTokens) === 1 ? " token" : " tokens") +
            (triggerDeltaTokens > 0 ? " below threshold" : " above threshold"),
    source,
    trigger,
    compaction,
    performanceStatus:
      p &&
      [p.status, p.partial && "partial", p.tokenSource]
        .filter(Boolean)
        .join(" · "),
    performance,
    utilizationPercent,
    marker:
      capacity && t !== undefined && t > 0 && t <= capacity
        ? 100 * (t / capacity)
        : undefined,
    occupancy: (used ?? "—") + " / " + (capacity || "—") + " tokens",
    remaining:
      capacity && used !== undefined
        ? Math.max(0, capacity - used) + " remaining"
        : undefined,
    stale: freshness === "stale",
  };
}
