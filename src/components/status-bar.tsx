"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ChatTerminalFooter } from "@/components/chat-terminal-footer";
import { Icon, type IconName } from "@/lib/icon";
import type { SessionPrStatus } from "@/lib/session-pr-status";
import { formatCovenDuration, type CovenRunPill } from "@/lib/coven-run";

/**
 * StatusBar — the quiet bottom strip of the Home/Chat detail column
 * (chat-revamp phase D). Left: display-only context chips for the active
 * session (project · model · git branch · cwd). Right: the session's PR
 * status (accent dot + "PR #N · state", only when a PR is attached) and an
 * always-available Tasks chip with the live open-task count.
 *
 * Left chips are deliberately NON-interactive for now (no chevron, no
 * pointer — per the design rule that display-only chips must not pretend to
 * be pickers); the PR and Tasks chips are real buttons. Data flows in from
 * workspace.tsx (active session row + boardTaskCount); surfaces without a
 * session simply omit the session chips.
 */

export type StatusBarProps = {
  terminal?: { sessionId: string | null; projectRoot: string | null; mobileSlot?: HTMLElement | null };
  /** Registered-project display name for the active session's root, if any. */
  projectName?: string | null;
  model?: string | null;
  branch?: string | null;
  /** Active session working directory (project root). Shown shortened; the
   *  full path lives in the chip title. */
  cwd?: string | null;
  /** Derived PR badge (lib/session-pr-status) — omitted → no PR chip. */
  pr?: SessionPrStatus | null;
  taskCount: number;
  onViewTasks: () => void;
  onOpenPr?: (url: string) => void;
  /** Active coven run, if any — see {@link CovenRunPillChip}. */
  run?: CovenRunPill | null;
  /** Opens the coven and scrolls to its run. Omitted → the pill is a readout. */
  onJumpToRun?: () => void;
};

/** Compact tail of a filesystem path — "…/<basename>"; full path in title. */
export function shortCwd(root: string): string {
  const parts = root.replace(/\\/g, "/").replace(/\/+$/, "").split("/").filter(Boolean);
  if (parts.length <= 1) return root;
  return `…/${parts[parts.length - 1]}`;
}

function InfoChip({ icon, label, title }: { icon: IconName; label: string; title?: string }) {
  // Display-only: a span, not a button — no pointer cursor, no chevron.
  return (
    <span className="status-bar__chip" title={title ?? label}>
      <Icon name={icon} width="var(--icon-xs)" height="var(--icon-xs)" aria-hidden />
      <span className="status-bar__chip-label">{label}</span>
    </span>
  );
}

/**
 * The coven run pill (design proposal §11, second half).
 *
 * A compact echo of the run header, so run state survives scrolling deep into
 * history — and a jump-off back to the run. It reports only what the run model
 * derives; the one thing it computes is the clock, from the run's start
 * timestamp, so a reload shows the same number rather than restarting at zero.
 */
function CovenRunPillChip({
  run,
  onJumpToRun,
}: {
  run: CovenRunPill;
  onJumpToRun?: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const ticking = run.live && run.startedAtMs !== null;
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  const elapsed =
    run.startedAtMs !== null
      ? formatCovenDuration(now - run.startedAtMs)
      : !run.live
        ? formatCovenDuration(run.elapsedMs)
        : null;
  const label = elapsed ? `${run.label} · ${elapsed}` : run.label;
  const title = onJumpToRun ? `${label} — jump to this run` : label;
  const body = (
    <>
      <span className="status-bar__run-dot" data-live={run.live ? "true" : "false"} aria-hidden />
      {/* Colour is never the only channel: the icon and the label both carry it. */}
      <Icon name={run.icon} width="var(--icon-xs)" height="var(--icon-xs)" aria-hidden />
      <span className="status-bar__chip-label">{label}</span>
    </>
  );
  if (!onJumpToRun) {
    return (
      <span className="status-bar__chip status-bar__chip--run" data-tone={run.tone} title={title}>
        {body}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="status-bar__chip status-bar__chip--run status-bar__chip--action focus-ring"
      data-tone={run.tone}
      title={title}
      aria-label={title}
      onClick={onJumpToRun}
    >
      {body}
    </button>
  );
}

export function StatusBar({
  terminal,
  projectName,
  model,
  branch,
  cwd,
  pr,
  taskCount,
  onViewTasks,
  onOpenPr,
  run,
  onJumpToRun,
}: StatusBarProps) {
  const tasksLabel = taskCount > 0 ? `Open tasks — ${taskCount} open` : "Open tasks";
  const prBody = (
    <>
      <span className="status-bar__dot" aria-hidden />
      {pr?.label}
    </>
  );
  const footer = (trigger?: ReactNode) => (
    <footer className="status-bar" aria-label="Workspace status">
      <div className="status-bar__lead">
        {trigger}
        {projectName ? <InfoChip icon="ph:folder" label={projectName} title={`Project — ${projectName}`} /> : null}
        {model ? <InfoChip icon="ph:sparkle" label={model} title={`Model — ${model}`} /> : null}
        {branch ? <InfoChip icon="ph:git-branch" label={branch} title={`Branch — ${branch}`} /> : null}
        {cwd ? <InfoChip icon="ph:folder-open" label={shortCwd(cwd)} title={`Working directory — ${cwd}`} /> : null}
      </div>
      <div className="status-bar__trail">
        {run ? <CovenRunPillChip run={run} onJumpToRun={onJumpToRun} /> : null}
        {pr ? (
          onOpenPr ? (
            <button
              type="button"
              className="status-bar__chip status-bar__chip--pr status-bar__chip--action focus-ring"
              title={`${pr.label} — open on GitHub`}
              onClick={() => onOpenPr(pr.url)}
            >
              {prBody}
            </button>
          ) : (
            <span className="status-bar__chip status-bar__chip--pr" title={pr.label}>
              {prBody}
            </span>
          )
        ) : null}
        <button
          type="button"
          className="status-bar__chip status-bar__chip--action status-bar__chip--tasks focus-ring"
          onClick={onViewTasks}
          aria-label={tasksLabel}
          title={tasksLabel}
        >
          Tasks
          {taskCount > 0 ? (
            <span className="status-bar__count" aria-hidden>
              {taskCount > 99 ? "99+" : taskCount}
            </span>
          ) : null}
        </button>
      </div>
    </footer>
  );
  return terminal ? <ChatTerminalFooter {...terminal} footer={footer} /> : footer();
}
