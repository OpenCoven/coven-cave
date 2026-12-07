"use client";

import { useLayoutEffect, useRef } from "react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { Button } from "./button";
import "./rubber-segment.css";

// Adapted from the React Bits RubberSegment. The two thumb edges travel
// independently so a long move stretches before the trailing edge catches up.
export function RubberSegment({ items, value, onChange, ariaLabel, idPrefix }) {
  const index = items.findIndex(item => item.id === value);
  const count = items.length;
  const reduced = useReducedMotion();
  const start = useMotionValue(index / count);
  const end = useMotionValue((index + 1) / count);
  const clipPath = useTransform(() =>
    `inset(0 ${(1 - end.get()) * 100}% 0 ${start.get() * 100}% round var(--radius-control))`
  );
  const track = useRef(null);
  const gesture = useRef(null);
  const requested = useRef(null);
  const suppressClick = useRef(false);

  useLayoutEffect(() => {
    const local = requested.current === value;
    requested.current = null;
    const left = index / count;
    const right = (index + 1) / count;
    if (reduced || !local) {
      start.jump(left);
      end.jump(right);
      return;
    }
    const movingRight = left >= start.get();
    const spring = { type: "spring", stiffness: 490, damping: 35 };
    const a = animate(start, left, { ...spring, delay: movingRight ? 0.07 : 0 });
    const b = animate(end, right, { ...spring, delay: movingRight ? 0 : 0.07 });
    return () => { a.stop(); b.stop(); };
  }, [index, count, value, reduced, start, end]);

  function select(i) {
    if (i !== index) {
      requested.current = items[i].id;
      onChange(items[i].id);
    }
  }

  function resetThumb() {
    start.jump(index / count);
    end.jump((index + 1) / count);
  }

  function pointerMove(e) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x;
    if (!g.moved && Math.abs(dx) < 4) return;
    g.moved = true;
    const left = Math.max(0, Math.min(1 - 1 / count, index / count + dx / g.width));
    start.jump(left);
    end.jump(left + 1 / count);
    if (e.timeStamp > g.time) g.velocity = (e.clientX - g.lastX) / (e.timeStamp - g.time);
    g.time = e.timeStamp;
    g.lastX = e.clientX;
  }

  function finish(e, cancelled) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (!g.moved) return;
    suppressClick.current = true;
    const momentum = !reduced && e.timeStamp - g.time < 100 ? g.velocity * 70 : 0;
    const to = Math.max(0, Math.min(count - 1, Math.round(index + (e.clientX - g.x + momentum) / g.width * count)));
    if (cancelled || to === index) resetThumb();
    else {
      select(to);
      track.current.querySelectorAll('[role="tab"]')[to]?.focus({ preventScroll: true });
    }
  }

  return <div className="rubber-segment" ref={track} role="tablist" aria-label={ariaLabel}
    onPointerMove={pointerMove} onPointerUp={e => finish(e, false)}
    onPointerCancel={e => finish(e, true)} onLostPointerCapture={e => finish(e, true)}>
    <motion.span aria-hidden="true" className="rubber-segment__thumb" style={{ clipPath }} />
    {items.map((item, i) => <Button key={item.id} role="tab" variant="ghost" size="sm"
      id={idPrefix + "-tab-" + item.id} aria-controls={item.controlsId} aria-selected={i === index}
      tabIndex={i === index ? 0 : -1}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        suppressClick.current = false;
        if (i !== index) return;
        const width = e.currentTarget.getBoundingClientRect().width * count;
        gesture.current = { id: e.pointerId, x: e.clientX, lastX: e.clientX, time: e.timeStamp, velocity: 0, width, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onClick={e => {
        if (!suppressClick.current || e.detail === 0) select(i);
        suppressClick.current = false;
      }}
      onKeyDown={e => {
        const keys = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: count - 1 };
        if (!(e.key in keys)) return;
        e.preventDefault();
        const next = (keys[e.key] + count) % count;
        select(next);
        track.current.querySelectorAll('[role="tab"]')[next]?.focus();
      }}>{item.label}</Button>)}
  </div>;
}
