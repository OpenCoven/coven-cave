// Where the Antigravity CLI runs in Cave (#6856). Client-safe.
//
// AGY runs through Chat's direct path (#6852), which board tasks also use.
// Workflows, flows, research missions and the one-shot board helpers launch
// through the Coven daemon or `coven run`. They run AGY when the installed
// Coven has its runtime (server/coven-agy-support.ts reads `coven adapter
// list`); otherwise they refuse up front, with the same code and copy, instead
// of failing inside Coven.
//
// No imports: client code reads the code and copy. AGY's adapter id and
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

/** Why Coven can't run AGY: an older Coven without its runtime, or AGY missing. */
export type AgySurfaceBlock = "unsupported" | "unavailable";

/** The sentence a surface shows when Coven can't run its familiar's Antigravity CLI. */
export function agySurfaceUnavailableMessage(
  surface: AgyLimitedSurface,
  reason: AgySurfaceBlock = "unsupported",
): string {
  return reason === "unavailable"
    ? `${SUBJECT[surface]} can't reach the Antigravity CLI through Coven. Check Settings → Antigravity CLI, then try again.`
    : `${SUBJECT[surface]} needs a newer Coven to use the Antigravity CLI. Update Coven, then try again. Chat and board tasks already run on it.`;
}
