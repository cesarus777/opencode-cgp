import { expect, mock, test } from "bun:test";
import type { Panel } from "../gui/panel.ts";
import { fixture } from "./snapshotfixture.ts";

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
type State = ReturnType<Panel["view"]>;
const {
  renderPanel,
}: {
  renderPanel(state: State, width: number, refresh: () => void): unknown;
} = await import(entry);

const selection = { server: "local", directory: "/one", sessionId: "root" };
const batch = fixture().store.read({ schemaVersion: 1, sessionIds: ["root"] });
const row = batch.upserts[0]!;
const state = {
  selection,
  loading: false,
  health: batch.health,
  generatedAt: batch.generatedAt,
  row,
};

function render(input: State, width: number) {
  const nodes: unknown[] = [];
  function visit(node: unknown) {
    if (Array.isArray(node)) node.forEach(visit);
    else if (
      node &&
      typeof node === "object" &&
      "kind" in node &&
      "args" in node
    ) {
      nodes.push(node);
      visit(node.args);
    }
  }
  visit(renderPanel(input, width, () => {}));
  return nodes;
}

test("Desktop adapts the occupancy display and preserves the trigger marker at both widths", () => {
  for (const [width, size] of [
    [280, 20],
    [480, 24],
  ] as const) {
    const nodes = render(state, width);
    expect(nodes).toContainEqual({
      kind: "text",
      args: ["12.5%", expect.objectContaining({ size })],
    });
    expect(nodes).toContainEqual({
      kind: "pill",
      args: [{ text: "Trigger crossed", tone: "danger" }],
    });
    expect(nodes).toContainEqual({
      kind: "col",
      args: [expect.objectContaining({ w: "12.5%", fill: "status-danger" })],
    });
    expect(nodes).toContainEqual({
      kind: "col",
      args: [expect.objectContaining({ w: 2, fill: "text-strong" })],
    });
  }
});

test("Desktop mutes stale estimates and removes the old reading on retry failure", () => {
  const health = {
    ...batch.health,
    enforcement: "suspended" as const,
    reasons: ["event-stream-gap"],
  };
  const stale = render(
    {
      ...state,
      health,
      generatedAt: batch.generatedAt + health.staleMs + 1,
      row: {
        ...row,
        measurement: { ...row.measurement!, confidence: "approximate" },
      },
    },
    280,
  );
  expect(stale).toContainEqual({
    kind: "pill",
    args: [{ text: "Stale", tone: "warning" }],
  });
  expect(stale).toContainEqual({
    kind: "text",
    args: ["≈12.5%", expect.anything()],
  });
  expect(stale).toContainEqual({
    kind: "col",
    args: [expect.objectContaining({ w: "12.5%", fill: "text-weak" })],
  });
  const failed = render(
    { selection, loading: false, health, error: "Monitor unavailable." },
    280,
  );
  expect(failed).toContainEqual({
    kind: "text",
    args: ["Last known enforcement", expect.anything()],
  });
  expect(failed).toContainEqual({
    kind: "pill",
    args: [{ text: "Suspended", tone: "danger" }],
  });
  expect(failed).not.toContainEqual({
    kind: "text",
    args: ["≈12.5%", expect.anything()],
  });
});
