// Per-familiar shell state persistence. All keys live under the `cave:` prefix
// so a future sweep can clean orphans by namespace.
//
// All readers SSR-guard (Next.js renders this code on both server and client).

import { parseStoredStringArray } from "./local-json-storage.ts";
const ACTIVE_KEY = "cave:active-familiar";
// The full multiselect scope (JSON string[]). Empty/absent = "All familiars".
// ACTIVE_KEY is kept in sync as the single "primary" (the lone id when exactly
// one is scoped, else null) so other readers — e.g. the iOS app — still work.
const SCOPE_KEY = "cave:familiar-scope";

function safeGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function safeSet(key: string, value: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch { /* quota / strict-privacy — give up silently */ }
}

export function getActiveFamiliar(): string | null {
  return safeGet(ACTIVE_KEY);
}

export function setActiveFamiliar(id: string | null): void {
  safeSet(ACTIVE_KEY, id);
}

/**
 * The persisted multiselect scope. Falls back to the legacy single
 * `cave:active-familiar` (so existing users keep their scoped familiar) when no
 * scope set has been written yet.
 */
export function getFamiliarScope(): string[] {
  const scope = parseStoredStringArray(safeGet(SCOPE_KEY));
  if (scope !== null) return scope;
  const single = getActiveFamiliar();
  return single ? [single] : [];
}

/**
 * Fired on `window` after the scope is written. The `storage` event only
 * reaches other tabs; this one tells the writing tab's own readers (a route
 * outside the workspace following the global selection).
 */
export const FAMILIAR_SCOPE_EVENT = "cave:familiar-scope-change";

/** Persist the scope set and keep the legacy single key in sync (lone id or null). */
export function setFamiliarScope(ids: readonly string[]): void {
  const deduped = [...new Set(ids.filter((x) => typeof x === "string"))];
  safeSet(SCOPE_KEY, JSON.stringify(deduped));
  setActiveFamiliar(deduped.length === 1 ? deduped[0]! : null);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(FAMILIAR_SCOPE_EVENT));
}
