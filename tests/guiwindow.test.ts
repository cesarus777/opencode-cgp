import { expect, test } from "bun:test";
import { controls } from "./guihost.ts";
import type { DesktopSession } from "../gui/family.ts";
import { family } from "../gui/family.ts";
import { fixture } from "./snapshotfixture.ts";
import { record } from "../src/monitor-schema.ts";

const entry = "../gui/window.ts";
const { setup }: { setup(ctx: unknown, ui: unknown, clock: unknown): void } =
  await import(entry);
const selection = { sessionId: "root", server: "local", directory: "/one" };
const batch = fixture().store.read({ schemaVersion: 1, sessionIds: ["root"] });
function member(id: string, parentId?: string): DesktopSession {
  return {
    id,
    agent: id + "-agent",
    serverId: "local",
    directory: "/one",
    busy: true,
    ...(parentId ? { parentId } : {}),
  };
}
function signal<T>() {
  const callbacks = new Set<(value: T) => void>();
  return {
    Connect(fn: (value: T) => void) {
      callbacks.add(fn);
      return { Disconnect: () => callbacks.delete(fn) };
    },
    fire(value: T) {
      for (const fn of callbacks) fn(value);
    },
  };
}

function harness() {
  const changed = signal<DesktopSession>();
  const routeChanged = signal<typeof route>();
  const connected = signal<boolean>();
  const disposing = signal<void>();
  const route = { ...selection, kind: "session" };
  const sessions = [member("root")];
  const calls: string[][] = [];
  const opened: unknown[] = [];
  const timers = new Map<
    number,
    { seconds: number; run: () => void | Promise<void> }
  >();
  let seq = 0;
  const options = {
    tokens: 100,
    liveTps: 0,
    offline: false,
    visibility: "visible",
    redraws: 0,
    wait: Promise.resolve(),
  };
  interface Command {
    id: string;
    title: string;
    requiresSession: boolean;
    slash: { name: string };
    run(): void;
  }
  let command: Command;
  let focused: Promise<void> | undefined;
  const services = {
    Sessions: {
      Changed: changed,
      List: ({ server, directory }: typeof selection) => {
        expect(server).toBe(route.server);
        expect(directory).toBe(route.directory);
        return sessions;
      },
      Get: (id: string) => sessions.find((s) => s.id === id),
      Routed: () => sessions.find((s) => s.id === route.sessionId),
    },
    Tabs: { Open: (spec: unknown) => opened.push(spec) },
    // The native busy-subagents scene uses a route label distinct from the server key.
    App: {
      Route: () => ({ ...route, server: "route-label" }),
      RouteChanged: routeChanged,
    },
    Layout: {
      PanelState: () => options.visibility,
      OpenPanel(id: string) {
        expect(id).toBe(spec.id);
        focused = spec.onFocus(props());
      },
    },
    Servers: { Current: () => route.server },
    Server: {
      Connected: connected,
      async RpcAsync(
        rpc: string,
        method: string,
        input: { sessionIds: string[] },
        where: typeof selection,
      ) {
        expect([rpc, method, where.server, where.directory]).toEqual([
          "context-guard.monitor.v2",
          "read",
          route.server,
          route.directory,
        ]);
        calls.push(input.sessionIds);
        await options.wait;
        if (options.offline) throw new Error("private");
        const row = batch.upserts[0]!;
        return {
          ok: true,
          status: 200,
          json: {
            output: {
              ...batch,
              upserts: input.sessionIds
                .filter((id) => id !== "unmeasured")
                .map((sessionId) => ({
                  ...row,
                  sessionId,
                  performance: {
                    observedSince: 0,
                    at: 1,
                    sessionCreatedAt: 0,
                    status: "streaming",
                    partial: true,
                    estimatedOutputTokens: 0,
                    modelOutputTokens: 0,
                    modelDurationMs: 0,
                    completedRequests: 0,
                    tokenSource: "estimated",
                    liveTps: options.liveTps,
                    ttftMs: 100,
                  },
                  measurement: {
                    ...row.measurement!,
                    tokens: sessionId === "root" ? 100 : options.tokens,
                  },
                })),
              unavailable: input.sessionIds
                .filter((id) => id === "unmeasured")
                .map((sessionId) => ({ sessionId, reason: "not-monitored" })),
            },
          },
        };
      },
    },
  };
  const props = () => ({ ...route, active: true, width: 280 });
  type Props = ReturnType<typeof props>;
  interface Spec {
    id: string;
    onFocus(p: Props): Promise<void> | undefined;
    onClose(p: Props): void;
    render(view: unknown, p: Props): unknown;
  }
  let spec: Spec;
  setup(
    {
      GetService: (name: keyof typeof services) => services[name],
      CreateSignal: () => ({
        Fire() {
          options.redraws++;
        },
      }),
      Disposing: disposing,
      AddCommand: (c: Command) => {
        command = c;
      },
      AddPanel: (p: Spec) => {
        spec = p;
      },
    },
    controls,
    {
      delay(seconds: number, run: () => void) {
        timers.set(++seq, { seconds, run });
        return seq;
      },
      cancel(key: number) {
        timers.delete(key);
      },
    },
  );
  function render(active = true) {
    return spec.render({}, { ...props(), active });
  }
  return {
    changed,
    connected,
    disposing,
    route,
    routeChanged,
    sessions,
    options,
    calls,
    opened,
    timers,
    get command() {
      return command;
    },
    invoke() {
      command.run();
      return focused;
    },
    focus: () => spec.onFocus(props()),
    close: () => spec.onClose(props()),
    render,
    text: () => JSON.stringify(render()),
    async tick(seconds: number) {
      expect(timers.size).toBe(1);
      for (const [key, timer] of timers) {
        timers.delete(key);
        expect(timer.seconds).toBe(seconds);
        await timer.run();
        return;
      }
    },
  };
}

