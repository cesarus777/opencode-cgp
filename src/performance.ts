import type { Tokens } from "./types.ts";

export interface PerformanceSnapshot {
  readonly sessionCreatedAt: number;
  readonly sessionOutputTokens?: number;
  readonly observedSince: number;
  readonly at: number;
  readonly status: "waiting" | "streaming" | "idle" | "unavailable";
  readonly partial: boolean;
  readonly averageDecodeTps?: number;
  readonly latestDecodeTps?: number;
  readonly decodeDurationMs?: number;
  readonly decodeOutputTokens?: number;
  readonly decodeRequests?: number;
  readonly charsPerToken?: number;
  readonly pausedTps?: number;
  readonly liveTps?: number;
  readonly averageModelTps?: number;
  readonly averageSessionTps?: number;
  readonly ttftMs?: number;
  readonly latestRequestTps?: number;
  readonly requestId?: string;
  readonly requestAgent?: string;
  readonly requestModel?: string;
  readonly requestOutputTokens?: number;
  readonly requestStartedAt?: number;
  readonly firstOutputAt?: number;
  readonly streamEndedAt?: number;
  readonly estimatedOutputTokens: number;
  readonly modelOutputTokens: number;
  readonly modelDurationMs: number;
  readonly completedRequests: number;
  readonly tokenSource: "estimated" | "reported" | "unavailable";
}
interface Request {
  id: string;
  agent: string;
  model: string;
  started: number;
  first?: number;
  ended?: number;
  chars: number;
  divisor: number;
  segmentStart?: number;
  decodeMs: number;
  paused?: number;
  lastRate?: number;
  toolInput: boolean;
  incomplete: boolean;
  settled: boolean;
  output?: number;
  events: Set<string>;
  latestDelta: number;
  toolCalledAt?: number;
  buckets: Map<number, number>;
}
interface Row {
  observedSince: number;
  created: number;
  cumulative?: number;
  partial: boolean;
  output: number;
  duration: number;
  completed: number;
  sequence: number;
  decoded: number;
  decodeMs: number;
  decodeRequests: number;
  request?: Request;
  latest?: PerformanceSnapshot;
}
export interface PerformanceCheckpoint {
  sessionId: string;
  observedSince: number;
  created: number;
  output: number;
  duration: number;
  completed: number;
  sequence: number;
  decoded?: number;
  decodeMs?: number;
  decodeRequests?: number;
}
const valid = (n: number) => Number.isFinite(n) && n >= 0;
const rate = (tokens: number, ms: number) =>
  valid(tokens) && ms > 0 ? (tokens * 1000) / ms : undefined;
export function outputTokens(
  tokens: Pick<Tokens, "output" | "reasoning">,
): number | undefined {
  const n = tokens.output + tokens.reasoning;
  return Number.isSafeInteger(tokens.output) &&
    tokens.output >= 0 &&
    Number.isSafeInteger(tokens.reasoning) &&
    tokens.reasoning >= 0 &&
    Number.isSafeInteger(n)
    ? n
    : undefined;
}

