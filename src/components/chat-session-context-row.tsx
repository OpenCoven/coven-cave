"use client";

// ── ChatSessionContextRow ─────────────────────────────────────────────────────
// The slim machine-readable band under the session title (Chat.dc.html 2a ③).
//
// Everything human — the title, the lifecycle verbs — stays in the header above
// in Inter/Garamond. This row used to also carry project/branch/model/cwd
// chips (with a project picker), but those duplicated the header's identity
// line one row up, so the band is now stats-only: what the last run cost, on
// the right. Calls and active time live in the run summary beside it, whose
// popover uses RunTotalsBreakdown below (#6927 item 4).

import {
  chatContextStats,
  type ChatContextDetail,
  type ChatContextTint,
  type ChatRunTotals,
} from "@/lib/chat-session-context";
import type { TurnUsage } from "@/lib/usage-format";

function Breakdown({ detail, tint, title }: { detail: ChatContextDetail & { value: string }; tint: ChatContextTint; title?: string }) {
  return (
    <div>
      <div className={`cave-chat-context-breakdown__heading is-${tint}`} title={title}>
        <span className="cave-chat-context-stat__dot" aria-hidden />
        <span>{detail.heading}</span>
        <span className="cave-chat-context-breakdown__total">{detail.value}</span>
      </div>
      <div className="cave-chat-context-breakdown__rows">
        {detail.rows.map((row) => (
          <div key={row.id} className={`cave-chat-context-breakdown__row is-${row.tint}`}>
            <span className="cave-chat-context-stat__dot" aria-hidden />
            <span className="cave-chat-context-breakdown__label">{row.label}</span>
            <span className="cave-chat-context-breakdown__value">{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The whole chat's calls by tool and time by kind, for the run summary. */
export function RunTotalsBreakdown({ totals }: { totals: ChatRunTotals }) {
  const { calls, elapsed } = totals.details;
  return (
    <div className="cave-chat-context-breakdown">
      {calls ? <Breakdown detail={calls} tint="success" /> : null}
      {elapsed ? <Breakdown detail={elapsed} tint="accent" title="Time spent working, not time since the chat opened" /> : null}
    </div>
  );
}

export function ChatSessionContextRow({
  usage,
  costUsd,
}: {
  usage?: TurnUsage;
  costUsd?: number;
}) {
  const stats = chatContextStats({ usage, costUsd });
  // An empty row is chrome for nothing — a brand-new session with no run yet
  // renders nothing at all.
  if (!stats.length) return null;

  return (
    <div className="cave-chat-context-row" role="group" aria-label="Session context">
      <div className="cave-chat-context-row__stats">
        {stats.map((stat) => (
          <span key={stat.id} className={`cave-chat-context-stat is-${stat.tint}`} title={stat.title}>
            <span className="cave-chat-context-stat__dot" aria-hidden />
            <span className="cave-chat-context-stat__key">{stat.label}</span>
            <span className="cave-chat-context-stat__value">{stat.value}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
