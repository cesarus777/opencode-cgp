# Configuration and accounting

The TypeScript schema is `Config` in `src/types.ts`; `parseConfig(unknown)` in `src/config.ts` performs runtime validation. Unknown keys at every level, invalid types, nonfinite/fractional token thresholds, empty selectors, unsupported glob syntax, ratios outside `(0,1]`, invalid modes, and incompatible telemetry settings fail setup with a field-level error. There is no fallback to an accidentally more permissive configuration.

Defaults:

| Setting                       | Default                                      |
| ----------------------------- | -------------------------------------------- |
| compaction.preserve.enabled   | true                                         |
| enabled / mode                | true / observe                               |
| defaults.threshold            | tokens: 131072                               |
| policies                      | []                                           |
| safety.cooldownMs             | 60000                                        |
| safety.minReclaimTokens       | 8192                                         |
| safety.maxConsecutiveFailures | 3                                            |
| safety.pendingTimeoutMs       | 300000                                       |
| safety.staleMs                | 300000                                       |
| safety.maxSessions            | 1024                                         |
| safety.sessionTtlMs           | 86400000                                     |
| safety.outputReserveTokens    | positive model output limit                  |
| metrics.enabled               | true                                         |
| metrics.sampleIntervalMs      | 500                                          |
| metrics.rollingWindowMs       | 2000                                         |
| history.enabled               | true                                         |
| history.retentionDays         | 7                                            |
| history.maxBytes              | 67108864 total                               |
| history.path                  | location journal path + `.metrics` directory |
| telemetry.enabled / jsonl     | true / true                                  |
| telemetry.maxBytes            | 8388608 per file, two files retained         |
| telemetry.path                | location hash in user's state directory      |

All safety/time/size values are safe integers; cooldown, reclaim and explicit reservation may be zero. Positive bounds are required for other fields. Reclaim must be smaller than every absolute threshold. `policies` has at most 256 entries. Selectors are case-sensitive, at most 256 characters, with `*` and `?` wildcards only; other regex characters are literal. Model selectors contain a slash and match the complete `providerID/modelID`. Role `main` means no parentID; any depth with a parentID is `subagent`. There is no inferred specificity: last matching policy wins in array order.

A remaining-token allowance larger than the model budget is reported as `incompatible-model-budget`; unknown budgets report `missing-model-budget`. These rules do not generate repeated compactions. Unknown output reservation with no explicit input limit also means unknown usable budget. An explicit zero reservation is allowed but should reflect your actual request setup. The plugin's default reservation is conservative and may exceed OpenCode's actual per-request output cap. Generation options and model limits remain untouched.

## Compaction preservation and verification

`compaction.preserve.enabled` defaults to `true`, including in observe mode. Observe mode prevents Guard admission; it does not disable preservation for manual or native automatic compactions. Set it to `false` to restore native summarization while keeping token-target warnings.

Guard keeps current system instructions and constructs a native textual checkpoint with three sections: **Original request — verbatim**, **Summary of intermediate work**, and **Latest complete exchange — verbatim**. The latest exchange requires a completed assistant answer, rather than an unfinished tool turn. If no exchange is complete yet, its section is empty and the original request remains protected. The first request can overlap that latest exchange. Attachments, hidden reasoning, and original tool-message structure are outside this version's protection. Pending work still follows native continuation.

Protected text comes from `session.context` before the revert boundary, or exact sections from a previously validated native Guard checkpoint. Versioned section offsets and SHA-256 hashes live in checkpoint metadata. Earlier middle summaries carry forward, with the prior protected exchange becoming intermediate work when replaced. Guard never treats an ordinary generated paraphrase as the original request.

Middle summarization calls `ctx.generate.text` with the hook-selected compaction model. The pinned SDK exposes this API through an experimental endpoint. Native history unavailable, more than two million characters, opaque checkpoints, failed generation, empty output, or integrity failure causes native compaction fallback with a warning. Guard never truncates protected text or recursively requests compaction.

The first assembled post-compaction context is checked for unchanged protected strings. This checks exact text, not semantic correctness. Separately, Guard captures the resolved threshold, comparison and primary model at compaction start. The first fresh provider-reported primary request that started after completion checks that target (`>=` for tokens/ratio, `>` for remaining). An above-target result warns even when reclaim was sufficient; intervening work may contribute to the reading. Estimates never confirm token success. Missing usage, missing lifecycle evidence, model changes, event gaps and pending checks across restart remain unverified. A pending status means the required context or request has not yet been observed.

Optional `compaction.verification` snapshot fields expose completion identity/time, protection/token status, warnings, target, comparison/model, check time and measured tokens. Old records without these fields remain readable. Warnings appear in sidebar, native panel, standalone dashboard, and scalar diagnostics, persist through restart, and remain while another compaction runs. A later compaction with verified token usage and either verified or disabled protection clears retained warnings. No warning triggers automatic repair or recompaction; cooldown, reclaim, failure circuit and ambiguity rules still control admission.

