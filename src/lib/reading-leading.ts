import { createReadingPreference } from "./reading-preference.ts";

/**
 * Reading line-spacing (line-height for long-form prose).
 *
 * Scoped to the shared `.cave-md` markdown surface (chat messages, memory
 * view) via the `--cave-reading-leading` CSS var — it
 * deliberately does NOT touch the app's other ~83 hard-coded line-heights
 * (icons, chips, headings), which are intentionally tight.
 */
export const READING_LEADING_KEY = "cave:reading-leading";

export const READING_LEADING_OPTIONS = ["compact", "normal", "relaxed"] as const;

export type ReadingLeading = (typeof READING_LEADING_OPTIONS)[number];

export const DEFAULT_READING_LEADING: ReadingLeading = "normal";

/** Line-height value per level. `normal` matches `.cave-md`'s default (1.7). */
export const READING_LEADING_VALUES: Record<ReadingLeading, number> = {
  compact: 1.45,
  normal: 1.7,
  relaxed: 2.0,
};

export function normalizeReadingLeading(value: unknown): ReadingLeading {
  return READING_LEADING_OPTIONS.includes(value as ReadingLeading)
    ? (value as ReadingLeading)
    : DEFAULT_READING_LEADING;
}

export const { read: readReadingLeading, apply: applyReadingLeading } = createReadingPreference(
  "leading", READING_LEADING_KEY, DEFAULT_READING_LEADING, normalizeReadingLeading,
  (style, value) => {
    if (value === null) style.removeProperty("--cave-reading-leading");
    else style.setProperty("--cave-reading-leading", value);
  }, READING_LEADING_VALUES,
);
