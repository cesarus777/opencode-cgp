import type { PerformanceSnapshot } from "./performance.ts";
import type {
  CompactionVerification,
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
