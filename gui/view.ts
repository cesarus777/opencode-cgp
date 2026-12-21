import ui from "@opencode/ui";
import { details, type Panel } from "./panel.ts";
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

function caption(text: string, color: ui.Color = "text-weak") {
  return ui.text(text, { size: 12, color, wrap: true });
}

function heading(text: string) {
  return ui.text(text, { size: 13, weight: "semibold", color: "text-strong" });
}

function sessionCard(
  row: ContextSnapshot,
  now: number,
  health: MonitorHealth,
  narrow: boolean,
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
    caption("Input context at last refresh"),
    ui.row(
      { align: "center", gap: 8, wrap: true, justify: "between", w: "full" },
      [
        ui.text(
          percent === undefined
            ? "Unknown"
            : (estimate ? "≈" : "") + percent.toFixed(1) + "%",
          { size: narrow ? 20 : 24, weight: "semibold", tabular: true },
        ),
        ui.col({ gap: 2 }, [
          ui.text(d.occupancy, { size: 12, mono: true, wrap: true }),
          d.remaining && caption(d.remaining),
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
    ui.row({ w: "full", wrap: true, gap: 6, justify: "between" }, [
      ui.text("Trigger " + d.trigger, { size: 12, tabular: true, wrap: true }),
      d.distance && caption(d.distance, color),
    ]),
    caption(d.source, d.stale ? "status-warning" : "text-weak"),
    ui.divider(),
    heading("Compaction"),
    caption(d.compaction),
    ...(row.compaction.verification?.warnings ?? []).map((warning) =>
      caption(warning.replaceAll("-", " "), "status-danger"),
    ),
    d.performanceStatus && ui.divider(),
    d.performanceStatus && heading("Performance"),
    d.performanceStatus && caption(d.performanceStatus),
    d.performance.length > 0 &&
      ui.row(
        { w: "full", gap: 6, wrap: true },
        d.performance.map((stat) =>
          ui.frame(
            {
              fill: "surface-2",
              border: "border-weak",
              radius: 6,
              pad: 8,
              gap: 3,
              grow: 1,
              minW: 104,
            },
            [
              ui.text(stat.label, { size: 11, color: "text-weak" }),
              ui.text(stat.value, {
                size: 12,
                tabular: true,
                weight: "semibold",
                wrap: true,
              }),
            ],
          ),
        ),
      ),
  ]);
}

export function renderPanel(
  state: ReturnType<Panel["view"]>,
  width: number,
  refresh: () => Promise<void> | undefined,
) {
  const narrow = width < 340;
  const health = state?.health;
  const suspended = health?.enforcement === "suspended";
  return ui.col(
    { w: "full", pad: narrow ? 8 : 14, gap: 10, grow: 1, scrollY: true },
    [
      ui.row({ w: "full", align: "center", gap: 8, wrap: true }, [
        ui.icon("shield", { size: 18, color: "accent" }),
        ui.text("Context Guard", {
          size: narrow ? 13 : 15,
          weight: "semibold",
        }),
        ui.spacer({ grow: 1 }),
        ui.button({
          text: "Refresh",
          loading: state?.loading ?? false,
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
                  state.generatedAt === undefined
                    ? "Last known enforcement"
                    : "Enforcement",
                ),
                ui.pill(modes[health.enforcement]),
              ],
            ),
            ...health.reasons.map((reason) =>
              caption(
                reason.replaceAll("-", " "),
                suspended ? "status-warning" : "text-weak",
              ),
            ),
          ],
        ),
      !state
        ? ui.frame(card, [caption("Refresh to read this session.")])
        : state.loading
          ? ui.shimmer("Reading session…")
          : state.error
            ? ui.frame(card, [caption(state.error, "status-warning")])
            : state.row && health && state.generatedAt !== undefined
              ? sessionCard(state.row, state.generatedAt, health, narrow)
              : null,
    ],
  );
}
