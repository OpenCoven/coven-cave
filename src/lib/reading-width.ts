import { createReadingPreference } from "./reading-preference.ts";

/**
 * Max reading width (the line-length / measure cap for long-form prose).
 *
 * Scoped to the shared `.cave-md` markdown surface (chat messages, memory
 * view) via the `--cave-reading-width` CSS var, which
 * caps `.cave-md`'s max-width. The default ("full") removes the override so
 * `.cave-md` fills its container as before.
 */
export const READING_WIDTH_KEY = "cave:reading-width";

export const READING_WIDTH_OPTIONS = ["full", "medium", "narrow"] as const;

export type ReadingWidth = (typeof READING_WIDTH_OPTIONS)[number];

export const DEFAULT_READING_WIDTH: ReadingWidth = "full";

/** Character-based prose measures used by DocumentReader when selected. */
export const READING_WIDTH_VALUES: Record<ReadingWidth, string> = {
  full: "66ch",
  medium: "58ch",
  narrow: "50ch",
};

export function normalizeReadingWidth(value: unknown): ReadingWidth {
  return READING_WIDTH_OPTIONS.includes(value as ReadingWidth)
    ? (value as ReadingWidth)
    : DEFAULT_READING_WIDTH;
}

/** The default leaves legacy prose unconstrained and lets DocumentReader use 66ch. */
export const { read: readReadingWidth, apply: applyReadingWidth } = createReadingPreference(
  "width", READING_WIDTH_KEY, DEFAULT_READING_WIDTH, normalizeReadingWidth,
  (style, value) => {
    if (value === null) style.removeProperty("--cave-reading-width");
    else style.setProperty("--cave-reading-width", value);
  }, READING_WIDTH_VALUES,
);
