"use client";

import { useSyncExternalStore } from "react";
import type { InboxItem } from "./cave-inbox.ts";

/**
 * The inbox the workspace already keeps current over its event stream, for
 * pages inside it (#7309). A new chat used to download the whole inbox again,
 * several megabytes on a well-used Cave, and show nothing until it arrived.
 *
 * `null` means nobody keeps one here (a detached window) or it couldn't be
 * read, so the caller reads its own. `loading` means it is on its way.
 */
export type LiveInbox = readonly InboxItem[] | "loading" | null;

let current: LiveInbox = null;
const listeners = new Set<() => void>();

export function publishLiveInbox(next: LiveInbox): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

export function readLiveInbox(): LiveInbox {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useLiveInbox(): LiveInbox {
  return useSyncExternalStore(subscribe, readLiveInbox, () => null);
}
