"use client";

/**
 * Inline fix actions for a parsed harness/runtime failure (cave-noox).
 *
 * Every surface that shows a daemon harness error (chat error strip, group
 * chat error replies, board task-chat errors) renders this row instead of a
 * dead-end message: one "Use <Adapter>" button per switch target, and a
 * "Copy fix command" button when the error quotes `coven adapter …` commands.
 *
 * Style-neutral on purpose — hosts pass `buttonClassName` so the buttons
 * inherit the surrounding strip/bubble/banner chrome.
 */

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/lib/icon";
import { copyText } from "@/lib/clipboard";
import {
  harnessFixCommand,
  harnessSwitchTargets,
  type HarnessFailure,
} from "@/lib/harness-failure";

const DEFAULT_BTN =
  "focus-ring inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-base)]/50 px-2 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)] disabled:opacity-40";

type HarnessFixProps = {
  failure: HarnessFailure;
  /** Disables the buttons while the host is already switching/retrying. */
  busy?: boolean;
  /** Switch the failing familiar to this adapter id (host PATCHes config + retries). */
  onUseHarness?: (harnessId: string) => void | Promise<void>;
  /** Host-supplied button chrome so the row matches the surrounding surface. */
  buttonClassName?: string;
  /** Chrome for the first button, when the host leads with one main action. */
  firstClassName?: string;
};

/** Whether this failure has any button to offer. */
function hasHarnessFix({ failure, onUseHarness }: Pick<HarnessFixProps, "failure" | "onUseHarness">): boolean {
  return Boolean((onUseHarness && harnessSwitchTargets(failure).length) || harnessFixCommand(failure));
}

/** The buttons in a row of their own. */
export function HarnessFixActions({ className, ...props }: HarnessFixProps & { className?: string }) {
  if (!hasHarnessFix(props)) return null;
  return (
    <span className={`flex flex-wrap items-center gap-1 ${className ?? ""}`}>
      <HarnessFixButtons {...props} />
    </span>
  );
}

/** The buttons alone, for a host with its own row (#7205). */
export function HarnessFixButtons({ failure, busy = false, onUseHarness, buttonClassName, firstClassName }: HarnessFixProps) {
  const targets = onUseHarness ? harnessSwitchTargets(failure) : [];
  const command = harnessFixCommand(failure);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    [],
  );

  const btn = buttonClassName ?? DEFAULT_BTN;
  const first = firstClassName ?? btn;

  return (
    <>
      {targets.map((target, index) => (
        <button
          key={target.id}
          type="button"
          className={index === 0 ? first : btn}
          disabled={busy}
          onClick={() => void onUseHarness?.(target.id)}
          title={`Switch this familiar to ${target.label} and retry`}
        >
          <Icon name="ph:plugs" width={11} aria-hidden />
          Use {target.label}
        </button>
      ))}
      {command ? (
        <button
          type="button"
          className={targets.length ? btn : first}
          disabled={busy}
          onClick={() => {
            void copyText(command).then((ok) => {
              if (!ok) return;
              setCopied(true);
              if (copiedTimer.current) clearTimeout(copiedTimer.current);
              copiedTimer.current = setTimeout(() => setCopied(false), 1500);
            });
          }}
          title={command}
        >
          <Icon name={copied ? "ph:check-bold" : "ph:terminal-window"} width={11} aria-hidden />
          {copied ? "Copied" : "Copy fix command"}
        </button>
      ) : null}
    </>
  );
}
