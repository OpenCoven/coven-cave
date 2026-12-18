"use client";

import { Icon } from "@/lib/icon";

/** A deterministic /skill invocation shown below the prompt that requested it. */
export function SkillStageCard({ name, note }: { name: string; note?: string }) {
  return (
    <div className="cave-skill-card flex w-full items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1.5 text-left text-[length:var(--text-xs)]" data-skill-stage="invoked">
      <Icon className="shrink-0 text-[var(--accent-presence)]" name="ph:sparkle" width={13} aria-hidden />
      <span className="font-medium text-[var(--text-primary)]">{name}</span>
      <span className="shrink-0 text-[var(--text-secondary)]">Invoked</span>
      {note ? <span className="min-w-0 truncate text-[var(--text-secondary)]" title={note}>{note}</span> : null}
    </div>
  );
}
