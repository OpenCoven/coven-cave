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
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/lib/icon";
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
  /** Draw Cave's shared Buttons, led by one main action, instead of host chrome. */
  shared?: boolean;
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
export function HarnessFixButtons({ failure, busy = false, onUseHarness, buttonClassName, shared = false }: HarnessFixProps) {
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

  const copyCommand = () => {
    if (!command) return;
    void copyText(command).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1500);
    });
  };
  const fixes: { key: string; icon: IconName; text: string; title: string; run: () => void }[] = targets.map((target) => ({
    key: target.id,
    icon: "ph:plugs",
    text: `Use ${target.label}`,
    title: `Switch this familiar to ${target.label} and retry`,
    run: () => void onUseHarness?.(target.id),
  }));
  if (command) {
    fixes.push({ key: "copy", icon: copied ? "ph:check-bold" : "ph:terminal-window", text: copied ? "Copied" : "Copy fix command", title: command, run: copyCommand });
  }

  return fixes.map((fix, index) => shared ? (
    <Button key={fix.key} size="sm" variant={index === 0 ? "primary" : "ghost"} leadingIcon={fix.icon} disabled={busy} title={fix.title} onClick={fix.run}>
      {fix.text}
    </Button>
  ) : (
    <button key={fix.key} type="button" className={btn} disabled={busy} title={fix.title} onClick={fix.run}>
      <Icon name={fix.icon} width={11} aria-hidden />
      {fix.text}
    </button>
  ));
}
