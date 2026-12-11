// Where the Antigravity CLI runs in Cave (#6856). Client-safe.
//
// AGY runs through Chat's direct path (#6852), which board tasks also use.
// Workflows, flows, research missions and the one-shot board helpers launch
// through the Coven daemon or `coven run`, and Coven has no `agy` runtime
// until the registry entry lands (#6860). Those surfaces refuse AGY up
// front, with the same code and copy, instead of failing inside Coven.
//
// No imports: research-missions.ts, the shared client/server contract, uses
// this and must stay free of the adapter registry. AGY's adapter id and
// binary are both `agy` and no alias maps to it, so a trimmed, lowercased
// match is what canonicalHarnessId gives; agy-surfaces.test.ts pins that.

export const AGY_SURFACE_UNAVAILABLE = "agy_surface_unavailable";

export type AgyLimitedSurface =
  | "workflows"
  | "flows"
  | "research"
  | "enhance"
  | "enrich"
  | "rewrite";

const SUBJECT: Record<AgyLimitedSurface, string> = {
  workflows: "Workflows",
  flows: "Flows",
  research: "Research missions",
  enhance: "Enhance",
  enrich: "Step suggestions",
  rewrite: "Rewrite",
};

export function isAgyHarness(harness: unknown): boolean {
  return typeof harness === "string" && harness.trim().toLowerCase() === "agy";
}

/** The sentence a surface shows when its familiar runs on the Antigravity CLI. */
export function agySurfaceUnavailableMessage(surface: AgyLimitedSurface): string {
  return `${SUBJECT[surface]} can't use the Antigravity CLI yet. It runs in Chat and board tasks only. Choose a familiar on another runtime.`;
}
