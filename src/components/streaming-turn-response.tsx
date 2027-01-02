"use client";

import "@/styles/cave-chat.css";

import { RunDetailsLedger } from "@/components/response-run-details";
import { disclosureCount, DisclosurePanel } from "@/components/ui/disclosure";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import type { TurnResultState } from "@/lib/chat-result-markers";
import { responseRunDetails, type RunDetails } from "@/lib/chat-run-details";
import { Icon, type IconName } from "@/lib/icon";
import type { StreamingTurnViewModel } from "@/lib/streaming-turn-view-model";
import { StreamingMarkdownBlocks } from "./streaming-markdown-blocks";

const RESULT_PRESENTATION = {
  pending: { icon: "ph:circle", word: "pending" },
  running: { icon: "ph:circle-dashed", word: "running" },
  passed: { icon: "ph:check-circle", word: "passed" },
  attention: { icon: "ph:warning-circle", word: "needs attention" },
  failed: { icon: "ph:x-circle", word: "failed" },
} satisfies Record<TurnResultState, { icon: IconName; word: string }>;

export type StreamingTurnResponseProps = {
  turnId: string;
  familiarName: string;
  model: StreamingTurnViewModel;
  density: "full" | "compact";
  proseContent?: ReactNode;
  reasoningContent?: ReactNode;
  transcriptContent?: ReactNode;
  activityDetails?: ReactNode;
  /** The run's own record; shown with the activity in one disclosure. */
  runDetails?: ChatResponseMetadata;
  supplementaryContent?: ReactNode;
  announceLifecycle?: boolean;
  startedAt?: string;
  durationMs?: number;
  onStop?: () => void;
  canContinue?: boolean;
  onContinue?: () => void;
  onRetry?: () => void;
  onCopyCompleted?: () => void | boolean | Promise<void | boolean>;
  /** Main Chat (#5954): the status row is the turn's one author line. `name`
   *  replaces the bold familiar name; `meta` (time, hover extras) follows the
   *  status. Quick Chat passes neither and keeps its own row. */
  author?: { name: ReactNode; meta?: ReactNode };
  /** "hover" keeps Copy out of the resting line until the turn is hovered or
   *  focused. Stop, Continue and Retry always stay visible. */
  copyReveal?: "always" | "hover";
};

function isLive(model: StreamingTurnViewModel): boolean {
  return model.status === "working" || model.status === "answering";
}

