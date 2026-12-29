"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

type Props = {
  /** Present only while Coven is confirmed stopped on this computer. */
  onStartCoven?: () => Promise<unknown>;
  onRetry?: () => void;
};

/**
 * The next step when the familiar list can't be read. Checking again can't
 * start a stopped Coven, so that case offers the start instead (#7281). The
 * list reloads by itself once Coven is running.
 */
export function RosterRecoveryButton({ onStartCoven, onRetry }: Props) {
  const [starting, setStarting] = useState(false);
  if (onStartCoven || starting) {
    return (
      <Button
        variant="primary"
        leadingIcon="ph:play-fill"
        loading={starting}
        onClick={() => {
          if (!onStartCoven) return;
          setStarting(true);
          void onStartCoven().finally(() => setStarting(false));
        }}
      >
        Start Coven
      </Button>
    );
  }
  return onRetry ? (
    <Button variant="primary" leadingIcon="ph:arrow-clockwise" onClick={onRetry}>Retry</Button>
  ) : null;
}