function findHandler(tree: unknown, key: string, name: "onPress" | "onScroll") {
  let handler: ((event?: unknown) => void) | undefined;
  function visit(value: unknown) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (record(value)) {
      const fn = value[name];
      if (value.key === key && typeof fn === "function")
        handler = (event) => fn(event);
      else Object.values(value).forEach(visit);
    }
  }
  visit(tree);
  if (!handler) throw new Error(`Missing ${name} on ${key}`);
  return handler;
}

function findPress(tree: unknown, key: string) {
  return findHandler(tree, key, "onPress");
}

test("Desktop slash and palette command focus the routed session with one refresh timer", async () => {
  const h = harness();
  expect(h.command).toMatchObject({
    id: "show",
    title: "Open Context Guard",
    requiresSession: true,
    slash: { name: "context-guard" },
  });
  expect(h.calls).toHaveLength(0);
  await h.invoke();
  expect(h.calls).toEqual([["root"]]);
  await h.invoke();
  await h.tick(3);
  h.close();
  expect(h.timers.size).toBe(0);
  h.sessions.push(member("child", "root"));
  h.route.sessionId = "child";
  h.routeChanged.fire(h.route);
  h.options.tokens = 400;
  await h.invoke();
  expect(h.text()).toContain("400 / 800");
  expect(h.calls.at(-1)).toEqual(["root", "child"]);
  expect(h.opened).toHaveLength(0);
  h.close();
  expect(h.timers.size).toBe(0);
});

test("Desktop follows nested agents and changing measurements without pressing Refresh", async () => {
  const h = harness();
  await h.focus();
  expect(h.calls).toEqual([["root"]]);
  expect(h.text()).not.toContain("Session family");
  const child = member("child", "root");
  h.sessions.push(
    child,
    member("nested", "child"),
    member("sibling", "root"),
    member("unmeasured", "root"),
    member("unrelated"),
    { ...member("foreign", "root"), serverId: "other" },
    { ...member("remote", "root"), directory: "/two" },
  );
  for (let i = 0; i < 20; i++) h.changed.fire(child);
  const redraws = h.options.redraws;
  await h.tick(0.35);
  expect(h.options.redraws).toBeGreaterThan(redraws);
  expect(h.calls[1]).toEqual([
    "root",
    "child",
    "nested",
    "sibling",
    "unmeasured",
  ]);
  expect(h.text()).toContain("nested-agent");
  expect(h.text()).toMatch(/Performance.*Session family · 5/);
  expect(h.text()).toContain("Not monitored");
  expect(h.text()).not.toContain("foreign");
  h.options.tokens = 400;
  child.status = "waiting-permission";
  await h.tick(3);
  expect(h.text()).toContain("50.0%");
  expect(h.text()).toContain("Permission needed");
  const open = findPress(h.render(), "nested");
  open();
  expect(h.opened).toEqual([{ sessionId: "nested", server: "local" }]);
  h.route.sessionId = "child";
  h.routeChanged.fire(h.route);
  open();
  expect(h.opened).toHaveLength(1);
  expect(h.timers.size).toBe(0);
  h.render();
  await h.tick(0);
  expect(h.text()).toContain("sibling-agent");
  expect(h.text()).toContain("root-agent");
  h.sessions.splice(2, 1);
  await h.tick(3);
  expect(h.text()).not.toContain("nested-agent");
});

