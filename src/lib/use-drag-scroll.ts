"use client";

import { useEffect, useRef, type RefObject } from "react";
import { isSettled, releaseVelocity, restingPoint, rubberBand, stepSpring, type DragSample } from "@/lib/drag-scroll-physics";

/** A press that moves less than this is still a click on the card. */
const DRAG_THRESHOLD_PX = 6;

/**
 * Lets a mouse or pen drag a horizontal strip. It follows the pointer, glides
 * on when thrown, settles on a card, and gives a little at each end. Touch
 * keeps the browser's own scrolling, and keyboard, wheel and arrow buttons
 * work as before: any of them stops a glide at once.
 *
 * The strip reads `data-dragging` and `data-gliding` for its cursor and to
 * pause scroll snapping, and `--strip-stretch` for the pull past an end.
 */
export function useDragScroll(ref: RefObject<HTMLElement | null>) {
  const frame = useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let press: { id: number; x: number; from: number; dragging: boolean; samples: DragSample[] } | null = null;
    let position = 0;
    let swallowClick = false;

    const max = () => Math.max(0, el.scrollWidth - el.clientWidth);
    const place = (next: number) => {
      position = next;
      const inside = Math.min(max(), Math.max(0, next));
      el.scrollLeft = inside;
      el.style.setProperty("--strip-stretch", `${(inside - next).toFixed(2)}px`);
    };
    const stop = () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      delete el.dataset.gliding;
      el.style.removeProperty("--strip-stretch");
    };
    const stops = () => {
      const pad = Number.parseFloat(getComputedStyle(el).paddingLeft) || 0;
      return [...el.children].map((child) => (child as HTMLElement).offsetLeft - el.offsetLeft - pad);
    };

    const glide = (velocity: number) => {
      const target = restingPoint(position, velocity, stops(), max());
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        place(target);
        stop();
        return;
      }
      el.dataset.gliding = "true";
      let state = { position, velocity };
      let last = performance.now();
      const tick = (now: number) => {
        state = stepSpring(state, target, now - last);
        last = now;
        if (isSettled(state, target)) {
          place(target);
          stop();
          return;
        }
        place(state.position);
        frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
    };

    const onDown = (event: PointerEvent) => {
      swallowClick = false;
      if (event.pointerType === "touch" || event.button !== 0 || max() <= 1) return;
      // Catching a moving strip holds it; that press is not a click on a card.
      swallowClick = frame.current !== 0;
      const from = frame.current ? position : el.scrollLeft;
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      press = { id: event.pointerId, x: event.clientX, from, dragging: false, samples: [{ x: event.clientX, t: event.timeStamp }] };
    };
    const onMove = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.id) return;
      const moved = event.clientX - press.x;
      if (!press.dragging) {
        if (Math.abs(moved) < DRAG_THRESHOLD_PX) return;
        press.dragging = true;
        swallowClick = true;
        el.dataset.dragging = "true";
        el.setPointerCapture(press.id);
      }
      press.samples = [...press.samples.slice(-7), { x: event.clientX, t: event.timeStamp }];
      place(rubberBand(press.from - moved, max(), el.clientWidth));
    };
    const onEnd = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.id) return;
      const { dragging, samples } = press;
      press = null;
      delete el.dataset.dragging;
      if (dragging || swallowClick) {
        position = dragging ? position : el.scrollLeft;
        glide(event.type === "pointerup" && dragging ? releaseVelocity(samples, event.timeStamp) : 0);
      }
    };
    const onClick = (event: MouseEvent) => {
      // detail 0 is a keyboard press, which no drag ever makes.
      if (!swallowClick || event.detail === 0) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const interrupt = () => {
      if (frame.current) stop();
    };
    // A picture's own drag ghost would end the gesture.
    const noGhost = (event: DragEvent) => event.preventDefault();

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onEnd);
    el.addEventListener("pointercancel", onEnd);
    el.addEventListener("click", onClick, true);
    el.addEventListener("dragstart", noGhost);
    el.addEventListener("wheel", interrupt, { passive: true });
    el.addEventListener("keydown", interrupt);
    return () => {
      stop();
      delete el.dataset.dragging;
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onEnd);
      el.removeEventListener("pointercancel", onEnd);
      el.removeEventListener("click", onClick, true);
      el.removeEventListener("dragstart", noGhost);
      el.removeEventListener("wheel", interrupt);
      el.removeEventListener("keydown", interrupt);
    };
  }, [ref]);

  /** For controls outside the strip that are about to scroll it. */
  return () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    const el = ref.current;
    if (!el) return;
    delete el.dataset.gliding;
    el.style.removeProperty("--strip-stretch");
  };
}
