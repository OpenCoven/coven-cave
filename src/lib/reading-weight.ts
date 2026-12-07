import { createReadingPreference } from "./reading-preference.ts";

/**
 * Reading font-weight (the base weight of long-form prose body text).
 *
 * Scoped to the shared `.cave-md` markdown surface (chat messages, memory
 * view) via the `--cave-reading-weight` CSS var. Bold
 * (`.cave-md strong`, 650) and headings (650/600) set their own weights, so
 * this only shifts normal text. The default ("normal") removes the override.
 *
 * Note: variable catalog fonts (Geist, Inter, …) render any weight true; static
 * ones (Lato, IBM Plex, Space Mono) only loaded fixed weights, so off-axis
 * values may be browser-synthesized for those families.
 */
export const READING_WEIGHT_KEY = "cave:reading-weight";

export const READING_WEIGHT_OPTIONS = ["light", "normal", "medium"] as const;

export type ReadingWeight = (typeof READING_WEIGHT_OPTIONS)[number];

export const DEFAULT_READING_WEIGHT: ReadingWeight = "normal";

/** font-weight value per level. `normal` matches the inherited body weight (400). */
export const READING_WEIGHT_VALUES: Record<ReadingWeight, string> = {
  light: "300",
  normal: "400",
  medium: "500",
};

export function normalizeReadingWeight(value: unknown): ReadingWeight {
  return READING_WEIGHT_OPTIONS.includes(value as ReadingWeight)
    ? (value as ReadingWeight)
    : DEFAULT_READING_WEIGHT;
}

export const { read: readReadingWeight, apply: applyReadingWeight } = createReadingPreference(
  "weight", READING_WEIGHT_KEY, DEFAULT_READING_WEIGHT, normalizeReadingWeight,
  (style, value) => {
    if (value === null) style.removeProperty("--cave-reading-weight");
    else style.setProperty("--cave-reading-weight", value);
  }, READING_WEIGHT_VALUES,
);
