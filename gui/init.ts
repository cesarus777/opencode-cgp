import plugin from "@opencode/plugin";
import ui from "@opencode/ui";
import { Panel, details } from "./panel.ts";

export default plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server");
  const servers = ctx.GetService("Servers");
  const signal = ctx.CreateSignal<[]>();
  const panel = new Panel(
    (...args) => server.RpcAsync<unknown>(...args),
    () => signal.Fire(),
  );
  const select = ({
    directory,
    sessionId,
  }: {
    directory: string;
    sessionId: string;
  }) => ({ server: servers.Current() ?? "", directory, sessionId });
  const app = ctx.GetService("App");
  app.RouteChanged.Connect((route) => panel.navigate(route));
  ctx.AddPanel({
    id: "monitor",
    title: "Context Guard",
    description: "Session context and compaction",
    mobile: { title: "Context Guard", kind: "menu", order: 100 },
    onFocus: (props) => panel.refresh(select(props)),
    onClose: (props) => panel.close(select(props)),
    render: (_, props) => {
      const selection = select(props);
      const state = panel.view(selection);
      const health = state?.health;
      const d =
        state?.row && health && state.generatedAt !== undefined
          ? details(state.row, state.generatedAt, health.staleMs)
          : undefined;
      const heading = (text: string) =>
        ui.text(text, { weight: "semibold", color: "text-strong" });
      const muted = (text: string) =>
        ui.text(text, { color: "text-weak", size: 12 });
      const percent = d?.utilizationPercent;
      return ui.col({ pad: 16, gap: 12, grow: 1, scrollY: true }, [
        ui.row({ align: "center", gap: 8 }, [
          heading("Context Guard"),
          ui.spacer({ grow: 1 }),
          ui.button({
            text: "Refresh",
            loading: state?.loading ?? false,
            onPress: () => {
              const route = app.Route();
              if (
                servers.Current() !== selection.server ||
                route.sessionId !== selection.sessionId ||
                (route.directory !== undefined &&
                  route.directory !== selection.directory)
              )
                return;
              return panel.refresh(selection);
            },
          }),
        ]),
        health &&
          ui.col(
            {
              gap: 4,
              pad: 10,
              radius: 8,
              fill:
                health.enforcement === "suspended"
                  ? "status-warning-bg"
                  : "surface-1",
            },
            [
              heading(
                (state.generatedAt === undefined
                  ? "Last known enforcement"
                  : "Enforcement") +
                  " · " +
                  health.enforcement,
              ),
              ...health.reasons.map((reason) =>
                muted(reason.replaceAll("-", " ")),
              ),
            ],
          ),
        !state
          ? muted("Refresh to read this session.")
          : state.loading
            ? ui.shimmer("Reading session…")
            : state.error
              ? ui.text(state.error)
              : null,
        d &&
          ui.col({ gap: 8 }, [
            muted("Input context at last refresh"),
            ui.text(
              percent === undefined ? "Unknown" : percent.toFixed(1) + "%",
              { size: 28, weight: "semibold", tabular: true },
            ),
            ui.text(d.occupancy, { tabular: true }),
            d.remaining && muted(d.remaining),
            ui.col({ h: 8, radius: 4, fill: "surface-3" }, [
              percent !== undefined &&
                ui.col({
                  h: 8,
                  w: `${Math.min(100, percent)}%`,
                  radius: 4,
                  fill: d.stale ? "text-weak" : "accent",
                }),
              d.marker !== undefined &&
                ui.row({ pin: { left: 0, top: -3, right: 0 }, h: 14 }, [
                  ui.spacer({ grow: d.marker }),
                  ui.col({ w: 2, h: 14, fill: "text-strong" }),
                  ui.spacer({ grow: 100 - d.marker }),
                ]),
            ]),
            ui.text(d.source, {
              color: d.stale ? "status-warning" : "text-weak",
            }),
            ui.divider(),
            heading("Policy trigger"),
            ui.text(d.trigger),
            heading("Compaction"),
            ui.text(d.compaction),
            d.performance.length > 0 && heading("Performance"),
            ...d.performance.map((line) => ui.text(line, { tabular: true })),
          ]),
      ]);
    },
  });
});
