import { expect, test } from "bun:test";
import { renderPanel, type State } from "./guihost.ts";
import { fixture } from "./snapshotfixture.ts";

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
  visit(
    renderPanel(
      input,
      width,
      () => {},
      () => {},
    ),
  );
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
    args: ["Last known mode · Auto-compaction paused", expect.anything()],
  });
  expect(stale).toContainEqual({
    kind: "text",
    args: ["Auto-compaction paused", expect.anything()],
  });
  expect(failed).not.toContainEqual({
    kind: "text",
    args: ["≈12.5%", expect.anything()],
  });
});

test("Desktop hides session identifiers, diagnostic text and idle compaction", () => {
  const nodes = render(
    { ...state, row: { ...row, sessionId: "ses_private" } },
    280,
  );
  const output = JSON.stringify(nodes);
  for (const text of [
    "ses_private",
    "Input context",
    "Chart",
    "remaining",
    " tokens",
    "Provider reported",
    "Trigger >=",
    "Compaction",
    "Enforcement",
  ])
    expect(output).not.toContain(text);
  expect(output).toContain("Monitor only");
  expect(output).toContain("100 / 800");
  expect(
    JSON.stringify(
      render(
        {
          ...state,
          row: { ...row, compaction: { ...row.compaction, phase: "accepted" } },
        },
        280,
      ),
    ),
  ).toContain("Compaction · Accepted · pending start");
});

test("Desktop keeps the performance overview before the first reading", () => {
  const { performance, ...unmeasured } = row;
  const nodes = render({ ...state, row: unmeasured }, 280);
  for (const label of ["Performance", "TPS", "AVG", "TTFT"]) {
    expect(nodes).toContainEqual({
      kind: "text",
      args: [label, expect.anything()],
    });
  }
  expect(
    nodes.filter(
      (node) =>
        node &&
        typeof node === "object" &&
        "kind" in node &&
        node.kind === "text" &&
        "args" in node &&
        Array.isArray(node.args) &&
        node.args[0] === "—",
    ),
  ).toHaveLength(3);
});
