"use client";

import { useMemo, useSyncExternalStore } from "react";
import { getFamiliarScope } from "@/lib/familiar-memory";

/**
 * The workspace's global familiar selection, for routes outside the workspace
 * shell (Weaves). The workspace persists it through `setFamiliarScope`; an
 * empty selection means "All familiars".
 *
 * `null` until the browser's value is read: the server can't know it, and a
 * page that guessed "all" first would count and select rows outside the
 * person's selection for one frame. A change in another tab arrives through
 * the `storage` event.
 */
export function useGlobalFamiliarScope(): readonly string[] | null {
  const raw = useSyncExternalStore(subscribe, readSnapshot, readServerSnapshot);
  return useMemo(() => (raw === null ? null : (JSON.parse(raw) as string[])), [raw]);
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

// A string, so React compares snapshots by value: getFamiliarScope returns a
// new array on every call.
function readSnapshot(): string {
  return JSON.stringify(getFamiliarScope());
}

function readServerSnapshot(): string | null {
  return null;
}
