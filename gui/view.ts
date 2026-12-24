import type host from "@opencode/ui";
import type { FamilyReading } from "./family.ts";
import {
  labels,
  formatReading,
  historySize,
  zoomSteps,
  type ChartLimit,
  type PanelAction,
  details,
  refreshSeconds,
  type Panel,
} from "./panel.ts";
import type { ContextSnapshot, MonitorHealth } from "../src/snapshot-types.ts";

const card = {
  w: "full",
  fill: "surface-1",
  border: "border-weak",
  radius: 8,
  pad: 12,
  gap: 8,
} as const;

const modes = {
  observing: { text: "Observing", tone: "accent" },
  available: { text: "Enforcing", tone: "success" },
  suspended: { text: "Suspended", tone: "danger" },
  disabled: { text: "Disabled" },
} as const;

const pressures = {
  crossed: { text: "Trigger crossed", tone: "danger", color: "status-danger" },
  near: { text: "Near trigger", tone: "warning", color: "status-warning" },
  normal: { text: "Normal", tone: "accent", color: "accent" },
  unknown: { text: "Unknown", tone: undefined, color: "text-weak" },
} as const;

type UI = typeof host;
function caption(ui: UI, text: string, color: host.Color = "text-weak") {
  return ui.text(text, { size: 12, color, wrap: true });
}

function heading(ui: UI, text: string) {
  return ui.text(text, { size: 13, weight: "semibold", color: "text-strong" });
}

type ChartWheel = (event: host.Event, zoom: (inward: boolean) => void) => void;
type PanelState = NonNullable<ReturnType<Panel["view"]>>;

function history(
  ui: UI,
  state: PanelState,
  dispatch: (action: PanelAction) => void,
  wheel?: ChartWheel,
) {
  const key = state.chart;
  if (!key) return null;
  const readings = (state.samples ?? []).flatMap((sample) => sample[key] ?? []);
  const limit = state.chartLimits?.[key] ?? historySize;
  const values = readings.slice(-limit);
  // Skip steps that would display the same points on a short history.
  const closer = zoomSteps.find((n) => n < values.length);
  const wider =
    zoomSteps.findLast((n) => n > limit && n < readings.length) ?? historySize;
  const ceiling = Math.max(key === "context" ? 100 : 1, ...readings);
  const zoom = (target: ChartLimit | undefined) => {
    if (target !== undefined && target !== limit)
      dispatch({ chart: key, limit: target });
  };
  const zoomButton = (
    id: string,
    text: string,
    label: string,
    target: ChartLimit | undefined,
  ) =>
    ui.button({
      key: id,
      text,
      label,
      help: label,
      size: "small",
      disabled: target === undefined || target === limit,
      onPress: () => zoom(target),
    });
  return ui.col({ w: "full", gap: 5, pad: 8, radius: 6, fill: "surface-2" }, [
    ui.row(
      { w: "full", justify: "between", align: "center", wrap: true, gap: 4 },
      [
        heading(ui, labels[key]),
        ui.button({
          text: "Hide",
          variant: "ghost",
          onPress: () => dispatch(key),
        }),
      ],
    ),
    values.length < 2
      ? caption(ui, "Waiting for more readings…", "text-strong")
      : ui.col({ w: "full", gap: 4 }, [
          ui.canvas(
            {
              key: "chart-zoom",
              w: "full",
              ...(wheel
                ? {
                    onScroll: (event) =>
                      wheel(event, (inward) => zoom(inward ? closer : wider)),
                  }
                : {}),
            },
            [
              ui.chart({
                kind: "line",
                w: "full",
                height: 100,
                range: [0, ceiling],
                series: [{ name: labels[key], values, color: "accent" }],
              }),
            ],
          ),
          caption(
            ui,
            "Min " +
              formatReading(key, Math.min(...values)) +
              " · Max " +
              formatReading(key, Math.max(...values)),
            "text-strong",
          ),
          ui.row(
            {
              w: "full",
              justify: "between",
              align: "center",
              wrap: true,
              gap: 4,
            },
            [
              caption(
                ui,
                limit === historySize
                  ? readings.length + " readings"
                  : "Last " + values.length + " of " + readings.length,
                "text-strong",
              ),
              ui.row({ align: "center", gap: 4 }, [
                zoomButton("zoom-out", "−", "Zoom out horizontally", wider),
                zoomButton("zoom-in", "+", "Zoom in horizontally", closer),
                zoomButton("zoom-all", "All", "Show all readings", historySize),
              ]),
            ],
          ),
        ]),
  ]);
}

