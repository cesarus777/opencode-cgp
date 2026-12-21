# Validation

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun -e 'import plugin from "./src/index.ts"; console.log(plugin.id, typeof plugin.setup)'
bun run test:live
```

Unit tests use injected clocks/ports and cover threshold boundaries, policy precedence, invalid options, normalized accounting, missing metadata, model switching, concurrent children, lifecycle races, cooldown, hysteresis, explicit failures, ambiguous admission, timeout suppression, cleanup, recovery and the no-op controller. Mocked SDK integration emits real V2 event shapes while sessions remain active and verifies child/nested-child requests, subsequent completion/continuation, observe mode, location ownership, safety storage and disposal. Telemetry tests validate rotation/file permissions and execute the CLI. These tests download no models and make no network requests.

## Disposable compaction checks

The synthetic server harness accepts OpenCode 2.0.29, 2.1.2, 2.4.2 and 2.6.5. To reproduce the 2.6.5 run on Linux x64 without replacing your normal installation, use a temporary binary.

```sh
host_dir=$(mktemp -d)
npm install --prefix "$host_dir" --no-save --ignore-scripts --no-audit --no-fund @opencode/cli-linux-x64@2.6.5
export GUARD_SYNTHETIC_BINARY="$host_dir/node_modules/@opencode/cli-linux-x64/bin/opencode"
bun run build
bun run test:compaction-live
bun run test:preservation-live
```

The tests need loopback listeners and use temporary projects, authentication, XDG directories and a local synthetic SSE provider. No model download or provider account is required. The scripts remove the server fixtures on exit. The temporary CLI installation remains available for reruns. With no binary override the tests use `opencode` on PATH.

`test:compaction-live` loads the built plugin through a [test-only wrapper](../scripts/lifecycle-fixture.ts) that can fail metadata discovery, delay a step event and interrupt observation while an intent write is pending. The host runs the actual session, hook, storage, compaction and continuation paths. The equality check uses ordinary synthetic token reports. See the [audit results](plans/compaction-lifecycle-audit.md) for the evidence and limitations.

## Optional live V2 validation

Use an already running **2.0.29-compatible V2 server** and a disposable project directory configured with your existing local OpenAI-compatible provider. Configure the plugin there with `mode:"enforce"`, a token threshold appropriate to that model's first few tool exchanges (for example 8192), `minReclaimTokens:128`, and the normal cooldown. Keep the native recent-history setting small enough that compaction has something to reclaim. Do not change actual model metadata. The script does not install models, edit configuration, or configure provider credentials.

```sh
GUARD_SERVER_URL=http://127.0.0.1:PORT \
GUARD_TEST_DIRECTORY=/absolute/disposable/project \
GUARD_TEST_MODEL=local/deepseek \
bun run test:live
```

If the server requires authentication, provide the full authorization header value in `GUARD_AUTHORIZATION`. Do not place secrets in the sample configuration or commit them. The server URL/authentication must come from your installation; the script does not assume a V1 port or login mechanism.

The script creates a root and child via the public V2 client, prompts the child to make sequential harmless shell calls, records only lifecycle names/IDs/times, and checks that compaction completed **after tools and before a continuation and final successful execution**. Acceptance alone cannot pass. The provider may ignore the requested tool sequence or context may not reach the configured threshold; either case fails the criterion rather than pretending it was tested. Native auto-compaction can also produce events: inspect the plugin journal's `compaction.requesting`/policy records to confirm plugin causation. Sessions created by the script are removed in finally; it never removes existing user sessions.

Earlier validation had no endpoint/model and executed only the explicit `test:live` SKIP path. The disposable synthetic-server harness added on 2026-10-20 now supplies both and exercises the completion criterion; see its report below. There is no live-provider or Superpowers compatibility certification. Repeat with your actual Superpowers workload before deploying enforcement broadly.

## Native TUI offline and transport checks

Native keyboard/help coverage is recorded in the [UX-08 delivery report](validation/native-keyboard-help-2026-11-06.md). Focused checks: `bun test tests/tuirender.test.tsx tests/tuistate.test.ts tests/tuiinventory.test.ts tests/panelcontrols.test.ts tests/dashboardterminal.test.ts`. The renderer fixture covers help round trips, Details scroll restoration, chart-request abort, shortcut labels, narrow controls, suspension, and selection/route changes. Inventory tests distinguish resumable work, bounds, failure, and obsolete route completion.
The later [chart-help continuity increment](plans/native-chart-help-continuity.md) keeps a matching plot across help while aborting reads and stopping polling. `bun test tests/historystate.test.ts tests/tuirender.test.tsx` checks retained output, late responses, query invalidation, and the help round trip. Synthetic-provider native host checks passed on OpenCode 2.0.29 and 2.1.2 during [0.4.1 preparation](validation/release-0.4.1-2026-11-07.md).

Actual-host checks use `GUARD_SYNTHETIC_TUI=1 bun scripts/metrics-server-live.ts`; set `GUARD_SYNTHETIC_BINARY=/absolute/path/to/opencode` to select a supported host binary. The isolated client registers `options: { "openShortcut": "<leader>v" }` and sends real keys on root/child/grandchild routes. The proxy waits for a delayed request to begin before checking cancellation, so polling timing cannot turn the check into a test of an already-completed request. Synthetic checks use loopback/PTY access and Python `pyte`/Pillow; unavailable prerequisites are not offline passes.

```sh
bun run format:check
bun run test:tui-live
bun run bench:tui
```

Initial native TUI implementation validation (2026-10-16) completed with `bun install --frozen-lockfile`, `bun run typecheck`, 88 passing offline tests across 10 files, `bun run format:check`, and `git diff --check`.

The offline suite includes immutable snapshot privacy, ratio/remaining boundaries, batching/tombstones, final adapter scheduler state with telemetry disabled, RPC retry/disposal, subscription bootstrap ordering, overflow/gaps/EOF, old-location cancellation, unknown-row baselines, request chunk/concurrency bounds, nested inventory pagination/resumption, cycles, family ordering and outcome reduction. A subprocess rejects renderer-module imports while loading server/core. Checkout-directory resolution and an installed package symlink exercise the public host resolver separately.

The public `@opentui/solid/preload` and `testRender` fixture renders the actual panel at 80×24, 40×20 and 20×12, navigates beyond the first 100 rows, updates route/width reactively and verifies cleanup/focus gating. Compact Overview opens without diagnostic charts; wide Orbit Overview includes the existing local context trace. Details and performance Charts preserve session selection and a single consumer. The fixture also covers 120×40/180×50 allocations, width/height breakpoint boundaries, constrained panel allocation in a wider host, independent tree/content scrolling, stale performance masking, default/ANSI color intents, and wide help restoration. The fixture covers footer clicks, diagnostic scrolling, selection after removal/reordering, empty families, partial inventory and persistent suspension warnings. Context chart tests cover the fixed capacity scale, threshold boundaries, missing/zero/overflow values, bounded deduplicated observations, held plateaus during pauses/missing/lower measurements, completion-gated drops, duplicate render stability, shared bounded traces across view remounts, session isolation and model/capacity resets. The sidebar renderer checks live updates and compaction drops with retained samples, threshold/pressure colors, narrow layouts and its updated reference frame. Formatting checks also cover graphemes, CJK, emoji, terminal controls and narrow detail quantities. A shared-state test mounts sidebar/panel consumers and repeats acquire/dispose 1000 times, checking that no active subscription/listener survives. These offline tests do not launch an OpenCode binary. Separate actual-host verification is recorded in the [live TUI report](validation/tui-2.0.29-2026-10-16.md), including the native child action and current-session navigation.

The [native panel overview validation](validation/native-panel-overview-2026-11-06.md) records the 2026-11-06 result: 205 offline tests, formatting, strict type checking and build passed. A disposable OpenCode 2.1.2 synthetic-provider PTY also passed slash entry, view/metric/window controls, family selection, resizing, cancellation/polling cleanup, context-chart continuity and completed child compaction with continuation. This does not certify genuine-provider accounting or new 2.0.29 interactive behavior. Reproduce offline coverage with `bun test tests/tuirender.test.tsx tests/panelformat.test.ts tests/sidebar.test.ts tests/contextchart.test.ts tests/tuistate.test.ts`; reproduce the PTY with `bun run build` followed by `GUARD_SYNTHETIC_TUI=1 bun scripts/metrics-server-live.ts`.

The [threshold/status consistency validation](validation/threshold-status-consistency-2026-11-06.md) extends this coverage across the sidebar, panel, and standalone dashboard. Run `bun test tests/statusformat.test.ts tests/panelformat.test.ts tests/sidebar.test.ts tests/tuirender.test.tsx tests/dashboardterminal.test.ts` for threshold boundaries, stale occupancy, reason-specific suspension, reconnect messages, and narrow status geometry.

For an observational RPC smoke check, supply `GUARD_SERVER_URL`, `GUARD_TEST_DIRECTORY`, and `GUARD_TEST_SESSION` for an existing disposable session, with optional `GUARD_AUTHORIZATION`. `bun run test:tui-live` subscribes and validates a bounded read; no prompts or compactions are issued. It skips when prerequisites are missing. Its read pass does not certify changed-event delivery without a real update, interactive geometry or remote canonical location aliases. The observational script subsequently passed against an authenticated real 2.0.29 server with synthetic-provider sessions; synthetic provider-driven compaction subsequently passed; genuine-provider compaction remains unverified. See the [live TUI report](validation/tui-2.0.29-2026-10-16.md).

The benchmark compares monitoring alone, projection without a TUI, and one/two consumer views. It replays 1000 fake sessions (100 active), 10 simulated seconds at 100 updates/s plus a one-second 1000 updates/s burst, through 100 ms publication ticks. It reports CPU time, projection/view p95, encoding size, map cardinalities and heap/RSS deltas. Input contains no provider content and creates no journal. This is accelerated replay, not a real-time host CPU percentage or a 30-minute memory-plateau measurement.

An implementation run on Linux, Bun 1.1.34, AMD Ryzen 5 5500U measured projection p95 around 2.1 ms and family view p95 3.2–4.8 ms with one/two consumers. Each view retained 1000 rows; the replay generated 118 bounded messages including eight bootstrap batches, about 1.65 MB encoded per client. Short-run heap/RSS deltas include allocation and GC effects and do not prove a leak or plateau. Re-run locally with `bun run bench:tui`; results vary with machine and warm-up.

Actual local 2.0.29 package loading, authenticated HTTP client/server transport, wide root sidebar/slash access, resized child/grandchild panel access and current-session navigation have now passed using a synthetic provider. Remaining gates are cross-machine remote aliases, tmux detach/resize, Neovim terminal focus, genuine-provider/model changes and compaction, and 30-minute resource/idle CPU measurements. Synthetic usage validates integration and display arithmetic, not real-provider accounting accuracy.

## Packed npm artifact

```sh
bun run test:package
```

This network-enabled check upgrades the former workspace-symlink export check to a real npm tarball installation. It verifies server imports without optional renderer peers, every public export, configuration, the existing adapter behavior suite against the installed default export, native compiled TUI rendering through public host runtime support, and consumer declarations. It uses no repository symlinks and removes its temporary installation on success or failure. See [package architecture](releasing.md#package-layout-and-runtime-boundary).

The native renderer fixture deliberately installs `solid-js@1.9.15` with `@opentui/solid@0.5.17`, matching the inspected OpenCode 2.0.29 host. That renderer declares a narrower Solid peer version, so this test uses npm's `--legacy-peer-deps` while supplying the exact tested host modules explicitly. The first installation bypasses peer auto-installation but includes the standalone renderer and its optional platform binary. Server imports must still avoid loading renderer modules. This does not change consumers' dependency resolution or bundle host modules into the package.

For an actual installed **OpenCode V2 2.0.29** executable on PATH, additionally run:

```sh
GUARD_PACKAGE_HOST=1 bun run test:package
```

This starts disposable loopback servers in observe and enforce mode with separate XDG configuration/data/cache/state directories, registers the **installed tarball's built directory**, checks native plugin registration, and reads the public RPC snapshot health. It makes no model requests, uses a generated temporary authentication password, does not modify real configuration, and stops its servers before removing temporary resources. Native npm-manager fetching remains a separate check and is not established by this test. This actual-server check does not exercise compaction or the compiled host's interactive TUI; the default smoke test separately renders the packed TUI using OpenTUI's public test renderer.

To verify interactive packed TUI and real-provider behavior before production enforcement:

1. Run `npm pack --pack-destination /absolute/disposable/artifacts` from the checkout. In a separate disposable directory, use `npm install /absolute/disposable/artifacts/cesarus777-opencode-cgp-0.1.0.tgz`. Do not pass the tarball to `opencode plugin add`, which rejects tarball targets.
2. Set `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, and `XDG_CACHE_HOME` to separate directories under that disposable root for **every** host command. Keep the source checkout outside the project being opened. Register the absolute installed `node_modules/@cesarus777/opencode-cgp/dist` directory in the disposable project's `opencode.jsonc`, preserving the options from the normal example. Put the same absolute installed `dist` directory in the isolated `cli.json` plugin list. Built-directory registration avoids fetching an unpublished npm version. The inspected 2.0.29 config loader requires directories for explicitly configured local plugins, despite newer live documentation also describing direct files.
3. Configure a local OpenAI-compatible provider in that disposable project, as described above. Start `opencode serve --hostname 127.0.0.1 --port <free-port>` with a generated `OPENCODE_PASSWORD` value; use that password for the client connection. Never record credentials in diagnostic artifacts.
4. In another terminal with the same isolated XDG environment and password, start `opencode --server http://127.0.0.1:<free-port> /absolute/disposable/project`. Check root/child/grandchild sidebar/panel access, `/context-guard`, row navigation and narrow layouts using the [existing checklist](validation/tui-2.0.29-2026-10-16.md). Exercise observe first, then enforce with a deliberately low threshold in this disposable configuration.
5. Run the existing `test:live` with `GUARD_SERVER_URL`, `GUARD_TEST_DIRECTORY`, `GUARD_TEST_MODEL`, and the full Basic `GUARD_AUTHORIZATION` header. Use `test:tui-live` with a disposable session ID to check transport. Confirm **completed** compaction and continuation, not admission alone. Stop hosts and delete only the temporary root afterward.

