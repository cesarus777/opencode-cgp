import type host from "@opencode/ui";
import type { Selection } from "./family.ts";
import { Panel, same, refreshSeconds } from "./panel.ts";
import { renderPanel } from "./view.ts";

export function setup(
  ctx: WindowContext,
  ui: typeof host,
  clock: Pick<TaskLibrary, "delay" | "cancel">,
  request?: ConstructorParameters<typeof Panel>[0],
) {
  const server = ctx.GetService("Server");
  const servers = ctx.GetService("Servers");
  const sessions = ctx.GetService("Sessions");
  const tabs = ctx.GetService("Tabs");
  const app = ctx.GetService("App");
  const layout = ctx.GetService("Layout");
  const signal = ctx.CreateSignal<[]>();
  const panel = new Panel(
    request ?? ((...args) => server.RpcAsync<unknown>(...args)),
    () => signal.Fire(),
    ({ directory, server, sessionId }) => {
      const listed = sessions.List({ server, directory });
      const routed = sessions.Get(sessionId, server) ?? sessions.Routed();
      return routed?.id === sessionId ? [...listed, routed] : listed;
    },
  );
  const select = ({ directory, sessionId }: PanelProps) => ({
    server: servers.Current() ?? "",
    directory,
    sessionId,
  });
  let active: Selection | undefined;
  let timer: TaskHandle | undefined;
  let wheel: { mode: "in" | "out" | "scroll"; timer: TaskHandle } | undefined;
  let pending = false;
  let disposed = false;
  function matches(s: Selection, route = app.Route()) {
    // RouteInfo.server can differ from the server key used by Sessions and RPC.
    const routed = sessions.Routed();
    return (
      !disposed &&
      route.kind === "session" &&
      route.sessionId === s.sessionId &&
      (route.directory === undefined || route.directory === s.directory) &&
      (!routed ||
        (routed.id === s.sessionId &&
          routed.serverId === s.server &&
          routed.directory === s.directory)) &&
      servers.Current() === s.server
    );
  }
  function cancel() {
    if (timer !== undefined) clock.cancel(timer);
    timer = undefined;
  }
  function resetWheel() {
    if (wheel) clock.cancel(wheel.timer);
    wheel = undefined;
  }
  function stop() {
    cancel();
    resetWheel();
    if (active) panel.close(active);
    active = undefined;
    pending = false;
  }
  function schedule(s: Selection, seconds: number) {
    cancel();
    timer = clock.delay(seconds, () => {
      if (active !== s) return;
      timer = undefined;
      const visibility = layout.PanelState("monitor", s.sessionId);
      if (!matches(s) || visibility === "closed" || visibility === "listed") {
        stop();
        return;
      }
      return read(s);
    });
  }
  async function read(s: Selection) {
    if (active !== s || !matches(s)) return;
    if (panel.view(s)?.loading) {
      pending = true;
      return;
    }
    cancel();
    pending = false;
    await panel.refresh(s);
    if (active !== s) return;
    if (!matches(s)) return stop();
    schedule(s, pending ? 0.35 : refreshSeconds);
  }
  function focus(props: PanelProps, defer = false) {
    const s = select(props);
    if (!matches(s)) return;
    if (active && same(active, s)) {
      if (!defer && !panel.view(active)?.loading) return read(active);
      return;
    }
    stop();
    active = s;
    if (defer) schedule(s, 0);
    else return read(s);
  }
  function changed() {
    if (!active || pending) return;
    pending = true;
    if (!panel.view(active)?.loading) schedule(active, 0.35);
  }
  const connections = [
    app.RouteChanged.Connect((route) => {
      if (active && !matches(active, route)) stop();
    }),
    sessions.Changed.Connect((session) => {
      if (
        !active ||
        session.serverId !== active.server ||
        session.directory !== active.directory
      )
        return;
      const rows = panel.view(active)?.family;
      if (
        !rows ||
        session.id === active.sessionId ||
        rows.some((row) => row.id === session.id || row.id === session.parentId)
      )
        changed();
    }),
    server.Connected.Connect((connected) => {
      if (!active) return;
      if (connected) return read(active);
      // Invalidate the in-flight owner before any late reply can repaint.
      active = { ...active };
      resetWheel();
      pending = false;
      panel.disconnect(active);
      schedule(active, refreshSeconds);
    }),
  ];
  ctx.Disposing.Connect(() => {
    disposed = true;
    stop();
    for (const connection of connections) connection.Disconnect();
  });
  ctx.AddCommand({
    id: "show",
    title: "Open Context Guard",
    description: "View context usage, compaction and subagent activity",
    section: "session",
    requiresSession: true,
    slash: { name: "context-guard" },
    run: () => layout.OpenPanel("monitor"),
  });
  ctx.AddPanel({
    id: "monitor",
    title: "Context Guard",
    icon: "shield",
    width: 380,
    description: "Live context and subagent activity",
    mobile: { title: "Context Guard", kind: "menu", order: 100 },
    onFocus: (props) => focus(props),
    onClose: (props) => {
      if (active && same(active, select(props))) stop();
    },
    render: (_, props) => {
      const selection = select(props);
      // Restored tabs can render before onFocus. Defer all reads outside render.
      if (props.active) focus(props, true);
      else if (active && same(active, selection)) stop();
      const owner = active;
      return renderPanel(
        ui,
        panel.view(selection),
        props.width,
        () => {
          if (owner && owner === active && same(owner, selection))
            return read(owner);
        },
        (sessionId) => {
          if (
            owner &&
            owner === active &&
            same(owner, selection) &&
            matches(owner) &&
            panel.view(owner)?.family?.some((member) => member.id === sessionId)
          ) {
            tabs.Open({ sessionId, server: owner.server });
          }
        },
        (action) => {
          if (
            owner &&
            owner === active &&
            same(owner, selection) &&
            matches(owner)
          )
            panel.dispatch(owner, action);
        },
        wheel?.mode === "scroll"
          ? undefined
          : ({ ctrl, dy }, zoom) => {
              if (!owner || owner !== active || !same(owner, selection) || !dy)
                return;
              // Desktop smooths a wheel notch into a burst of small deltas.
              // For plain scrolling, release the canvas so the panel gets the rest.
              const mode = !ctrl ? "scroll" : dy > 0 ? "in" : "out";
              if (wheel?.mode === mode) return;
              resetWheel();
              wheel = {
                mode,
                timer: clock.delay(0.2, () => {
                  wheel = undefined;
                  if (mode === "scroll") signal.Fire();
                }),
              };
              if (mode === "scroll") signal.Fire();
              else zoom(mode === "in");
            },
      );
    },
  });
}
