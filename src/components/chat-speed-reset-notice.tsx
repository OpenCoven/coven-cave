"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { Icon } from "@/lib/icon";

const TOUCH = "pointer-coarse:min-h-[var(--touch-target)]";

/** Says that a chat went back to Standard speed because its model doesn't have
 *  the one it was using (#7104). */
export function ChatSpeedResetNotice({ text, busy = false, onChangeModel, onClose }: {
  text: string | null;
  busy?: boolean;
  onChangeModel?: (from: HTMLElement) => void;
  onClose: () => void;
}) {
  const { announce } = useAnnouncer();
  useEffect(() => {
    if (text) announce(text);
  }, [announce, text]);
  if (!text) return null;
  return (
    <section
      aria-label="Speed changed"
      className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-2"
    >
      <Icon name="ph:info" width={13} aria-hidden className="shrink-0 text-[var(--text-muted)]" />
      <span className="min-w-0 flex-1 basis-56 text-[length:var(--text-xs)] text-[var(--text-secondary)]">{text}</span>
      <div className="flex shrink-0 items-center gap-1.5">
        {onChangeModel ? (
          <Button size="sm" variant="secondary" className={TOUCH} disabled={busy} onClick={(event) => onChangeModel(event.currentTarget)}>
            Change model
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" className={TOUCH} onClick={onClose}>Keep Standard</Button>
      </div>
    </section>
  );
}
