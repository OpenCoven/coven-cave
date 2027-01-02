"use client";

/**
 * The coven strip and the "now" card: the two live pieces of the sidebar
 * skeleton (Lucian's mockup, 2026-12-25).
 *
 *   strip — under New chat. Seals for whoever needs you or is working, then
 *           three counts: need you / working / idle.
 *   now   — above the footer, only while something needs you. The top item of
 *           the Needs-you list, which is what the Chat chip counts, so the
 *           card's "1 of N" always equals that chip.
 *
 * Amber means "needs you" and nothing else. Working is green, idle is plain.
 * Both pieces are hidden in the collapsed icon rail (desktop-titlebar.css):
 * there is no honest 40px form of three counts.
 */

import React from "react";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { covenAge, covenStripModel, type CovenSealState } from "@/lib/coven-strip";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { NeedsYouItem } from "@/lib/needs-you-inbox";
import { SESSION_LIFECYCLE } from "@/lib/session-lifecycle";
import type { SessionRow } from "@/lib/types";

const SEAL_STATE_WORDS: Record<CovenSealState, string> = {
  "needs-you": "needs you",
  working: "working",
  idle: "idle",
};

export function SidebarCovenStrip({
  familiars,
  sessions,
  needsYouItems,
  onSelectFamiliar,
}: {
  familiars: readonly ResolvedFamiliar[];
  sessions: readonly SessionRow[];
  needsYouItems: readonly NeedsYouItem[];
  /** A seal click scopes the workspace to that familiar, the same as picking
   *  it in the familiar switcher. */
  onSelectFamiliar: (id: string) => void;
}) {
  const model = React.useMemo(
    () => covenStripModel(familiars, sessions, needsYouItems),
    [familiars, sessions, needsYouItems],
  );
  if (familiars.length === 0) return null;

  const summary = `${model.needsYou} need you, ${model.working} working, ${model.idle} idle`;
  return (
    <section className="coven-strip" aria-label={`Coven: ${summary}`}>
      {model.seals.length > 0 || model.overflow > 0 ? (
        <div className="coven-strip__seals">
          {model.seals.map(({ familiar, state }) => {
            const label = `${familiar.display_name}, ${SEAL_STATE_WORDS[state]}. Show only ${familiar.display_name}`;
            return (
              <button
                key={familiar.id}
                type="button"
                className={`coven-strip__seal coven-strip__seal--${state} focus-ring`}
                title={label}
                aria-label={label}
                onClick={() => onSelectFamiliar(familiar.id)}
              >
                <FamiliarAvatar familiar={familiar} size="sm" />
              </button>
            );
          })}
          {model.overflow > 0 ? (
            <span className="coven-strip__more" aria-label={`${model.overflow} more`}>
              +{model.overflow}
            </span>
          ) : null}
        </div>
      ) : null}
      <dl className="coven-strip__stats">
        <div className={`coven-strip__stat${model.needsYou > 0 ? " coven-strip__stat--needs-you" : ""}`}>
          <dt>need you</dt>
          <dd>{model.needsYou}</dd>
        </div>
        <div className={`coven-strip__stat${model.working > 0 ? " coven-strip__stat--working" : ""}`}>
          <dt>working</dt>
          <dd>{model.working}</dd>
        </div>
        <div className="coven-strip__stat">
          <dt>idle</dt>
          <dd>{model.idle}</dd>
        </div>
      </dl>
    </section>
  );
}

export function SidebarNowCard({
  familiars,
  needsYouItems,
  onOpenSession,
}: {
  familiars: readonly ResolvedFamiliar[];
  needsYouItems: readonly NeedsYouItem[];
  onOpenSession: (id: string) => void;
}) {
  // Re-render once a minute so the age stays true while the card sits there.
  const [now, setNow] = React.useState(() => Date.now());
  const top = needsYouItems[0];
  React.useEffect(() => {
    if (!top) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [top]);
  if (!top) return null;

  const familiar = top.familiarId ? familiars.find((f) => f.id === top.familiarId) : undefined;
  const age = covenAge(top.since, now);
  // The state word and its colour come from the lifecycle table, the one place
  // each state is spelled and tinted (a failed run reads red, not amber).
  const { label: state, tint } = SESSION_LIFECYCLE[top.lifecycle];
  const position = `1 of ${needsYouItems.length}`;
  return (
    <button
      type="button"
      className="sidebar-now focus-ring"
      style={{ "--sidebar-now-tint": tint } as React.CSSProperties}
      onClick={() => onOpenSession(top.sessionId)}
      title={`Open "${top.title}"`}
      aria-label={`${state}: ${top.title}${familiar ? `, ${familiar.display_name}` : ""}. ${position}. Open chat`}
    >
      <span className="sidebar-now__who">
        {familiar ? <FamiliarAvatar familiar={familiar} size="sm" className="sidebar-now__seal" /> : null}
        <span className="sidebar-now__name">{familiar?.display_name ?? top.project}</span>
        {age ? <span className="sidebar-now__mono">{age}</span> : null}
      </span>
      <span className="sidebar-now__what">{top.title}</span>
      <span className="sidebar-now__state">
        <span className="sidebar-now__dot" aria-hidden />
        <span className="sidebar-now__label">{state}</span>
        <span className="sidebar-now__mono">{position}</span>
      </span>
    </button>
  );
}
