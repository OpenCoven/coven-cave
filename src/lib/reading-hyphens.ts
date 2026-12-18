import { createReadingPreference } from "./reading-preference.ts";

/**
 * Reading hyphenation (automatic word-breaking with hyphens for long-form
 * prose). Pairs with Justify alignment to avoid large inter-word gaps.
 *
 * Scoped to the shared `.cave-md` markdown surface (chat messages, memory
 * view) via the `--cave-reading-hyphens` CSS var. The
 * default ("off") removes the override so prose uses `manual` (no auto
 * hyphenation). Requires `lang` on <html> (set to "en"); the app's WebKit
 * webview also needs `-webkit-hyphens`, set alongside `hyphens` in CSS.
 */
export const READING_HYPHENS_KEY = "cave:reading-hyphens";

export const READING_HYPHENS_OPTIONS = ["off", "on"] as const;

export type ReadingHyphens = (typeof READING_HYPHENS_OPTIONS)[number];

export const DEFAULT_READING_HYPHENS: ReadingHyphens = "off";

/** CSS `hyphens` value per level. `off` matches the default `manual`. */
export const READING_HYPHENS_VALUES: Record<ReadingHyphens, string> = {
  off: "manual",
  on: "auto",
};

export function normalizeReadingHyphens(value: unknown): ReadingHyphens {
  return READING_HYPHENS_OPTIONS.includes(value as ReadingHyphens)
    ? (value as ReadingHyphens)
    : DEFAULT_READING_HYPHENS;
}

export const { read: readReadingHyphens, apply: applyReadingHyphens } = createReadingPreference(
  "hyphens", READING_HYPHENS_KEY, DEFAULT_READING_HYPHENS, normalizeReadingHyphens,
  (style, value) => {
    if (value === null) style.removeProperty("--cave-reading-hyphens");
    else style.setProperty("--cave-reading-hyphens", value);
  }, READING_HYPHENS_VALUES,
);
