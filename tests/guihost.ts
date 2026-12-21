import type { Panel } from "../gui/panel.ts";

// Supply only the UI constructors. No global module mocking or host SDK needed.
export const controls = new Proxy(
  {},
  {
    get:
      (_, kind) =>
      (...args: unknown[]) => ({ kind, args }),
  },
);

// The host module declarations belong to the separate gui TypeScript project.
const entry = "../gui/view.ts";
export type State = ReturnType<Panel["view"]>;
type Render = (
  state: State,
  width: number,
  refresh: () => void,
  open: (id: string) => void,
) => unknown;
const view: {
  renderPanel(ui: typeof controls, ...args: Parameters<Render>): unknown;
} = await import(entry);
export const renderPanel: Render = (...args) =>
  view.renderPanel(controls, ...args);