Interactive packed-host TUI, synthetic/real-provider compaction, and native npm-manager installation remain separate checks; do not infer them from a passing registration or mock test. GitHub Actions/OIDC cannot be certified by local validation.

Packed validation executed on 2026-10-16 with Bun 1.1.34, Node 26.11.1 and npm 12.2.0: default clean-install smoke passed; nine installed adapter regressions passed; native renderer and declaration consumer passed. The opt-in actual OpenCode 2.0.29 server registration/RPC checks passed in both modes without model requests. CI pins Node 22.14.0/npm 11.6.2; execution on that toolchain and GitHub-hosted runners still needs a CI run. Existing provider-driven `test:live` and remote `test:tui-live` executed their explicit SKIP paths because their required endpoint/session variables were not supplied.

## Performance and history validation

For a disposable OpenCode server from the synthetic host matrix above with a deterministic local SSE provider, run `bun run build` followed by `bun run test:metrics-server-live`. No provider credentials or model downloads are needed. Add `GUARD_SYNTHETIC_TUI=1` for actual compiled-host PTY checks, including context holds, child permission waits/activity, lower usage and manual compaction at 180/80 columns (Python 3 with `pyte` and Pillow plus `fc-match` required; scalar chart captures go to `.artifacts/context-*.png`), and `GUARD_SYNTHETIC_BROWSER=1` for Firefox report rendering. This creates isolated project/configuration/data/cache/state directories and removes them afterward. Loopback listeners and the optional package check need the appropriate sandbox/network access. See the [2026-10-20 live metrics report](validation/metrics-2.0.29-2026-10-20.md) for commands, evidence and pinned-host limitations. Synthetic-provider results do not certify genuine-provider accounting. See also the [context continuity validation](validation/context-chart-2.0.29-2026-10-22.md).

