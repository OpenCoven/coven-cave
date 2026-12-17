"use client";

import { useCallback, useEffect, useState, type DependencyList, type RefObject } from "react";

/**
 * Whether a horizontal scroll strip can still move toward either end, so its
 * edge fades and arrows appear only when there is something behind them. A
 * strip that already fits reports both ends reached, and the reading updates as
 * the strip scrolls (call `measure` from `onScroll`) or its box resizes.
 *
 * "At the start" is NOT scrollLeft === 0. A strip that carries inline padding
 * and snaps its cards to `start` comes to rest at scrollLeft === padding-left,
 * which would leave a back arrow over the first card with nothing behind it.
 * The threshold is the strip's real padding instead.
 */
export function useScrollStripEdges(
  ref: RefObject<HTMLElement | null>,
  deps: DependencyList = [],
) {
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const restingLeft = Number.parseFloat(getComputedStyle(el).paddingLeft) || 0;
    setAtStart(el.scrollLeft <= restingLeft + 1);
    setAtEnd(max <= 1 || el.scrollLeft >= max - 1);
  }, [ref]);

  useEffect(() => {
    measure();
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
    // The caller's deps say when the strip's contents change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, ...deps]);

  return { atStart, atEnd, measure };
}