Protected text and summaries stay in native checkpoints/history and adapter-private memory. Safety storage, RPC, telemetry and diagnostic history retain only scalar verification fields. An absent verification field means unavailable, never success.

## Measurements

`usage.current` contains `tokens`, `at`, model, optional requestId, provenance, confidence and scope:

- `provider-normalized` / `reported` / `completed-request`: normalized counts from `session.step.ended` (or a failed step reporting usage). Input = `input + cache.read + cache.write`. This is the reported count of that completed prompt, not a promise about the next request. Provider bugs, hidden protocol overhead, and opaque native checkpoints can still affect accuracy.
- When a request starts with missing or stale usage, Guard checks OpenCode’s `session.context` for a newer completed assistant request on the same model. This read respects revert and compaction boundaries and is throttled to once per 30 seconds per session. The last confirmed count keeps its original timestamp until a newer report arrives. Without a confirmed count, occupancy remains unknown. Guard does not estimate context from the prepared prompt.

Zero normalized prompt counts are treated as missing: V2 normalization also uses zero when providers omit metrics. Negative/noninteger/nonfinite metrics are rejected. Old measurements do not override newer observations; model changes invalidate old prompt measurements. Provider observations are correlated with the `step.started` model, so attaching to a request after its start cannot silently attribute usage to a new model.

`usage.cumulative` comes from O(1) `session.get().tokens` metadata reads. It includes persisted session usage (including auxiliary work accounted by the harness), independent of current prompt size. Visible output and reasoning are separate; sum them for total generated tokens. Input categories are similarly separate; add input/read/write for cumulative prompt tokens. These totals are not multiplied or accumulated from repeated event notifications. Exact snapshot timing can lag an in-flight request.

Peak usage, model-request and tool-call counters cover **this monitor residency**, with `countersSince` defining their beginning. They are not claimed to be lifetime counters. Compaction counters/safety timestamps are persisted for retained sessions. Only confirmed prompt measurements contribute to the context peak. Event stream gaps suspend enforcement until plugin reload and explicitly report potentially incomplete observations. An inactive record is historical; `lastSeen` is not a live heartbeat.

## Logging

Only whitelisted scalar identity, usage, decisions and lifecycle state are serialized. No event payloads, prompts, tool arguments/results, model responses, summaries, credentials, or exception bodies are logged. Session/agent/model IDs are intentionally included. `jsonl:false` sends structured records to stderr instead of writing a journal; `enabled:false` disables usage telemetry, not bounded safety persistence. Files are created 0600 inside a 0700 directory. Existing parent permissions are not changed. Use a dedicated path, not a symlink or shared log destination.

## Native Context Guard view

The package exposes separate server, RPC and TUI entries. The same package or checkout registration in `opencode.jsonc` supplies both local entries on the inspected 2.0.29 host. For a remote connection, also install/register the package on the client in V2 `cli.json`:

```jsonc
{
  "plugins": [{ "package": "@cesarus777/opencode-cgp" }],
}
```

The remote server needs its own registration in the owning location. The client path is local to that client; it is never used as a remote telemetry path. Server options remain in `opencode.jsonc`. The TUI does not change enforcement, model limits, or native Context display. Performance collection and history use the server-side `metrics` and `history` options.

Open **Context Guard** from the command palette or `/context-guard`. Root sessions show a native sidebar section when the host mounts its sidebar. The inspected host suppresses that sidebar in child sessions; the panel also works in narrow terminals. On child routes the host also hides its normal prompt and palette shortcut; click **Context Guard: open panel** above the child composer to open the panel without leaving that route. The host controls focus, Escape, fullscreen and resize. The following panel keys apply while focused.

The panel opens in Overview with selected-session metrics and a nested family list, arranged as a wide workspace or compact summary/list according to its allocation. The route defines the family scope; `>` marks selection and `*` marks the current OpenCode session. **i** switches between Overview and selected-session Details, including the context chart and full diagnostic fields. **c** switches to retained performance Charts and back to Overview. Switching views keeps selection and one live panel consumer. Mode/enforcement status remains visible in every view; refreshing the UI cannot restore suspended enforcement.

Press **?** for native-panel help and **?** or **Escape** to return to the same view, selection, chart settings, and scroll position. Help scrolls with arrows and page/boundary keys. While help is open, commands for the underlying view are inactive and chart polling stops; returning to Charts immediately shows any matching retained result. Guard status stays visible. Footer controls show configured shortcuts and reserve help/close at narrow widths; unusually long bindings use clickable action names with full shortcuts in help.

The open command is unbound by default. Set the client plugin option `openShortcut` in `cli.json` to enable keyboard entry, including from child composers:

```json
{
  "plugins": [
    {
      "package": "@cesarus777/opencode-cgp",
      "options": { "openShortcut": "<leader>v" }
    }
  ]
}
```

