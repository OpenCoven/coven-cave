import { createReadingPreference } from "./reading-preference.ts";

/**
 * Reading letter-spacing (tracking) for long-form prose.
 *
 * Scoped to the shared `.cave-md` markdown surface (chat messages, memory
 * view) via the `--cave-reading-tracking` CSS var. It
 * deliberately does NOT touch the app's other ~74 letter-spacing declarations
 * (uppercase eyebrows, heading tightening), which are intentional.
 */
export const READING_TRACKING_KEY = "cave:reading-tracking";

export const READING_TRACKING_OPTIONS = ["normal", "wide", "wider"] as const;

export type ReadingTracking = (typeof READING_TRACKING_OPTIONS)[number];

export const DEFAULT_READING_TRACKING: ReadingTracking = "normal";

/** letter-spacing value per level. `normal` matches `.cave-md`'s default (0). */
export const READING_TRACKING_VALUES: Record<ReadingTracking, string> = {
  normal: "0",
  wide: "0.02em",
  wider: "0.04em",
};

export function normalizeReadingTracking(value: unknown): ReadingTracking {
  return READING_TRACKING_OPTIONS.includes(value as ReadingTracking)
    ? (value as ReadingTracking)
    : DEFAULT_READING_TRACKING;
}

export const { read: readReadingTracking, apply: applyReadingTracking } = createReadingPreference(
  "tracking", READING_TRACKING_KEY, DEFAULT_READING_TRACKING, normalizeReadingTracking,
  (style, value) => {
    if (value === null) style.removeProperty("--cave-reading-tracking");
    else style.setProperty("--cave-reading-tracking", value);
  }, READING_TRACKING_VALUES,
);
