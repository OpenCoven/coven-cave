"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ChatModelState } from "@/lib/chat-model-state";
import { modelReplacementMessage } from "@/lib/chat-model-replacement";
import { Icon } from "@/lib/icon";
import type { RuntimeModelOption } from "@/lib/runtime-models";

const TOUCH = "pointer-coarse:min-h-[var(--touch-target)]";

/** Says when a saved model can't run here and which one Cave uses instead,
 *  before anything is sent (#7192). */
export function ChatModelReplacedNotice({
  state,
  models,
  busy,
  onChangeModel,
  onKeep,
  onClosed,
}: {
  state: ChatModelState;
  models: readonly RuntimeModelOption[];
  busy: boolean;
  onChangeModel: (from: HTMLElement) => void;
  /** Save the model in use as this chat's own. */
  onKeep?: () => void;
  onClosed: () => void;
}) {
  const [hidden, setHidden] = useState(false);
  const message = modelReplacementMessage(state, models);
  if (!message || hidden) return null;
  return (
    <section
      aria-label="Model changed"
      className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-2"
    >
      <Icon name="ph:info" width={13} aria-hidden className="shrink-0 text-[var(--text-muted)]" />
      <span role="status" className="min-w-0 flex-1 basis-56 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
        {message}
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button size="sm" variant="secondary" className={TOUCH} disabled={busy} onClick={(event) => onChangeModel(event.currentTarget)}>
          Change model
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className={TOUCH}
          disabled={busy}
          onClick={() => {
            setHidden(true);
            onKeep?.();
            onClosed();
          }}
        >
          {onKeep ? "Keep this model" : "Dismiss"}
        </Button>
      </div>
    </section>
  );
}
