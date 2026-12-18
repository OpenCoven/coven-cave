import { readAppPreferenceWithLegacyFallback, updateAppPreferences } from "./app-preferences.ts";
import { writeStoredValue } from "./local-json-storage.ts";
import type { CavePreferences } from "./preferences-schema.ts";

type ReadingPreferences = Omit<CavePreferences["appearance"]["reading"], "size">;

/** Bind a reading setting to the app snapshot, its legacy storage mirror, and root CSS. */
export function createReadingPreference<Key extends keyof ReadingPreferences>(
  key: Key,
  storageKey: string,
  fallback: ReadingPreferences[Key],
  normalize: (value: unknown) => ReadingPreferences[Key],
  applyCss: (style: CSSStyleDeclaration, value: string | null) => void,
  cssValues?: Record<ReadingPreferences[Key], string | number>,
) {
  function read() {
    return readAppPreferenceWithLegacyFallback(
      (preferences) => preferences.appearance.reading[key], storageKey, fallback, normalize,
    );
  }

  function apply(value: ReadingPreferences[Key], options: { persist?: boolean } = {}) {
    if (typeof document === "undefined") return;
    const normalized = normalize(value);
    if (options.persist !== false) {
      updateAppPreferences({ appearance: { reading: { [key]: normalized } } });
    }
    const cssValue = cssValues ? String(cssValues[normalized]) : normalized;
    applyCss(document.documentElement.style, normalized === fallback ? null : cssValue);

    // Keep the per-setting mirror current during local-only replay as well.
    writeStoredValue(storageKey, normalized);
  }

  return { read, apply };
}