test("Desktop serializes changes during reads, retries and drops late responses after close", async () => {
  const h = harness();
  await h.focus();
  const gate = Promise.withResolvers<void>();
  h.options.wait = gate.promise;
  const poll = h.tick(3);
  expect(h.text()).toContain("12.5%");
  expect(h.text()).not.toContain("Reading session");
  h.changed.fire(member("root"));
  h.changed.fire(member("root"));
  expect(h.timers.size).toBe(0);
  gate.resolve();
  await poll;
  h.options.offline = true;
  await h.tick(0.35);
  expect(h.text()).toContain("Retrying automatically");
  expect(h.text()).not.toContain("12.5%");
  h.options.offline = false;
  await h.tick(3);
  expect(h.text()).toContain("12.5%");
  const late = h.tick(3);
  h.close();
  const count = h.options.redraws;
  await late;
  h.changed.fire(member("root"));
  h.connected.fire(true);
  expect(h.options.redraws).toBe(count);
  expect(h.timers.size).toBe(0);
  expect(h.calls).toHaveLength(5);
});

test("Desktop bounds family reads and stops when hidden or disposed", async () => {
  const h = harness();
  for (let i = 0; i < 300; i++) h.sessions.push(member("agent" + i, "root"));
  h.route.sessionId = "agent299";
  await h.focus();
  expect(h.calls.map((page) => page.length)).toEqual([128, 128]);
  expect(h.calls.flat()).toContain("agent299");
  expect(h.text()).toContain("45 additional sessions");
  h.options.visibility = "listed";
  await h.tick(3);
  expect(h.calls).toHaveLength(2);
  h.options.visibility = "visible";
  await h.focus();
  h.render(false);
  expect(h.timers.size).toBe(0);
  await h.focus();
  h.disposing.fire();
  h.changed.fire(member("root"));
  h.connected.fire(true);
  h.render();
  expect(h.timers.size).toBe(0);
  expect(h.calls).toHaveLength(6);
});

test("Desktop family discovery tolerates duplicates, cycles and absent roots", () => {
  const cycle = [
    member("child", "root"),
    member("root", "child"),
    member("child", "root"),
  ];
  expect(family(selection, cycle).members.map((m) => m.id)).toEqual([
    "root",
    "child",
  ]);
  expect(
    family(selection, [member("child", "root")]).members.map((m) => m.id),
  ).toEqual(["root", "child"]);
});

test("Desktop drops a disconnected read and immediately recovers on reconnect", async () => {
  const h = harness();
  await h.focus();
  const wait = Promise.withResolvers<void>();
  h.options.wait = wait.promise;
  const late = h.tick(3);
  h.connected.fire(false);
  expect(h.text()).toContain("Last known mode");
  expect(h.text()).not.toContain("12.5%");
  wait.resolve();
  await late;
  expect(h.text()).not.toContain("12.5%");
  h.connected.fire(true);
  expect(h.calls).toHaveLength(3);
  await Bun.sleep(0);
  expect(h.text()).toContain("12.5%");
  expect(h.timers.size).toBe(1);
});

