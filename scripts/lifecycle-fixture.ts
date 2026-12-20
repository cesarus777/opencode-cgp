/** Loaded only in a disposable host. Keep all fault controls out of the shipped plugin. */
import type { Plugin } from "@opencode/plugin";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export function inject(ctx: Plugin.Context): Plugin.Context {
  const marker = (name: string) => join(ctx.location.directory, name);
  const active = (name: string) => existsSync(marker(name));
  let writes = 0;
  let reconnect = false;
  async function waitFor(check: () => boolean) {
    for (let i = 0; i < 500; i++) {
      if (check()) return;
      await delay(10);
    }
    throw new Error("Fault coordination timed out");
  }
  return {
    ...ctx,
    session: {
      ...ctx.session,
      async get(...args) {
        if (active("discovery"))
          throw new Error("synthetic-private-lookup-error");
        return ctx.session.get(...args);
      },
      async compact(...args) {
        if (active("gap")) writeFileSync(marker("unexpected-call"), "");
        return ctx.session.compact(...args);
      },
    },
    storage: {
      ...ctx.storage,
      async set(key, value) {
        if (
          key === "safety" &&
          active("gap") &&
          JSON.stringify(value).includes('"phase":"requesting"') &&
          ++writes === 2
        ) {
          await waitFor(() => active("release"));
        }
        return ctx.storage.set(key, value);
      },
    },
    event: {
      async *subscribe(options) {
        if (reconnect) writeFileSync(marker("reconnected"), "");
        for await (const event of ctx.event.subscribe(options)) {
          // Keep the session uncached until the real host invokes the compaction hook.
          if (active("discovery")) continue;
          if (event.type === "session.step.ended" && active("delay"))
            await delay(1300);
          yield event;
          if (
            event.type === "session.step.ended" &&
            active("gap") &&
            !reconnect
          ) {
            // The event handler writes first. The deferred admission writes second.
            await waitFor(() => writes === 2);
            reconnect = true;
            writeFileSync(marker("held"), "");
            return;
          }
        }
      },
    },
  };
}