function sessionCard(
  ui: UI,
  row: ContextSnapshot,
  now: number,
  health: MonitorHealth,
  narrow: boolean,
  state: PanelState,
  dispatch: (action: PanelAction) => void,
  wheel?: ChartWheel,
) {
  const d = details(row, now, health.staleMs);
  const percent = d.utilizationPercent;
  const { text, tone, color } = pressures[d.pressure];
  const estimate = row.measurement?.confidence === "approximate";
  return ui.frame(card, [
    ui.row({ w: "full", align: "center", gap: 8 }, [
      ui.col({ grow: 1, shrink: true, minW: 0, gap: 2 }, [
        ui.text(row.agent ?? row.model ?? "Session", {
          size: narrow ? 13 : 14,
          weight: "semibold",
          truncate: true,
        }),
        row.agent &&
          row.model &&
          ui.text(row.model, { size: 12, color: "text-weak", truncate: true }),
        ui.text(row.sessionId, {
          size: 11,
          mono: true,
          selectable: true,
          truncate: true,
          color: "text-weak",
        }),
      ]),
      ui.pill(
        d.stale
          ? { text: "Stale", tone: "warning" }
          : { text, ...(tone ? { tone } : {}) },
      ),
    ]),
    ui.divider(),
    ui.col(
      {
        key: "context",
        w: "full",
        gap: 8,
        hover: "surface-hover",
        onPress: () => dispatch("context"),
      },
      [
        ui.row({ w: "full", justify: "between" }, [
          caption(ui, "Input context"),
          caption(
            ui,
            state.chart === "context" ? "Hide chart ▴" : "Chart ▾",
            "accent",
          ),
        ]),
        ui.row(
          {
            align: "center",
            gap: 8,
            wrap: true,
            justify: "between",
            w: "full",
          },
          [
            ui.text(
              percent === undefined
                ? "Unknown"
                : (estimate ? "≈" : "") + percent.toFixed(1) + "%",
              { size: narrow ? 20 : 24, weight: "semibold", tabular: true },
            ),
            ui.col({ gap: 2 }, [
              ui.text(d.occupancy, { size: 12, mono: true, wrap: true }),
              d.remaining && caption(ui, d.remaining),
            ]),
          ],
        ),
        ui.col({ w: "full", h: 8, radius: 4, fill: "surface-3" }, [
          percent !== undefined &&
            ui.col({
              h: 8,
              w: `${Math.min(100, percent)}%`,
              radius: 4,
              fill: color,
            }),
          d.marker !== undefined &&
            ui.row({ pin: { left: 0, top: -3, right: 0 }, h: 14 }, [
              ui.spacer({ grow: d.marker }),
              ui.col({ w: 2, h: 14, fill: "text-strong" }),
              ui.spacer({ grow: 100 - d.marker }),
            ]),
        ]),
      ],
    ),
    ui.row({ w: "full", wrap: true, gap: 6, justify: "between" }, [
      ui.text("Trigger " + d.trigger, { size: 12, tabular: true, wrap: true }),
      d.distance && caption(ui, d.distance, color),
    ]),
    caption(ui, d.source, d.stale ? "status-warning" : "text-weak"),
    state.chart === "context" && history(ui, state, dispatch, wheel),
    ui.divider(),
    heading(ui, "Compaction"),
    caption(ui, d.compaction),
    ...(row.compaction.verification?.warnings ?? []).map((warning) =>
      caption(ui, warning.replaceAll("-", " "), "status-danger"),
    ),
    d.performanceStatus && ui.divider(),
    d.performanceStatus &&
      ui.row(
        {
          w: "full",
          key: "performance",
          justify: "between",
          align: "center",
          hover: "surface-hover",
          onPress: () => dispatch("performance"),
        },
        [
          heading(ui, "Performance"),
          caption(ui, state.expanded ? "Less ▴" : "Details ▾", "accent"),
        ],
      ),
    d.performanceStatus && caption(ui, d.performanceStatus),
    d.performance.length > 0 &&
      ui.row(
        { w: "full", gap: 6, wrap: true },
        d.performance
          .slice(0, state.expanded ? undefined : 3)
          .map((stat, index) =>
            ui.frame(
              {
                fill: "surface-2",
                key: stat.key,
                onPress: () => dispatch(stat.key),
                hover: "surface-hover",
                border: state.chart === stat.key ? "accent" : "border-weak",
                radius: 6,
                pad: 8,
                gap: 3,
                grow: 1,
                minW: index < 3 ? 68 : 104,
              },
              [
                ui.row({ w: "full", justify: "between", align: "center" }, [
                  ui.text(stat.label, {
                    size: 11,
                    color: "text-weak",
                    wrap: true,
                    shrink: true,
                  }),
                  ui.text(state.chart === stat.key ? "▴" : "▾", {
                    size: 11,
                    color: "accent",
                  }),
                ]),
                ui.text(stat.value, {
                  color:
                    stat.key === "liveTps" &&
                    row.performance?.pausedTps !== undefined
                      ? "text-weak"
                      : "text-strong",
                  size: 12,
                  tabular: true,
                  weight: "semibold",
                  wrap: true,
                }),
              ],
            ),
          ),
      ),
    state.chart &&
      state.chart !== "context" &&
      history(ui, state, dispatch, wheel),
    state.expanded &&
      row.performance &&
      ui.col({ w: "full", gap: 4 }, [
        caption(
          ui,
          "AVG · tokens/s excluding first-token waits and tool execution",
        ),
        caption(
          ui,
          `Decode · ${row.performance.decodeRequests ?? "—"}/${row.performance.completedRequests} requests · ${row.performance.decodeOutputTokens ?? "—"} tokens in ${row.performance.decodeDurationMs ?? "—"} ms`,
        ),
        caption(
          ui,
          `Model · ${row.performance.modelOutputTokens} tokens in ${row.performance.modelDurationMs} ms including TTFT`,
        ),
        caption(
          ui,
          `Session · ${row.performance.sessionOutputTokens ?? "—"} tokens · average includes idle and tools`,
        ),
        caption(
          ui,
          `Request · ${row.performance.requestOutputTokens ?? "~" + row.performance.estimatedOutputTokens.toFixed(1)} tokens · ${row.performance.charsPerToken?.toFixed(2) ?? "—"} chars/token`,
        ),
      ]),
  ]);
}

