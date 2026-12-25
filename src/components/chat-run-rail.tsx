"use client";

/**
 * ChatActivityMap — the right-hand activity column from the
 * `Coven Cave - Chat Session` design handoff (cave-w716g).
 *
 * Tool activity and the latest published plan come from the visible branch.
 * The plan can appear before any tool calls have been made.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import {
  runRailCommandPreview,
  runRailDuration,
  runRailModel,
  runRailSegmentLabel,
  runRailTickLabel,
  runRailTicks,
  type RunRailModel,
  type RunRailNow,
} from "@/lib/chat-run-rail";
import { copyText } from "@/lib/clipboard";
import { useAnnouncer } from "@/components/ui/live-region";
import { latestChatPlan, type ChatPlan } from "@/lib/chat-visible-plan";
import { MarkdownBlock } from "@/components/message-bubble";
import { Button } from "@opencoven/ui/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Modal } from "@/components/ui/modal";
import type { InstrumentTurn } from "@/lib/chat-thread-instruments";

/** A live call's elapsed time moves every second. */
const LIVE_TICK_MS = 1000;
/** Nothing running: the only live readout left is the Chat open age, which changes
 *  by the minute once a session is an hour old. Ticking that at 1s would
 *  re-render an idle transcript 60x more often for an identical string. */
const IDLE_TICK_MS = 60_000;

/** Reserves roughly 980px for the transcript beside the map's 300px maximum. */
const ACTIVITY_MAP_MIN_ROW_WIDTH = 1280;

/**
 * Local clock for the elapsed readouts. Deliberately a raw interval rather
 * than usePausablePoll: this makes no network request, so the hook's
 * hidden-tab pause would buy nothing (see RAW_INTERVAL_ALLOWLIST in
 * lib/pausable-poll-discipline.test.ts, where this file is listed with the
 * other no-network tickers). Both readouts are derived from timestamps at
 * render, so a missed tick never accumulates error — the next one is correct.
 */
function useNow(active: boolean, intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useVisibleInterval(() => setNow(Date.now()), intervalMs, active);
  return now;
}

/**
 * Measures the PARENT ROW, not the transcript scroller the siblings measure.
 * This map is layout, so measuring the thing it shrinks would oscillate. The
 * row's width comes from the layout above it and does not move when the map
 * collapses.
 *
 * The element therefore stays mounted and hides in CSS: returning null would
 * remove the very node whose parent is being observed, and it could never
 * measure its way back.
 */
function useWideEnough(ref: React.RefObject<HTMLElement | null>, present: boolean, minimum: number): boolean {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    if (!present) return;
    const row = ref.current?.parentElement;
    if (!row) return;
    const measure = () => setWide(row.clientWidth >= minimum);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [ref, present, minimum]);
  return wide;
}

function PanelHead({ label, trailing }: { label: string; trailing?: string | null }) {
  return (
    <div className="cave-runrail__head">
      <span className="cave-runrail__label">{label}</span>
      <span className="cave-runrail__rule" aria-hidden />
      {trailing ? <span className="cave-runrail__trailing">{trailing}</span> : null}
    </div>
  );
}

function Counters({ model }: { model: RunRailModel }) {
  // Deliberately "calls", not "steps": these count tool calls, which is what is
  // measured. The frame's DONE/LEFT/FAILED counts steps against a plan that no
  // harness reports, and LEFT is omitted entirely — with nothing declaring a
  // total, "how many remain" would be invented.
  //
  // #6927 item 8: zeros stay in place but recede, and an unknown outcome is a
  // counter of its own when there is one, rather than a loose line below.
  const counters: Array<{ key: string; count: number; label: string; tone?: "failed" | "unknown" }> = [
    { key: "done", count: model.done, label: "done" },
    { key: "running", count: model.running, label: "running" },
    { key: "failed", count: model.failed, label: "failed", tone: "failed" },
    ...(model.unknown > 0 ? [{ key: "unknown", count: model.unknown, label: "no result", tone: "unknown" as const }] : []),
  ];
  return (
    <div className="cave-runrail__counters">
      {counters.map((counter) => (
        <div
          key={counter.key}
          className={`cave-runrail__counter${counter.count === 0 ? " cave-runrail__counter--zero" : counter.tone ? ` cave-runrail__counter--${counter.tone}` : ""}`}
        >
          <span className="cave-runrail__count">{counter.count}</span>
          <span className="cave-runrail__countlabel">{counter.label}</span>
        </div>
      ))}
    </div>
  );
}

