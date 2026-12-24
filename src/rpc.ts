import { Rpc } from "@opencode/plugin/rpc";
import {
  count,
  text,
  enumeration,
  object,
  array,
  nonnegative,
  valid,
  record,
  readSchema,
  batchSchema,
  resultSchema,
  performanceBatchSchema,
  performanceResultSchema,
} from "./monitor-schema.ts";
export {
  readSchema,
  batchSchema,
  resultSchema,
  performanceSchema,
  performanceBatchSchema,
  performanceResultSchema,
  isPerformanceBatch,
  isPerformanceResult,
  isPerformanceSnapshot,
  isRead,
  isBatch,
  isResult,
} from "./monitor-schema.ts";
export const monitorRpc = Rpc.define({
  id: "context-guard.monitor.v1",
  methods: { read: { input: readSchema, output: resultSchema } },
  events: { changed: { schema: batchSchema } },
});
export const performanceRpc = Rpc.define({
  id: "context-guard.monitor.v2",
  methods: { read: { input: readSchema, output: performanceResultSchema } },
  events: { changed: { schema: performanceBatchSchema } },
});
const chartPointSchema = object(
  {
    time: count,
    agent: text,
    model: text,
    breakBefore: { type: "boolean" },
    partial: { type: "boolean" },
    liveTps: nonnegative,
    averageDecodeTps: nonnegative,

    averageModelTps: nonnegative,
    averageSessionTps: nonnegative,
    sessionOutputTokens: count,
  },
  ["time", "breakBefore", "partial"],
);
const chartRequestSchema = object(
  {
    time: count,
    requestId: text,
    started: count,
    agent: text,
    model: text,
    ttftMs: nonnegative,
    outputTokens: count,
    durationMs: nonnegative,
    tps: nonnegative,
    partial: { type: "boolean" },
  },
  ["time", "requestId", "started", "partial"],
);
export const historyReadSchema = object({
  schemaVersion: { const: 1 },
  sessionId: text,
  from: count,
  to: count,
  maxPoints: { type: "integer", minimum: 16, maximum: 500 },
});
const historyResultSchema = object({
  schemaVersion: { const: 1 },
  generatedAt: count,
  enabled: { type: "boolean" },
  truncated: { type: "boolean" },
  metadata: object(
    {
      schema: { const: 1 },
      retainedFrom: count,
      retainedBytes: count,
      skippedBytes: count,
      malformedRecords: count,
      completeness: enumeration("bounded-retention"),
    },
    [
      "schema",
      "retainedBytes",
      "skippedBytes",
      "malformedRecords",
      "completeness",
    ],
  ),
  data: object(
    {
      schema: { const: 1 },
      omittedSessions: count,
      omittedGaps: count,
      maxPoints: count,
      gaps: array(object({ time: count, sessionId: text, reason: text }), 128),
      series: array(
        object(
          {
            sessionId: text,
            parentId: text,
            agents: array(text, 1024),
            models: array(text, 1024),
            points: array(chartPointSchema, 500),
            requests: array(chartRequestSchema, 500),
            originalPoints: count,
          },
          [
            "sessionId",
            "agents",
            "models",
            "points",
            "requests",
            "originalPoints",
          ],
        ),
        1,
      ),
    },
    ["schema", "omittedSessions", "maxPoints", "gaps", "series"],
  ),
});
export const historyRpc = Rpc.define({
  id: "context-guard.history.v1",
  methods: { read: { input: historyReadSchema, output: historyResultSchema } },
  events: {},
});
export function isHistoryRead(
  value: unknown,
): value is import("./historycharts.ts").HistoryChartRead {
  return (
    valid(value, historyReadSchema) &&
    record(value) &&
    typeof value.from === "number" &&
    typeof value.to === "number" &&
    value.from <= value.to &&
    value.to - value.from <= 7 * 86400000
  );
}
export function isHistoryResult(
  value: unknown,
): value is import("./historycharts.ts").HistoryChartResult {
  return valid(value, historyResultSchema);
}