The offline suite covers fractional chunk estimates, rolling expiry, TTFT, weighted model averages, idle/session averages, concurrent session identity, duplicate deltas/durable events, missing timing/usage, restart checkpoints, v1/v2 selection and narrow performance formatting. Adapter tests verify streamed deltas perform no metadata reads or checkpoint writes. History tests cover age/cap rotation, dropped-record markers, restricted file permissions, scalar privacy, bounded filtered exports, malformed tails and filesystem failure isolation.

For an observational comparison against a real provider, set `GUARD_SERVER_URL`, `GUARD_TEST_DIRECTORY`, and `GUARD_TEST_SESSION` (plus optional `GUARD_AUTHORIZATION`) and run `bun run test:metrics-live`. Start a request manually in that disposable session during its 60-second observation window. The script independently derives request TPS/TTFT from public events and compares the completed request with v2 RPC. It does not prompt, compact, or log generated content. Without configuration it explicitly skips; without a complete matching request it fails. For a fast continuing agent, a later request can replace the latest projection before comparison; repeat with a single-response request. This check has not been run against a real provider as part of this implementation.

Chart tests cover same-name session separation, timestamp ordering, duplicate request identities, captured model attribution, explicit/inferred gaps, unknown usage, bounded extrema-preserving downsampling, terminal gaps/narrow widths, escaped HTML payloads and executable client syntax, scoped CLI generation, and overwrite protection. The native OpenTUI fixture verifies panel padding, a fixed close/back hint after scrolling, single-metric charts, left/right cycling (including wraparound without extra history reads), the selected session/window, explicit close, and one shared consumer. History RPC tests verify ownership, invalid path/range rejection, gap retention and disabled status. Package validation generates a report using the packed CLI before installing renderer peers.