/** The last step's command: its first line, with the full text behind a
 *  disclosure and a Copy button (#6927 item 10). Redaction happens upstream,
 *  in the tool input itself, so preview, full text and copy all show the same
 *  already-redacted command. */
function StepCommand({ name, command, kind }: { name: string; command: string; kind: RunRailNow["kind"] }) {
  const { preview, truncated } = runRailCommandPreview(command);
  const [expanded, setExpanded] = useState(false);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (settle.current) clearTimeout(settle.current); }, []);
  const { announce } = useAnnouncer();
  const text = command.trim();
  const copyStep = () => {
    void copyText(text).then((ok) => {
      setCopy(ok ? "copied" : "failed");
      announce(ok ? `${kind === "command" ? "Command" : "Step"} copied` : `Couldn't copy the ${kind}`, ok ? "polite" : "assertive");
      if (settle.current) clearTimeout(settle.current);
      settle.current = setTimeout(() => setCopy("idle"), 1500);
    });
  };
  const copyLabel = copy === "copied" ? `Copied ${kind}` : copy === "failed" ? `Couldn't copy the ${kind}` : `Copy ${kind}`;
  return (
    <>
      <span className="cave-runrail__tool">{name}</span>
      <span className="cave-runrail__command">{expanded ? text : preview}</span>
      <span className="cave-runrail__command-actions">
        {truncated ? (
          <Button
            variant="ghost"
            density="compact"
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? "Show first line" : `Show full ${kind}`}
          </Button>
        ) : null}
        <IconButton
          icon={copy === "copied" ? "ph:check" : copy === "failed" ? "ph:warning" : "ph:copy"}
          size="xs"
          aria-label={copyLabel}
          title={copyLabel}
          onClick={copyStep}
        />
      </span>
    </>
  );
}

function PlanBody({ plan }: { plan: ChatPlan }) {
  if ("text" in plan) return <MarkdownBlock text={plan.text} suppressRemoteMedia />;
  return <ol className="chat-plan-steps">{plan.steps.map((step, index) => (
    <li key={index}>{step.label}{step.status && <small>{step.status}</small>}</li>
  ))}</ol>;
}

