---
name: opencode-desktop-ui
description: Design, implement or critique the Context Guard session panel in OpenCode Desktop. Use for changes to gui/ layout, live updates, subagent visibility, responsive behavior and status presentation. Skip terminal dashboards, web reports and server-only work.
---

# Review the Desktop session panel

Start with the decision the person viewing the panel needs to make. For a substantial redesign, compare two arrangements against the same narrow panel and long data. Prefer the one that makes that decision easiest. Respect a request for planning only.

- When given a working reference, list its observable behaviors as well as its layout. Identify what updates without user input, which sessions appear and where clicks lead. Check any proposed omissions against the user’s goal before reducing scope.
- Exercise time and navigation in `tests/guiwindow.test.ts`. Start with the panel open, introduce concurrent children, change a reading without pressing Refresh, then switch sessions and close. Assert which rows and values change and when reads stop. Add a state transition test for new interactive behavior.
- Inspect `gui/view.ts` and the installed declarations in `node_modules/opencode-gui-types/gui-experimental/opencode.d.ts`. Use host components, semantic colors and the panel width. The HTML preview is a development tool. Keep CSS and browser APIs out of the plugin.
- Separate enforcement from session pressure. Make the main reading and any required action legible without color. Check whether the session identity, units and trigger still make sense when a line wraps.
- Keep the capacity denominator, threshold comparison and freshness rules in the shared metric implementation. Preserve unknown values, zero rates, pending admission and last-known warnings. Never use real prompts or session logs in previews.
- Run `bun run check:gui` from the repository root. Open `.artifacts/gui-preview/index.html` or run `bun run gui:screenshots` and inspect the resulting PNGs. Review a before/after pair when changing an existing layout. Save the before image separately because regeneration replaces the preview.
- Inspect 280 and 480 points plus the width around any changed breakpoint. Check long identity truncation, readable units, competing emphasis, warning visibility and alignment. Review light and dark themes for color changes. Fix observed issues and inspect the affected states again.
- If the UI introduces a new primitive, update the preview adapter or identify the unsupported behavior explicitly. When a Desktop executable is available, run `bun run test:gui-native /path/to/opencode-desktop` and inspect `.artifacts/gui-preview/native.png`. See [native checks](../../testing.md#native-desktop-checks) for coverage limits and setup.

Report which states you actually saw, how they were rendered and what remains unverified. Structural assertions, browser previews and native Desktop checks provide different evidence.
