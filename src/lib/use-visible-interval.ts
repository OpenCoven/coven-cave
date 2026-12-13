"use client";

import { useEffect, useRef } from "react";

/**
 * Run a local UI ticker (`callback`) every `intervalMs` ONLY while the document
 * is visible, clearing the underlying `setInterval` immediately when hidden so
 * background tabs cause zero timer wakeups or React re-renders.
 *
 * When visibility returns, fires one catch-up tick immediately so timestamp-
 * derived readouts (elapsed durations, relative ages, countdowns) update on the
 * first visible frame without waiting for a full interval.
 */
export function useVisibleInterval(
  callback: () => void,
  intervalMs: number,
  enabled = true,
): void {
  const cbRef = useRef(callback);
  cbRef.current = callback;

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;
    let timerId: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      if (timerId !== null) return;
      timerId = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        cbRef.current();
      }, intervalMs);
    };

    const stop = () => {
      if (timerId === null) return;
      clearInterval(timerId);
      timerId = null;
    };

    const onVisibilityChange = () => {
      if (typeof document === "undefined") return;
      if (document.hidden) {
        stop();
      } else {
        cbRef.current();
        start();
      }
    };

    if (typeof document === "undefined" || !document.hidden) {
      start();
    }
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    return () => {
      stop();
      if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [enabled, intervalMs]);
}
