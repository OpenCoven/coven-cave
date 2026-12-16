// One ordered vocabulary for reasoning effort across harnesses.
//
// Each harness names its own levels (`claude --effort low…max`, Codex's
// `supportedReasoningEfforts`, `copilot --reasoning-effort`, `agy --effort`).
// They share these words, so Cave keeps one scale: a level a model reports is
// placed on it, an unknown word is dropped, and a pick carried to another model
// lands on the nearest level that model actually offers. Nothing here decides
// what a model supports: discovery does.

export const THINKING_LEVELS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

const LABELS: Readonly<Record<ThinkingLevel, string>> = {
  none: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
  ultra: "Ultra",
  persistent: "Persistent",
};

/** A short line under the level, saying what changes rather than repeating it. */
const HINTS: Readonly<Record<ThinkingLevel, string>> = {
  none: "Answers straight away, without reasoning first",
  minimal: "A quick check before answering",
  low: "Light reasoning for simple asks",
  medium: "Balanced depth and speed",
  high: "Works through harder problems",
  xhigh: "Deeper reasoning, slower replies",
  max: "The model's deepest reasoning",
  ultra: "Beyond max, for the hardest work",
  persistent: "Keeps reasoning across long tasks",
};

export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value);
}

export function thinkingLevelLabel(value: string): string {
  return isThinkingLevel(value) ? LABELS[value] : value;
}

export function thinkingLevelHint(value: string): string | null {
  return isThinkingLevel(value) ? HINTS[value] : null;
}

/** Keep only known levels from an untrusted list (a CLI response, a cache
 * file), deduplicated and in scale order. Returns undefined for a non-list. */
export function cleanThinkingLevels(value: unknown): ThinkingLevel[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set(value.filter(isThinkingLevel));
  return THINKING_LEVELS.filter((level) => seen.has(level));
}

/** Where a level sits on the shared scale; -1 for a word the scale lacks. */
export function thinkingLevelRank(value: string): number {
  return (THINKING_LEVELS as readonly string[]).indexOf(value);
}

/**
 * Carry a pick onto another model's levels: the same level when offered,
 * otherwise the closest one, preferring the lower of two equally close levels
 * so a carried pick never costs more than was asked for. Null when nothing
 * on `offered` can stand in (no levels, or an unknown requested word).
 */
export function nearestThinkingLevel(requested: string, offered: readonly string[]): string | null {
  if (offered.includes(requested)) return requested;
  const want = thinkingLevelRank(requested);
  if (want < 0) return null;
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const level of offered) {
    const rank = thinkingLevelRank(level);
    if (rank < 0) continue;
    const distance = Math.abs(rank - want);
    if (distance < bestDistance || (distance === bestDistance && rank < thinkingLevelRank(best ?? ""))) {
      best = level;
      bestDistance = distance;
    }
  }
  return best;
}