function chatStartedTitle(createdAt: string | undefined): string | undefined {
  const started = createdAt ? new Date(createdAt) : null;
  if (!started || Number.isNaN(started.getTime())) return undefined;
  return `Chat started ${started.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
}

export function ChatActivityMap({
  turns,
  conversationCreatedAt,
  className,
}: {
  turns: InstrumentTurn[];
  conversationCreatedAt?: string;
  className?: string;
}) {
  // Only tick while something is actually running or the age is on screen —
  // an idle transcript should not re-render once a second forever.
  const hasRunning = useMemo(
    () => turns.some((t) => (t.tools ?? []).some((tool) => tool.status === "running")),
    [turns],
  );
  const railRef = useRef<HTMLElement | null>(null);
  const now = useNow(hasRunning || Boolean(conversationCreatedAt), hasRunning ? LIVE_TICK_MS : IDLE_TICK_MS);
  const model = useMemo(
    () => runRailModel(turns, { nowMs: now, conversationCreatedAt }),
    [turns, now, conversationCreatedAt],
  );
  // The first tool mounts the previously absent aside. Ref identity does not
  // change, so the measurement must also follow this empty-to-tool transition.
  const plan = useMemo(() => latestChatPlan(turns), [turns]);
  const [openPlan, setOpenPlan] = useState(false);
  const wide = useWideEnough(railRef, Boolean(plan || model.calls), plan ? 720 : ACTIVITY_MAP_MIN_ROW_WIDTH);

  // Nothing has run yet: the rail would be five empty boxes. Render nothing
  // rather than furniture around no content.
  if (!plan && model.calls === 0) return null;

  const ticks = runRailTicks(model.totalMs);
  const openLabel = runRailDuration(model.openMs);

  return (
    <aside
      ref={railRef}
      className={`cave-runrail${wide ? "" : plan ? " cave-runrail--plan-compact" : " cave-runrail--narrow"}${className ? ` ${className}` : ""}`}
      aria-label="Activity map"
    >
      {plan && (wide ? <section className="chat-plan-body" aria-label="Conversation plan"><h2>Plan</h2><PlanBody plan={plan} /></section> : <>
        <IconButton icon="ph:list-checks-bold" aria-label="Open conversation plan" title="Open conversation plan" onClick={() => setOpenPlan(true)} />
        <Modal open={openPlan} onClose={() => setOpenPlan(false)} title="Conversation plan"><div className="chat-plan-body"><PlanBody plan={plan} /></div></Modal>
      </>)}
      {model.calls > 0 && wide && <>
        <Counters model={model} />
        {model.requested || model.rejected || model.cancelled ? (
          <p className="cave-runrail__trailing">
            {[model.requested ? `${model.requested} requested` : "", model.rejected ? `${model.rejected} rejected` : "", model.cancelled ? `${model.cancelled} cancelled` : ""].filter(Boolean).join(" · ")}
          </p>
        ) : null}

        {/* ── TIMELINE ── every tool call, width proportional to its duration */}
        <section className="cave-runrail__panel">
          <PanelHead label="Timeline" trailing={runRailDuration(model.totalMs)} />
          <div
            className="cave-runrail__timeline"
            role="img"
            aria-label={`${model.calls} tool calls over ${runRailDuration(model.totalMs) ?? "no measured time"}`}
          >
            {model.segments.map((segment) => (
              <span
                key={segment.id}
                className={`cave-runrail__seg cave-runrail__seg--${segment.category}${
                  segment.status === "error" ? " cave-runrail__seg--error" : ""
                }`}
                style={{ flexGrow: segment.ratio }}
                title={runRailSegmentLabel(segment)}
              />
            ))}
          </div>
          {ticks.length ? (
            <div className="cave-runrail__axis" aria-hidden>
              {ticks.map((tick, i) => (
                <span key={i}>{runRailTickLabel(tick)}</span>
              ))}
            </div>
          ) : null}
        </section>

        {/* ── TOOL MIX ── the same calls, grouped by category */}
        <section className="cave-runrail__panel">
          <PanelHead label="Tool mix" trailing={`${model.calls} ${model.calls === 1 ? "call" : "calls"}`} />
          {/* One category fills the whole bar and only repeats the legend
              (#6927 item 9); the bar earns its place from two categories up. */}
          {model.mix.length > 1 ? (
            <div className="cave-runrail__mixbar" aria-hidden>
              {model.mix.map((row) => (
                <span
                  key={row.category}
                  className={`cave-runrail__seg cave-runrail__seg--${row.category}`}
                  style={{ flexGrow: row.ratio }}
                />
              ))}
            </div>
          ) : null}
          <ul className="cave-runrail__legend">
            {model.mix.map((row) => (
              <li key={row.category}>
                <i className={`cave-runrail__dot cave-runrail__dot--${row.category}`} aria-hidden />
                {row.category} {row.count}
              </li>
            ))}
          </ul>
        </section>

        {/* ── DOING NOW ── heading follows the frame: live / stopped / finished */}
        {model.now ? (
          <section className="cave-runrail__panel">
            <PanelHead
              label={model.now.heading}
              trailing={runRailDuration(model.now.durationMs ?? null)}
            />
            <div
              className={`cave-runrail__now${
                model.now.heading === "Stopped at" ? " cave-runrail__now--error" : ""
              }${model.now.heading === "Doing now" ? " cave-runrail__now--live" : ""}`}
            >
              {/* The command when the call carried one; otherwise the action
                  on its own, which is always known — never an empty box. */}
              {model.now.command ? <StepCommand key={model.now.id} name={model.now.name} command={model.now.command} kind={model.now.kind} /> : model.now.name}
            </div>
          </section>
        ) : null}

        {/* "Chat open", not a bare "open": this is the conversation's age, not
            a run's (#6927 item 11). The start time is the tooltip. */}
        {openLabel ? (
          <p className="cave-runrail__foot" title={chatStartedTitle(conversationCreatedAt)}>
            <span className="cave-runrail__label">Chat open</span>
            <time className="cave-runrail__trailing" dateTime={conversationCreatedAt}>{openLabel}</time>
          </p>
        ) : null}
      </>}
    </aside>
  );
}
