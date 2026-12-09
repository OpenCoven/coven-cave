"use client";

import { useMemo, useSyncExternalStore } from "react";
import { FAMILIAR_SCOPE_EVENT, getFamiliarScope, setFamiliarScope } from "@/lib/familiar-memory";
import { toggleFamiliarSelection } from "@/lib/familiar-multiselect";
import { browserWorkspaceStorage, writeWorkspaceContext } from "@/lib/workspace-context-storage";

/**
 * The workspace's global familiar selection, for routes outside the workspace
 * shell (Weaves). The workspace persists it through `setFamiliarScope`; an
 * empty selection means "All familiars".
 *
 * `null` until the browser's value is read: the server can't know it, and a
 * page that guessed "all" first would count and select rows outside the
 * person's selection for one frame. A change in this tab arrives through
 * FAMILIAR_SCOPE_EVENT, one in another tab through the `storage` event.
 */
export function useGlobalFamiliarScope(): readonly string[] | null {
  const raw = useSyncExternalStore(subscribe, readSnapshot, readServerSnapshot);
  return useMemo(() => (raw === null ? null : (JSON.parse(raw) as string[])), [raw]);
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(FAMILIAR_SCOPE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(FAMILIAR_SCOPE_EVENT, onChange);
  };
}

// A string, so React compares snapshots by value: getFamiliarScope returns a
// new array on every call.
function readSnapshot(): string {
  return JSON.stringify(getFamiliarScope());
}

function readServerSnapshot(): string | null {
  return null;
}

/**
 * Change the global selection from outside the workspace, with the
 * workspace's own rule (`toggleFamiliarSelection`): a click selects only that
 * familiar, ⌘/Ctrl-click adds or removes it, `null` is "All familiars". Both
 * stores the workspace restores from are written, so returning to it lands on
 * the same selection.
 */
export function selectGlobalFamiliar(id: string | null, opts?: { multi?: boolean }): void {
  const next = id === null ? [] : [...toggleFamiliarSelection(new Set(getFamiliarScope()), id, opts?.multi ?? false)];
  const storage = browserWorkspaceStorage();
  if (storage) {
    try {
      writeWorkspaceContext(storage, { projectId: null, familiarIds: next });
    } catch {
      // The legacy scope below still carries the choice.
    }
  }
  setFamiliarScope(next);
}