test("Desktop distinguishes concurrent agents with the same name and ignores foreign activity", async () => {
  const h = harness();
  h.sessions.push(
    { ...member("ses_123456", "root"), agent: "Explore" },
    { ...member("ses_654321", "root"), agent: "Explore" },
  );
  await h.focus();
  expect(h.text()).toContain('"#1"');
  expect(h.text()).toContain('"#2"');
  h.changed.fire({ ...member("stranger", "root"), serverId: "remote" });
  h.changed.fire(member("unrelated"));
  await h.tick(3);
  expect(h.calls).toHaveLength(2);
});

test("Desktop rejects a routed session owned by another server even with matching ID", async () => {
  const h = harness();
  h.sessions[0]!.serverId = "other";
  await h.focus();
  h.render();
  expect(h.calls).toHaveLength(0);
  expect(h.timers.size).toBe(0);
  h.sessions[0]!.serverId = "local";
  await h.focus();
  expect(h.calls).toEqual([["root"]]);
  h.route.server = "remote";
  h.routeChanged.fire(h.route);
  expect(h.timers.size).toBe(0);
});

test("Desktop opens several charts at once, toggles each independently and isolates session history", async () => {
  const h = harness();
  await h.focus();
  const pressLive = findPress(h.render(), "liveTps");
  pressLive();
  expect(h.text()).toContain("Waiting for more readings");
  expect(h.calls).toHaveLength(1);
  h.options.liveTps = 23;
  await h.tick(3);
  expect(h.text()).toContain('"values":[0,23]');
  findPress(h.render(), "ttftMs")();
  expect(h.text()).toContain('"values":[0,23]');
  expect(h.text()).toContain('"values":[100,100]');
  findPress(h.render(), "context")();
  expect(h.text()).toContain('"values":[0,23]');
  expect(h.text()).toContain('"values":[100,100]');
  expect(h.text()).toContain('"values":[12.5,12.5]');
  expect(h.text().match(/"kind":"chart"/g)).toHaveLength(3);
  findPress(h.render(), "liveTps")();
  expect(h.text()).not.toContain('"values":[0,23]');
  expect(h.text()).toContain('"values":[100,100]');
  expect(h.text()).toContain('"values":[12.5,12.5]');
  findPress(h.render(), "context")();
  expect(h.text()).not.toContain('"values":[12.5,12.5]');
  expect(h.text()).toContain('"values":[100,100]');
  pressLive();
  expect(h.text()).toContain('"values":[0,23]');
  expect(h.text()).toContain('"values":[100,100]');
  h.sessions.push(member("child", "root"));
  h.route.sessionId = "child";
  h.routeChanged.fire(h.route);
  await h.focus();
  expect(h.text()).not.toContain('"kind":"chart"');
  pressLive();
  expect(h.text()).not.toContain("Waiting for more readings");
  findPress(h.render(), "liveTps")();
  expect(h.text()).toContain("Waiting for more readings");
  h.close();
  expect(h.timers.size).toBe(0);
});
test("Desktop zoom follows the latest readings per chart without changing the vertical scale or fetching data", async () => {
  const h = harness();
  await h.focus();
  const press = (key: string) => findPress(h.render(), key)();
  press("liveTps");
  for (const rate of [90, 3, 4, 5, 6]) {
    h.options.liveTps = rate;
    await h.tick(3);
  }
  expect(h.text()).toContain('"values":[0,90,3,4,5,6]');
  expect(h.text()).toMatch(/"zoom-out"[^}]*"disabled":true/);
  press("zoom-in");
  expect(h.text()).toContain('"values":[3,4,5,6]');
  expect(h.text()).toContain('"range":[0,90]');
  expect(h.text()).toContain("Min 3.0 tokens/s · Max 6.0 tokens/s");
  press("zoom-in");
  expect(h.text()).toContain('"values":[5,6]');
  expect(h.text()).toMatch(/"zoom-in"[^}]*"disabled":true/);
  expect(h.calls).toHaveLength(6);
  h.options.liveTps = 7;
  await h.tick(3);
  expect(h.text()).toContain('"values":[6,7]');
  expect(h.text()).toContain("Last 2 of 7");
  press("context");
  expect(h.text()).toContain("7 readings");
  press("liveTps");
  expect(h.text()).not.toContain('"values":[6,7]');
  press("zoom-in");
  expect(h.text()).toContain('"values":[12.5,12.5,12.5,12.5]');
  press("zoom-out");
  expect(h.text()).toContain("7 readings");
  press("zoom-in");
  press("zoom-in");
  expect(h.text()).toContain('"values":[12.5,12.5]');
  press("zoom-all");
  expect(h.text()).toContain('"values":[12.5,12.5,12.5,12.5,12.5,12.5,12.5]');
  press("liveTps");
  expect(h.text()).toContain("Last 2 of 7");
  expect(h.text()).toContain('"values":[6,7]');
  press("zoom-out");
  expect(h.text()).toContain("Last 4 of 7");
  press("zoom-out");
  expect(h.text()).toContain("7 readings");
  expect(h.calls).toHaveLength(7);
  h.close();
  expect(h.timers.size).toBe(0);
});

