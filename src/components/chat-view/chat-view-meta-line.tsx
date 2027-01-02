"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { Familiar, SessionRow } from "@/lib/types";
import type { ChatTurnLifecycle } from "@/lib/chat-turn-state";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import type { ChatUsagePlanSnapshot } from "@/lib/chat-usage-plan";
import type { SkillOption } from "@/lib/slash-skill";
import { usageBreakdown, usageSummary, type TurnUsage } from "@/lib/usage-format";
import { computeContextMeter } from "@/lib/context-meter";
import {
  identityGapLabel,
  identityGapSentence,
  responseMetadataIdentity,
  runtimeIdentityGaps,
  type ChatResponseMetadata,
} from "@/lib/chat-response-metadata";
import { readCelebrationsEnabled } from "@/lib/celebrations-pref";
import { SETTLE_MIN_RUN_MS, shouldFlare } from "@/lib/flare-cooldown";
import { chatSessionStateFromLifecycle } from "@/lib/chat-session-status";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import { Icon } from "@/lib/icon";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { SessionStatusPill } from "@/components/ui/session-status-pill";
import { FamiliarIcon } from "@/components/familiar-icon";
import { ChatTitleEditable } from "@/components/chat-session-header";
import { UsagePlanChip } from "@/components/chat-usage-chip";
import { useSetupOpener } from "@/components/onboarding-local-setup-host";
import {
  metaLineSegments,
  metaLineState,
  responseModelLabel,
} from "./chat-view-helpers";

