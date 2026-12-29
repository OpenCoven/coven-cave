"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";

/**
 * Report a move away from the bottom while following: upward wheel, touch, key
 * and scrollbar input, or any scroll up that no layout change explains.
 */
export function observeScrollRelease(
  el: HTMLElement,
  followingRef: RefObject<boolean>,
  release: () => void,
  onReleasedScroll?: () => void,
): () => void {
  let lastTouchY: number | null = null;
  // A transcript that fits cannot be scrolled up with a wheel or touch drag.
  const scrollable = () => el.scrollHeight - el.clientHeight > 1;
  const onWheel = (e: WheelEvent) => {
    if (e.deltaY < 0 && followingRef.current && scrollable()) release();
  };
  const onTouchStart = (e: TouchEvent) => {
    lastTouchY = e.touches[0]?.clientY ?? null;
  };
  const onTouchMove = (e: TouchEvent) => {
    const y = e.touches[0]?.clientY;
    if (y === undefined) return;
    // Finger moving down the screen drags content down = scrolling up.
    if (lastTouchY !== null && y > lastTouchY && followingRef.current && scrollable()) {
      release();
    }
    lastTouchY = y;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.key === "PageUp" || e.key === "Home" || e.key === "ArrowUp") && followingRef.current) {
      release();
    }
  };
  // A gutter grab signals intent only after the scroll position moves up.
  // Native scrollbar drags do not produce wheel, touch, or key events.
  let scrollbarGrab = false;
  const onMouseDown = (e: MouseEvent) => {
    if (e.target === el && e.offsetX >= el.clientWidth) scrollbarGrab = true;
  };
  const onMouseUp = () => {
    scrollbarGrab = false;
  };
  // Moving focus scrolls the page without any of that input (#7253). Pins only
  // move down, so moving up at an unchanged size means the reader went elsewhere.
  const position = () => ({ top: el.scrollTop, height: el.scrollHeight, viewport: el.clientHeight });
  let last = position();
  // True from start() until the frame after the next one has begun.
  const forTwoFrames = () => {
    let frame = 0;
    const wait = (left: number) => {
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (left > 1) wait(left - 1);
      });
    };
    const stop = () => { cancelAnimationFrame(frame); frame = 0; };
    return { active: () => frame !== 0, start: () => { stop(); wait(2); }, stop };
  };
  // When content folds away the end moves up, and WebKit can move the page up
  // once more a frame later, before the pin lands. Wait for that pin, unless
  // focus just moved: that is always the reader.
  const settling = forTwoFrames();
  const focusMoved = forTwoFrames();
  const onFocusIn = () => focusMoved.start();
  const onScroll = () => {
    const previous = last;
    last = position();
    const sameSize = last.height === previous.height && last.viewport === previous.viewport;
    if (last.height - last.viewport < previous.height - previous.viewport) settling.start();
    if (followingRef.current) {
      if (scrollbarGrab && el.scrollHeight - el.scrollTop - el.clientHeight > 4) release();
      else if (
        (focusMoved.active() || (sameSize && !settling.active())) &&
        last.top < previous.top && last.height - last.top - last.viewport > 4
      ) release();
    } else {
      onReleasedScroll?.();
    }
  };
  el.addEventListener("wheel", onWheel, { passive: true });
  el.addEventListener("touchstart", onTouchStart, { passive: true });
  el.addEventListener("touchmove", onTouchMove, { passive: true });
  el.addEventListener("keydown", onKeyDown);
  el.addEventListener("focusin", onFocusIn);
  el.addEventListener("mousedown", onMouseDown);
  window.addEventListener("mouseup", onMouseUp);
  el.addEventListener("scroll", onScroll, { passive: true });
  return () => {
    settling.stop();
    focusMoved.stop();
    el.removeEventListener("focusin", onFocusIn);
    el.removeEventListener("wheel", onWheel);
    el.removeEventListener("touchstart", onTouchStart);
    el.removeEventListener("touchmove", onTouchMove);
    el.removeEventListener("keydown", onKeyDown);
    el.removeEventListener("mousedown", onMouseDown);
    window.removeEventListener("mouseup", onMouseUp);
    el.removeEventListener("scroll", onScroll);
  };
}

/** Schedule one immediate bottom assignment per frame while following. */
export function useCoalescedScrollPin(
  scrollRef: RefObject<HTMLElement | null>,
  followingRef: RefObject<boolean>,
): () => void {
  const pinFrameRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (pinFrameRef.current !== null) {
      cancelAnimationFrame(pinFrameRef.current);
      // StrictMode and Suspense can rerun effects while retaining this ref.
      pinFrameRef.current = null;
    }
  }, []);

  return useCallback(() => {
    if (!followingRef.current || pinFrameRef.current !== null) return;
    pinFrameRef.current = requestAnimationFrame(() => {
      pinFrameRef.current = null;
      const el = scrollRef.current;
      if (!el || !followingRef.current) return;
      el.scrollTop = el.scrollHeight;
    });
  }, [scrollRef, followingRef]);
}

/**
 * Follow streaming output in Quick Chat and Group Chat. Pins are immediate
 * and frame-coalesced. Moving up releases following, and reaching the
 * bottom (within 4 px) restores it.
 *
 * Callers choose when to pin and when to follow explicitly on send, jump, or
 * conversation switch. Main Chat also uses the input observer and keeps its
 * windowed transcript and late-layout pinning.
 */
export function useStickToBottom(
  scrollRef: RefObject<HTMLElement | null>,
  opts?: {
    /** Observe stick/release flips (e.g. to show a "jump to latest" pill). */
    onStickChange?: (stuck: boolean) => void;
  },
): { stuckRef: RefObject<boolean>; schedulePin: () => void; stick: () => void } {
  const stuckRef = useRef(true);
  const onStickChangeRef = useRef(opts?.onStickChange);
  onStickChangeRef.current = opts?.onStickChange;

  const setStuck = useCallback((next: boolean) => {
    if (stuckRef.current === next) return;
    stuckRef.current = next;
    onStickChangeRef.current?.(next);
  }, []);

  const schedulePin = useCoalescedScrollPin(scrollRef, stuckRef);

  const stick = useCallback(() => {
    setStuck(true);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [scrollRef, setStuck]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    return observeScrollRelease(el, stuckRef, () => setStuck(false), () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= 4) setStuck(true);
    });
  }, [scrollRef, setStuck]);

  return { stuckRef, schedulePin, stick };
}
