"use client";

import "@/styles/chat-speed-switch.css";

// A chat's speed (#7104), separate from how hard the model thinks. It offers
// only what the model lists. A speed that can cost more shows its cost and
// waits for a yes the first time, and keeps the cost in view while it is on.

import { useEffect, useId, useRef, useState } from "react";
import { SegmentedRadioGroup } from "@opencoven/ui/components/ui/segmented-control";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import {
  markSpeedCostSeen,
  speedCostSeen,
  speedDetail,
  speedPickFor,
  STANDARD_SPEED,
  type ChatSpeed,
} from "@/lib/chat-speed";
import { Icon } from "@/lib/icon";

const storage = () => {
  try { return window.localStorage; } catch { return null; }
};

export type ChatSpeedSwitchProps = {
  speed: ChatSpeed;
  /** The chat's speed, or null for Standard. */
  value: string | null;
  onChange: (value: string | null) => void;
  disabled?: boolean;
  autoFocus?: boolean;
};

export function ChatSpeedSwitch({ speed, value, onChange, disabled = false, autoFocus = false }: ChatSpeedSwitchProps) {
  const { announce } = useAnnouncer();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const noteId = useId();
  const [askingFor, setAskingFor] = useState<string | null>(null);
  const asking = speedPickFor(speed, askingFor);
  const current = speedPickFor(speed, value) ?? speed.values[0]!;

  const focusCurrent = () => requestAnimationFrame(() =>
    rootRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true }));

  useEffect(() => {
    if (!autoFocus) return;
    const frame = focusCurrent();
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

  const pick = (next: string) => {
    const option = speedPickFor(speed, next);
    if (option?.mayCostMore && option.value !== value && !speedCostSeen(storage(), option.value)) {
      setAskingFor(option.value);
      announce(`${speedDetail(option)} Choose Use ${option.label} or Keep ${current.label}.`);
      return;
    }
    setAskingFor(null);
    onChange(option?.value ?? null);
  };

  return (
    <div ref={rootRef} className="chat-speed" data-costs={current.mayCostMore ? "" : undefined}>
      <div className="chat-speed__row">
        <span className="chat-speed__label" aria-hidden>{speed.label}</span>
        <SegmentedRadioGroup
          aria-label={speed.label}
          aria-describedby={noteId}
          density="compact"
          value={current.value}
          disabled={disabled}
          options={speed.values.map((option) => ({ value: option.value, label: option.label }))}
          onValueChange={pick}
        />
      </div>
      <p id={noteId} className="chat-speed__note">
        {asking || current.mayCostMore ? <Icon name="ph:info" width={12} aria-hidden /> : null}
        <span>{speedDetail(asking ?? current)}</span>
      </p>
      {asking && !disabled ? (
        <div role="group" aria-label={`Use ${asking.label}?`} className="chat-speed__ask">
          <Button
            size="sm"
            onClick={() => {
              markSpeedCostSeen(storage(), asking.value);
              setAskingFor(null);
              onChange(asking.value);
              focusCurrent();
            }}
          >
            Use {asking.label}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setAskingFor(null);
              focusCurrent();
            }}
          >
            Keep {current.label}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Whether a speed is the everyday one, so a chip needn't mention it. */
export function chatSpeedLabel(speed: ChatSpeed | null | undefined, value: string | null | undefined): string | null {
  if (!speed) return null;
  return (speedPickFor(speed, value) ?? speed.values.find((option) => option.value === STANDARD_SPEED))?.label ?? null;
}