Add the option to the client's existing plugin registration. `openShortcut` must be a nonempty key sequence of at most 128 characters, without control characters; binding syntax is parsed by the host. With the default leader, press **Ctrl+X**, then **v**. The child action displays the effective shortcut. OpenCode 2.0.29 and 2.1.2 accept only built-in IDs in `keybinds`, so a `keybinds["context-guard.show"]` override does not work; use the plugin option. Choose an unused binding for your host configuration; no new global shortcut is installed by default. Native and standalone bindings retain their existing differences: native **l** loads more while standalone **l** edits location; native brackets change chart windows while standalone brackets inspect observations and **w** changes windows.

| Key               | Action                                                                     |
| ----------------- | -------------------------------------------------------------------------- |
| Up / Down         | Select a family row in Overview/Charts; scroll in Details/help             |
| PageUp / PageDown | Move selection by a page in Overview; scroll a page in Details/Charts/help |
| Home / End        | First/last family row in Overview; top/bottom in Details/Charts/help       |
| Enter             | Close this panel and navigate to selection                                 |
| Space             | Toggle the selected expandable branch in Overview                          |
| i                 | Open selected-session Details; return to Overview from Details             |
| r                 | Refresh inventory/measurements and active charts                           |
| l                 | Resume partial inventory discovery in Overview                             |
| c                 | Open performance Charts; return to Overview from Charts                    |
| Left / Right      | Previous/next performance chart metric (wraps)                             |
| [ / ]             | Shorter/longer performance chart time window                               |
| q                 | Close the panel                                                            |
| ?                 | Toggle native-panel help                                                   |
| Escape (in help)  | Return to the source view                                                  |

The native panel uses the Orbit workspace when it has at least **110 content cells × 28 usable rows**, after padding. A bounded family tree remains on the left in Overview, Details and Charts. The right pane shows selected-session context and performance panels plus recent context history in Overview, scrollable diagnostics in Details, or retained performance Charts. Selection and current route retain separate `>` and `*` markers. Panel allocation controls the layout; a wide terminal can still have a compact panel. At smaller sizes, the existing single-column presentation applies. Use the **fullscreen** footer action to give the panel the full terminal width; **split** restores the host panel. The **Toggle Context Guard fullscreen** palette action has no default binding.

The expanded panel uses terminal-default foreground, an unfilled background, standard ANSI cyan/green/yellow/red slots, bold headings, dim supporting text and inverse selection. There are no application palettes or theme settings. State labels remain readable without color. Performance age uses the owning server's clock independently of context freshness; expired readings, invalid timing and disconnected transport show unknown current rates. This does not change stored accounting or the sidebar's appearance.

In constrained panel layouts, Overview uses aligned rows when at least 72 content cells are available and compact cards below that width. Identity and context occupancy stay in a fixed summary; Live TPS, average model/session TPS, and TTFT appear beneath each agent when performance data is available; narrow layouts wrap these metrics. Policy, provenance, cumulative totals, and full IDs live in Details. Small panel heights reduce the fixed summary so family rows and help/close access remain reachable; help lists actions omitted from narrow footers. Threshold distance says below/over threshold, not a promise that compaction will occur. Stale usage is labeled last measured and has unknown current pressure. Details and Charts are also available through clickable footer actions when space permits.
Opening native help from Charts pauses chart reads. Returning shows the last result for the same session and window immediately; the next scheduled read or **r** refresh updates it. Changing the session, owning location, or window clears that result.

The sidebar puts route-session identity, an occupancy bar, and Guard status first, then panel access, history disclosure, and compact descendant rows. Ordinary descendants show identity, a horizontal occupancy bar, and context/threshold text; narrow widths and exceptions wrap. The primary session’s live context chart starts visible; click `History: hide` or use the unbound `context-guard.history` palette command to toggle it. New routes and remounts show the chart again. Disclosure and branch folding reset on route changes/remounts; local sort/completed-group preferences last for the mounted sidebar. Completed grouping (`context-guard.completed`) hides only completed subtrees with fresh normal pressure, monitored idle compaction, no verification warnings, and no interruption. Incomplete/scanning/failed/damaged discovery disables grouping; active or attention-bearing descendants remain visible, including under completed parents. Expanding restores hierarchy, and manual folds show hidden counts/attention. Existing sort/group command IDs remain supported.

Panel Overview renders a moving window of at most 25 family rows; Details includes selected-session diagnostics and **Route family statistics**, labeled with route ID and partial state. Those statistics include all discovered route descendants even when inspecting a child or folding branches; independent peaks remain separate windows. The panel's existing branch behavior is unchanged: Completed branches collapse unless they contain the current ancestry, running work, crossed pressure, verification warnings, or blocked/uncertain compaction. Expanded-branch preferences are persisted as at most 1024 IDs; measurements and execution caches are transient.

