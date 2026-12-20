import type { PerformanceSnapshot } from "./performance.ts";
import { PolicyResolver, evaluateThreshold } from "./policy.ts";
import type {
  CompactionVerification,
  Config,
  SessionState,
  Measurement,
  ModelLimits,
  Threshold,
  Tokens,
  CompactionPhase,
} from "./types.ts";
export interface ContextSnapshot {
  readonly performance?: PerformanceSnapshot;
  readonly sessionId: string;
  readonly revision: number;
  readonly observedAt: number;
  readonly parentId?: string;
  readonly agent?: string;
  readonly model?: string;
  readonly measurement?: Readonly<Measurement>;
  readonly limits?: Readonly<ModelLimits>;
  readonly capacityTokens?: number;
  readonly outputReserveTokens?: number;
  /** Peak prompt tokens observed during monitor residency. */
  readonly peakTokens?: number;
  readonly policy: {
    readonly id: string;
    readonly configured: Readonly<Threshold>;
    readonly triggerTokens?: number;
    readonly comparison: ">=" | ">";
    readonly reason: string;
    readonly crossed: boolean;
  };
  readonly compaction: {
    readonly verification?: Readonly<
      Omit<CompactionVerification, "warnings">
    > & {
      readonly warnings: readonly CompactionVerification["warnings"][number][];
    };
    readonly phase: CompactionPhase;
    /** Completed lifecycle events observed by the monitor, never admissions. */
    readonly count?: number;
    readonly armed: boolean;
    readonly blockedReason?: string;
    readonly lastAttempt?: number;
    readonly lastCompleted?: number;
    readonly cooldownUntil?: number;
  };
  readonly cumulative?: Readonly<Omit<Tokens, "cache">> & {
    readonly cache: Readonly<Tokens["cache"]>;
  };
  readonly cumulativeScope: "session" | "unknown";
  readonly lastObservedActive: boolean;
}
export interface MonitorHealth {
  readonly enabled: boolean;
  readonly mode: "observe" | "enforce";
  readonly enforcement: "observing" | "available" | "suspended" | "disabled";
  readonly reasons: readonly string[];
  readonly staleMs: number;
  readonly maxSessions: number;
}
export interface SnapshotBatch {
  readonly schemaVersion: 1;
  readonly epoch: string;
  readonly sequence: number;
  readonly generatedAt: number;
  readonly health: MonitorHealth;
  readonly upserts: readonly ContextSnapshot[];
  readonly removed: readonly {
    readonly sessionId: string;
    readonly revision: number;
    readonly reason: "deleted" | "evicted";
  }[];
}
export interface SnapshotRead {
  readonly schemaVersion: 1;
  readonly sessionIds: readonly string[];
}
export interface SnapshotReadResult extends SnapshotBatch {
  readonly unavailable: readonly {
    readonly sessionId: string;
    readonly reason: "not-monitored";
  }[];
}
export function project(
  s: SessionState,
  config: Config,
  now: number,
  revision = 0,
): ContextSnapshot {
  const p = new PolicyResolver(config).resolve(s);
  const d = evaluateThreshold(
    p.threshold,
    s.usage.current,
    s.limits,
    now,
    config.safety.staleMs,
    s.model,
    p.policy,
    config.safety.outputReserveTokens,
  );
  const c = s.compaction;
  return freezeSnapshot({
    sessionId: s.sessionId,
    revision,
    observedAt: s.lastSeen,
    ...(s.parentId ? { parentId: s.parentId } : {}),
    ...(s.agent ? { agent: s.agent } : {}),
    ...(s.model ? { model: s.model } : {}),
    ...(s.usage.current
      ? {
          measurement: {
            tokens: s.usage.current.tokens,
            at: s.usage.current.at,
            model: s.usage.current.model,
            provenance: s.usage.current.provenance,
            confidence: s.usage.current.confidence,
            scope: s.usage.current.scope,
            ...(s.usage.current.requestId
              ? { requestId: s.usage.current.requestId }
              : {}),
          },
        }
      : {}),
    ...(s.limits
      ? {
          limits: {
            context: s.limits.context,
            output: s.limits.output,
            ...(s.limits.input === undefined ? {} : { input: s.limits.input }),
          },
        }
      : {}),
    ...(d.budget === undefined ? {} : { capacityTokens: d.budget }),
    ...(config.safety.outputReserveTokens === undefined && !s.limits
      ? {}
      : {
          outputReserveTokens:
            config.safety.outputReserveTokens ?? s.limits?.output ?? 0,
        }),
    peakTokens: s.usage.peak,
    policy: {
      id: p.policy,
      configured: { type: p.threshold.type, value: p.threshold.value },
      ...(d.threshold === undefined ? {} : { triggerTokens: d.threshold }),
      comparison: p.threshold.type === "remaining" ? ">" : ">=",
      reason: d.reason,
      crossed: d.crossed,
    },
    compaction: {
      ...(c.verification
        ? {
            verification: {
              ...c.verification,
              warnings: [...c.verification.warnings],
            },
          }
        : {}),
      phase: c.phase,
      count: c.count,
      armed: c.armed,
      ...(c.blockedReason ? { blockedReason: c.blockedReason } : {}),
      ...(c.lastAttempt === undefined
        ? {}
        : {
            lastAttempt: c.lastAttempt,
            cooldownUntil: c.lastAttempt + config.safety.cooldownMs,
          }),
      ...(c.lastCompleted === undefined
        ? {}
        : { lastCompleted: c.lastCompleted }),
    },
    ...(s.usage.cumulative
      ? {
          cumulative: {
            input: s.usage.cumulative.input,
            output: s.usage.cumulative.output,
            reasoning: s.usage.cumulative.reasoning,
            cache: {
              read: s.usage.cumulative.cache.read,
              write: s.usage.cumulative.cache.write,
            },
          },
        }
      : {}),
    cumulativeScope: s.usage.cumulativeScope,
    lastObservedActive: s.active,
  });
}
export class SnapshotStore {
  readonly epoch: string;
  private sequence = 0;
  private contextSequence = 0;
  private contextRows = new Map<string, ContextSnapshot>();
  private contextListeners = new Set<(batch: SnapshotBatch) => void>();
  private revision = 0;
  private rows = new Map<string, ContextSnapshot>();
  private deleted = new Set<string>();
  private dirty = new Set<string>();
  private listeners = new Set<(batch: SnapshotBatch) => void>();
  private healthKey = "";
  private reasons = new Set<string>();
  constructor(
    private readonly config: Config,
    private readonly sessions: () => ReadonlyMap<string, SessionState>,
    private readonly now = Date.now,
    epoch: string = crypto.randomUUID(),
    private readonly performanceSnapshot?: (
      id: string,
    ) => PerformanceSnapshot | undefined,
  ) {
    this.epoch = epoch;
  }
  health(): MonitorHealth {
    return {
      enabled: this.config.enabled,
      mode: this.config.mode,
      enforcement: !this.config.enabled
        ? "disabled"
        : this.reasons.has("event-stream-gap") ||
            this.reasons.has("persistence-unavailable")
          ? "suspended"
          : this.config.mode === "observe"
            ? "observing"
            : "available",
      reasons: [...this.reasons].sort(),
      staleMs: this.config.safety.staleMs,
      maxSessions: this.config.safety.maxSessions,
    };
  }
  degrade(
    reason:
      | "event-stream-gap"
      | "persistence-unavailable"
      | "capacity-exceeded"
      | "model-metadata-unavailable",
  ) {
    this.reasons.add(reason);
  }
  recover(reason: "capacity-exceeded" | "model-metadata-unavailable") {
    this.reasons.delete(reason);
  }
  mark(id: string) {
    if (this.dirty.size < this.config.safety.maxSessions) this.dirty.add(id);
  }
  sample(id: string) {
    const p = this.rows.get(id)?.performance;
    // Lifecycle changes mark rows directly. Only running requests need every tick.
    if (
      !p ||
      p.status === "waiting" ||
      p.status === "streaming" ||
      this.now() - p.at >= Math.min(30000, this.config.safety.staleMs / 2)
    )
      this.mark(id);
  }
  markAll() {
    for (const id of this.sessions().keys()) this.mark(id);
  }
  remove(id: string) {
    if (this.rows.has(id)) this.deleted.add(id);
  }
  listen(fn: (batch: SnapshotBatch) => void, contextOnly = false) {
    const listeners = contextOnly ? this.contextListeners : this.listeners;
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }
  private batch(
    upserts: readonly ContextSnapshot[],
    removed: SnapshotBatch["removed"],
  ): SnapshotBatch {
    return {
      schemaVersion: 1,
      epoch: this.epoch,
      sequence: this.sequence,
      generatedAt: this.now(),
      health: this.health(),
      upserts,
      removed,
    };
  }
  flush() {
    const upserts: ContextSnapshot[] = [],
      context: ContextSnapshot[] = [],
      removed: SnapshotBatch["removed"][number][] = [];
    const resident = this.sessions();
    for (const [id, old] of this.rows)
      if (
        old.measurement &&
        old.policy.reason !== "stale-usage" &&
        this.now() - old.measurement.at > this.config.safety.staleMs
      )
        this.mark(id);
    for (const id of resident.keys()) if (!this.rows.has(id)) this.mark(id);
    for (const id of this.dirty) {
      const s = resident.get(id);
      if (!s) continue;
      const performance = this.performanceSnapshot?.(id);
      const projection = project(s, this.config, this.now());
      const next = freezeSnapshot({
        ...projection,
        ...(performance ? { performance } : {}),
      });
      const old = this.rows.get(id),
        previous = this.contextRows.get(id);
      const changed =
        !previous ||
        JSON.stringify({ ...previous, revision: 0 }) !==
          JSON.stringify(projection);
      if (
        !changed &&
        JSON.stringify(old?.performance) === JSON.stringify(performance)
      )
        continue;
      const row = freezeSnapshot({ ...next, revision: ++this.revision });
      if (changed) {
        const base = freezeSnapshot({ ...projection, revision: row.revision });
        this.contextRows.set(id, base);
        context.push(base);
      }
      this.rows.set(id, row);
      upserts.push(row);
    }
    for (const id of this.rows.keys())
      if (!resident.has(id)) {
        this.rows.delete(id);
        this.contextRows.delete(id);
        removed.push({
          sessionId: id,
          revision: ++this.revision,
          reason: this.deleted.has(id) ? "deleted" : "evicted",
        });
      }
    this.deleted.clear();
    this.dirty.clear();
    const healthKey = JSON.stringify(this.health()),
      changed = healthKey !== this.healthKey;
    this.healthKey = healthKey;
    this.publish(context, removed, changed, true);
    this.publish(upserts, removed, changed, false);
  }
  private publish(
    upserts: ContextSnapshot[],
    removed: SnapshotBatch["removed"],
    changed: boolean,
    contextOnly: boolean,
  ) {
    const listeners = contextOnly ? this.contextListeners : this.listeners;
    const changes = [
      ...upserts.map((row) => ({ kind: "upsert" as const, row })),
      ...removed.map((row) => ({ kind: "remove" as const, row })),
    ];
    for (let i = 0; i < Math.max(changes.length, changed ? 1 : 0); i += 128) {
      const sequence = contextOnly ? ++this.contextSequence : ++this.sequence;
      if (!listeners.size) continue;
      const slice = changes.slice(i, i + 128);
      const batch = this.batch(
        slice.flatMap((change) =>
          change.kind === "upsert" ? [change.row] : [],
        ),
        slice.flatMap((change) =>
          change.kind === "remove" ? [change.row] : [],
        ),
      );
      for (const fn of listeners) {
        try {
          fn(structuredClone({ ...batch, sequence }));
        } catch {
          /* Observers never affect enforcement. */
        }
      }
    }
  }

  read(input: SnapshotRead, contextOnly = false): SnapshotReadResult {
    this.flush();
    const ids = [...new Set(input.sessionIds)];
    return structuredClone({
      ...this.batch(
        ids.flatMap((id) => {
          const row = (contextOnly ? this.contextRows : this.rows).get(id);
          return row ? [row] : [];
        }),
        [],
      ),
      sequence: contextOnly ? this.contextSequence : this.sequence,
      unavailable: ids
        .filter((id) => !this.rows.has(id))
        .map((sessionId) => ({ sessionId, reason: "not-monitored" as const })),
    });
  }
}

function freezeSnapshot(row: ContextSnapshot): ContextSnapshot {
  if (row.performance) Object.freeze(row.performance);
  if (row.measurement) Object.freeze(row.measurement);
  if (row.limits) Object.freeze(row.limits);
  Object.freeze(row.policy.configured);
  Object.freeze(row.policy);
  if (row.compaction.verification) {
    Object.freeze(row.compaction.verification.warnings);
    Object.freeze(row.compaction.verification);
  }
  Object.freeze(row.compaction);
  if (row.cumulative) {
    Object.freeze(row.cumulative.cache);
    Object.freeze(row.cumulative);
  }
  return Object.freeze(row);
}
