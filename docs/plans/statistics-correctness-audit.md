# Real-time statistics correctness audit

[Audit index](realtime-statistics-audit.md)

The review used Bun 1.1.34, synthetic data and the mocked adapter on the working tree based on `991fcd5`. The concurrent compaction fixes touched the adapter. References below use function names so they remain useful as line numbers move. No live OpenCode traffic was measured.

## What the rates mean

The [documented calculations](../configuration.md#live-performance-and-retained-history) use different clocks and token sources. These differences explain some changes even when the data is correct.

- Live TPS estimates one token per four text or reasoning characters. During startup the denominator includes time waiting for output. Batched chunks can cause spikes. Streaming ends before tool execution finishes, so live TPS can already be zero while reported results are pending.
- Avg model combines all matched requests in the session, including earlier models after a switch. For example, 100 tokens in one second on A followed by 60 in three seconds on B gives 40 TPS. B alone ran at 20 TPS. Labeling this as a session-wide request average would clarify its scope.
- Avg session divides cumulative reported output and reasoning by elapsed time since creation. It falls during idle time and can jump on a metadata refresh. It can include auxiliary work. In-flight estimates never enter either reported average.

## 1. High priority — A late result can hide a later request in History

**Reproduced through the adapter and on-disk archive.** Start A, start B 500 ms later, settle A while B is active, then stream and settle B with 100 tokens in 1,000 ms. Before the fix, the current average was 100 TPS. History had two request records for B. The first lacked output and timing. The chart kept only that incomplete observation, so B had no TPS.

**Fixed.** [PerformanceTracker.settle](../../src/performance.ts) now returns true only for the first settlement of the current request. The [adapter](../../src/adapter.ts) records unmatched and duplicate events as lifecycle observations. A mismatch marks the session partial and leaves the active request intact.

The [adapter regression](../../tests/adapter.test.ts) adds a duplicate B settlement to the original sequence. Before the fix it wrote three request records. The on-disk archive now contains one request for B. The live average, History and Models all report 100 TPS. Neither A’s 999 tokens nor the duplicate’s 777 tokens enter that total.

**Existing archives.** [History](../../src/charts.ts) now uses the same [request projection and reconciliation](../../src/modelanalytics.ts) as Models. The [archive regression](../../tests/charts.test.ts) combines an early partial observation with separate timing and usage records. Both views count B once at 100 TPS and exclude it if reported outputs conflict, even after another matching duplicate. Reading an archive leaves its files unchanged. Reconciliation can only combine records available in the query. History filters observations by record time while Models filters reconciled requests by stream completion time, so range boundaries can still produce different selections.

## 2. Medium priority — Rolling TPS expires output up to 99 ms early

Before the fix, [PerformanceTracker.delta and prune](../../src/performance.ts) rounded timestamps down to 100 ms and evicted a bucket by its start. With a request starting at 1,000 ms and a 40-character delta at 2,099 ms, the following injected-clock readings were reproducible.

|   Window |  Read at | Delta age | Expected estimate | Before fix |
| -------: | -------: | --------: | ----------------: | ---------: |
| 2,000 ms | 4,001 ms |  1,902 ms |             5 TPS |      0 TPS |
|   100 ms | 2,101 ms |      2 ms |           100 TPS |      0 TPS |

**Fixed.** The tracker sums characters arriving in the same millisecond and expires each count once its age exceeds the window. The [injected-clock regressions](../../tests/performance.test.ts) now read 5 TPS and 100 TPS respectively. They cover both ends of the former bucket, the inclusive expiry boundary, the next millisecond and the shorter startup denominator.

The tracker keeps at most `rollingWindowMs + 1` distinct millisecond counts per active request, up to 60,001 at the maximum configured window. Dense streams can use more memory than the previous 100 ms buckets. The 256-event deduplication limit is unchanged.

## Validation scope

All four new tests failed before the fixes and passed afterward. On Bun 1.1.34, `bun test` passed 306 tests across 36 files with zero failures. Both `bun run typecheck` and `bun run format:check` passed. Validation used synthetic timestamps, a mocked adapter and temporary local archives. No live OpenCode test or performance benchmark was run.