function familyCard(
  ui: UI,
  rows: FamilyReading[],
  current: string,
  omitted: number,
  open: (id: string) => void,
) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const name = row.agent ?? row.snapshot?.agent;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const running = rows.filter((r) => r.status === "Running").length;
  return ui.frame(card, [
    ui.row(
      { w: "full", align: "center", justify: "between", gap: 6, wrap: true },
      [
        heading(ui, "Session family · " + rows.length),
        caption(ui, running + " running", running ? "accent" : "text-weak"),
      ],
    ),
    ui.col(
      {
        w: "full",
        gap: 4,
        ...(rows.length > 4 ? { maxH: 300, scrollY: true } : {}),
      },
      rows.map(({ id, depth, status, agent, model, snapshot, usage }) => {
        const selected = id === current;
        const name = agent ?? snapshot?.agent;
        const percent = usage.utilizationPercent;
        const { color, text } = pressures[usage.pressure];
        const stale = usage.freshness === "stale";
        const label =
          percent === undefined
            ? "—"
            : (snapshot?.measurement?.confidence === "approximate" ? "≈" : "") +
              percent.toFixed(1) +
              "%";
        const phase = snapshot?.compaction.phase;
        const warning = snapshot?.compaction.verification?.warnings.length;
        const activity =
          phase && phase !== "idle"
            ? phase === "accepted"
              ? "Pending start"
              : phase.replaceAll("-", " ")
            : undefined;
        const pressure = stale
          ? "Stale"
          : !snapshot
            ? "Not monitored"
            : usage.pressure === "near" || usage.pressure === "crossed"
              ? text
              : undefined;
        const danger =
          status === "Failed" ||
          phase === "blocked" ||
          phase === "uncertain" ||
          !!warning;
        return ui.row(
          {
            key: id,
            w: "full",
            gap: 4,
            align: "center",
            radius: 6,
            fill: selected ? "surface-2" : "surface-1",
            hover: "surface-hover",
            onPress: () => open(id),
          },
          [
            depth > 0 &&
              ui.col({ w: Math.min(depth, 4) * 8, align: "end" }, [
                ui.text("↳", { size: 11, color: "text-weak" }),
              ]),
            ui.col({ grow: 1, shrink: true, minW: 0, gap: 3, pad: 5 }, [
              ui.row({ w: "full", gap: 6, align: "center" }, [
                ui.text((selected ? "● " : "") + (name ?? id), {
                  grow: 1,
                  minW: 0,
                  shrink: true,
                  truncate: true,
                  weight: "semibold",
                  size: 12,
                  color: selected ? "accent" : "text-strong",
                }),
                name &&
                  (counts.get(name) ?? 0) > 1 &&
                  ui.text(id.slice(-6), {
                    size: 10,
                    mono: true,
                    color: "text-weak",
                  }),
                ui.text(label, {
                  tabular: true,
                  weight: "semibold",
                  size: 12,
                  color: stale ? "status-warning" : color,
                }),
              ]),
              ui.row({ w: "full", gap: 6, align: "center" }, [
                ui.text(status, {
                  size: 11,
                  color: danger
                    ? "status-danger"
                    : status === "Running"
                      ? "accent"
                      : status === "Idle"
                        ? "text-weak"
                        : "status-warning",
                }),
                ui.text(model ?? snapshot?.model ?? "Model unknown", {
                  size: 11,
                  grow: 1,
                  minW: 0,
                  shrink: true,
                  truncate: true,
                  color: "text-weak",
                }),
              ]),
              ui.col({ w: "full", h: 4, radius: 2, fill: "surface-3" }, [
                percent !== undefined &&
                  ui.col({
                    h: 4,
                    w: `${Math.min(percent, 100)}%`,
                    radius: 2,
                    fill: color,
                  }),
              ]),
              (pressure || activity || !!warning) &&
                caption(
                  ui,
                  [
                    pressure,
                    activity,
                    warning ? "Verification warning" : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  danger ? "status-danger" : stale ? "status-warning" : color,
                ),
            ]),
          ],
        );
      }),
    ),
    omitted > 0 &&
      caption(
        ui,
        omitted + " additional sessions outside the display limit",
        "status-warning",
      ),
    caption(ui, "Select a session to open it."),
  ]);
}