Expanded sidebar History, wide native Overview, and selected-session panel Details use a live context chart. The shared trace keeps collecting while sidebar History is collapsed, without another consumer or retained-history reads. Its full height is Guard's effective input capacity (0–100%), with a horizontal **┄** line at the resolved compaction threshold. The threshold line stops behind filled readings; chart axes are muted, current readings use the normal text color, and stale or unavailable readings are muted. Columns show successive changes in the displayed context level, newest at the right; the vertical scale does not expand with usage. Between completed compactions the displayed context level never decreases. Missing or temporarily lower measurements retain the previous displayed level; muted bars mark these held values, preserving the exact height and shape of the last measured bar. During pauses longer than 2.5 seconds, the latest bar temporarily turns muted without adding a column. Repeated unchanged or held observations update that same column. A completed compaction permits a drop only after a reported completed-request measurement at or after its completion; admission, running, failure and estimates do not imply reclaimed context. The earlier high level remains alongside the lower value. Used/capacity tokens, occupancy percentage, threshold/headroom, freshness and compaction phase remain text. Sidebar subagent rows show horizontal capacity occupancy bars alongside context occupancy and separate threshold pressure as text; compact panel Overview uses text rows/cards while the wide workspace separates the family rail from selected-session metrics. TPS, AVG and TTFT appear for the main agent and each visible descendant, and in compact native panel agent rows or the wide selected-session performance panel. Details also retains these metrics and their definitions.

The shared UI state retains up to 96 display points per session for the 128 most recently viewed sessions. Sidebar/panel remounts and session navigation retain these traces; model or capacity changes start a new trace. Closing the client or unloading the plugin clears this local history. The chart displays as many recent points as fit. Age updates only recolor the latest bar without storing timer measurements. The horizontal axis is observation order rather than elapsed time: a long pause changes the latest bar’s color rather than consuming columns. Before any usable measurement, missing usage remains blank. Held values affect only the graph; token/percentage labels and enforcement use the original measurements, so a temporarily lower reported value can differ from the held chart level. Stale measurements keep their freshness label and a muted trace. Unknown capacity leaves the chart unavailable; a threshold above capacity is reported in text. Usage above capacity is clipped visually while the text retains its actual value. Context charting requires no retained performance history or additional RPC requests.

Occupancy is prompt input plus cache reads/writes divided by Guard's effective input capacity. It differs from native Context, which includes other token categories and uses the context limit. Threshold comparisons use raw numbers: `tokens` and `ratio` are inclusive, `remaining` is strict. Near threshold means at least 90% of a positive trigger; crossed means the configured comparison holds. Overview and Details use below/over/reached threshold wording; Details also retains the configured comparison and diagnostic pressure code. Sidebar agent rows use “Near threshold” and “Threshold reached” independently of capacity occupancy. Stale/missing measurements have unknown pressure. Cumulative input/output/reasoning/cache totals appear separately in inspected detail. A compaction phase of `accepted` means admission only. Summaries use “Provider reported” with measurement age and “out of date” for stale readings. Missing usage stays unknown; an unusable measurement says “Usage unavailable.” Details identifies the last reported request and retains exact confidence, freshness, scope, provenance, lifecycle, armed-state and reason codes under diagnostics. The armed flag is one eligibility condition, not permission to compact. “Compaction request accepted · waiting to start” and “Compaction ended · checking context reduction” distinguish admission, execution and verification; an idle phase means no request is in progress, not guaranteed success or eligibility. TPS means tokens per second; TTFT means time to first text or reasoning output. Incomplete timing coverage means model averages use only matched observed durations; session averages include idle and tool time. Context-chart legends use “Dim = last known context” and “┄ threshold”; a dim held level is not a new measurement.

The sidebar, panel, and standalone dashboard share Guard/connection wording. Observe mode means Guard will not request compaction; OpenCode's native compaction remains available. Disconnected clients distinguish last-received measurements from absent data and label Guard health as last known. Reconnecting cannot clear server suspension: event-stream gaps require reload, and safety-storage failure requires repairing storage and reloading. Unknown reasons point to Details; exact reason codes remain there. The standalone dashboard reserves fixed header space for status and shows selected identity at short heights, with help/quit retained in the narrow footer. See the [status validation](validation/threshold-status-consistency-2026-11-06.md) for tested geometry and limits.

Snapshots work with telemetry disabled. Public RPC reads and live events carry only allowlisted scalar metadata and numeric usage. Snapshot reads may restore idle sessions' last matching-model usage through the public session context, retaining only numeric usage and its original timestamp/identity. Content is transient and never retained or sent through plugin RPC. Reads cannot admit compaction or restore suspended enforcement. Native inventory discovers ancestors and paginated descendants outside rendering; discovered but unmonitored sessions retain unknown Guard values.

