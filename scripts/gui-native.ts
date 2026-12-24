import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fixture } from "../tests/snapshotfixture.ts";
import { record } from "../src/monitor-schema.ts";

const binary = process.argv[2];
if (!binary)
  throw new Error("Supply the path to an OpenCode Desktop executable.");
const scratch = await mkdtemp(join(tmpdir(), "guard-gui-"));
try {
  const plugins = join(scratch, "plugins");
  const folder = join(plugins, "guard");
  const artifacts = resolve(".artifacts/gui-preview");
  await mkdir(folder, { recursive: true });
  await mkdir(artifacts, { recursive: true });
  const batch = fixture({ type: "tokens", value: 600 }).store.read({
    schemaVersion: 1,
    sessionIds: ["root"],
  });
  const build = await Bun.build({
    entrypoints: ["gui/preview.ts"],
    external: ["@opencode/plugin", "@opencode/ui"],
    format: "esm",
    target: "browser",
    outdir: folder,
    naming: "init.ts",
    define: { PREVIEW_BATCH: JSON.stringify(batch) },
  });
  if (!build.success)
    throw new AggregateError(build.logs, "Desktop fixture build failed");
  await copyFile("gui/plugin.toml", join(folder, "plugin.toml"));
  const tree = join(scratch, "tree.json");
  const screenshot = join(scratch, "native.png");
  const child = Bun.spawn(
    [
      resolve(binary),
      "--scene",
      "busy-subagents",
      "--plugins-eager",
      "--plugin-dir",
      plugins,
      "--size",
      "1350x850",
      "--scale",
      "1",
      "--fps",
      "2",
      "--at",
      "4",
      "--tree",
      tree,
      "--snap",
      screenshot,
    ],
    {
      cwd: scratch,
      env: {
        ...process.env,
        HOME: scratch,
        XDG_CONFIG_HOME: join(scratch, "config"),
        XDG_CACHE_HOME: join(scratch, "cache"),
        XDG_DATA_HOME: join(scratch, "data"),
        XDG_STATE_HOME: join(scratch, "state"),
      },
      stdout: "ignore",
      stderr: "inherit",
    },
  );
  const timer = setTimeout(() => child.kill("SIGKILL"), 90000);
  try {
    assert.equal(await child.exited, 0, "Desktop scene failed");
  } finally {
    clearTimeout(timer);
  }
  const data: unknown = await Bun.file(tree).json();
  assert.ok(record(data) && Array.isArray(data.elements));
  const texts = data.elements.filter(record).map((node) => node.text);
  assert.ok(
    texts.includes("Session family · 4"),
    "Expected the native root and three children",
  );
  assert.ok(
    ["Performance", "TPS", "AVG", "TTFT"].every((label) =>
      texts.includes(label),
    ),
    "Expected the performance overview before the first timing sample",
  );
  // Each timer-driven read adds 100 tokens to an 800 token capacity fixture.
  assert.ok(
    texts.includes("25.0%") &&
      texts.includes("82.5%") &&
      texts.includes("Near trigger") &&
      texts.includes("Trigger crossed"),
    "Expected second sample for root and last child without Refresh",
  );
  await copyFile(screenshot, join(artifacts, "native.png"));
  console.log(
    "PASS: native Desktop family and automatic refresh, synthetic monitor RPC",
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
