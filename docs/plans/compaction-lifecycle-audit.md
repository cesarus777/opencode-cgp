# Compaction lifecycle audit

The audit reproduced four issues at revision `991fcd5` using the mock host from [the adapter tests](../../tests/adapter.test.ts). The baseline passed all 279 offline tests, type checking and formatting. No live OpenCode host was tested. The observations below describe the baseline.

## 1. High priority — Admission after an event stream gap

In [the adapter](../../src/adapter.ts#L1036), the gap handler awaits storage writes before stopping the scheduler. A request already waiting for intent persistence also checks only the adapter shutdown flag and persistence health after the write.

**Reproduction.** Delay safety storage writes, end the event stream when `compaction.requesting` fires, then release the writes. The mock host received one compact call after EOF.

**Acceptance criteria.** Suspend admission immediately on unexpected EOF or stream error. Check suspension again after intent persistence and before invoking the host. A regression test should hold a write open across the gap and assert zero calls after release. Reconnection must leave enforcement suspended until reload. Preserve observation and lifecycle tracking for previously admitted work.

## 2. High priority — Discovery failure rejects the native compaction hook

The [compaction hook](../../src/adapter.ts#L660) awaits discovery outside its fallback handler. A failed metadata lookup rejects the hook before it reaches the preservation setting.

**Reproduction.** Invoke the hook for an uncached session whose `session.get()` rejects. The hook promise rejects. The effect on live host behavior remains unverified.

**Acceptance criteria.** Resolve the hook without changing the existing native result on discovery failure. Test preservation both enabled and disabled. Verify that subsequent events still run and diagnostics contain no raw errors or transcript content.

## 3. Medium priority — Stale usage rearms enforcement

The [monitor](../../src/monitor.ts#L98) passes evaluation results to the [scheduler](../../src/scheduler.ts#L105) even when the policy rejects the measurement as stale.

**Reproduction.** After a 150,000-token request and completed compaction, deliver a 20,000-token report dated after completion but older than `staleMs`. The decision was `stale-usage` while the scheduler set `armed` to true.

**Acceptance criteria.** Stale, future, invalid or model-mismatched usage must neither confirm reclaim nor rearm enforcement. Test both waiting for a measurement and previously disarmed states with an injected clock. A later fresh eligible report must still allow recovery.

## 4. Medium priority — Equality retriggers compaction with zero reclaim

The [scheduler](../../src/scheduler.ts#L128) accepts equality at the reset boundary. With zero minimum reclaim, that boundary also triggers absolute and ratio policies.

**Reproduction.** Set `cooldownMs` and `minReclaimTokens` to zero. Trigger compaction at 150,000 tokens, complete it, then report exactly 131,072 tokens at the default threshold. The host received a second request.

**Acceptance criteria.** Require the policy to be below its trigger before rearming. Cover equality for absolute and ratio thresholds and retain the strict greater-than comparison for remaining-token policies. Verify a later drop and genuine crossing still admit one request.

## Resolution

1. The adapter latches suspension and stops scheduling before any gap-related writes. A second check after intent persistence prevents the pending host call. The mock tests hold intent storage open across both EOF and an exception, then verify zero additional calls, continued observation after reconnect and explicit completion of an earlier admission. A canceled intent remains conservatively uncertain. Reload is required to restore enforcement and does not clear unresolved safety records.
2. Discovery errors resolve the hook with the native result intact. The adapter emits only the existing `session-observation-failed` diagnostic. Both preservation settings have tests for result identity, diagnostic privacy and subsequent event processing.
3. The scheduler processes reclaim and reset only when policy evaluation produced a valid threshold comparison. The policy rejects nonfinite timestamps. The monitor discards future reports after recording the rejection so they cannot suppress a fresh report or become eligible later. Injected-clock tests cover stale, future, invalid and mismatched reports in awaiting, blocked and disarmed idle states, followed by fresh recovery.
4. Reset requires both the reclaim margin and an uncrossed trigger. At zero margin, equality stays disarmed for token and ratio policies. Remaining-token policies still cross only above the boundary. Each test checks one subsequent admission after a drop and a new crossing.

## Validation

The new [adapter tests](../../tests/adapter.test.ts) and [core tests](../../tests/core.test.ts) reproduced all four findings before the corresponding fixes. Remaining-token equality passed as a control.

- `bun test` passed 302 tests across 36 files with zero failures.
- `bun run typecheck` passed.
- `bun run format:check` passed.

These initial checks used Bun 1.1.34 and the offline mock host.

## Live OpenCode verification

The [disposable server checks](../testing.md#disposable-compaction-checks) passed on OpenCode 2.6.5 with the existing 2.0.29 SDK dependencies. The four scenarios also passed during development on 2.4.2.

| Finding           | Evidence from `bun run test:compaction-live`                                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stream gap        | The fixture held the admission write and ended the plugin subscription. Suspension appeared before release. The host received no new compact call, the completion count stayed fixed, and a later 79,000-token report arrived after reconnect with enforcement still suspended. |
| Discovery failure | The host completed a native checkpoint after restart with uncached metadata lookup forced to fail. The next prompt was observed and the injected error stayed out of diagnostics.                                                                                               |
| Stale usage       | A delayed 12,345-token report left the scheduler disarmed and awaiting measurement. A fresh report restored eligibility.                                                                                                                                                        |
| Equality          | After automatic compaction at 80,000 tokens, exactly 64,000 tokens did not retrigger. A drop to 1,200 followed by 65,000 produced one additional request and observed completion.                                                                                               |

`bun run test:preservation-live` also passed on both hosts, including repeated checkpoints, restart, native tool continuation, target warnings and generation fallback. The provider and boundary faults were synthetic. Genuine-provider accounting, remote transport failures and interactive UI behavior were outside these checks. The offline tests additionally exercise stream exceptions, preservation opt-out, invalid and mismatched usage, and ratio and remaining-token comparisons.

`bun run test:metrics-server-live` passed on 2.6.5. The journal recorded plugin admission, and the child event stream showed a tool call, completed compaction, another step and successful execution. During development the host issued additional parent requests while the harness expected idle decay. The harness now waits for family quiescence and compares aggregate tokens and durations against all matched steps before checking idle decay.
