import { createReadingPreference } from "./reading-preference.ts";

/**
 * Reading text-alignment for long-form prose.
 *
 * Scoped to the shared `.cave-md` markdown surface (chat messages, memory
 * view) via the `--cave-reading-align` CSS var. It
 * deliberately does NOT touch the app's other ~59 text-align declarations
 * (buttons, labels, layout), which are intentional.
 */
export const READING_ALIGN_KEY = "cave:reading-align";

export const READING_ALIGN_OPTIONS = ["left", "justify"] as const;

export type ReadingAlign = (typeof READING_ALIGN_OPTIONS)[number];

export const DEFAULT_READING_ALIGN: ReadingAlign = "left";

export function normalizeReadingAlign(value: unknown): ReadingAlign {
  return READING_ALIGN_OPTIONS.includes(value as ReadingAlign)
    ? (value as ReadingAlign)
    : DEFAULT_READING_ALIGN;
}

export const { read: readReadingAlign, apply: applyReadingAlign } = createReadingPreference(
  "align", READING_ALIGN_KEY, DEFAULT_READING_ALIGN, normalizeReadingAlign,
  (style, value) => {
    if (value === null) style.removeProperty("--cave-reading-align");
    else style.setProperty("--cave-reading-align", value);
  },
);