Native automatic inventory is bounded to 1024 nodes, depth 64 and 100 list pages per scan, with one list request at a time. `l` resumes pending pages and permits up to 2048 resident client nodes, still with 100 pages per action. A partial marker remains when a bound, cycle, missing parent or failed branch prevents completeness. A visible family rescan runs every 30 seconds. Each owning location has a separate cancellable transport, reads at most 128 IDs per call with concurrency two, and reconciles every 15 seconds with a 5-second deadline. Live batches coalesce on the existing 100 ms worker. Gaps, reconnects, incompatible payloads and missing services are visible; transient errors retain last-known measurements. Hiding the last consumer aborts requests, streams, listeners and timers.

Native Overview reports discovery in progress, resumable work, or incomplete discovery requiring a rescan. Load-more is disabled during scanning and unavailable when the 2048-node bound prevents further growth; failed/damaged discovery retains an incomplete warning. Help contains the full inventory messages, discovered count, node limit, accumulated pages, and pending branch count when narrow headers abbreviate them. These counts describe discovered inventory, not an estimate of total agents.

## Standalone terminal dashboard

Launch `context-guard dashboard tui` in a separate terminal connected to the same owning OpenCode location; see [installation and connection options](../README.md#standalone-terminal-dashboard). No additional setting enables the compact Overview. Standalone discovery publishes partial root/branch results progressively with at most four independent child requests; cursor chains stay sequential and the existing node/page/depth bounds still apply. Partial progress never proves that missing older sessions were removed. Overview caches bounded labels/layouts and fully formats only visible rows.

At **110×28 terminal cells** or larger, standalone Overview/Detail use the Orbit workspace: a windowed family tree and selected-session context/performance panels. Overview reuses matching retained TPS history after visiting History; it does not initiate history reads. Detail scrolls through the panels and complete diagnostics. The workspace uses `#N` list positions, terminal-default foreground/background, standard ANSI slots, and bold/dim/inverse attributes. There are no theme settings. This is distinct from the native panel: native wide Overview shows recent context samples, and its breakpoint applies to allocated content after padding.

At smaller dimensions, overview uses aligned columns at 72 cells or wider and two-line cards below that width, plus one optional exception line. It compares agent/model identity, execution state, capacity occupancy and threshold pressure/distance. `T` means threshold, and `+N` indicates more diagnostics in Details. Below 40 cells, model names move to Details; below 100 cells, `#N` distinguishes current list positions. Wider compact rows use unique session-ID suffixes with position fallback. These labels do not change the selected session's full identity.

| Key                | Action                                                                     |
| ------------------ | -------------------------------------------------------------------------- |
| Up / Down or j / k | Select the adjacent session in Overview; scroll other screens              |
| PageUp / PageDown  | Select by the measured visible row count in Overview; scroll other screens |
| Home / End         | First/last session in Overview; beginning/end of other content             |
| Enter or 2         | Open selected-session Details from Overview                                |
| 1 or Escape        | Return to Overview, preserving selection                                   |
| 3 / 4              | Open session History / Models                                              |
| / / f / l          | Search sessions / edit exact filters / select owning location              |
| r / ? / q          | Refresh / help / quit; Ctrl+C also quits                                   |

Editors take precedence over shortcuts. Filters preserve the selected session even when its row is hidden; Overview shows feedback and arrows select a visible result. Full IDs/models, usage quantities, thresholds, performance, freshness breakdowns and exact snapshot fields remain scrollable in Details. Short viewports reduce row content to keep the selected marker and identity visible. Critical connection/Guard status remains outside the row viewport; at dimensions below usable geometry, the bounded fallback cannot show all explanations simultaneously. See [overview geometry and validation](validation/standalone-overview-density-2026-11-06.md).

## Live performance and retained history

Each root/child session has its own **TPS**, **AVG** and **TTFT**. Open **Performance charts** with **c** in the terminal or expand **Performance** on Desktop for the other rates, token totals and timing coverage.

**TPS** estimates text, reasoning and streamed tool arguments. The first batch in the rolling window anchors the clock. Only later characters count, divided by the time between the first and last batches with a 100 ms minimum. A single timestamp has unknown speed. A tool call resets the window. During a pause the display can hold a labeled last speed while the raw live rate is zero. The window defaults to two seconds and publication to 500 ms. Both intervals are integer milliseconds, at least 100. The window must be at least the publication interval and at most 60000 ms.

The estimate starts at four UTF-16 code units per token. The tracker learns a ratio per provider/model in memory from eligible responses with at least 32 reported output tokens and ratios between 0.5 and 12. The first qualifying response sets the ratio. Later observations receive 20% weight. Each request keeps its initial ratio. Calibration resets on reload.

**AVG** divides summed reported output including reasoning by summed observed generation time. Timing starts at the first delta, stops at a tool call or stream completion and resumes with the next delta. Failed requests, missing or inconsistent timing, zero output and tool calls without observed arguments do not contribute. The decode count shows coverage among requests with matched model timing. The last decode rate uses the latest eligible settlement when available.

`Avg model` divides matched completed-request output + reasoning tokens by accumulated request time (request start through stream completion). It includes TTFT and excludes subsequent tool execution, backoff and idle time. It is a duration-weighted rate, not an average of individual rates. `Avg session` divides authoritative cumulative session output + reasoning by wall time since session creation; it includes idle/tool time and auxiliary work counted by the harness. Its denominator continues increasing while idle. In-flight usage is not added to either reported average. Provider omissions propagate; normalized zeros cannot always distinguish omitted usage from an actual zero.

`TTFT` measures request start to the first nonempty text, reasoning or tool argument delta, including publication/batching delay. It is marked `~` because it is observed output timing, not a direct provider token timestamp. Requests without observed output deltas have unknown TTFT. Live TPS becomes zero after streaming stops; latest completed request TPS/TTFT remain in details until replaced by a new request. Waiting requests have no TTFT yet.

`partial` means model timing coverage is incomplete: late observation of a session with existing output, an unmatched request, retry replacement, missing timing/usage, restart, eviction/recreation, or event gap. No transcript reconstruction occurs. Performance checkpoints retain matched counts/durations and durable event deduplication under `performance.v1`, separately from compaction safety. Restarts invalidate live timing and label retained aggregates partial. Unknown rates display `?` rather than zero. Metrics do not affect compaction policy.

History is independent of diagnostic telemetry. `history.enabled:false` disables the archive; `metrics.enabled:false` also disables collection, checkpoints and archive writes. `history.path` is an absolute directory (not a file). Defaults use a location-hashed directory beside the default diagnostic journal; a custom `telemetry.path` does not redirect metrics. Use a dedicated history directory per location/process. History records contain scalar metadata only, never output text, reasoning, tool arguments/results, prompts or credentials.

The archive stores active-session samples at most once per second, request summaries, lifecycle/terminal records and gaps. Idle sessions are not sampled continuously. Version 1 JSONL records have unique record IDs, timestamps, session/parent/agent/model identity and optional performance snapshots. Snapshots include session creation/output totals, request timing/identity, matched token/duration totals, rates, completeness and provenance. Request summaries supersede live estimates; never add their totals to sampled totals. Model averages can be recomputed from aggregate count/duration differences; preserve gaps when downsampling.

Files rotate at 4 MiB or one hour, whichever comes first, and the configurable total byte cap takes precedence. Age retention uses segment start times and may remove a partly expired segment. Startup and writes prune expired/excess segments. Files are created 0600 in a 0700 directory. The bounded writer reports dropped samples and writes a gap marker when it can resume. Disk failures disable the archive and emit `history-unavailable`; live monitoring and compaction continue. `history-truncated` reports age/cap pruning. Archive completeness is always bounded by retention.

Export metrics as JSON or CSV:

```sh
bun run inspect metrics /absolute/history-directory --session ses_example --from 2026-10-20T00:00:00Z --to 2026-10-21T00:00:00Z
bun run inspect metrics /absolute/history-directory --csv > metrics.csv
```

Timestamps accept ISO dates or epoch milliseconds. JSON includes retention/read-limit metadata; CSV sends that metadata to stderr. Readers skip malformed/partial records, report them, and read at most 64 MiB of recent whole segments. Charts use the same timestamped records and preserve explicit observation gaps; see the chart commands below.

The new `context-guard.monitor.v2` RPC adds optional performance snapshots while retaining the version-1 batch envelope and revision protocol. The original v1 endpoint strips performance fields. Updated clients probe v2 per location and fall back to v1; older servers show context monitoring without performance metrics.

## Offline model analytics

Aggregate completed requests across all sessions present in a location's retained archive:

```sh
bun run inspect models /absolute/history-directory --model provider/model --from 2026-10-20T00:00:00Z --to 2026-10-21T00:00:00Z
bun run inspect models /absolute/history-directory --agent build --csv > models.csv
```

Installed packages expose the same command as `context-guard models ...`. JSON is the default (`--json` is also accepted); CSV writes coverage metadata to stderr. Model and agent filters match exact identifiers. Unknown model attribution has its own row with the model field absent in JSON or empty in CSV. The CLI's location identity is the absolute archive directory.

The command groups raw request records before chart downsampling, session inventory limits or the history RPC's 500-request limit. Request identity is session ID, request ID and request start timestamp within that archive. Duplicate complementary observations are merged; conflicting timing, tokens or attribution exclude the request and increment `conflictingRequests`. Request model attribution takes precedence over the record's model, with legacy fallback counted separately. Sampled session averages and cumulative session totals never enter model aggregates.

Only requests with an observed stream end after their start enter completed-request totals, including failed steps with a completed stream; this is not a success-rate measure. Time filters use stream completion in `[from, to)`, independently of archive write time. `averageTps` divides summed reported output-plus-reasoning tokens by summed matched request duration, including TTFT. Concurrent durations are summed rather than treated as wall-clock system throughput. Live token estimates are excluded; reported zero remains zero, subject to provider omission ambiguity.

TTFT statistics use available nonnegative observed values no greater than request duration; these remain approximate transport-observed timing. `meanTtftMs`, midpoint `medianTtftMs` and nearest-rank `p95TtftMs` report milliseconds. `tpsRequests` and `ttftRequests` give independent denominators; missing or invalid metric facts increment the corresponding exclusion count. Empty eligible sets omit their statistics. A partial session's matched requests may still contribute, with `partialRequests` preserved.

The scan reads at most 64 MiB of recent whole segments and tracks at most 100,000 distinct request identities; crossing that identity budget stops the scan and reports `unscannedRecords`. Coverage counters describe the scanned archive before model/agent/time filtering; model rows describe the selected subset. Gaps, missing identity/completion, invalid timing, conflicting duplicates, legacy attribution, metric exclusions, malformed records and scan limits produce explicit partial indicators. Every result is still bounded by retention even when `partial` is false; no claim of complete or permanent history is made. Disabled collection and history before installation cannot be reconstructed. The standalone terminal Models screen uses these aggregate definitions; see [terminal model analytics](#terminal-model-analytics). A durable analytics ledger remains planned.

## Performance charts

Both chart surfaces display live TPS estimates, decode, model-time and session-time average TPS, per-request TTFT, completed request throughput, and cumulative output. Each session instance keeps its own series, even when agent names match. Curves break across missing samples longer than 2.5 seconds, recorded gaps, model/agent changes, counter resets, or observation epochs. Missing observations are never filled with zero. Request TTFT/throughput use one scatter observation per completed request, deduplicated by session, request ID, and start time.

### Terminal panel

Open `/context-guard` and press **c** to show charts for the selected session. The padded panel shows one metric at a time: **Left / Right** cycles through live TPS, model/session averages, TTFT, request throughput, cumulative output and decode AVG. **Up / Down** chooses another family instance; **[ / ]** changes the window between five minutes, one hour (default), 24 hours and seven days. **c** returns to Overview; **q** closes the panel. Controls stay visible in a fixed footer while content scrolls. **r** refreshes; history polls again five seconds after a successful read or retryable failure while chart mode is mounted. Switching metrics reuses the current history without another read.

Charts use a six-row block plot with a zero baseline, a value scale where space permits, and UTC time labels. Blank columns mean no sample; **┆** marks an explicit gap. Each occupied column shows an observed peak, with the observed min/max printed above it. Missing measurements are never connected or filled with zero. Narrow terminals wrap labels and retain the chart bounds. Returning from chart mode or closing the panel cancels its reads and polling.

The read-only `context-guard.history.v1` RPC accepts a session ID, from/to timestamps and a point bound. The owning server validates session location, limits windows to seven days, permits one archive read at a time, and caps responses at 500 points/requests and 128 gap markers. The TUI requests 240 points and shows bounded/downsampled and incomplete-data notices. It reads the server's configured archive, including for remote sessions; clients cannot choose server filesystem paths. Disabled recording and unavailable/older servers are shown explicitly. Monitoring/enforcement do not depend on this service.

Chart failures distinguish missing service registration, timeouts, incompatible responses, rejected requests, and other temporary failures without displaying server error messages. A failed or pending refresh preserves results only for the same owning location, full session ID, and window. **Showing previous results** includes the UTC time of the last successful load; the chart keeps its original range. Changing session/location/window clears mismatched data immediately. **r** checks again without clearing a matching chart; repeated presses coalesce behind an active native read. Successful recovery replaces the result and removes the warning. Disabled recording is a successful response and hides prior plotted data; valid empty history remains distinct from a failed read.

Native polling pauses for disabled recording, missing history RPC, incompatible output, or rejected input. Press **r** after checking configuration/server plugin versions, or reopen Charts, to check again. Empty history and temporary failures continue polling. Help, leaving Charts, and closing the panel cancel active work and polling. Help retains one matching native result and resumes polling on return; it does not create a multi-query cache. Closing the panel discards that result. Standalone History keeps its existing 16-entry cache and periodic refresh (30 seconds by default); **r** also refreshes inventory/measurements. Retrying charts never resumes suspended enforcement or establishes compaction completion.

### Interactive offline report

```sh
bun run charts /absolute/history-directory --output report.html
bun run charts /absolute/history-directory --session ses_example --from 2026-10-20T00:00:00Z --to 2026-10-21T00:00:00Z --output day.html
bun run inspect metrics /absolute/history-directory --chart report.html
# Installed npm package, with Bun available:
context-guard charts /absolute/history-directory --output report.html
```

Open the generated HTML file in a browser. It embeds its data and SVG renderer and makes no network requests. Select a session or compare up to 12 instances; filter by agent, model and UTC time; hover/focus points to see exact timestamps/values; save individual SVG charts or print the report. The four summary cards show matched/observed request counts, duration-weighted throughput, and median/p95 observed TTFT using the nearest-rank definition. Requests with missing reported usage or duration are excluded from throughput calculations, not assigned zero.

CLI `--session`, `--agent`, `--model`, `--from` and `--to` restrict the data embedded in the file. Browser filters can narrow that retained subset. Agent/model filters select observations with that captured request identity; the session average curves still describe the original session's cumulative totals. The summary throughput is recomputed from retained matching request tokens and durations, so it may differ from a session's lifetime model average. Repeated lifecycle snapshots never add output or inflate request counts.

`--max-points` defaults to 1000 per session (16–5000); `--max-sessions` defaults to the 128 most recently observed sessions (1–1024). Downsampling retains original timestamps, bucket endpoints and metric extrema, propagating gaps instead of averaging rates. Up to 1024 recent explicit gap markers are embedded; older discontinuities remain in curve boundaries. Full request records remain available for filtered summary calculations; request scatter drawing is separately bounded. Reports show retention, malformed-record, read-limit, omitted-session/gap and partial-coverage notices. Generation reads at most 64 MiB of history. Use `--session` to inspect an instance omitted by the report session bound. Existing output files require explicit `--force`; new reports are created 0600. Reports are snapshots: regenerate them to include new measurements.

## Terminal model analytics

In `context-guard dashboard tui`, press **4** for Models and **Enter** for the selected model's aggregate charts. The owning server must provide `context-guard.analytics.v1`; older plugins keep overview/detail/session history functional and show Models as unsupported. Collection uses existing performance history, with no separate analytics setting. Disabling the plugin, metrics or history disables analytics recording/query results.

Models includes archived sessions absent from live inventory. Aggregates use reconciled request facts, historical request model attribution and completion-time half-open ranges `[from,to)`, matching the offline `models` command. A legacy record-model fallback is labeled; unknown model attribution stays separate. Range totals and percentiles are calculated before pagination and chart resolution. The UI shows weighted request TPS, TTFT median/p95, completed requests and reported output, with separate eligible/excluded counts. TTFT remains approximate. Missing usage never becomes reported zero output, and empty buckets remain unknown.

Weighted TPS is summed reported output × 1000 / summed matched request durations in milliseconds. It includes TTFT and sums durations for concurrent requests; it is not combined output per wall-clock second. Requests starting before a range retain their full matched duration if they complete inside it. In-flight requests do not enter completed-request statistics. Stream completion is separate from successful task completion.

Use **Left/Right** for five chart metrics, **w** for 5m/1h/24h/7d, **[ / ]** for exact bucket bounds, **f** for the exact agent filter, **d** for request details, **n/p** for model/request pages, **s** to sort the model list by requests/TPS/TTFT p95/identity, **r** to refresh, and **Escape** to return to the model list. Model identities remain fully visible through wrapping and scrolling. Inventory session search does not constrain Models; an existing exact model filter seeds selection. No selected live session is required.

Queries span at most seven days, scan at most 64 MiB of retained scalar records and reconcile at most 100,000 request identities. Returned pages contain at most 50 models or requests. Chart resolution is at most 240 buckets (the terminal uses at most 120) and depends on available width. Resizing re-buckets the same request snapshot without rescanning files or changing totals. Blank rate/latency/count buckets do not fabricate coverage. Gap markers, partial requests, excluded measurements, malformed records and scan limits remain visible.

The service coalesces concurrent archive scans, validates the shared archive manifest on fresh reads and reuses normalized facts while the revision is unchanged. While Models is visible, the dashboard uses its existing refresh interval (30 seconds by default); cursor movement and metric/bucket inspection issue no reads. Query snapshots expire after 90 seconds; at most two are retained per location, so an evicted snapshot may expire sooner. Cursors bind to a snapshot/query/model or sort and cannot cross locations. Expired snapshots restart pagination. Failures preserve prior results with a stale label; changing location clears them. The server chooses its archive path; remote callers cannot supply one. Payloads contain only approved scalar identities, timing, tokens and coverage.

These charts cover retained observations, not all-time history or reconstruction before installation. Durable storage, custom UTC range editing, cross-location aggregation and the native `/context-guard` panel's Models view remain separate work.

The server shares a location-owned archive cache between History and Models. Its internal LRU bounds are 64 MiB of encoded source, 200,000 decoded records and 256 segments; these are separate from the unchanged 64 MiB query scan and 100,000 distinct-request accounting limits. Cache overflow affects latency, not statistics or retention. Manifest validation detects appends, rewrites, replacement and pruning before reuse. A server restart still requires a first scan; no persistent index or production worker is installed. See the [performance validation](validation/dashboard-performance-2026-11-08.md).
