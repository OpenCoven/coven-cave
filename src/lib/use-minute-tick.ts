import { useSyncExternalStore } from "react";

/**
 * Re-renders subscribed components about once a minute so relative-time labels
 * ("4m ago") stay current without waiting for a data refresh.
 *
 * Shared across all mounted consumers (one 60s timer instead of N) and paused
 * while `document.hidden` so background tabs incur zero periodic re-renders.
 */
let tickCount = 0;
let lastTickAt = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let attachedDocument: Document | null = null;
const listeners = new Set<() => void>();

function emitTick() {
  lastTickAt = Date.now();
  tickCount += 1;
  for (const fn of listeners) fn();
}

function startTimer() {
  if (timer !== null) return;
  if (typeof document !== "undefined" && document.hidden) return;
  timer = setInterval(emitTick, 60_000);
}

function stopTimer() {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

function onVisibilityChange() {
  if (typeof document === "undefined") return;
  if (document.hidden) {
    stopTimer();
    return;
  }
  if (Date.now() - lastTickAt >= 60_000) {
    emitTick();
  }
  startTimer();
}

function attachVisibilityListener() {
  const currentDoc = typeof document !== "undefined" ? document : null;
  if (attachedDocument === currentDoc) return;
  attachedDocument?.removeEventListener("visibilitychange", onVisibilityChange);
  attachedDocument = currentDoc;
  attachedDocument?.addEventListener("visibilitychange", onVisibilityChange);
}

function detachVisibilityListener() {
  attachedDocument?.removeEventListener("visibilitychange", onVisibilityChange);
  attachedDocument = null;
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  if (listeners.size === 1) {
    lastTickAt = Date.now();
    startTimer();
  }
  attachVisibilityListener();
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) {
      stopTimer();
      detachVisibilityListener();
    }
  };
}

const getSnapshot = () => tickCount;
const getServerSnapshot = () => 0;

export function useMinuteTick(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
