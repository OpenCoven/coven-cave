import {
  CORNER_RADIUS_KEY,
  DEFAULT_CORNER_RADIUS,
  applyCornerRadius,
  readCornerRadius,
} from "./appearance-corner-radius";
import { applyBackdropToDocument, readBackdropPrefs } from "./cave-backdrop";
import { applyFontPair, readFontPairPref } from "./font-storage";
import { DEFAULT_FONT_PAIR_ID } from "./font-catalog";
import { DEFAULT_READING_ALIGN, READING_ALIGN_KEY, applyReadingAlign, readReadingAlign } from "./reading-align";
import { DEFAULT_READING_HYPHENS, READING_HYPHENS_KEY, applyReadingHyphens, readReadingHyphens } from "./reading-hyphens";
import { DEFAULT_READING_LEADING, READING_LEADING_KEY, applyReadingLeading, readReadingLeading } from "./reading-leading";
import { DEFAULT_READING_TRACKING, READING_TRACKING_KEY, applyReadingTracking, readReadingTracking } from "./reading-tracking";
import { DEFAULT_READING_WEIGHT, READING_WEIGHT_KEY, applyReadingWeight, readReadingWeight } from "./reading-weight";
import { DEFAULT_READING_WIDTH, READING_WIDTH_KEY, applyReadingWidth, readReadingWidth } from "./reading-width";
import { applyScreenScale, readScreenScale } from "./screen-magnification";
import {
  READER_TEXT_SCALE_DEFAULT_INDEX,
  applyReadingSize,
  loadScaleIndex,
} from "./reader-text-scale";
import { readAppPreferences } from "./app-preferences";
import type { CustomThemeData } from "./preferences-schema";

function appearanceApplier<Value>(
  read: () => Value,
  fallback: Value,
  apply: (value: Value, options: { persist: false }) => void,
): (preserveDefaults?: boolean) => void {
  return (preserveDefaults = false) => {
    const value = read();
    if (!preserveDefaults || value !== fallback) apply(value, { persist: false });
  };
}

// Keep the same order for first hydration and for authoritative preference replay.
const rootAppearancePreferences = new Map([
  [READING_LEADING_KEY, appearanceApplier(readReadingLeading, DEFAULT_READING_LEADING, applyReadingLeading)],
  [READING_TRACKING_KEY, appearanceApplier(readReadingTracking, DEFAULT_READING_TRACKING, applyReadingTracking)],
  [READING_ALIGN_KEY, appearanceApplier(readReadingAlign, DEFAULT_READING_ALIGN, applyReadingAlign)],
  [READING_WIDTH_KEY, appearanceApplier(readReadingWidth, DEFAULT_READING_WIDTH, applyReadingWidth)],
  [READING_WEIGHT_KEY, appearanceApplier(readReadingWeight, DEFAULT_READING_WEIGHT, applyReadingWeight)],
  [READING_HYPHENS_KEY, appearanceApplier(readReadingHyphens, DEFAULT_READING_HYPHENS, applyReadingHyphens)],
  [CORNER_RADIUS_KEY, appearanceApplier(readCornerRadius, DEFAULT_CORNER_RADIUS, applyCornerRadius)],
]);

/** Apply cached appearance after hydration and replay one preference on a cross-tab write. */
export function syncAppearanceStorage(): () => void {
  for (const apply of rootAppearancePreferences.values()) apply();
  const onStorage = ({ key }: StorageEvent) => {
    if (key !== null) rootAppearancePreferences.get(key)?.();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

function cssName(name: string): string {
  return name.startsWith("--") ? name : `--${name}`;
}

/** Remove only properties introduced by the previous custom theme. */
export function clearCustomThemeVariables(
  custom: CustomThemeData | null = readAppPreferences().appearance.theme.custom,
): void {
  if (typeof document === "undefined" || !custom) return;
  const names = new Set<string>();
  for (const group of [custom.cssVars.theme, custom.cssVars.light, custom.cssVars.dark]) {
    if (!group) continue;
    for (const name of Object.keys(group)) names.add(cssName(name));
  }
  const root = document.documentElement;
  for (const name of names) root.style.removeProperty(name);
}

/**
 * Re-layer independent user choices after a theme switch. Defaults remove
 * their inline override and intentionally reveal the selected preset's CSS.
 */
export function reapplyIndependentAppearance(
  options: { preserveCustomDefaults?: boolean } = {},
): void {
  const preserveDefaults = options.preserveCustomDefaults === true;
  const fontPair = readFontPairPref();
  if (!preserveDefaults || fontPair.id !== DEFAULT_FONT_PAIR_ID) applyFontPair(fontPair.id);
  applyScreenScale(readScreenScale(), { persist: false });
  const size = loadScaleIndex();
  if (!preserveDefaults || size !== READER_TEXT_SCALE_DEFAULT_INDEX) applyReadingSize(size);
  for (const apply of rootAppearancePreferences.values()) apply(preserveDefaults);
  const backdrop = readBackdropPrefs();
  if (!preserveDefaults || backdrop.enabled) applyBackdropToDocument(backdrop, undefined);
}