/** Scalar-only collection. No harness types or generated content are retained. */
export class PerformanceTracker {
  private calibration = new Map<string, number>();
  private rows = new Map<string, Row>();
  constructor(
    private readonly maxSessions: number,
    private readonly windowMs = 2000,
    private readonly now = Date.now,
  ) {}
  observe(id: string, created: number, cumulative: number | undefined) {
    let row = this.rows.get(id);
    if (!row) {
      if (this.rows.size >= this.maxSessions) return;
      row = {
        observedSince: this.now(),
        created,
        partial: cumulative !== 0,
        output: 0,
        duration: 0,
        completed: 0,
        sequence: -1,
        decoded: 0,
        decodeMs: 0,
        decodeRequests: 0,
      };
      this.rows.set(id, row);
    }
    if (valid(created)) row.created = created;
    if (cumulative !== undefined && valid(cumulative))
      row.cumulative = cumulative;
  }
  accept(id: string, sequence: number) {
    const row = this.rows.get(id);
    if (!row || sequence <= row.sequence) return false;
    row.sequence = sequence;
    return true;
  }
  start(
    id: string,
    requestId: string,
    agent: string,
    model: string,
    started: number,
  ) {
    const row = this.rows.get(id);
    if (!row || !valid(started)) return;
    const old = row.request;
    if (old?.id === requestId && old.started === started) return;
    if (old && !old.settled) row.partial = true;
    row.request = {
      id: requestId,
      agent,
      model,
      started,
      chars: 0,
      divisor: this.calibration.get(model) ?? 4,
      decodeMs: 0,
      toolInput: false,
      incomplete: false,
      settled: false,
      events: new Set(),
      latestDelta: started,
      buckets: new Map(),
    };
  }
  delta(
    id: string,
    requestId: string,
    eventId: string,
    at: number,
    characters: number,
    toolInput = false,
  ) {
    const row = this.rows.get(id),
      r = row?.request;
    if (
      !row ||
      !r ||
      r.id !== requestId ||
      r.settled ||
      r.ended !== undefined ||
      !valid(at) ||
      at < r.started ||
      !valid(characters) ||
      !characters ||
      r.events.has(eventId)
    )
      return;
    // SDK chunks have unique event IDs; ordinals identify blocks, not chunks.
    if (r.events.size >= 256)
      r.events.delete(r.events.values().next().value ?? "");
    r.events.add(eventId);
    r.first = r.first === undefined ? at : Math.min(r.first, at);
    r.chars += characters;
    // SDK event times are milliseconds. Keep both endpoints of the window,
    // even when older chunks arrive after newer ones.
    const bucket = Math.floor(at);
    if (r.toolCalledAt !== undefined && bucket <= r.toolCalledAt) {
      r.incomplete = true;
      return;
    }
    if (toolInput) r.toolInput = true;
    if (r.paused !== undefined) delete r.lastRate;
    delete r.paused;
    r.segmentStart = Math.min(r.segmentStart ?? at, at);
    r.latestDelta = Math.max(r.latestDelta, bucket);
    if (bucket < r.latestDelta - this.windowMs) return;
    r.buckets.set(bucket, (r.buckets.get(bucket) ?? 0) + characters);
    if (r.buckets.size > this.windowMs + 1) this.prune(r, r.latestDelta);
  }
  toolCalled(id: string, requestId: string, at: number) {
    const r = this.rows.get(id)?.request;
    if (
      !r ||
      r.id !== requestId ||
      r.settled ||
      r.ended !== undefined ||
      !valid(at) ||
      at < r.started
    )
      return;
    if (r.toolCalledAt !== undefined && at <= r.toolCalledAt) return;
    if (!r.toolInput || at < r.latestDelta) r.incomplete = true;
    r.toolInput = false;
    r.toolCalledAt = at;
    this.finishSegment(r, at);
  }
  private finishSegment(r: Request, at: number) {
    if (r.segmentStart === undefined) return;
    this.prune(r, r.latestDelta);
    const last = this.generationRate(r) || r.lastRate;
    if (last !== undefined && last > 0) r.paused = last;
    if (at > r.segmentStart && at >= r.latestDelta)
      r.decodeMs += at - r.segmentStart;
    else r.incomplete = true;
    delete r.segmentStart;
    r.buckets.clear();
  }
  streamed(id: string, requestId: string, at: number) {
    const row = this.rows.get(id),
      r = row?.request;
    if (!row || !r || r.id !== requestId || r.settled || r.ended !== undefined)
      return;
    if (
      !valid(at) ||
      at <= r.started ||
      (r.first !== undefined && at < r.first)
    ) {
      row.partial = true;
      return;
    }
    this.finishSegment(r, at);
    r.ended = at;
  }
  settle(
    id: string,
    requestId: string,
    tokens: number | undefined,
    failed = false,
  ) {
    const row = this.rows.get(id),
      r = row?.request;
    if (!row) return false;
    if (!r || r.id !== requestId) {
      row.partial = true;
      return false;
    }
    if (r.settled) return false;
    r.settled = true;
    delete r.paused;
    const matched =
      !failed &&
      !r.incomplete &&
      r.ended !== undefined &&
      r.decodeMs > 0 &&
      tokens !== undefined &&
      valid(tokens) &&
      tokens > 0;
    if (matched) {
      row.decoded += tokens;
      row.decodeMs += r.decodeMs;
      row.decodeRequests++;
      // Learn only from substantial, matched outputs. Freeze the scale per request.
      const ratio = r.chars / tokens;
      if (tokens >= 32 && ratio >= 0.5 && ratio <= 12) {
        const previous = this.calibration.get(r.model);
        this.calibration.delete(r.model);
        if (this.calibration.size >= this.maxSessions)
          this.calibration.delete(this.calibration.keys().next().value ?? "");
        this.calibration.set(
          r.model,
          previous === undefined ? ratio : previous * 0.8 + ratio * 0.2,
        );
      }
    }
    if (tokens !== undefined && valid(tokens)) r.output = tokens;
    if (tokens !== undefined && valid(tokens) && r.ended !== undefined) {
      row.output += tokens;
      row.duration += r.ended - r.started;
      row.completed++;
    } else row.partial = true;
    const snapshot = this.snapshot(id);
    if (snapshot) {
      const {
        latestRequestTps: _previousRate,
        latestDecodeTps: _previousDecode,
        ...current
      } = snapshot;
      row.latest = {
        ...current,
        ...(matched ? { latestDecodeTps: (tokens * 1000) / r.decodeMs } : {}),
        tokenSource: tokens === undefined ? "unavailable" : "reported",
        ...(tokens !== undefined && r.ended !== undefined
          ? { latestRequestTps: (tokens * 1000) / (r.ended - r.started) }
          : {}),
      };
    }
    r.events.clear();
    r.buckets.clear();
    return true;
  }
  gap(id?: string) {
    for (const [key, row] of this.rows) {
      if (id !== undefined && key !== id) continue;
      row.partial = true;
      delete row.request;
    }
  }
  private prune(r: Request, at: number) {
    for (const time of r.buckets.keys())
      if (time < at - this.windowMs) r.buckets.delete(time);
  }
  private generationRate(r: Request) {
    if (!r.buckets.size) return r.first === undefined ? undefined : 0;
    // The first batch anchors the clock. Its own generation time is unknown.
    let first = Infinity,
      characters = 0;
    for (const [time, count] of r.buckets) {
      first = Math.min(first, time);
      characters += count;
    }
    if (r.latestDelta <= first) return;
    return rate(
      (characters - (r.buckets.get(first) ?? 0)) / r.divisor,
      Math.max(100, r.latestDelta - first),
    );
  }
  snapshot(id: string): PerformanceSnapshot | undefined {
    const row = this.rows.get(id);
    if (!row) return;
    const at = this.now(),
      r = row.request;
    const active = r && !r.settled && r.ended === undefined;
    if (r) this.prune(r, at);
    const live = active ? this.generationRate(r) : 0;
    if (active && live !== undefined && live > 0) r.lastRate = live;
    const averageModelTps = rate(row.output, row.duration);
    const averageSessionTps =
      row.cumulative === undefined
        ? undefined
        : rate(row.cumulative, at - row.created);
    return {
      observedSince: row.observedSince,
      at,
      sessionCreatedAt: row.created,
      ...(row.cumulative === undefined
        ? {}
        : { sessionOutputTokens: row.cumulative }),
      status: active
        ? r.first === undefined
          ? "waiting"
          : "streaming"
        : !r && row.partial
          ? "unavailable"
          : "idle",
      partial: row.partial || row.decodeRequests < row.completed,
      ...(live === undefined || (!r && row.partial) ? {} : { liveTps: live }),
      ...(averageModelTps === undefined ? {} : { averageModelTps }),
      ...(averageSessionTps === undefined ? {} : { averageSessionTps }),
      ...(r
        ? {
            requestId: r.id,
            requestAgent: r.agent,
            requestModel: r.model,
            requestStartedAt: r.started,
            ...(r.output === undefined
              ? {}
              : { requestOutputTokens: r.output }),
            ...(r.first === undefined
              ? {}
              : { firstOutputAt: r.first, ttftMs: r.first - r.started }),
            ...(r.ended === undefined ? {} : { streamEndedAt: r.ended }),
          }
        : row.latest
          ? {
              ...(row.latest.ttftMs === undefined
                ? {}
                : { ttftMs: row.latest.ttftMs }),
            }
          : {}),
      ...(row.latest?.latestRequestTps === undefined
        ? {}
        : { latestRequestTps: row.latest.latestRequestTps }),
      decodeOutputTokens: row.decoded,
      decodeDurationMs: row.decodeMs,
      decodeRequests: row.decodeRequests,
      ...(row.decodeMs > 0
        ? { averageDecodeTps: (row.decoded * 1000) / row.decodeMs }
        : {}),
      ...(row.latest?.latestDecodeTps === undefined
        ? {}
        : { latestDecodeTps: row.latest.latestDecodeTps }),
      ...(r?.paused === undefined ? {} : { pausedTps: r.paused }),
      ...(r ? { charsPerToken: r.divisor } : {}),
      estimatedOutputTokens: r ? r.chars / r.divisor : 0,
      modelOutputTokens: row.output,
      modelDurationMs: row.duration,
      completedRequests: row.completed,
      tokenSource:
        r && !r.settled
          ? "estimated"
          : (row.latest?.tokenSource ?? "unavailable"),
    };
  }
  checkpoint(): PerformanceCheckpoint[] {
    return [...this.rows].map(([sessionId, r]) => ({
      sessionId,
      observedSince: r.observedSince,
      created: r.created,
      output: r.output,
      duration: r.duration,
      completed: r.completed,
      sequence: r.sequence,
      decoded: r.decoded,
      decodeMs: r.decodeMs,
      decodeRequests: r.decodeRequests,
    }));
  }
  restore(value: unknown) {
    if (!Array.isArray(value)) return;
    for (const item of value.slice(0, this.maxSessions)) {
      if (!item || typeof item !== "object") continue;
      const r: Record<string, unknown> = item;
      if (
        typeof r.sessionId !== "string" ||
        !r.sessionId.length ||
        r.sessionId.length > 512 ||
        ![r.observedSince, r.created, r.output, r.duration, r.completed].every(
          (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0,
        ) ||
        typeof r.sequence !== "number" ||
        !Number.isSafeInteger(r.sequence) ||
        r.sequence < -1
      )
        continue;
      // Narrow each field before crossing the persisted-data boundary.
      const { observedSince, created, output, duration, completed, sequence } =
        r;
      if (
        typeof observedSince !== "number" ||
        typeof created !== "number" ||
        typeof output !== "number" ||
        typeof duration !== "number" ||
        typeof completed !== "number"
      )
        continue;
      const { decoded, decodeMs, decodeRequests } = r;
      const totals =
        typeof decoded === "number" &&
        typeof decodeMs === "number" &&
        typeof decodeRequests === "number" &&
        [decoded, decodeMs, decodeRequests].every(
          (n) => Number.isSafeInteger(n) && n > 0,
        ) &&
        decodeRequests <= completed &&
        decoded <= output &&
        decodeMs <= duration
          ? { decoded, decodeMs, decodeRequests }
          : { decoded: 0, decodeMs: 0, decodeRequests: 0 };
      this.rows.set(r.sessionId, {
        ...totals,
        observedSince,
        created,
        output,
        duration,
        completed,
        sequence,
        partial: true,
      });
    }
  }
  remove(id: string) {
    this.rows.delete(id);
  }
  ids() {
    return this.rows.keys();
  }
}
