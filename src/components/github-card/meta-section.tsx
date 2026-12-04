"use client";

/**
 * Assignees & labels — the chips, their add buttons and both pickers, as one
 * accordion section of the composer sheet.
 *
 * Presentation only. Chips are rendered from the parent's optimistic arrays and
 * every tap is a callback, so `PATCH /api/github/issue` and the
 * "server truth wins unless a picker is open" rule stay in
 * `github-card-composer.tsx`.
 */

import { Button } from "@opencoven/ui/components/ui/button";
import { useRef } from "react";
import { pickerRowClass } from "@/components/github-card/shared";
import { Icon } from "@/lib/icon";

export type MetaSectionProps = {
  /** True when this section owns the sheet's single open slot. */
  expanded: boolean;
  onToggle: () => void;
  /** The optimistic assignee logins. */
  people: string[];
  /** The optimistic label names. */
  labels: string[];
  peopleSummary: string;
  labelSummary: string;
  /** Which picker is open, if either. */
  pick: "" | "people" | "labels";
  onTogglePick: (which: "people" | "labels") => void;
  /** Who can be assigned — author plus current assignees. */
  roster: { login: string; role: string }[];
  /** The repo's labels when they arrived, else the item's own. */
  labelPalette: { name: string; color: string }[];
  /** Hex (no `#`) for an applied label, from whichever source knows it. */
  labelColor: (name: string) => string | undefined;
  onTogglePerson: (login: string) => void;
  onToggleLabel: (name: string) => void;
};

export function MetaSection({
  expanded,
  onToggle,
  people,
  labels,
  peopleSummary,
  labelSummary,
  pick,
  onTogglePick,
  roster,
  labelPalette,
  labelColor,
  onTogglePerson,
  onToggleLabel,
}: MetaSectionProps) {
  const addAssignee = useRef<HTMLButtonElement>(null);
  const addLabel = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        type="button"
        className="ghc-sec focus-ring"
        aria-expanded={expanded}
        aria-label="Assignees and labels"
        onClick={onToggle}
      >
        <span aria-hidden className={`ghc-sec__caret${expanded ? " ghc-sec__caret--open" : ""}`}>
          <Icon name="ph:caret-right" width={11} />
        </span>
        <span aria-hidden className="ghc-sec__icon">
          <Icon name="ph:tag" width={13} />
        </span>
        <span className="ghc-sec__title">Assignees &amp; labels</span>
        <span className="ghc-sec__summary">
          <span>{peopleSummary}</span>
          <span>{labelSummary}</span>
        </span>
      </button>
      {expanded ? (
        <div className="ghc-body ghc-body--roomy">
          <div className="ghc-field">
            <span className="ghc-field__label">assignees</span>
            <div className="ghc-field__body">
              {people.map((p) => (
                <Button
                  key={p}
                  variant="outline"
                  density="compact"
                  className="max-w-full pointer-coarse:min-h-[var(--touch-target)]"
                  aria-label={`Unassign ${p}`}
                  onClick={() => {
                    addAssignee.current?.focus();
                    onTogglePerson(p);
                  }}
                >
                  <span aria-hidden className="ghc-avatar">
                    {p.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="truncate">{p}</span>
                  <Icon name="ph:x" width={12} aria-hidden />
                </Button>
              ))}
              <Button
                ref={addAssignee}
                variant="ghost"
                density="compact"
                className="pointer-coarse:min-h-[var(--touch-target)]"
                aria-label="Add assignee"
                aria-expanded={pick === "people"}
                onClick={() => onTogglePick("people")}
              >
                <Icon name="ph:plus" width={12} aria-hidden />
                Add
              </Button>
              {pick === "people" ? (
                <div className="ghc-picker">
                  <div className="ghc-pal__label">PEOPLE</div>
                  <div className="ghc-pal__rows">
                    {roster.map((p) => (
                      <Button
                        key={p.login}
                        variant="ghost"
                        density="compact"
                        className={pickerRowClass}
                        aria-pressed={people.includes(p.login)}
                        onClick={() => onTogglePerson(p.login)}
                      >
                        <span aria-hidden className="ghc-avatar">
                          {p.login.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="ghc-pal__name">{p.login}</span>
                        <span className="ghc-pal__role">{p.role}</span>
                        <span aria-hidden className="ghc-pal__state">{people.includes(p.login) ? "assigned" : ""}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
          <div className="ghc-field">
            <span className="ghc-field__label">labels</span>
            <div className="ghc-field__body">
              {labels.map((name) => {
                const hex = labelColor(name);
                return (
                  <Button
                    key={name}
                    variant="outline"
                    density="compact"
                    className="max-w-full pointer-coarse:min-h-[var(--touch-target)]"
                    aria-label={`Remove label ${name}`}
                    onClick={() => {
                      addLabel.current?.focus();
                      onToggleLabel(name);
                    }}
                  >
                    <span aria-hidden className="ghc-chip__dot" style={hex ? { background: `#${hex}` } : undefined} />
                    <span className="truncate">{name}</span>
                    <Icon name="ph:x" width={12} aria-hidden />
                  </Button>
                );
              })}
              <Button
                ref={addLabel}
                variant="ghost"
                density="compact"
                className="pointer-coarse:min-h-[var(--touch-target)]"
                aria-label="Add label"
                aria-expanded={pick === "labels"}
                onClick={() => onTogglePick("labels")}
              >
                <Icon name="ph:plus" width={12} aria-hidden />
                Add
              </Button>
              {pick === "labels" ? (
                <div className="ghc-picker">
                  <div className="ghc-pal__label">REPO LABELS</div>
                  <div className="ghc-pal__rows">
                    {labelPalette.map((l) => (
                      <Button
                        key={l.name}
                        variant="ghost"
                        density="compact"
                        className={pickerRowClass}
                        aria-pressed={labels.includes(l.name)}
                        onClick={() => onToggleLabel(l.name)}
                      >
                        <span
                          aria-hidden
                          className="ghc-chip__dot"
                          style={l.color ? { background: `#${l.color}` } : undefined}
                        />
                        <span className="ghc-pal__name">{l.name}</span>
                        <span aria-hidden className="ghc-pal__state">{labels.includes(l.name) ? "applied" : ""}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