function TurnResults({ model }: { model: StreamingTurnViewModel }) {
  if (model.results.length === 0) return null;

  return (
    <section
      className="streaming-turn-results"
      aria-label="Results"
      data-turn-results={true}
    >
      <div className="streaming-turn-results__label">Results</div>
      <div role="list" className="streaming-turn-results__list">
        {model.results.map((result) => {
          const presentation = RESULT_PRESENTATION[result.state];
          // "App tests failed" already says how it went. "Focused tests" doesn't,
          // and neither does "Failed uploads can be retried".
          const saysOutcome = ` ${result.label.trim().toLowerCase()}`.endsWith(` ${presentation.word}`);
          return (
            <div
              key={result.id}
              role="listitem"
              className={`streaming-turn-result streaming-turn-result--${result.state}`}
              aria-label={saysOutcome ? result.label : `${result.label} — ${presentation.word}`}
            >
              <Icon name={presentation.icon} width={14} aria-hidden={true} />
              <span className="streaming-turn-result__label">{result.label}</span>
              {/* A pass is the quiet case: its tick is enough. */}
              {result.state === "passed" || saysOutcome ? null : <span className="streaming-turn-result__word">{presentation.word}</span>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The one disclosure under a reply (#6588): what the run did, then the facts
 *  about the run itself. Its closed line counts the activity and names the same
 *  facts and gaps the details spell out. */
function TurnRunDisclosure({
  activityDetails,
  activityCount,
  runDetails,
  open,
  onOpenChange,
  onUserToggle,
}: {
  activityDetails: ReactNode;
  activityCount: number;
  runDetails: RunDetails | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUserToggle: () => void;
}) {
  // The turn's activity (tool groups, their cards and highlighted payloads)
  // mounts on the disclosure's first open, not with the transcript (#5572):
  // ordinary finished turns start closed, and a long thread would otherwise
  // build all of it up front. A cancelled turn with tool activity opens its
  // retained calls so an interrupted outcome is inspectable without another
  // interaction. Once opened it stays mounted, so closing is free.
  const [detailsMounted, setDetailsMounted] = useState(open);
  if (open && !detailsMounted) setDetailsMounted(true);
  const hasActivity = activityDetails !== undefined;
  const preview = [
    ...(hasActivity ? [disclosureCount(activityCount, "activity update")] : []),
    ...(runDetails?.facts ?? []),
  ].join(" · ");
  return (
    <DisclosurePanel className={`streaming-turn-activity${runDetails ? " cave-run-details" : ""}`}
      data-turn-activity={hasActivity || undefined}
      data-turn-run-details={runDetails ? true : undefined}
      open={open} onOpenChange={onOpenChange}
      triggerProps={{ onClick: onUserToggle }}
      summary="Run details" preview={preview}
    >
      {hasActivity && detailsMounted ? activityDetails : null}
      {runDetails ? <RunDetailsLedger details={runDetails} /> : null}
    </DisclosurePanel>
  );
}

function formatDuration(durationMs?: number, roundNonzeroUp = false): string | null {
  if (durationMs === undefined || !Number.isFinite(durationMs)) return null;
  const totalSeconds = Math.max(
    0,
    roundNonzeroUp && durationMs > 0
      ? Math.ceil(durationMs / 1_000)
      : Math.floor(durationMs / 1_000),
  );
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function transientPreambleFrom(text: string): string | null {
  const candidate = text.trim();
  if (!candidate || candidate.length > 120 || candidate.includes("\n")) return null;
  return /^(?:let me|i(?:'ll| will)|i'm going to)\s+(?:take a look|look|check|inspect|review|search|open|read)\b[^.!?…]*[.!?…]$/i.test(candidate)
    ? candidate
    : null;
}

export function StreamingTurnResponse({
  turnId,
  familiarName,
  model,
  density,
  proseContent,
  reasoningContent,
  transcriptContent,
  activityDetails,
  runDetails,
  supplementaryContent,
  announceLifecycle = true,
  startedAt,
  durationMs,
  onStop,
  canContinue,
  onContinue,
  onRetry,
  onCopyCompleted,
  author,
  copyReveal = "always",
}: StreamingTurnResponseProps) {
  const live = isLive(model);
  const headingRef = useRef<HTMLDivElement>(null);
  const liveHeading = useRef<{ turnId: string; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const heading = headingRef.current;
    if (!heading || typeof ResizeObserver === "undefined") return;
    // Keep the first line of prose in place when the live detail and Stop
    // control disappear. A changed pane width needs its own natural layout.
    if (!live && liveHeading.current?.turnId !== turnId) return;
    const measure = () => {
      const { width, height } = heading.getBoundingClientRect();
      if (live) liveHeading.current = { turnId, width, height };
      else if (width === liveHeading.current?.width) heading.style.minBlockSize = `${liveHeading.current.height}px`;
      else {
        liveHeading.current = null;
        heading.style.removeProperty("min-block-size");
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(heading);
    return () => {
      observer.disconnect();
      heading.style.removeProperty("min-block-size");
    };
  }, [live, turnId]);

  const details = responseRunDetails(runDetails);
  const hasToolActivity = model.activity.some((event) => event.source === "tool");
  const [activityOpen, setActivityOpen] = useState(
    () => model.status === "interrupted" && hasToolActivity,
  );
  const [copied, setCopied] = useState(false);
  const [announceFailure, setAnnounceFailure] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const userToggledActivityRef = useRef(false);
  const previousStatusRef = useRef(model.status);
  const startedAtMs = startedAt ? Date.parse(startedAt) : Number.NaN;
  const elapsedMs = live && Number.isFinite(startedAtMs)
    ? Math.max(0, now - startedAtMs)
    : durationMs;
  const elapsedLabel = formatDuration(elapsedMs, !live);
  const statusLabel =
    model.status === "working"
      ? "Using tools"
      : model.status === "answering"
        ? "Responding"
        : model.status === "complete"
          ? elapsedLabel
            ? `Completed in ${elapsedLabel}`
            : "Completed"
          : model.status === "interrupted"
            ? "Stopped"
            : "Failed";
  const transientPreamble = live && !model.currentActivity
    ? transientPreambleFrom(model.committedText)
    : null;
  const copyLabel = copied
    ? "Copied"
    : live
      ? "Copy current response"
      : model.status === "complete"
        ? "Copy completed response"
        : "Copy partial response";

  useEffect(() => {
    const enteredComplete =
      previousStatusRef.current !== "complete" && model.status === "complete";
    const enteredFailure =
      previousStatusRef.current !== "failed" && model.status === "failed";
    const enteredInterrupted =
      previousStatusRef.current !== "interrupted" && model.status === "interrupted";
    if (enteredComplete && !userToggledActivityRef.current) {
      setActivityOpen(false);
    }
    if (
      enteredInterrupted &&
      !userToggledActivityRef.current &&
      hasToolActivity
    ) {
      setActivityOpen(true);
    }
    setAnnounceFailure(announceLifecycle && enteredFailure);
    previousStatusRef.current = model.status;
  }, [announceLifecycle, hasToolActivity, model.status]);

  useEffect(() => {
    if (!live || !startedAt) return;
    setNow(Date.now());
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = globalThis.setTimeout(tick, 1_000);
    };
    timer = globalThis.setTimeout(tick, 1_000);
    return () => globalThis.clearTimeout(timer);
  }, [live, startedAt]);

  useEffect(() => {
    if (!copied) return;
    const timer = globalThis.setTimeout(() => setCopied(false), 1_500);
    return () => globalThis.clearTimeout(timer);
  }, [copied]);

  return (
    <div
      className="streaming-turn-response"
      data-density={density}
      data-streaming-turn-response={true}
      data-streaming-turn-id={turnId}
      data-copy-reveal={copyReveal === "hover" ? "hover" : undefined}
    >
      <div ref={headingRef} className="streaming-turn-current">
        <div className={`streaming-turn-current__row${author ? " streaming-turn-current__row--author" : ""}`}>
          <Icon
            name={
              live
                ? "ph:circle-notch-bold"
                : model.status === "failed"
                  ? "ph:x-circle"
                  : model.status === "interrupted"
                    ? "ph:stop-fill"
                    : "ph:check-circle"
            }
            width={14}
            aria-hidden
            className={live ? "streaming-turn-current__spinner" : undefined}
          />
          <div
            className="streaming-turn-current__phase"
            role={announceLifecycle && (live || model.status === "interrupted") ? "status" : undefined}
          >
            {author ? author.name : <strong>{familiarName}</strong>}
            <span aria-hidden> · </span>
            {statusLabel}
          </div>
          {live && elapsedLabel ? (
            <time className="streaming-turn-current__time" aria-hidden={true}>{elapsedLabel}</time>
          ) : null}
          {author?.meta ? <div className="streaming-turn-current__author-meta">{author.meta}</div> : null}
          <div className="streaming-turn-current__actions">
            {live && onStop ? (
              <Button
                size="xs"
                variant="ghost"
                className="focus-ring"
                aria-label="Stop response"
                onClick={onStop}
              >
                Stop
              </Button>
            ) : null}
            {onCopyCompleted && model.committedText ? (
              <Button
                size="xs"
                variant="ghost"
                className="focus-ring streaming-turn-current__copy"
                aria-label={copyLabel}
                onClick={() => {
                  void Promise.resolve(onCopyCompleted()).then((succeeded) => {
                    if (succeeded !== false) setCopied(true);
                  });
                }}
              >
                <Icon name={copied ? "ph:check" : "ph:copy"} width={12} aria-hidden />
                {copied ? "Copied" : "Copy"}
              </Button>
            ) : null}
            {model.status === "interrupted" && canContinue && onContinue ? (
              <Button
                size="xs"
                variant="ghost"
                className="focus-ring streaming-turn-current__continue"
                aria-label="Continue response"
                onClick={onContinue}
              >
                Continue
              </Button>
            ) : null}
            {model.status === "failed" && onRetry ? (
              <Button
                size="xs"
                variant="ghost"
                className="focus-ring"
                aria-label="Retry response"
                onClick={onRetry}
              >
                Retry
              </Button>
            ) : null}
          </div>

          {announceLifecycle && model.status === "complete" ? (
            <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
              {`${familiarName} completed response`}
            </span>
          ) : null}
          {announceFailure ? (
            <span className="sr-only" role="alert">
              {`${familiarName} response failed`}
            </span>
          ) : null}
        </div>
        {live && (model.currentActivity?.label || transientPreamble) ? (
          <div
            className="streaming-turn-current__detail"
            data-turn-current-activity={true}
          >
            {model.currentActivity?.label ?? transientPreamble}
          </div>
        ) : null}
      </div>

      {transcriptContent !== undefined ? transcriptContent : <>
      {reasoningContent}

      <div className="streaming-turn-prose">
        {transientPreamble ? null : proseContent !== undefined ? (
          proseContent
        ) : (
          <StreamingMarkdownBlocks
            committedBlocks={model.committedBlocks}
            activeBlock={model.activeBlock}
            live={live}
          />
        )}
      </div>
      </>}

      <TurnResults model={model} />

      {supplementaryContent}

      {activityDetails !== undefined || details ? (
        <TurnRunDisclosure
          activityDetails={activityDetails}
          activityCount={model.activity.length}
          runDetails={details}
          open={activityOpen}
          onOpenChange={setActivityOpen}
          onUserToggle={() => {
            userToggledActivityRef.current = true;
          }}
        />
      ) : null}
    </div>
  );
}