The [OpenCode 2.1.2 validation](validation/context-chart-2.1.2-2026-10-22.md) repeats the server/TUI checks on the latest stable host. The synthetic fixture selects the appropriate provider runtime and reasoning capability schema and waits for its models to become available before prompting.

## Standalone dashboard connection spike

Run `bun run build`, then `GUARD_DASHBOARD_HOST=1 bun run test:dashboard-spike` to validate the standalone read transport against an installed OpenCode binary with its native TUI closed. Set `GUARD_DASHBOARD_BINARY` to an absolute binary path to check another version. The opt-in fixture creates only disposable sessions in isolated directories, uses generated loopback authentication, validates service discovery, root pagination, child inventory, live monitor events and bounded history, and cleans up afterward. Without opt-in it reports a skip. Offline dashboard connection tests use injected fetch fixtures and do not open network connections. See the [2.0.29/2.1.2 connection validation](validation/dashboard-connection-2026-10-22.md) for results and remaining runtime gates.

The probe also starts the shared dashboard controller, selects a child, loads its history and verifies that session titles, metadata and credentials are absent from its view model. Run `bun test tests/dashboardconnection.test.ts tests/dashboardinventory.test.ts tests/dashboardcontroller.test.ts tests/dashboardview.test.ts` for deterministic offline coverage of inventory limits, live reconciliation, cancellation, history/cache bounds, immutable views and scalar privacy. See [controller validation](validation/dashboard-controller-2026-10-22.md) for the behavior and live-check limits.

