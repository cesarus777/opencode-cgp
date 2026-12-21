import plugin from "@opencode/plugin";
import { renderPanel } from "./view.ts";
import { Panel } from "./panel.ts";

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
      return renderPanel(panel.view(selection), props.width, () => {
        const route = app.Route();
        if (
          servers.Current() !== selection.server ||
          route.sessionId !== selection.sessionId ||
          (route.directory !== undefined &&
            route.directory !== selection.directory)
        )
          return;
        return panel.refresh(selection);
      });
    },
  });
});