export function renderPanel(
  ui: UI,
  state: ReturnType<Panel["view"]>,
  width: number,
  refresh: () => Promise<void> | undefined,
  open: (id: string) => void,
  dispatch: (action: PanelAction) => void,
  wheel?: ChartWheel,
) {
  const narrow = width < 340;
  const health = state?.health;
  const suspended = health?.enforcement === "suspended";
  return ui.col(
    { w: "full", pad: narrow ? 8 : 14, gap: 10, grow: 1, scrollY: true },
    [
      ui.row({ w: "full", align: "center", gap: 8, wrap: true }, [
        ui.icon("shield", { size: 18, color: "accent" }),
        ui.col({ gap: 1 }, [
          ui.text("Context Guard", {
            size: narrow ? 13 : 15,
            weight: "semibold",
          }),
          ui.text("Auto-refresh · " + refreshSeconds + "s", {
            size: 11,
            color: "text-weak",
          }),
        ]),
        ui.spacer({ grow: 1 }),
        ui.button({
          text: "Refresh",
          loading: !!state?.loading && state.generatedAt === undefined,
          onPress: refresh,
        }),
      ]),
      health &&
        ui.frame(
          { ...card, fill: suspended ? "status-warning-bg" : "surface-1" },
          [
            ui.row(
              {
                w: "full",
                justify: "between",
                align: "center",
                wrap: true,
                gap: 6,
              },
              [
                heading(
                  ui,
                  state.generatedAt === undefined
                    ? "Last known enforcement"
                    : "Enforcement",
                ),
                ui.pill(modes[health.enforcement]),
              ],
            ),
            ...health.reasons.map((reason) =>
              caption(
                ui,
                reason.replaceAll("-", " "),
                suspended ? "status-warning" : "text-weak",
              ),
            ),
          ],
        ),
      !state || (state.loading && !state.row && !state.error)
        ? ui.shimmer("Reading session…")
        : state.error
          ? ui.frame(card, [caption(ui, state.error, "status-warning")])
          : state.row && health && state.generatedAt !== undefined
            ? sessionCard(
                ui,
                state.row,
                state.generatedAt,
                health,
                narrow,
                state,
                dispatch,
                wheel,
              )
            : null,
      state?.family &&
        state.family.length > 1 &&
        familyCard(
          ui,
          state.family,
          state.selection.sessionId,
          state.omitted ?? 0,
          open,
        ),
    ],
  );
}
