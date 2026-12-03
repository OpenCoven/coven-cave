"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type SetStateAction } from "react";

/**
 * Persist a composer's in-progress text so a page reload doesn't eat a
 * half-written message.
 *
 * Why this exists: the chat composer (chat-view.tsx) and the home composer
 * (home-composer.tsx) each hand-rolled the identical draft plumbing — a lazy
 * read for the initial state, a debounced write so mobile typing doesn't hit
 * localStorage per keystroke, and remove-on-empty so sent prompts don't
 * reappear on reload. Only the storage key differs; one implementation keeps
 * the semantics from drifting.
 *
 * `clearNow` writes the empty draft synchronously. The send paths need it
 * because a send can unmount the composer (mode switch / navigation), which
 * cancels the debounced writer before it can flush the cleared text —
 * otherwise the sent prompt resurrects as an unsent draft on return.
 */

/** Home composer's draft key. Shared so surfaces that hand a prompt off to
 *  Home (marketplace "Try it") write to the exact slot Home reads at mount. */
export const HOME_DRAFT_KEY = "cave:home-composer-draft:v1";

/** A draft handoff is never an instruction to send or replace existing work. */
export function initialComposerDraftDecision(args: {
  incoming: string; current: string; sessionId: string | null;
  expectedProject: string | undefined; project: string; ready: boolean;
}): "wait" | "apply" | "review" | "keep" {
  if (!args.incoming.trim() || args.sessionId || !args.ready || !args.expectedProject || args.expectedProject !== args.project) return "wait";
  if (args.current === args.incoming) return "keep";
  return args.current.trim() ? "review" : "apply";
}

export function readComposerDraft(key: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function writeComposerDraft(key: string, text: string) {
  if (typeof window === "undefined") return;
  try {
    if (text) window.localStorage.setItem(key, text);
    else window.localStorage.removeItem(key);
  } catch {
    /* best effort */
  }
}

export function useDraftPersistence(
  key: string,
  value: string,
  delayMs = 250,
  { enabled = true }: { enabled?: boolean } = {},
): { clearNow: () => void; trackEdit: (text: string) => void } {
  // Latest key/value for the unmount flush below, kept current by the
  // debounce effect (which runs after every value change) and by clearNow.
  const latestRef = useRef<{ key: string; value: string } | null>(enabled ? { key, value } : null);

  useEffect(() => {
    latestRef.current = enabled ? { key, value } : null;
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      // Read once: the ref is nullable now that persistence can be disabled,
      // and the key check is what stops a debounce queued for the previous
      // scope from writing its text under the new key.
      const latest = latestRef.current;
      if (latest?.key === key) writeComposerDraft(key, latest.value);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [key, value, delayMs, enabled]);

  // Flush on unmount or key change: debounce cleanup CANCELS a pending write, so
  // unmounting within delayMs of the last keystroke dropped the draft's tail
  // (pane-set remounts, mode switches). Safe against sent-prompt
  // resurrection: send paths call clearNow before any same-tick unmount, and
  // clearNow updates latestRef, so the flush writes "" — never pre-send text.
  useEffect(
    () => () => {
      if (latestRef.current) writeComposerDraft(latestRef.current.key, latestRef.current.value);
    },
    [key],
  );

  // A document reload does not run React's unmount cleanup. Flush the latest
  // restored text before leaving, including the tail still in the debounce.
  useEffect(() => {
    const flush = () => {
      const latest = latestRef.current;
      if (latest?.key === key) writeComposerDraft(key, latest.value);
    };
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [key]);

  const clearNow = useCallback(() => {
    // A null latestRef means persistence is disabled, not that some other key
    // owns the draft — only an actual mismatch is a stale caller.
    if (latestRef.current && latestRef.current.key !== key) return;
    latestRef.current = { key, value: "" };
    writeComposerDraft(key, "");
  }, [key]);
  const trackEdit = useCallback((text: string) => {
    if (enabled && latestRef.current?.key === key) latestRef.current = { key, value: text };
  }, [enabled, key]);
  return { clearNow, trackEdit };
}

/** A reused composer must switch text and persistence ownership together. */
export function useComposerDraft(key: string, delayMs = 250) {
  const [draft, setDraft] = useState(() => ({ key, value: readComposerDraft(key) }));
  const committedDraft = useRef(draft);
  useLayoutEffect(() => { committedDraft.current = draft; }, [draft]);
  if (draft.key !== key) {
    setDraft({ key, value: readComposerDraft(key) });
  }
  const value = draft.key === key ? draft.value : "";
  const { clearNow: clearPersistedDraft, trackEdit } = useDraftPersistence(key, value, delayMs);
  const setValue = useCallback((next: SetStateAction<string>) => {
    const current = committedDraft.current;
    // Async work started on another thread must not change this draft.
    if (current.key !== key) return;
    const updated = { key, value: typeof next === "function" ? next(current.value) : next };
    // Session promotion can arrive before React commits this edit. Transfer
    // the accepted value, including a send's clear, rather than a stale render.
    committedDraft.current = updated;
    trackEdit(updated.value);
    setDraft(updated);
  }, [key, trackEdit]);
  const clearNow = useCallback(() => {
    if (committedDraft.current.key !== key) return;
    committedDraft.current = { key, value: "" };
    clearPersistedDraft();
  }, [key, clearPersistedDraft]);
  const transferTo = useCallback((destination: string) => {
    if (committedDraft.current.key !== key || destination === key) return;
    writeComposerDraft(destination, committedDraft.current.value);
    clearNow();
  }, [key, clearNow]);
  return { value, setValue, clearNow, transferTo };
}

export function chatComposerDraftKey(
  namespace: string,
  context: { familiarId: string; sessionId: string | null; project: string; host: string },
): string {
  return `${namespace}:scoped:${JSON.stringify(
    context.sessionId
      ? ["session", context.familiarId, context.sessionId]
      : ["compose", context.familiarId, context.project, context.host],
  )}`;
}
