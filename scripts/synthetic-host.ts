import assert from "node:assert/strict";

/** Keep the disposable host matrix separate from the plugin's SDK dependency. */
export function syntheticProviderPackage(version: string) {
  assert.match(version, /^opencode v2\.(?:0\.29|1\.2|4\.2|6\.5)$/);
  return version === "opencode v2.0.29"
    ? "@ai-sdk/openai-compatible"
    : "@opencode/ai/providers/openai-compatible";
}