const modelSummarySchema = object(
  {
    model: text,
    sessions: count,
    completedRequests: count,
    partialRequests: count,
    legacyAttributionRequests: count,
    tpsRequests: count,
    ttftRequests: count,
    excludedTpsRequests: count,
    excludedTtftRequests: count,
    outputTokens: nonnegative,
    durationMs: nonnegative,
    averageTps: nonnegative,
    meanTtftMs: nonnegative,
    medianTtftMs: nonnegative,
    p95TtftMs: nonnegative,
  },
  [
    "sessions",
    "completedRequests",
    "partialRequests",
    "legacyAttributionRequests",
    "tpsRequests",
    "ttftRequests",
    "excludedTpsRequests",
    "excludedTtftRequests",
    "outputTokens",
    "durationMs",
  ],
);
export const analyticsReadSchema = object(
  {
    schemaVersion: { const: 1 },
    from: count,
    to: count,
    buckets: { type: "integer", minimum: 1, maximum: 240 },
    agent: text,
    model: text,
    unknownModel: { type: "boolean" },
    sort: enumeration("requests", "tps", "ttft", "identity"),
    snapshotId: text,
    modelCursor: text,
    requestCursor: text,
  },
  ["schemaVersion", "from", "to", "buckets"],
);
const analyticsResultSchema = object(
  {
    schemaVersion: { const: 1 },
    generatedAt: count,
    expiresAt: count,
    snapshotId: text,
    enabled: { type: "boolean" },
    from: count,
    to: count,
    agent: text,
    models: array(modelSummarySchema, 50),
    totalModels: count,
    nextModelsCursor: text,
    selected: modelSummarySchema,
    buckets: array(
      object(
        { from: nonnegative, to: nonnegative, summary: modelSummarySchema },
        ["from", "to"],
      ),
      240,
    ),
    requests: array(
      object(
        {
          location: text,
          sessionId: text,
          requestId: text,
          startedAt: count,
          completedAt: count,
          model: text,
          agent: text,
          attribution: enumeration("request", "legacy-record", "unknown"),
          partial: { type: "boolean" },
          outputTokens: nonnegative,
          ttftMs: nonnegative,
        },
        [
          "location",
          "sessionId",
          "requestId",
          "startedAt",
          "completedAt",
          "attribution",
          "partial",
        ],
      ),
      50,
    ),
    nextRequestsCursor: text,
    coverage: object({
      source: enumeration("retained-request-records"),
      scannedRecords: count,
      unscannedRecords: count,
      duplicateRecords: count,
      conflictingRequests: count,
      missingIdentityRecords: count,
      incompleteRequests: count,
      invalidTimingRequests: count,
      gapRecords: count,
      maxRequests: count,
      partial: { type: "boolean" },
    }),
    metadata: historyResultSchema.properties.metadata ?? {},
    gaps: array(count, 128),
    omittedGaps: count,
  },
  [
    "schemaVersion",
    "generatedAt",
    "expiresAt",
    "snapshotId",
    "enabled",
    "from",
    "to",
    "models",
    "totalModels",
    "buckets",
    "requests",
    "coverage",
    "metadata",
    "gaps",
    "omittedGaps",
  ],
);
export const analyticsRpc = Rpc.define({
  id: "context-guard.analytics.v1",
  methods: {
    read: { input: analyticsReadSchema, output: analyticsResultSchema },
  },
  events: {},
});
export function isAnalyticsRead(
  value: unknown,
): value is import("./modelseries.ts").AnalyticsRead {
  return (
    valid(value, analyticsReadSchema) &&
    record(value) &&
    typeof value.from === "number" &&
    typeof value.to === "number" &&
    value.from < value.to &&
    value.to - value.from <= 604800000 &&
    !(value.model !== undefined && value.unknownModel === true) &&
    (!(value.modelCursor || value.requestCursor) ||
      typeof value.snapshotId === "string")
  );
}
export function isAnalyticsResult(
  value: unknown,
): value is import("./modelseries.ts").AnalyticsResult {
  return valid(value, analyticsResultSchema);
}
