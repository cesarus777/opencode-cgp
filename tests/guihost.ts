import { mock } from "bun:test";
import type { Panel } from "../gui/panel.ts";
// Desktop supplies these constructors at runtime. Record their arguments so
// the test can inspect the actual tree without loading a window or server.
mock.module("@opencode/ui", () => ({
  default: new Proxy(
    {},
    {
      get:
        (_, kind) =>
        (...args: unknown[]) => ({ kind, args }),
    },
  ),
}));

// The host module declarations belong to the separate gui TypeScript project.
const entry = "../gui/view.ts";
export type State = ReturnType<Panel["view"]>;
export const {
  renderPanel,
}: {
  renderPanel(state: State, width: number, refresh: () => void): unknown;
} = await import(entry);
