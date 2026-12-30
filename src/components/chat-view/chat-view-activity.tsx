"use client";

import { createContext, useContext, useId, useMemo, useRef, useState } from "react";
import type { ProgressEvent, Turn } from "@/lib/chat-turn-state";
import { toolStatusCounts } from "@/lib/chat-tool-state";
import { callCounts, callsLabel } from "@/lib/run-activity-counts";
import { describeToolCall } from "@/lib/tool-action";
import { toolArgDetail } from "@/lib/tool-arg-summary";
import { chatRunTotals } from "@/lib/chat-session-context";
import { identityGapSentence } from "@/lib/chat-response-metadata";
import { STOPPED_STEP_ID } from "@/lib/chat-stopped-reply";
import { openFamiliarProjects } from "@/lib/familiar-projects-events";
import { Icon } from "@/lib/icon";
import { Button } from "@/components/ui/button";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { Popover, PopoverBody } from "@/components/ui/popover";
import { RichText } from "@/components/rich-text";
import { RunTotalsBreakdown } from "@/components/chat-session-context-row";
import { ChatReasoningDisclosure } from "@/components/chat-reasoning-disclosure";
import { DurationText, fmtDuration, ToolGroup } from "@/components/chat-view-tool-blocks";

export function ReasoningBlock({
  reasoning,
  durationMs,
  pending,
  label = "Reasoning summary",
  source,
  plainText,
  countWords = true,
}: {
  reasoning: string;
  durationMs?: number;
  pending: boolean;
  label?: string;
  source?: string;
  plainText?: boolean;
  countWords?: boolean;
}) {
  const wordCount = useMemo(
    () => reasoning.split(/\s+/).filter(Boolean).length,
    [reasoning],
  );
  return (
    <ChatReasoningDisclosure pending={pending} summary={<>
        <span className="inline-flex items-center gap-1.5">
          <Icon name="ph:brain" width={12} aria-hidden />
          {label}
        </span>
        {(typeof durationMs === "number" && durationMs > 0) || countWords ? (
          <span className="cave-tool-summary__meta">
            {typeof durationMs === "number" && durationMs > 0
              ? `Worked for ${fmtDuration(durationMs)}`
              : `${wordCount} ${wordCount === 1 ? "word" : "words"}`}
          </span>
        ) : null}
    </>}>
      <div className="cave-reasoning-body mt-2 border-t border-[var(--border-hairline)]/70 pt-2 text-[length:var(--text-sm)] leading-5 text-[var(--text-secondary)]">
        {source ? <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">{source}</p> : null}
        {plainText ? <p className="whitespace-pre-wrap break-words">{reasoning}</p> : <RichText text={reasoning} />}
      </div>
    </ChatReasoningDisclosure>
  );
}

/** The step to surface as "what's happening now": the most recent running
 *  event, else the last event. Shared by ProgressGroup and RunActivityStrip. */
export function currentProgress(progress: ProgressEvent[]): ProgressEvent | undefined {
  return (
    [...progress].reverse().find((event) => event.status === "running") ??
    progress[progress.length - 1]
  );
}

/** Whose Projects a step's own action opens (#7104). */
export const ProgressFamiliarContext = createContext<string | null>(null);

/** Activity is already behind the turn or run-strip disclosure. Keep this
 * inner timeline flat; individual diagnostics open only when requested. */
export function ProgressGroup({ progress, pending }: {
  progress: ProgressEvent[];
  pending: boolean;
}) {
  const settled = progress.filter((event) => event.status !== "running").length;
  const total = progress.length;
  const current = currentProgress(progress);
  const errors = progress.some((event) => event.status === "error");
  const notices = progress.filter((event) => event.status === "notice").length;
  const percent = total > 0 ? Math.round((settled / total) * 100) : 0;
  const label = errors ? "Activity needs attention" : pending ? "Activity in progress" : "Run activity";

  return (
    <section className="cave-progress-group" aria-label={label} data-pending={pending || undefined}>
      <div className="cave-progress-head">
        <span className="cave-progress-heading">{label}</span>
        <span className="cave-progress-count">{settled} of {total} settled</span>
      </div>
      {pending && current?.status === "running" ? <p className="cave-progress-current">{current.label}</p> : null}
      {notices > 0 ? <p className="cave-progress-notices">{notices} {notices === 1 ? "notice" : "notices"} recorded</p> : null}
      {pending ? (
        <span className="cave-progress-bar" aria-hidden>
          <span className="cave-progress-bar__fill" style={{ width: `${percent}%` }} />
        </span>
      ) : null}
      <ol className="cave-progress-list" role="list">
        {progress.map((event) => <ProgressRow key={event.id} event={event} pending={pending} />)}
      </ol>
    </section>
  );
}

export function ProgressRow({ event, pending }: { event: ProgressEvent; pending: boolean }) {
  const statusIcon = event.status === "error" ? "ph:warning-circle"
    : event.status === "notice" ? "ph:info"
    : event.status === "done" ? "ph:check-circle" : "ph:circle-dashed";
  const statusLabel = event.status === "error" ? "Error"
    : event.status === "notice" ? "Notice"
    : event.status === "done" ? "Complete" : pending ? "Running" : "Unfinished";
  const compatibilityNotice = event.status === "notice" && /compatibility/.test(event.id);
  const longLabel = event.label.length > 120 || event.label.includes("\n");
  const label = compatibilityNotice ? "Runtime compatibility notice"
    : longLabel ? `${statusLabel} details` : event.label;
  const detail = label !== event.label
    ? [event.label, event.detail].filter(Boolean).join("\n\n") : event.detail;
  const row = (
    <>
      <Icon name={statusIcon} width={14} aria-hidden />
      <span className="cave-progress-label"><span className="sr-only">{statusLabel}: </span>{label}</span>
      <span className="cave-progress-meta"><DurationText durationMs={event.durationMs} /></span>
    </>
  );
  const rowClass = `cave-progress-row cave-progress-row--${event.status}`;
  const familiarId = useContext(ProgressFamiliarContext);
  const opensProjects = event.id === "boundary-sentinel" && familiarId !== null;
  return (
    <li className="cave-progress-step" data-running={pending && event.status === "running" || undefined}>
      {detail ? (
        <DisclosurePanel className="cave-progress-disclosure" triggerProps={{ className: rowClass }} summary={row}>
          <div className="cave-progress-detail">{detail}</div>
        </DisclosurePanel>
      ) : <div className={rowClass}>{row}</div>}
      {opensProjects ? (
        <Button size="sm" variant="secondary" leadingIcon="ph:folders-bold" className="cave-progress-action"
          onClick={() => openFamiliarProjects({ familiarId })}>
          Open Projects
        </Button>
      ) : null}
    </li>
  );
}

/**
 * Run-activity summary on the chat title row (#5953).
 */
export function RunActivityStrip({
  activeTurn,
  lastTurn,
  turns,
  identityGaps = [],
}: {
  activeTurn: Turn | undefined;
  lastTurn: Turn | undefined;
  /** Every turn of the chat, for the totals. */
  turns: Turn[];
  /** What the last run's runtime did not report about itself (#5953). */
  identityGaps?: string[];
}) {
  const [expanded, setExpanded] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelId = useId();
  const live = !!activeTurn;
  const turn = activeTurn ?? lastTurn;
  const totals = chatRunTotals(turns);

  const tools = turn?.tools ?? [];
  const progress = turn?.progress ?? [];
  const recorded = tools.length > 0 || progress.length > 0;
  if (!recorded && !totals) return null;

  const toolCounts = toolStatusCounts(tools.map((t) => t.status));
  const runningTool = [...tools].reverse().find((t) => toolStatusCounts([t.status]).running);
  const runningToolDetail = live && runningTool ? toolArgDetail(runningTool.name, runningTool.input) : "";
  const step = currentProgress(progress);
  const running = tools.length ? toolCounts.running : progress.filter((p) => p.status === "running").length;
  const issues = toolCounts.error + progress.filter((p) => p.status === "error").length;
  const { requested, unknown, rejected, cancelled } = toolCounts;
  const stopped = !live && turn?.lifecycle === "cancelled";
  const failed = !live && (turn?.lifecycle === "failed" || Boolean(turn?.error));
  const notices = progress.filter((p) => p.status === "notice" && p.id !== STOPPED_STEP_ID).length;
  const calls = callCounts(tools.map((t) => t.status)).calls;

  let headline: string;
  if (live && runningTool) {
    headline = describeToolCall(runningTool.name, runningTool.input).title;
  } else if (live) {
    headline = step?.label ?? "Working…";
  } else {
    headline = failed ? "Last run failed" : issues ? "Last run needs attention" : stopped ? "You stopped the last run" : "Last run";
  }

  const showHeadline = live || failed || issues > 0 || stopped || !totals;
  const tint = live ? "is-live" : failed || issues ? "is-issue" : stopped || notices || unknown || rejected || cancelled ? "is-notice" : "is-ok";
  return (
    <div className={`cave-run-activity ${tint}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="cave-run-activity__trigger ui-touch-reach focus-ring"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-haspopup="dialog"
        aria-label={live ? "Agent activity" : "Run summary"}
        aria-describedby={`${showHeadline ? `${panelId}-headline ` : ""}${panelId}-counts`}
        title={live && runningTool && runningToolDetail ? `${runningTool.name}(${runningToolDetail})` : !live && totals ? totals.title : headline}
      >
        <Icon
          name={live ? "ph:circle-dashed" : failed || issues ? "ph:warning-circle" : stopped || notices || unknown || rejected || cancelled ? "ph:info" : "ph:check-circle"}
          width={13}
          className="cave-run-activity__icon"
          aria-hidden
        />
        {showHeadline ? <span id={`${panelId}-headline`} className={failed && totals ? "sr-only" : "cave-run-activity__headline"}>{headline}</span> : null}
        <span id={`${panelId}-counts`} className="cave-run-activity__counts">
          {!live && totals ? <span className="cave-run-activity__totals">{totals.line}</span> : null}
          {requested ? <span className="cave-tool-count">{requested} requested</span> : null}
          {unknown ? <span className="cave-tool-count">{unknown} without a result</span> : null}
          {rejected ? <span className="cave-tool-count">{rejected} rejected</span> : null}
          {cancelled ? <span className="cave-tool-count">{cancelled} cancelled</span> : null}
          {running ? <span className="cave-tool-count cave-tool-count--running">{running} running</span> : null}
          {notices ? <span className="cave-tool-count cave-tool-count--notice">{notices} {notices === 1 ? "notice" : "notices"}</span> : null}
          {issues ? <span className="cave-tool-count cave-tool-count--error">{issues} {issues === 1 ? "issue" : "issues"}</span> : null}
          {live && calls ? <span className="cave-tool-count">{callsLabel(calls)}</span> : null}
        </span>
        <Icon name={expanded ? "ph:caret-up" : "ph:caret-down"} width={11} className="cave-run-activity__caret" aria-hidden />
      </button>
      <Popover
        open={expanded}
        onOpenChange={setExpanded}
        anchorRef={triggerRef}
        placement="bottom-end"
        minWidth={360}
        className="cave-run-activity-popover"
        ariaLabel={live ? "Agent activity" : "Run details"}
      >
        <PopoverBody>
          <div id={panelId} className="cave-run-activity-panel">
            {recorded || (!live && identityGaps.length) ? (
              <section className="cave-run-activity-section" aria-labelledby={`${panelId}-run`}>
                <h3 id={`${panelId}-run`} className="cave-run-activity-section__title">{live ? "This run" : "Last run"}</h3>
                {live && runningTool && runningToolDetail ? (
                  <div className="cave-run-activity-context" title={`${runningTool.name}(${runningToolDetail})`}>
                    <span className="cave-run-activity-context__tool">{runningTool.name}</span>({runningToolDetail})
                  </div>
                ) : null}
                {!live && identityGaps.length ? (
                  <div className="cave-run-activity-identity">{identityGapSentence(identityGaps)}</div>
                ) : null}
                {progress.length ? <ProgressGroup progress={progress} pending={live} /> : null}
                {tools.length ? <ToolGroup tools={tools} /> : null}
              </section>
            ) : null}
            {totals ? (
              <section className="cave-run-activity-section" aria-labelledby={`${panelId}-chat`}>
                <h3 id={`${panelId}-chat`} className="cave-run-activity-section__title">This chat</h3>
                <RunTotalsBreakdown totals={totals} />
              </section>
            ) : null}
          </div>
        </PopoverBody>
      </Popover>
    </div>
  );
}