test("Desktop zooms out beyond the latest 60 retained readings", async () => {
  const h = harness();
  await h.focus();
  const press = (key: string) => findPress(h.render(), key)();
  for (let i = 1; i <= 120; i++) {
    h.options.liveTps = i;
    await h.tick(3);
  }
  press("liveTps");
  expect(h.text()).toContain("Last 60 of 121");
  press("zoom-out");
  expect(h.text()).toContain("Last 120 of 121");
  press("zoom-out");
  expect(h.text()).toContain("121 readings");
  expect(h.text()).toMatch(/"zoom-out"[^}]*"disabled":true/);
  expect(h.text()).toMatch(/"zoom-all"[^}]*"disabled":true/);
  press("zoom-in");
  expect(h.text()).toContain("Last 120 of 121");
  expect(h.calls).toHaveLength(121);
  h.close();
  expect(h.timers.size).toBe(0);
});

test("Ctrl+wheel zooms the plot once per burst and releases ordinary scrolling to the panel", async () => {
  const h = harness();
  await h.focus();
  for (let i = 1; i <= 8; i++) {
    h.options.liveTps = i;
    await h.tick(3);
  }
  findPress(h.render(), "liveTps")();
  const wheel = () => findHandler(h.render(), "chart-zoom", "onScroll");
  const release = async () => {
    const entry = [...h.timers].find(([, timer]) => timer.seconds === 0.2);
    if (!entry) throw new Error("Missing wheel timer");
    h.timers.delete(entry[0]);
    await entry[1].run();
  };
  wheel()({ ctrl: true, dx: 1, dy: 0 });
  expect(h.timers.size).toBe(1);
  wheel()({ ctrl: true, dy: 3 });
  wheel()({ ctrl: true, dy: 0.5 });
  expect(h.text()).toContain("Last 8 of 9");
  await release();
  wheel()({ ctrl: true, dy: 3 });
  expect(h.text()).toContain("Last 4 of 9");
  wheel()({ ctrl: true, dy: -3 });
  expect(h.text()).toContain("Last 8 of 9");
  wheel()({ ctrl: false, dy: -3 });
  expect(h.text()).toContain("Last 8 of 9");
  expect(wheel).toThrow("Missing onScroll");
  await release();
  wheel()({ ctrl: true, dy: -3 });
  expect(h.text()).toContain("9 readings");
  expect(h.calls).toHaveLength(9);
  const late = wheel();
  h.close();
  late({ ctrl: true, dy: 3 });
  expect(h.timers.size).toBe(0);
});

test("Performance expands in place, keeps live readings and resets on session change", async () => {
  const h = harness();
  await h.focus();
  expect(h.text()).toContain("AVG");
  expect(h.text()).not.toContain("Model average");
  findPress(h.render(), "performance")();
  expect(h.text()).toContain("Model average");
  expect(h.text()).toContain("Session average");
  h.options.liveTps = 24;
  await h.tick(3);
  expect(h.text()).toContain("~24.0");
  expect(h.text()).toContain("Last decode");
  findPress(h.render(), "averageModelTps")();
  findPress(h.render(), "performance")();
  expect(h.text()).not.toContain("Model average");
  findPress(h.render(), "performance")();
  h.sessions.push(member("child", "root"));
  h.route.sessionId = "child";
  h.routeChanged.fire(h.route);
  await h.focus();
  expect(h.text()).not.toContain("Last decode");
  h.close();
  expect(h.timers.size).toBe(0);
});