## Standalone terminal dashboard

`bun test tests/dashboardterminal.test.ts` covers parsing, remote path/credential scope, focus, selection by identity, all six metrics without extra history reads, narrow layouts, resize, missing/stale/partial data and public OpenTUI lifecycle cleanup after startup/runtime failure. Run the full offline suite separately from compilation-heavy jobs.

Overview coverage also checks bounded columns/cards, repeated names and Unicode, threshold equality, exception overflow, selected marker/identity visibility at 80×24, 40×20 and 20×12, one/two-line row budgets, paging by measured rows, filtered selection, removal, reordered updates and location changes. The native renderer asserts the selected identity after resize. The PTY fixture exercises these three geometries before full-ID child inspection; performance and full token diagnostics are checked in Details. See the [overview delivery record](validation/standalone-overview-density-2026-11-06.md) for measured density and host results.

The standalone live smoke requires Python 3 with `pyte`, Bun >=1.3.0 for the terminal, and an installed supported OpenCode binary. It launches an isolated authenticated host and synthetic SSE provider, never the native TUI:

```sh
bun run build
GUARD_DASHBOARD_HOST=1 bun run test:dashboard-terminal
# When the default Bun is older, select the terminal runtime explicitly:
GUARD_DASHBOARD_HOST=1 GUARD_DASHBOARD_BUN=/absolute/path/to/bun-1.3.11 bun run test:dashboard-terminal
# Repeat with the other supported host:
GUARD_DASHBOARD_HOST=1 GUARD_DASHBOARD_BUN=/absolute/path/to/bun-1.3.11 GUARD_DASHBOARD_BINARY=/absolute/path/to/opencode-2.0.29 bun run test:dashboard-terminal
```

It exercises a root and two concurrent children, alpha/beta model attribution, streaming/populated metrics, detail fields, all six history metrics and four windows, search/selection, help, resizing to 24 columns, stale labels on interruption, authenticated server restart, retained request deduplication and partial timing, privacy canaries and terminal mode/cursor/alternate-screen restoration. Failed UI assertions retain only a canary-checked scalar frame in `.artifacts/dashboard-terminal-frame.txt`. Hosts, credentials and provider content are temporary and removed afterward. Without `GUARD_DASHBOARD_HOST=1` the live smoke explicitly skips.

For the **clean-installed CLI**, run:

```sh
GUARD_PACKAGE_TERMINAL=1 GUARD_DASHBOARD_HOST=1 GUARD_DASHBOARD_BUN=/absolute/path/to/bun-1.3.11 bun run test:package
```

