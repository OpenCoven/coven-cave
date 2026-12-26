"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { navigationHistory } from "./surface-history";

export type SurfaceHistoryOptions<T> = {
  /** Stable identity for the level, e.g. "chat:scope". */
  id: string;
  initial: T;
  /**
   * Collapse a burst of moves on this level into one entry. Leave at 0 for a
   * tab strip, where every pick is a destination. Raise it for a filter or a
   * search box, where a burst is one intent and should cost one Back press.
   */
  coalesceMs?: number;
  /** Whether a value can still be shown. Back skips one that cannot. */
  exists?: (value: T) => boolean;
  /** False keeps the value out of storage. Required for anything typed. */
  persist?: boolean;
};

export type SurfaceHistory<T> = {
  value: T;
  /**
   * A user-initiated move to another value — records it, so Back returns to
   * where they were. This is what a tab strip's onChange calls.
   */
  select: (next: T) => void;
  /**
   * A programmatic landing: a deep link, a cross-surface handoff, a restored
   * preference. Records nothing, so Back does not have to step through a
   * destination the user never chose.
   */
  show: (next: T) => void;
  /**
   * True when Back, Forward or a reload brought this value here. A default read
   * on mount (a stored choice, the address) must then leave it alone. Read it
   * in an effect.
   */
  restored: () => boolean;
};

/**
 * Track a level whose value already lives somewhere else — a persisted
 * surface preference, a store, a parent's state.
 *
 * Returns the `select` to call instead of the raw setter on a user-initiated
 * move. Programmatic landings keep using the raw setter and record nothing,
 * which is the same `select`/`show` split as {@link useSurfaceHistory}.
 */
export function useTrackedSurfaceValue<T>({
  id,
  value,
  onRestore,
  coalesceMs = 0,
  active = true,
}: {
  id: string;
  value: T;
  onRestore: (value: T) => void;
  coalesceMs?: number;
  /** False while the level is not part of the page on screen. */
  active?: boolean;
}): (next: T) => void {
  const valueRef = useRef(value);
  valueRef.current = value;
  const restoreRef = useRef(onRestore);
  restoreRef.current = onRestore;

  useEffect(() => {
    if (!active) return;
    return navigationHistory().registerLevel({
      id,
      value: valueRef.current,
      apply: (restored) => restoreRef.current(restored as T),
    }).unregister;
  }, [id, active]);
  // The owner can change the value itself; the place follows.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else if (active) navigationHistory().sync(id, value);
    // `active` alone registers above, with the value of that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, value]);

  return useCallback(
    (next: T) => {
      const prev = valueRef.current;
      if (Object.is(prev, next)) return;
      navigationHistory().record(id, prev, next, coalesceMs);
      restoreRef.current(next);
    },
    [id, coalesceMs],
  );
}

/**
 * Make Back close an overlay instead of navigating.
 *
 * An overlay is not a place. While it is open, Back closes it; once closed,
 * however that happened, neither arrow brings it back.
 *
 * Not for every overlay: a gated flow that owns its own stepper, a live call,
 * or a destructive confirmation should stay out, where a stray Back cannot
 * dismiss it.
 */
export function useOverlayHistory({
  id,
  open,
  setOpen,
}: {
  id: string;
  open: boolean;
  setOpen: (open: boolean) => void;
}): { openOverlay: () => void; closeOverlay: () => void } {
  const setOpenRef = useRef(setOpen);
  setOpenRef.current = setOpen;

  useEffect(() => {
    if (!open) return;
    navigationHistory().openOverlay(id, () => setOpenRef.current(false));
    return () => navigationHistory().dropOverlay(id);
  }, [id, open]);

  const openOverlay = useCallback(() => setOpenRef.current(true), []);
  const closeOverlay = useCallback(() => setOpenRef.current(false), []);
  return { openOverlay, closeOverlay };
}

/**
 * The same contract for an overlay whose state is the thing it is showing
 * rather than a boolean: `null` is closed.
 */
export function useDetailOverlayHistory<T>({
  id,
  value,
  setValue,
}: {
  id: string;
  value: T | null;
  setValue: (value: T | null) => void;
}): { openDetail: (next: T) => void; closeDetail: () => void } {
  const setValueRef = useRef(setValue);
  setValueRef.current = setValue;
  const { closeOverlay } = useOverlayHistory({ id, open: value !== null, setOpen: () => setValueRef.current(null) });
  const openDetail = useCallback((next: T) => setValueRef.current(next), []);
  return { openDetail, closeDetail: closeOverlay };
}

/**
 * Give a surface's tab strip, section picker, or filter its own navigation
 * level.
 *
 * The distinction that matters is `select` vs `show`. A handoff that also moves
 * a level the Workspace already tracks — opening a session, following a
 * `?mode=` alias onto a specific tab — must `show`, or one user action costs
 * two Back presses.
 */
export function useSurfaceHistory<T>({
  id,
  initial,
  coalesceMs = 0,
  exists,
  persist,
}: SurfaceHistoryOptions<T>): SurfaceHistory<T> {
  const [value, setValue] = useState<T>(initial);
  const valueRef = useRef<T>(initial);
  valueRef.current = value;
  const existsRef = useRef(exists);
  existsRef.current = exists;
  const restoredRef = useRef(false);

  const select = useCallback(
    (next: T) => {
      const prev = valueRef.current;
      if (Object.is(prev, next)) return;
      valueRef.current = next;
      setValue(next);
      navigationHistory().record(id, prev, next, coalesceMs);
    },
    [id, coalesceMs],
  );

  const show = useCallback((next: T) => {
    if (Object.is(valueRef.current, next)) return;
    valueRef.current = next;
    setValue(next);
    navigationHistory().sync(id, next);
  }, [id]);

  const restored = useCallback(() => restoredRef.current, []);

  useEffect(() => {
    const registration = navigationHistory().registerLevel({
      id,
      value: valueRef.current,
      persist,
      exists: (stored) => existsRef.current?.(stored as T) ?? true,
      apply: (stored) => {
        valueRef.current = stored as T;
        setValue(stored as T);
      },
    });
    if (registration.restored) restoredRef.current = true;
    return registration.unregister;
  }, [id, persist]);

  return { value, select, show, restored };
}

/**
 * For a page that only learns after loading that what it shows is gone. If Back
 * or Forward brought the person here, the history carries on past it; someone
 * who followed a link stays and reads the page's own message.
 */
export function useMissingPlace(missing: boolean): void {
  useEffect(() => {
    if (missing) navigationHistory().missing();
  }, [missing]);
}
