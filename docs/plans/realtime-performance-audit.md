# Real-time performance audit

[Audit index](realtime-statistics-audit.md)

The review used Bun 1.1.34, synthetic data and the mocked adapter on the working tree based on `991fcd5`. The concurrent compaction fixes touched the adapter. References below use function names so they remain useful as line numbers move. No live OpenCode traffic was measured.

## 3. High priority — One session can delay every other session's live updates

The [adapter](../../src/adapter.ts) awaits one shared serialized queue for events, snapshot preparation and compaction generation. Each accepted durable step event also awaits a full performance checkpoint and safety persistence. Deltas themselves skip storage but wait behind earlier work. At 1,024 synthetic sessions, one JSON-encoded performance checkpoint was 137,217 bytes.

**Reproduced.** Hold a performance storage write for session A for 2.2 seconds. While blocked, enqueue an 80-character delta for B. After release B showed streaming with 20 estimated tokens and zero live TPS. The delta had already expired before processing. The test injected this delay to isolate the effect.

**Proposed fix and regression test.** Coalesce performance writes with ordered flushes and durable sequence tracking. Move slow unrelated I/O out of the shared event path. Preserve per-session ordering, gap handling and the existing safety write before compaction admission. Block A in a test and verify B publishes within its sample interval.

## 4. Medium priority — Idle sessions trigger full updates on both RPC versions

The adapter marks every resident on each sample. [SnapshotStore.flush](../../src/snapshot.ts) compares serialized rows including the changing performance timestamp. [serveSnapshots](../../src/snapshotserver.ts) strips performance for v1 only after the row has received a new revision. Even idle sessions with zero output update both channels.

**Synthetic benchmark.** Use idle rows with no context measurement and zero cumulative output. Advance the clock by 500 ms per tick, mark and sample every resident, flush the store and drain both mock RPC handlers. Count JSON bytes in each handler. Exclude five warm-up ticks and time 30 ticks including JSON encoding and validation.

| Idle sessions | Rows per tick per version | Combined JSON per tick |   Median |      p95 |
| ------------: | ------------------------: | ---------------------: | -------: | -------: |
|             1 |                         1 |            1,489 bytes |  0.20 ms |  0.37 ms |
|           128 |                       128 |          137,488 bytes |  4.12 ms |  5.93 ms |
|         1,024 |                     1,024 |        1,101,831 bytes | 30.50 ms | 33.59 ms |

These are local projection and mock delivery costs. Actual network volume depends on the transport and subscribers.

**Proposed fix and regression test.** Avoid publishing unchanged context to v1. Refresh idle performance less often or derive lifetime decay from timestamped totals on the client. Preserve freshness, sequence continuity, deletion and reconnect behavior. Benchmark one active session among 1,023 idle sessions.

## 5. Medium priority — History rescans all segments for each record

[PerformanceHistory.drain](../../src/history.ts) calls `prune(size)` for every line. Each prune lists the directory and stats every segment, followed by opening, writing and closing the active file.

**Synthetic benchmark.** Initialize a fresh temporary archive with zero or 168 empty, valid hourly segments within retention. Enqueue 100 small scalar records and time through flush. Two runs took 7.6–8.8 ms with no existing segments and 58.8–81.1 ms with 168. No records dropped. This measures asynchronous drain time. Event-loop blocking was not measured.

**Proposed fix and regression test.** Batch writes and maintain segment sizes within a drain. Revalidate on rotation, external changes and retention boundaries. Verify byte caps, age pruning, gap markers and archive cache invalidation.

## Original validation scope

The six focused suites for performance, charts, history, model analytics, snapshots and snapshot RPC passed 39 tests. The additional observations came from temporary probes. They still need permanent regression coverage. No runtime changes were made for this review.

## Implementation and repeat measurements

The repeat used Bun 1.1.34 on Linux, comparing `9722ad5` with the working tree. The timing probes used synthetic sessions, a mocked adapter and temporary archives. No production traffic or network transport was involved.

### 3. Session isolation

Session-specific queues order events, snapshot preparation and compaction work. The adapter allows up to 256 outstanding events before applying backpressure. Safety writes remain ordered and each admission still waits for durable intent. A single performance writer combines pending checkpoints, capturing the latest durable sequences and aggregates together. Gap handling suspends enforcement, drains queued observations and records incomplete measurements. Shutdown flushes both writers.

With B already running, the probe held A's performance write for 2.2 seconds and sent B an 80-character delta. Both runs reported 20 estimated tokens. First publication took **2,200 ms before** (0 live TPS) and **484 ms after** (28.37 live TPS) with a 500 ms sampling interval. These are single observations. The regression test keeps storage and A's metadata blocked until B publishes, without depending on a timing speedup.

Shared catalog loads, saturation of the outstanding event limit and synchronous checkpoint encoding can still delay work. Unflushed performance updates can be lost on abrupt process exit.

### 4. Snapshot projection and mock delivery

The repeat used five warm-up ticks and 30 measured ticks at 500 ms, including validation and JSON encoding on both RPC handlers. The mixed case had one waiting request. Times are milliseconds per tick. Byte counts are combined means rounded to whole bytes. Every baseline tick sent all resident rows on each version.

| Sessions             | Before median / p95 | After median / p95 | Bytes before → after | After rows v1 / v2 per tick |
| -------------------- | ------------------: | -----------------: | -------------------: | --------------------------: |
| 1 idle               |         0.23 / 0.38 |        0.04 / 0.07 |            1,435 → 0 |                       0 / 0 |
| 128 idle             |         3.91 / 5.37 |        0.16 / 0.29 |          128,708 → 0 |                       0 / 0 |
| 1,024 idle           |       27.72 / 31.02 |        0.74 / 1.25 |        1,033,179 → 0 |                       0 / 0 |
| 1 active, 1,023 idle |       28.84 / 30.91 |        0.81 / 1.17 |      1,033,275 → 969 |                       0 / 1 |

The measured window ends before the first default idle refresh. Idle lifetime rates retain their sample timestamp and refresh on the first tick at or beyond 30 seconds or half the configured stale interval, whichever is shorter. Simultaneous refreshes can still produce a v2 burst. Active requests retain normal cadence. Separate sequences and cached context revisions keep v1 reads and events consistent across performance changes, health updates and removals.

### 5. History drain

Each bounded batch inventories the archive once, checks age and byte limits, then writes its lines together. Appends and pruned files invalidate the corresponding cache entries. The next batch rechecks external changes. Concurrent filesystem writers can still race an inventory.

| Existing hourly segments | Before, two runs | After, two runs |
| -----------------------: | ---------------: | --------------: |
|                        0 |    11.8, 11.0 ms |     1.6, 0.5 ms |
|                      168 |    59.9, 52.5 ms |     1.9, 1.6 ms |

Each run timed enqueue through flush for 100 records after initialization. No records dropped. These timings exclude event-loop delay measurement. Isolated single-record batches still require a directory scan.

### Regression coverage

The offline suite passed 309 tests. New cases cover sibling streaming while storage and metadata are blocked, durable checkpoint ordering, active and idle updates with independent RPC sequences, and batched invalidation across external growth and retention expiry. Live provider and long-running load tests remain unverified.