The package check first verifies renderer-free imports, the built dynamic import boundary, help and unsupported-runtime errors in a real PTY before terminal takeover. With `GUARD_DASHBOARD_BUN` pointing to Bun >=1.3.0, it creates and destroys a test renderer using only the CGP installation, then verifies that the installed CLI reaches URL validation without terminal takeover. The package check installs the native-TUI peers afterward and optionally runs the standalone live smoke against the installed CLI. The ordinary package check reports the optional host smoke as skipped unless opted in. Registry and loopback access are required. See the [dated validation record](validation/dashboard-terminal-2026-10-28.md) for exact runtimes, measurements and limits.

## Dashboard performance benchmark

Run `bun run bench:dashboard` and `bun run bench:dashboard --requests` using the same Bun >=1.3.0 runtime as the standalone dashboard. The first workload isolates archive scan costs with repeated scalar samples; the second uses distinct completed requests across 1,024 sessions and four models. Both print a versioned JSON report covering 10/100/1,024-session Overview formatting and selection, simulated discovery, and 4/16/64 MiB History reads and cold/warm Models queries. No server, user sessions, or existing archive is opened; generated files live in a disposable temporary directory.

Run benchmarks sequentially on an otherwise idle machine, separately from typechecking, builds and tests. Frame/selection values use three warmups and 15 measured iterations; archive calls are individual observations with an OS-warm filesystem, not cold-disk measurements or percentile estimates. Timer-delay probes cover the one-shot History scan, shared-reader cold load and Models projection. The report includes shared cold/repeated queries, read/parse work counts, coalesced consumers, suffix append/prune checks, abort settlement, memory observations and peak RSS. A benchmark-only worker and integrity-checked scalar index compare first-read alternatives at 64 MiB; neither is part of the production reader. Index build time is separate from validated index reuse. The worker includes startup, parsing, normalization and full fact transfer. Overall peak RSS includes these prototypes and is not a production-cache measurement. Models coverage remains explicit when the largest completed-request workload exceeds the default 100,000-request limit. Timings are observational and have no CI pass/fail threshold. See the [investigation and baseline](plans/dashboard-performance.md) for original scope and the [performance delivery report](validation/dashboard-performance-2026-11-08.md) for delivered behavior and remaining first-read limits.

## Offline model analytics

`tests/modelanalytics.test.ts` verifies duration-weighted TPS, TTFT statistics, independent eligibility counts, completion-time boundaries, historical model attribution, duplicate/conflicting facts, retries/restarts, gaps and bounded processing. It covers 1,200 requests from 1,200 sessions before any chart limits. CLI checks cover JSON/CSV filters and metadata, malformed records, invalid arguments and read-only operation. Package smoke checks the built core export and renderer-free installed analytics command. These checks do not certify genuine-provider timing or the planned analytics RPC/TUI screen.

## Terminal aggregate Models screen

`bun test tests/modelseries.test.ts tests/modelanalyticsserver.test.ts tests/dashboardmodels.test.ts tests/dashboardconnection.test.ts` covers weighted bucket calculations, eligibility, more than 500 requests/128 archived sessions, independent pagination, opaque cursor bounds/binding/expiry, archive caching, cancelled/shared scans, late responses, scalar privacy, capability fallback, filters, stale recovery, selection, resize and native renderer chart alignment. Existing CLI analytics tests continue to verify the same normalization and metric definitions.

The opt-in standalone PTY smoke now opens a native OpenCode client in an independent PTY, exercises Models charts and request details, compares aggregate statistics against raw-archive CLI calculations, verifies local metric/bucket navigation issues no analytics reads, and checks that dashboard exit leaves the native client alive. Native client output can contain provider content and is discarded; only scalar dashboard captures are eligible for retained failure diagnostics. Run with `GUARD_DASHBOARD_HOST=1` and `GUARD_DASHBOARD_BUN` pointing to Bun >=1.3.0, as described above. Set `GUARD_DASHBOARD_BINARY` to check another supported host.

`GUARD_PACKAGE_HOST=1` additionally checks the packed server's analytics RPC against 600 archived sessions absent from inventory, with observe/enforce registration and a different location rejected. `GUARD_PACKAGE_TERMINAL=1 GUARD_DASHBOARD_HOST=1` runs the expanded PTY against the installed CLI. Both probes use isolated server configuration and synthetic data; they do not certify genuine-provider timing.

## Compact native sidebar