export function ChatPickerOption({
  listboxId,
  index,
  active,
  optionRef,
  onHighlight,
  onSelect,
  children,
}: {
  listboxId: string;
  index: number;
  active: boolean;
  optionRef: React.RefObject<HTMLButtonElement | null>;
  onHighlight: (index: number) => void;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <li id={`${listboxId}-opt-${index}`} role="option" aria-selected={active}>
      <button
        type="button"
        tabIndex={-1}
        ref={active ? optionRef : null}
        onMouseEnter={() => onHighlight(index)}
        onClick={onSelect}
        className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[length:var(--text-base)] transition-colors ${
          active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]/60"
        }`}
      >
        {children}
      </button>
    </li>
  );
}

/** CHAT-D12-02: compact per-turn token/cost readout ("12.4k tok · $0.08")
 *  with the full breakdown in the tooltip. Renders nothing when the harness
 *  emitted no usage (e.g. the OpenClaw bridge). */
export function UsageText({ usage, costUsd }: { usage?: TurnUsage; costUsd?: number }) {
  const summary = usageSummary(usage, costUsd);
  if (!summary) return null;
  return (
    <span
      className="font-mono text-[length:var(--text-2xs)] text-[var(--text-muted)]"
      title={usageBreakdown(usage, costUsd) ?? undefined}
    >
      {summary}
    </span>
  );
}

// Message-shaped placeholder shown while an existing transcript is restoring —
// alternating assistant (left) / user (right) ghost bubbles instead of a bare
// notice, matching the app-wide skeleton convention.
export function ChatHistorySkeleton() {
  const rows: { side: "left" | "right"; width: string; lines: number }[] = [
    { side: "left", width: "62%", lines: 3 },
    { side: "right", width: "46%", lines: 2 },
    { side: "left", width: "70%", lines: 2 },
    { side: "right", width: "38%", lines: 1 },
    { side: "left", width: "56%", lines: 3 },
  ];
  return (
    <div className="flex flex-col gap-5 py-4" role="status" aria-label="Loading chat history">
      {rows.map((row, i) => (
        <div key={i} className={`flex ${row.side === "right" ? "justify-end" : "justify-start"}`}>
          <div
            className="flex flex-col gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-raised)]/35 p-3"
            style={{ width: row.width, maxWidth: "72%" }}
          >
            {Array.from({ length: row.lines }).map((_, l) => (
              <Skeleton key={l} variant="text" width={l === row.lines - 1 ? "70%" : "100%"} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function ChatHistoryNotice({
  variant,
  title,
  body,
  onRetry,
  onBack,
}: {
  variant: "empty" | "error";
  title: string;
  body: string;
  onRetry?: (() => void) | null;
  onBack?: (() => void) | null;
}) {
  const actions = onRetry || onBack ? (
    <>
      {onBack ? (
        <Button variant="ghost" size="sm" onClick={onBack}>
          Back to chats
        </Button>
      ) : null}
      {onRetry ? (
        <Button variant="primary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </>
  ) : undefined;

  return variant === "error" ? (
    <ErrorState
      className="mx-auto w-full max-w-sm"
      headline={title}
      subtitle={body}
      actions={actions}
    />
  ) : (
    <EmptyState
      className="mx-auto w-full max-w-sm"
      icon="ph:chats"
      headline={title}
      subtitle={body}
      actions={actions}
    />
  );
}

export function FlowSessionTranscriptFallback({
  transcript,
  onRetry,
  onBack,
}: {
  transcript: string;
  onRetry?: (() => void) | null;
  onBack?: (() => void) | null;
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-raised)]/35 p-4 text-left">
      <div className="flex items-start gap-3">
        <Icon name="ph:flow-arrow" width={20} className="mt-0.5 shrink-0 text-[var(--text-muted)]" />
        <div className="min-w-0 flex-1">
          <p className="text-[length:var(--text-base)] font-semibold text-[var(--text-primary)]">Flow session output</p>
          <p className="mt-1 max-w-[68ch] text-[length:var(--text-sm)] leading-[1.5] text-[var(--text-muted)]">
            This flow session has no saved chat transcript yet, so CovenCave is showing the flow output instead.
          </p>
        </div>
        {(onRetry || onBack) && (
          <div className="flex shrink-0 gap-2">
            {onBack && (
              <button
                type="button"
                className="cave-btn cave-btn--ghost cave-btn--sm"
                onClick={onBack}
              >
                Back
              </button>
            )}
            {onRetry && (
              <button
                type="button"
                className="cave-btn cave-btn--primary cave-btn--sm"
                onClick={onRetry}
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>
      <pre className="mt-4 max-h-[min(58vh,640px)] overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-base)]/45 p-4 font-mono text-[length:var(--text-sm)] leading-relaxed text-[var(--text-primary)]">{transcript}</pre>
    </div>
  );
}

/** Keep offline recovery in reach even when the shell banner was dismissed.
 * Setup checks prerequisites and reports start failures with recovery guidance. */
export function MetaLineStartDaemon() {
  const { openSetup, setupHost } = useSetupOpener("banner");
  return (
    <>
      <Button
        variant="secondary"
        size="xs"
        leadingIcon="ph:gear-six"
        className="cave-chat-meta-setup"
        onClick={openSetup}
      >
        Open setup
      </Button>
      {setupHost}
    </>
  );
}

export function MetaLineElapsed({ since }: { since: string }) {
  const start = new Date(since).getTime();
  const [elapsed, setElapsed] = useState(() => Math.max(0, Math.floor((Date.now() - start) / 1000)));
  useEffect(() => {
    setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
  }, [start]);
  useVisibleInterval(() => {
    setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
  }, 1000, true);
  return (
    <span aria-hidden="true" className="cave-chat-meta-line__elapsed">{` · ${elapsed}s`}</span>
  );
}

export function ComposerContextMeter({ usage, model }: { usage?: TurnUsage; model?: string }) {
  const meter = computeContextMeter(usage, model);
  if (!meter) return null;
  const title = `Context ${meter.percent}% full — ${meter.usedTokens.toLocaleString()} of ${meter.windowTokens.toLocaleString()} tokens${meter.known ? "" : " (window size estimated)"}`;
  return (
    <span className="cave-composer-context-meter" data-level={meter.level} title={title}>
      <meter className="cave-composer-context-meter__track" aria-label={title} min={0} max={100} value={meter.percent}>
        {meter.percent}%
      </meter>
      <span>{`Context ${meter.known ? "" : "≈"}${meter.percent}%`}</span>
    </span>
  );
}

/** Single header row: title and quiet provenance, with one status pill
 *  carrying the response state and transport indicator. */
export function MetaLine({
  session,
  taskTitle,
  hasResponse,
  checkingHistory,
  historyDenied,
  linkedContext,
  busy,
  lifecycle,
  pendingSince,
  error,
  daemonRunning,
  durationMs,
  usage,
  costUsd,
  usagePlan,
  responseMetadata,
  familiar,
  projectRoot,
  onSessionsChanged,
  generateTitle,
  readOnly = false,
  children,
}: {
  session: SessionRow | null;
  taskTitle?: string;
  hasResponse: boolean;
  checkingHistory: boolean;
  historyDenied: boolean;
  linkedContext: ChatLinkedContext | null;
  busy: boolean;
  lifecycle: ChatTurnLifecycle | null;
  /** createdAt of the in-flight assistant turn — start of the elapsed ticker. */
  pendingSince?: string | null;
  error: boolean;
  daemonRunning: boolean | undefined;
  durationMs: number | undefined;
  usage?: TurnUsage;
  costUsd?: number;
  usagePlan: ChatUsagePlanSnapshot | null;
  responseMetadata?: ChatResponseMetadata;
  familiar: Familiar;
  projectRoot?: string;
  onSessionsChanged?: () => void;
  /** Derives a title from the live transcript for the title row's sparkle. */
  generateTitle?: () => string | null;
  readOnly?: boolean;
  /** Supplemental activity shares the metadata row outside its live region. */
  children?: React.ReactNode;
}) {
  const showRunning = busy || (checkingHistory && session?.status === "running");
  const state = metaLineState({ busy: showRunning, lifecycle, error, daemonRunning });
  const sessionState = chatSessionStateFromLifecycle({ lifecycle, busy: showRunning, error, daemonRunning });
  const [settleFlare, setSettleFlare] = useState(false);
  const prevStateRef = useRef(state);
  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = state;
    if (prev !== "streaming" || state !== "complete") return;
    if ((durationMs ?? 0) < SETTLE_MIN_RUN_MS) return;
    if (!readCelebrationsEnabled() || !shouldFlare("session-settle")) return;
    setSettleFlare(true);
    window.setTimeout(() => setSettleFlare(false), 900);
  }, [state, durationMs]);
  const identity = responseMetadataIdentity(responseMetadata);
  const metaModel = identity?.model ?? undefined;
  const metaHarness = identity ? `${identity.harness}${identity.version ? ` ${identity.version}` : ""}` : undefined;
  const identityGaps = runtimeIdentityGaps(identity);
  const segments = hasResponse ? metaLineSegments({
    state,
    lifecycle,
    harness: metaHarness,
    model: metaModel,
    identityGaps,
    runtime: responseMetadata?.runtime ?? session?.runtime,
    projectRoot: session?.project_root ?? projectRoot,
    durationMs,
    usage,
    costUsd,
  }) : [];
  const identitySegmentCount = (metaHarness ? 1 : 0) + (metaModel ? 1 : 0) + (identityGaps.length ? 1 : 0);
  const provenanceSegments =
    state === "complete"
      ? segments.slice(identitySegmentCount)
      : segments;
  const task = linkedContext?.task ?? null;
  const titleOverride =
    session && task && (session.title ?? "").startsWith("Task context:")
      ? `Task: ${task.title}`
      : null;
  if (taskTitle && state !== "streaming") {
    return (
      <div className="cave-chat-meta-line">
        {session && (titleOverride ?? session.title) !== taskTitle ? (
          <ChatTitleEditable session={session} displayTitleOverride={titleOverride} onSessionsChanged={onSessionsChanged} generateTitle={generateTitle} readOnly={readOnly} />
        ) : null}
        {children}
      </div>
    );
  }
  return (
    <div className={`cave-chat-meta-line cave-chat-meta-line--${state}${settleFlare ? " cave-chat-meta-line--reward" : ""}`} data-lifecycle={state}>
      <span className="cave-chat-header-avatar" aria-hidden="true">
        <FamiliarIcon familiar={familiar} size={session || hasResponse ? "lg" : "sm"} />
      </span>
      {session && (!taskTitle || (titleOverride ?? session.title) !== taskTitle) ? (
        <ChatTitleEditable
          session={session}
          displayTitleOverride={titleOverride}
          onSessionsChanged={onSessionsChanged}
          generateTitle={generateTitle}
          readOnly={readOnly}
        />
      ) : null}
      <div className="cave-chat-meta-line__details">
        <span className="cave-chat-meta-line__meta focus-ring-inset" title={metaModel ?? undefined} role="status" aria-live="polite" tabIndex={0}>
      {!historyDenied && state === "offline" ? (
        <>
          {!session && <span className="cave-chat-meta-line__identity">{familiar.display_name}</span>}
          <span className="cave-chat-meta-line__offline"><Icon name="ph:plugs" width={12} aria-hidden />Server offline</span>
        </>
      ) : !historyDenied && sessionState.key !== "completed" ? (
        // A finished run is the resting state: the reply says it finished, so
        // only something live or wrong gets a badge here (#7312).
        <SessionStatusPill
          className="shrink-0"
          status={sessionState.key}
          transport={sessionState.transport}
        />
      ) : null}
          {state === "complete" ? (
            <span className="cave-chat-meta-line__identity">
              {familiar.display_name}
              {hasResponse && metaHarness ? ` · ${metaHarness}` : ""}
              {hasResponse && metaModel ? ` · ${responseModelLabel(metaModel)}` : ""}
            </span>
          ) : null}
          <span
            className={`cave-chat-meta-line__provenance${state === "complete" ? " reveal-on-hover" : ""}`}
          >
            {state === "complete" && hasResponse && identityGaps.length ? (
              <>
                {" · "}
                <span className="cave-chat-meta-line__unverified" title={identityGapSentence(identityGaps)}>{identityGapLabel(identityGaps)}</span>
              </>
            ) : null}
            {provenanceSegments.map((seg, i) => (
              <Fragment key={i}>
                {i > 0 || state === "complete" ? " · " : null}
                {typeof seg === "string" ? (
                  seg
                ) : "gaps" in seg ? (
                  <span className="cave-chat-meta-line__unverified" title={identityGapSentence(seg.gaps)}>{identityGapLabel(seg.gaps)}</span>
                ) : (
                  <span className="cave-chat-meta-line__dir" title={seg.dir.title}>
                    <Icon name="ph:folder" width={11} aria-hidden />
                    {seg.dir.label}
                  </span>
                )}
              </Fragment>
            ))}
            {state === "complete" ? <UsagePlanChip usagePlan={usagePlan} /> : null}
          </span>
          {state === "streaming" && pendingSince ? <MetaLineElapsed since={pendingSince} /> : null}
          {state === "streaming" ? " · esc to cancel" : null}
        </span>
        {state === "offline" ? <MetaLineStartDaemon /> : null}
        {children}
      </div>
    </div>
  );
}

export function renderSkillOptionContent(skill: SkillOption) {
  return (
    <>
      <Icon name="ph:sparkle" width={15} className="shrink-0 text-[var(--accent-presence)]" aria-hidden />
      <span className="font-medium text-[var(--text-primary)]">{skill.name}</span>
      <span className="flex-1 truncate text-[length:var(--text-sm)] text-[var(--text-muted)]">
        {skill.description || skill.id}
      </span>
      {skill.argumentHint ? (
        <span className="font-mono text-[length:var(--text-2xs)] text-[var(--text-muted)]">
          {skill.argumentHint}
        </span>
      ) : null}
    </>
  );
}
