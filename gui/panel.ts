import { metric } from "../src/family.ts";
import { isPerformanceResult, record } from "../src/monitor-schema.ts";
import type { ContextSnapshot, MonitorHealth } from "../src/snapshot-types.ts";

import {
  family,
  type DesktopSession,
  type FamilyReading,
  type Selection,
} from "./family.ts";
export const refreshSeconds = 3;
interface Response {
  ok: boolean;
  status: number;
  json?: unknown;
}
export const labels = {
  context: "Input context",
  liveTps: "TPS",
  averageDecodeTps: "AVG",
  latestDecodeTps: "Last decode",
  latestRequestTps: "Last request",
  averageModelTps: "Model average",
  averageSessionTps: "Session average",
  ttftMs: "TTFT",
};
export type Metric = keyof typeof labels;
export const historySize = 60;
export const zoomSteps = [historySize, 30, 15, 8, 4, 2] as const;
export type ChartLimit = (typeof zoomSteps)[number];
export type PanelAction =
  | Metric
  | "performance"
  | { chart: Metric; limit: ChartLimit };
const performanceKeys = [
  "liveTps",
  "averageDecodeTps",
  "ttftMs",
  "latestDecodeTps",
  "latestRequestTps",
  "averageModelTps",
  "averageSessionTps",
] as const;
type Sample = Partial<Record<Metric, number>>;
export function formatReading(key: Metric, value: number) {
  if (key === "context") return value.toFixed(1) + "%";
  if (key === "ttftMs") return Math.round(value) + " ms";
  return value.toFixed(1) + " tokens/s";
}
interface State {
  expanded?: boolean;
  chart?: Metric;
  chartLimits?: Partial<Record<Metric, ChartLimit>>;
  epoch?: string;
  samples?: Sample[];
  selection: Selection;
  loading: boolean;
  error?: string;
  health?: MonitorHealth;
  row?: ContextSnapshot;
  generatedAt?: number;
  family?: FamilyReading[];
  omitted?: number;
}

export function same(a: Selection, b: Selection) {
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
    private readonly list: (
      selection: Selection,
    ) => DesktopSession[] = () => [],
  ) {}
  view(selection: Selection) {
    return this.state && same(this.state.selection, selection)
      ? this.state
      : undefined;
  }
  dispatch(selection: Selection, action: PanelAction) {
    const state = this.view(selection);
    if (!state?.row) return;
    if (typeof action === "object") {
      if (state.chart !== action.chart) return;
      state.chartLimits = {
        ...state.chartLimits,
        [action.chart]: action.limit,
      };
    } else if (action === "performance") {
      state.expanded = !state.expanded;
      if (
        !state.expanded &&
        state.chart &&
        !["context", "liveTps", "averageDecodeTps", "ttftMs"].includes(
          state.chart,
        )
      )
        delete state.chart;
    } else if (state.chart === action) delete state.chart;
    else state.chart = action;
    this.redraw();
  }
  close(selection: Selection) {
    if (this.view(selection)) this.state = undefined;
  }
  disconnect(selection: Selection) {
    const previous = this.view(selection);
    this.state = {
      selection,
      loading: false,
      error: "Monitor unavailable. Retrying automatically.",
      ...(previous?.health ? { health: previous.health } : {}),
    };
    this.redraw();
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
    // Publish each refresh atomically. Leave the last frame visible during I/O.
    const state: State = { ...previous, selection, loading: true };
    this.state = state;
    if (!previous) this.redraw();
    try {
      if (!selection.server || !selection.directory || !selection.sessionId) {
        state.error = "Select a connected workspace session.";
        return;
      }
      const { members, omitted } = family(selection, this.list(selection));
      const readings: FamilyReading[] = [];
      let epoch: string | undefined;
      let health: MonitorHealth | undefined;
      let generatedAt: number | undefined;
      let row: ContextSnapshot | undefined;
      for (let start = 0; start < members.length; start += 128) {
        const page = members.slice(start, start + 128);
        const sessionIds = page.map((m) => m.id);
        const response = await this.request(
          "context-guard.monitor.v2",
          "read",
          { schemaVersion: 1, sessionIds },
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
        if (
          !isPerformanceResult(result) ||
          result.removed.length ||
          (epoch !== undefined && epoch !== result.epoch)
        )
          throw new Error();
        epoch = result.epoch;
        const snapshots = new Map(result.upserts.map((r) => [r.sessionId, r]));
        const missing = new Set(result.unavailable.map((r) => r.sessionId));
        if (result.upserts.length + result.unavailable.length !== page.length)
          throw new Error();
        for (const member of page) {
          const snapshot = snapshots.get(member.id);
          if (Boolean(snapshot) === missing.has(member.id)) throw new Error();
          if (member.id === selection.sessionId) {
            row = snapshot;
            generatedAt = result.generatedAt;
          }
          readings.push({
            ...member,
            ...(snapshot ? { snapshot } : {}),
            usage: metric(snapshot, result.generatedAt, result.health.staleMs),
          });
        }
        health = result.health;
      }
      if (!health || generatedAt === undefined || epoch === undefined)
        throw new Error();
      delete state.error;
      state.health = health;
      state.generatedAt = generatedAt;
      state.family = readings;
      state.omitted = omitted;
      if (row) {
        const sample: Sample = {};
        const usage = metric(row, generatedAt, health.staleMs);
        if (
          usage.utilizationPercent !== undefined &&
          usage.freshness !== "stale"
        )
          sample.context = usage.utilizationPercent;
        for (const key of performanceKeys) {
          const value = row.performance?.[key];
          if (value !== undefined) sample[key] = value;
        }
        const continuous =
          state.epoch === epoch && state.row?.model === row.model;
        if (!continuous) delete state.chartLimits;
        state.samples = [
          ...(continuous ? (state.samples?.slice(1 - historySize) ?? []) : []),
          sample,
        ];
        state.epoch = epoch;
        state.row = row;
      } else {
        delete state.chart;
        delete state.chartLimits;
        delete state.samples;
        delete state.row;
        state.error = "This session is not monitored.";
      }
    } catch {
      if (this.state === state) this.disconnect(selection);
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
  const performance = p
    ? performanceKeys.map((key) => {
        const value = p[key];
        return {
          key,
          label: labels[key],
          value:
            key === "liveTps" && p.pausedTps !== undefined
              ? "~" + p.pausedTps.toFixed(1) + " paused"
              : value === undefined
                ? "—"
                : key === "liveTps" || key === "averageDecodeTps"
                  ? (key === "liveTps" && p.status === "streaming" ? "~" : "") +
                    value.toFixed(1)
                  : formatReading(key, value),
        };
      })
    : [];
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
      [
        p.pausedTps !== undefined ? "paused" : p.status,
        p.partial && "partial",
        p.tokenSource,
      ]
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
