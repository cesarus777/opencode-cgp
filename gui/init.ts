import ui from "@opencode/ui";
import plugin from "@opencode/plugin";
import { setup } from "./window.ts";

export default plugin.defineWindow((ctx) => setup(ctx, ui, task));
