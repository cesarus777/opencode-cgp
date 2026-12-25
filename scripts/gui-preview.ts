import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { renderPanel, type State } from "../tests/guihost.ts";
import { Panel } from "../gui/panel.ts";
import { fixture } from "../tests/snapshotfixture.ts";
import { record } from "../src/monitor-schema.ts";

const batch = fixture().store.read({ schemaVersion: 1, sessionIds: ["root"] });
const base = batch.upserts[0]!;
const selection = {
  server: "local",
  directory: "/preview",
  sessionId: "session_0123456789abcdefghijklmnopqrstuvwxyz",
};
const health = batch.health;
const suspended = {
  ...health,
  enforcement: "suspended" as const,
  reasons: ["event-stream-gap"],
};
function measured(tokens: number): NonNullable<State> {
  return {
    selection,
    loading: false,
    health,
    generatedAt: batch.generatedAt,
    row: {
      ...base,
      sessionId: selection.sessionId,
      agent: "Workspace reviewer with a long agent name",
      capacityTokens: 128000,
      policy: {
        ...base.policy,
        triggerTokens: 100000,
        crossed: tokens >= 100000,
      },
      measurement: { ...base.measurement!, tokens },
      performance: {
        sessionCreatedAt: 0,
        observedSince: 0,
        at: 1000,
        status: "streaming",
        partial: true,
        estimatedOutputTokens: 68,
        modelOutputTokens: 54,
        modelDurationMs: 900,
        completedRequests: 1,
        tokenSource: "estimated",
        liveTps: 43.5,
        averageDecodeTps: 47.2,
        latestDecodeTps: 48,
        latestRequestTps: 38,
        averageModelTps: 40,
        averageSessionTps: 39,
        ttftMs: 1044,
      },
    },
  };
}
const crossed = measured(101240);
const stale = measured(96300);
const { measurement: unused, ...unknownRow } = base;
// Exercise the same inventory selection, read validation and metrics as the window.
const members = [
  { id: selection.sessionId, agent: "Workspace reviewer", busy: true },
  {
    id: "session-explore",
    parentId: selection.sessionId,
    agent: "Explore",
    busy: true,
  },
  {
    id: "session-audit",
    parentId: "session-explore",
    agent: "Audit",
    busy: false,
  },
  {
    id: "session-test",
    parentId: selection.sessionId,
    agent: "Explore",
    busy: true,
  },
];
const familyPanel = new Panel(
  async () => ({
    ok: true,
    status: 200,
    json: {
      ...batch,
      upserts: members.slice(0, 3).map((item, i) => ({
        ...measured([46200, 93750, 102400][i] ?? 0).row!,
        sessionId: item.id,
        agent: item.agent,
      })),
      unavailable: [{ sessionId: "session-test", reason: "not-monitored" }],
    },
  }),
  () => {},
  () =>
    members.map((item) => ({
      ...item,
      serverId: selection.server,
      directory: selection.directory,
      modelId: "local/model",
    })),
);
await familyPanel.refresh(selection);
if (familyPanel.view(selection)?.family?.length !== members.length)
  throw new Error("Incomplete Desktop family preview");
const chart: NonNullable<State> = {
  ...measured(46200),
  charts: ["liveTps"],
  samples: [12, 19, 32, 36, 32, 30, 35, 38, 31, 40, 39, 43.5].map(
    (liveTps) => ({ liveTps }),
  ),
};
const multipleCharts: NonNullable<State> = {
  ...measured(46200),
  charts: ["context", "liveTps", "ttftMs"],
  samples: [12, 14, 18, 17, 21, 24, 23, 26].map((liveTps, i) => ({
    context: 6 + i,
    liveTps,
    ttftMs: 900 + i * 40,
  })),
};
const cases: Record<string, State> = {
  family: familyPanel.view(selection),
  normal: measured(73262),
  performance: { ...measured(46200), expanded: true },
  chart,
  multiple: multipleCharts,
  zoomed: { ...chart, chartLimits: { liveTps: 4 } },
  near: measured(93500),
  crossed: {
    ...crossed,
    row: {
      ...crossed.row!,
      compaction: { ...base.compaction, phase: "accepted" },
    },
  },
  stale: {
    ...stale,
    generatedAt: batch.generatedAt + health.staleMs + 1,
    row: {
      ...stale.row!,
      measurement: { ...stale.row!.measurement!, confidence: "approximate" },
    },
  },
  suspended: { ...crossed, health: suspended },
  unknown: {
    selection,
    loading: false,
    health,
    generatedAt: batch.generatedAt,
    row: {
      ...unknownRow,
      sessionId: selection.sessionId,
      capacityTokens: 128000,
      policy: { ...base.policy, triggerTokens: 100000, crossed: false },
    },
  },
  loading: { selection, loading: true },
  unavailable: {
    selection,
    loading: false,
    health: suspended,
    error: "Monitor unavailable. Retrying automatically.",
  },
  empty: undefined,
};