`bun test tests/sidebar.test.ts tests/tuirender.test.tsx tests/statusformat.test.ts tests/tuistate.test.ts` covers compact default frames, narrow wrapping, history disclosure/continuity, completed-group eligibility, discovery changes, fold attention, and route-scoped Details statistics. The sidebar renderer fixture checks 39/35-column density and a 20-column fallback. `UPDATE_SIDEBAR_FRAME=1 bun --preload @opentui/solid/preload tests/fixtures/sidebar-host.tsx` updates the default golden frame intentionally.

The opt-in `GUARD_SYNTHETIC_TUI=1 bun scripts/metrics-server-live.ts` check expands sidebar History through its mouse control before capturing chart rectangles, including after remounts. `GUARD_SYNTHETIC_BINARY` selects a pinned host. Existing plateau, lower-reading and confirmed-compaction checks still apply; the default occupancy bar is not a substitute for trace-continuity evidence. See the [UX-07 delivery record](validation/sidebar-density-2026-11-06.md).

## Plain-language terminology

`bun test tests/panelformat.test.ts tests/statusformat.test.ts tests/sidebar.test.ts tests/tuirender.test.tsx tests/dashboardterminal.test.ts tests/charts.test.ts` covers shared measurement/lifecycle wording, confidence/scope independence, stale estimates, model/timestamp invalidation, all compaction phases, narrow exceptions and exact diagnostic preservation. Renderer checks reach readable explanations and raw codes by paging, retain full standalone snapshot fields and verify TPS/TTFT explanations. The ordinary sidebar fixture now measures 22 lines at 39 columns and 23 at 35 columns; update its golden frame only through the intentional command above.

Run the existing native and standalone synthetic-provider harnesses against an unchanged build. Native chart capture waits for scalar geometry and retains held-value/confirmed-compaction assertions; failure messages include only UI-presence markers. Standalone Details checks include the performance glossary and diagnostic heading. See the [UX-09 delivery record](validation/plain-language-terminology-2026-11-07.md) for 222-test results, both supported host versions, earlier failures and successful reruns. These checks do not certify genuine-provider accounting. Chart-error recovery is validated separately in the UX-10 section below.

## Chart failure and recovery

Run `bun test tests/historyclient.test.ts tests/historystate.test.ts tests/tuistate.test.ts tests/tuirender.test.tsx tests/dashboardconnection.test.ts tests/dashboardcontroller.test.ts tests/dashboardterminal.test.ts` for approved RPC error classification, receipt-time/range retention, coalesced retry, query/ownership changes, delayed settlement, timeout, disabled/empty results, and cleanup. The native renderer fixture checks failure presentation and refresh controls at 80×24, 40×20, and 20×12. Connection tests exercise structured SDK errors and generic HTTP failures with private-message canaries.

The synthetic-provider native and standalone PTY harnesses additionally inject a missing history service, a transient HTTP failure, and a delayed read that exceeds the deadline, then retry successfully. Native checks verify that missing capability pauses polling while monitor updates continue. Standalone request counters account for the production controller's periodic inventory refresh when checking metric/sample navigation; offline tests verify zero presentation-triggered reads deterministically. Test-only proxy fault controls are confined to these disposable harnesses. See [UX-10 validation](validation/chart-failure-recovery-2026-11-07.md) for commands, actual host results, and limitations.

The [0.5.0 release record](validation/release-0.5.0-2026-11-10.md) covers the standalone Orbit layout. The PTY driver selects sessions to inspect full model identities because the family rail can clip them, and scrolls Details past the metric panels to inspect snapshot fields. The normal offline command gives the exhaustive one-cell Models viewport test a 15-second per-test timeout; other default timeouts are unchanged.

The [0.6.0 release record](validation/release-0.6.0-2026-11-10.md) records default textual preservation, optional scalar verification fields and the corresponding package/host gates.

## Preservation host validation

Build first with `bun run build`, then run `bun run test:preservation-live /absolute/path/to/opencode` under Bun >=1.3.0. The harness requires local socket access and a disposable host environment; it supplies its own synthetic provider and credentials. It checks exact Unicode/multiline checkpoint text, metadata, repeated compaction, restart, assembled-context verification, pending tool continuation, above-target provider usage, generation failure/native fallback, and diagnostic canary exclusion. Run separately on 2.0.29 and 2.1.2. It never claims genuine-provider validation. See [results](validation/compaction-preservation.md).

## Experimental Desktop panel

