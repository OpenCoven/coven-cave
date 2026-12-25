"use client";

import "@/styles/thinking-level-control.css";

// Thinking level control. One discrete slider for every harness: its stops are
// Auto plus exactly the levels the selected model reports (see
// model-control-capabilities), drawn as a rising staircase of bars. Filled
// bars carry a slow wave whose tempo rises with the level; reduced motion
// keeps the same picture still. The level's name, what it changes and how it
// reaches the model are always written out, so colour and motion are never
// the only signal.

import { useCallback, useEffect, useId, useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { ModelControlCapability } from "@/lib/model-control-capabilities";
import { thinkingLevelHint, thinkingLevelLabel, thinkingLevelRank } from "@/lib/thinking-levels";

export const THINKING_AUTO_LABEL = "Auto";

export type ThinkingLevelControlProps = {
  capability: ModelControlCapability;
  /** The explicit pick, or undefined for Auto (nothing is sent). */
  value: string | undefined;
  onChange: (value: string | null) => void;
  /** How the pick reaches the model ("Applied by the runtime", …). */
  deliveryNote: string;
  disabled?: boolean;
  /** Inline in a compact surface (Quick Chat) rather than inside a popover. */
  compact?: boolean;
  autoFocus?: boolean;
  /** Closes a host popover (Enter, a click on the current stop). */
  onCommit?: () => void;
  label?: string;
};

/** The stops, left to right: Auto, then the capability's levels in scale order. */
export function thinkingStops(capability: ModelControlCapability): string[] {
  const values = capability.values.map((option) => option.value);
  const ranked = values.every((value) => thinkingLevelRank(value) >= 0);
  return ["", ...(ranked ? [...values].sort((a, b) => thinkingLevelRank(a) - thinkingLevelRank(b)) : values)];
}

export function thinkingStopLabel(capability: ModelControlCapability, stop: string): string {
  if (!stop) return THINKING_AUTO_LABEL;
  return capability.values.find((option) => option.value === stop)?.label ?? thinkingLevelLabel(stop);
}

/** One sentence for the current stop, used as the slider's spoken value. */
export function thinkingStopDescription(capability: ModelControlCapability, stop: string): string {
  if (!stop) {
    return capability.defaultValue
      ? `Auto, the model's default: ${thinkingStopLabel(capability, capability.defaultValue)}`
      : "Auto, the model's own default";
  }
  const hint = thinkingLevelHint(stop);
  return hint ? `${thinkingStopLabel(capability, stop)}, ${hint.toLowerCase()}` : thinkingStopLabel(capability, stop);
}

/** The next stop for a key, or null when the key is not the slider's. */
export function thinkingStopForKey(key: string, index: number, count: number): number | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return Math.min(count - 1, index + 1);
    case "ArrowLeft":
    case "ArrowDown":
      return Math.max(0, index - 1);
    case "PageUp":
      return Math.min(count - 1, index + 2);
    case "PageDown":
      return Math.max(0, index - 2);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

export function ThinkingLevelControl({
  capability,
  value,
  onChange,
  deliveryNote,
  disabled = false,
  compact = false,
  autoFocus = false,
  onCommit,
  label = "Thinking",
}: ThinkingLevelControlProps) {
  const stops = thinkingStops(capability);
  const current = value && stops.includes(value) ? value : "";
  const index = stops.indexOf(current);
  const levels = stops.length - 1;
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const labelId = useId();
  const noteId = useId();

  useEffect(() => {
    if (!autoFocus) return;
    const frame = requestAnimationFrame(() => trackRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

  const pick = useCallback((next: number) => {
    const stop = stops[next];
    if (stop === undefined || stop === current) return;
    onChange(stop || null);
  }, [current, onChange, stops]);

  const stopAt = (clientX: number): number | null => {
    const track = trackRef.current;
    if (!track) return null;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.min(stops.length - 1, Math.floor(fraction * stops.length));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.key === "Enter") {
      if (onCommit) {
        event.preventDefault();
        onCommit();
      }
      return;
    }
    const next = thinkingStopForKey(event.key, index, stops.length);
    if (next === null) return;
    event.preventDefault();
    pick(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0) return;
    const next = stopAt(event.clientX);
    if (next === null) return;
    draggingRef.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    pick(next);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || disabled) return;
    const next = stopAt(event.clientX);
    if (next !== null) pick(next);
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const description = thinkingStopDescription(capability, current);
  const hint = current ? thinkingLevelHint(current) : null;
  // 0 at Auto, 1 at the deepest level: drives height, fill and wave tempo.
  const intensity = levels > 0 ? index / levels : 0;

  return (
    <div
      className="thinking-level"
      data-compact={compact ? "" : undefined}
      data-disabled={disabled ? "" : undefined}
      style={{ "--thinking-intensity": intensity } as React.CSSProperties}
    >
      <div className="thinking-level__head">
        <span id={labelId} className="thinking-level__label">{label}</span>
        <span className="thinking-level__value" aria-hidden>
          {thinkingStopLabel(capability, current)}
        </span>
      </div>
      <div
        ref={trackRef}
        className="thinking-level__track"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-labelledby={labelId}
        aria-describedby={noteId}
        aria-valuemin={0}
        aria-valuemax={levels}
        aria-valuenow={index}
        aria-valuetext={description}
        aria-disabled={disabled || undefined}
        data-level={current || "auto"}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {stops.map((stop, stopIndex) => {
          const isAuto = stop === "";
          const filled = !isAuto && stopIndex <= index;
          return (
            <span
              key={stop || "auto"}
              className="thinking-level__stop"
              data-auto={isAuto ? "" : undefined}
              data-filled={filled ? "" : undefined}
              data-current={stopIndex === index ? "" : undefined}
              data-default={!isAuto && stop === capability.defaultValue ? "" : undefined}
              style={{
                "--stop-index": stopIndex,
                "--stop-height": isAuto ? 0.28 : 0.3 + 0.7 * (stopIndex / Math.max(1, levels)),
              } as React.CSSProperties}
              aria-hidden
              title={thinkingStopLabel(capability, stop)}
            >
              <span className="thinking-level__bar" />
            </span>
          );
        })}
      </div>
      <div className="thinking-level__scale" aria-hidden>
        <span>{THINKING_AUTO_LABEL}</span>
        {levels > 0 ? <span>{thinkingStopLabel(capability, stops[stops.length - 1]!)}</span> : null}
      </div>
      <p id={noteId} className="thinking-level__note">
        {hint ?? (capability.defaultValue
          ? `Uses the model's default, ${thinkingStopLabel(capability, capability.defaultValue)}`
          : "Leaves the model on its own default")}
        <span className="thinking-level__delivery"> · {deliveryNote}</span>
      </p>
    </div>
  );
}

/** A three-bar glyph for the composer chip: how much of the scale is in use. */
export function ThinkingMeter({ capability, value }: { capability: ModelControlCapability; value: string | undefined }) {
  const stops = thinkingStops(capability);
  const index = value ? Math.max(0, stops.indexOf(value)) : 0;
  const fraction = stops.length > 1 ? index / (stops.length - 1) : 0;
  const lit = index === 0 ? 0 : Math.max(1, Math.round(fraction * 3));
  return (
    <span className="thinking-meter" data-auto={index === 0 ? "" : undefined} aria-hidden>
      {[1, 2, 3].map((bar) => (
        <span key={bar} className="thinking-meter__bar" data-lit={bar <= lit ? "" : undefined} />
      ))}
    </span>
  );
}