const escape = (value: unknown) => Bun.escapeHTML(String(value));
const tags = [
  "canvas",
  "chart",
  "row",
  "col",
  "frame",
  "text",
  "button",
  "pill",
  "spacer",
  "icon",
  "divider",
  "shimmer",
];
function html(node: unknown): string {
  if (node === undefined || node === null || node === false) return "";
  if (Array.isArray(node)) return node.map(html).join("");
  if (
    !record(node) ||
    typeof node.kind !== "string" ||
    !tags.includes(node.kind) ||
    !Array.isArray(node.args)
  )
    throw new Error(
      "Unsupported Desktop node: " +
        (record(node) ? String(node.kind) : typeof node),
    );
  const { kind, args } = node;
  const label = ["text", "icon", "shimmer"].includes(kind);
  const props: unknown = args[label ? 1 : 0];
  const p = record(props) ? props : {};
  if (kind === "chart") {
    const series: unknown = Array.isArray(p.series) && p.series[0];
    if (
      !record(series) ||
      !Array.isArray(series.values) ||
      !Array.isArray(p.range)
    )
      throw new Error("Expected a single chart series and range");
    const values = series.values;
    const ceiling = Number(p.range[1]);
    const points = values.map((v, i) =>
      [(100 * i) / (values.length - 1), 100 - (Number(v) * 100) / ceiling].join(
        ",",
      ),
    );
    return `<svg width="100%" height="${escape(p.height)}" viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points="${points.join(" ")}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
  }
  const css: string[] = [];
  for (const [key, property] of Object.entries({
    w: "width",
    h: "height",
    pad: "padding",
    gap: "gap",
    radius: "border-radius",
    size: "font-size",
    minW: "min-width",
    maxH: "max-height",
  })) {
    const value = p[key];
    if (typeof value === "number") css.push(property + ":" + value + "px");
    else if (value === "full") css.push(property + ":100%");
    else if (typeof value === "string" && /^[0-9.]+%$/.test(value))
      css.push(property + ":" + value);
  }
  if (typeof p.grow === "number") css.push("flex-grow:" + p.grow);
  if (record(p.pin)) {
    css.push("position:absolute");
    for (const edge of ["left", "right", "top", "bottom"])
      if (typeof p.pin[edge] === "number")
        css.push(edge + ":" + p.pin[edge] + "px");
  }
  if (p.align === "end") css.push("align-items:flex-end");
  if (p.align === "center") css.push("align-items:center");
  if (p.justify === "between") css.push("justify-content:space-between");
  if (p.scrollY && p.maxH) css.push("overflow-y:auto");
  if (p.wrap) css.push("flex-wrap:wrap");
  if (p.truncate)
    css.push("white-space:nowrap;overflow:hidden;text-overflow:ellipsis");
  if (p.weight === "semibold") css.push("font-weight:600");
  if (p.tabular) css.push("font-variant-numeric:tabular-nums");
  if (p.mono) css.push("font-family:monospace");
  if (p.shrink) css.push("flex-shrink:1");
  if (p.disabled) css.push("opacity:0.5");
  if (p.border) css.push("border:1px solid var(--" + p.border + ")");
  if (p.fill) css.push("background:var(--" + p.fill + ")");
  if (p.color) css.push("color:var(--" + p.color + ")");
  if (p.tone)
    css.push(
      "color:var(--" +
        (p.tone === "accent" ? "accent" : "status-" + p.tone) +
        ")",
    );
  const body =
    kind === "icon"
      ? "⛨"
      : label
        ? escape(args[0])
        : p.text
          ? escape(p.text)
          : html(args[1]);
  return `<div class="${kind}" style="${escape(css.join(";"))}">${body}</div>`;
}

const widths = [280, 360, 480];
const output = resolve(".artifacts/gui-preview");
const styles = await Bun.file(join(import.meta.dir, "gui-preview.css")).text();
const documentFor = (content: string) =>
  `<!doctype html><meta charset="utf-8"><title>Context Guard · simulated Desktop</title><style>${styles}</style>${content}`;
await mkdir(output, { recursive: true });
const pages: string[] = [];
for (const [name, state] of Object.entries(cases)) {
  const panels = widths
    .map(
      (width) =>
        `<article style="width:${width}px"><header>${name} · ${width} pt</header>${html(
          renderPanel(
            state,
            width,
            () => {},
            () => {},
          ),
        )}</article>`,
    )
    .join("");
  pages.push(`<section>${panels}</section>`);
}
const gallery = pages.join("");
await Bun.write(
  join(output, "index.html"),
  documentFor(
    `<nav>Simulated Desktop · <a href="light.html">Light</a> · <a href="dark.html">Dark</a></nav>${gallery}`,
  ),
);
const themes = ["light", "dark"];
for (const theme of themes) {
  await Bun.write(
    join(output, theme + ".html"),
    documentFor(`<main class="${theme}">${gallery}</main>`),
  );
}
console.log("Simulated Desktop preview:", join(output, "index.html"));

if (process.argv.includes("--screenshots")) {
  const browser = process.env.GUI_BROWSER || Bun.which("firefox");
  if (!browser) throw new Error("Set GUI_BROWSER to a Firefox executable");
  const profile = await mkdtemp(join(tmpdir(), "cgp-preview-"));
  try {
    for (const theme of themes) {
      const page = join(output, theme + ".html");

      const file = join(output, theme + ".png");
      await rm(file, { force: true });
      const child = Bun.spawn(
        [
          browser,
          "--headless",
          "--no-remote",
          "--profile",
          profile,
          "--window-size",
          "1200",
          "--screenshot",
          file,
          pathToFileURL(page).href,
        ],
        { stderr: "inherit", stdout: "inherit" },
      );
      const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
      try {
        if ((await child.exited) !== 0 || !(await Bun.file(file).exists()))
          throw new Error("Screenshot failed");
      } finally {
        clearTimeout(timer);
      }
      console.log(file);
    }
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
}