`bun run typecheck` checks the window entry separately against the 2.6.6 GUI declarations. The server and TUI still use the 2.0.29 SDK. `bun test tests/gui.test.ts` exercises the shared monitor schema, snapshot fixture, occupancy calculation, selection changes, delayed reads and retry behavior. `bun test tests/guiview.test.ts` checks the rendered UI tree at 280 and 480 points with mocked Desktop controls, including stale estimates and failed refreshes. `bun run test:package` checks that the installed package resolves the manifest and contains the bundled entry without GUI development dependencies.

Run `bun test tests/guiwindow.test.ts` to exercise the window registration, panel callbacks, simulated Desktop signals and timer queue together. The test opens the panel once and checks a new child, nested activity, pressure changes, navigation, reconnection, late results and shutdown without using Refresh. It also checks the 128-ID RPC boundary and 256-session display bound.

### Desktop visual review

Run `bun run check:gui` for the isolated Desktop type check, GUI tests and static preview. For quick layout iterations, `bun run gui:preview` alone regenerates `.artifacts/gui-preview/index.html` with light and dark views. The columns simulate 280, 360 and 480 points. Compare the session family with nested and same-name agents, normal, near-trigger, crossed with pending admission, stale, suspended, unknown usage, loading, failed refresh and empty states.

Run `bun run gui:screenshots` to capture both galleries as `.artifacts/gui-preview/light.png` and `dark.png`. It requires Firefox on PATH or `GUI_BROWSER` set to its executable. The script uses an isolated temporary profile, synthetic data and local files. Copy any baseline images before rerunning. The HTML command leaves existing screenshots untouched.

The preview calls the real `renderPanel` through the same simulated host as the UI tests. The CSS approximates native layout, colors, fonts and icons. It does not exercise clicks, host permissions, scrolling or the native renderer. When adding controls, extend `scripts/gui-preview.ts` and `scripts/gui-preview.css` alongside the view. Inspect the rendered output for clipping, misleading emphasis and status distinctions that rely entirely on color.

### Native Desktop checks

Run `bun run test:gui-native /absolute/path/to/opencode-desktop` with a Desktop executable supporting Rune’s `busy-subagents` scene and a Vulkan adapter on Linux. A software adapter can be selected with `VK_DRIVER_FILES`. The harness isolates its home and plugin directory, runs `context-guard.show` through Desktop’s command service in a synthetic scene, waits four virtual seconds and checks the native UI tree for the family and updated readings without input. It saves `.artifacts/gui-preview/native.png`. The test entry in `gui/preview.ts` injects monitor results. This checks command dispatch and panel rendering. The window test checks slash registration. Neither test types into the composer. Desktop supplies the real session inventory, route, clock, signals and widgets. Only `gui/init.ts` ships.

This check exposed a route whose `App.Route().server` value differed from the key used for RPC. Use `Servers.Current()` and the routed session’s `serverId` to check ownership.

A disposable OpenCode 2.6.6 server returned valid monitor v2 results under `output` for root and child sessions on focus and refresh. This check substituted UI functions and an SDK bridge for Desktop. It exercised the built panel against unmeasured sessions. An earlier SDK probe timed out waiting for changed events. Desktop event delivery remains unverified.

A separate disposable 2.6.5 server check exercised the built panel on a real timer with a simulated Desktop session list and UI. After a child was created the next automatic RPC included it, and closing stopped reads. This does not verify which child sessions the native window exposes.

For a native check, install a local pack in a disposable Desktop workspace and enable the server plugin. Verify the following on Desktop 2.6.6.

1. Confirm discovery through `./gui-experimental`, the single `server-rpc` prompt, and the session launcher in wide and narrow windows.
2. Open an empty session. Check unknown usage, then compare a measured synthetic session with the TUI. Check the trigger, stale readings, pending compaction, and partial performance.
3. Switch sessions, directories and servers during a read. Close and reopen the tab. Check that no previous selection appears and **Refresh** reads the current session.
4. Disconnect during a read with enforcement suspended. Confirm the last known warning survives a failed retry for that selection. Reconnect and verify automatic recovery without touching Refresh. Check unavailable sessions and permission denial without printing server responses.
5. With the panel already open, start two agents and a nested child. Leave Refresh untouched. Watch status changes, usage, and agent removal. Open a child row, check the parent and sibling remain reachable, switch to another folder, and confirm unrelated sessions stay out of the tree. Close the tab and verify reads stop.
