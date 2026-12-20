# Real-time statistics and performance audit

The audit identified five issues. The issue numbers match the original review. Each report includes reproduction steps, evidence and proposed regression tests.

## Correctness findings

[Statistics correctness audit](statistics-correctness-audit.md) explains how live TPS, average model TPS and average session TPS differ and documents two calculation issues.

| Issue | Priority | Finding                                           |
| ----- | -------- | ------------------------------------------------- |
| 1     | High     | A late result can hide a later request in History |
| 2     | Medium   | Rolling TPS expires output up to 99 ms early      |

## Performance findings

[Performance audit](realtime-performance-audit.md) covers delays between sessions, idle update costs and history write benchmarks.

| Issue | Priority | Finding                                                  |
| ----- | -------- | -------------------------------------------------------- |
| 3     | High     | One session can delay every other session's live updates |
| 4     | Medium   | Idle sessions trigger full updates on both RPC versions  |
| 5     | Medium   | History rescans all segments for each record             |
