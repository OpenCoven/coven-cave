"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@opencoven/ui/components/ui/button";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Popover, PopoverBody, PopoverItem, usePopoverInitialFocus } from "@/components/ui/popover";
import { Icon } from "@/lib/icon";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { selectAll, toggleFamiliarSelection } from "@/lib/familiar-multiselect";
import { useKeySymbols } from "@/lib/platform-keys";

type Props = {
  familiars: ResolvedFamiliar[];
  /** Empty set = "All". */
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  /** How many crons each familiar owns — drawn on the card's count pill. */
  countById: ReadonlyMap<string, number>;
  /** Total cron count, for the "All" card. */
  totalCount: number;
};

/** One click scopes the list; Cmd/Ctrl-click and the Combine menu select multiple familiars. */
export function FamiliarCarousel({ familiars, selected, onChange, countById, totalCount }: Props) {
  const keys = useKeySymbols();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const combineRef = useRef<HTMLButtonElement | null>(null);
  const [combineOpen, setCombineOpen] = useState(false);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);
  // The popover is portaled to the end of <body>, so without this a keyboard
  // user who opens Combine keeps focus on the trigger and has to tab through
  // the whole page to reach the options they just asked for.
  usePopoverInitialFocus(combineOpen, ".rituals-fam-combine-panel");

  // Which edge fades and arrows are live is a measurement, not a guess: a strip
  // that already fits shows neither, and both update as the row scrolls or the
  // pane resizes under an opening detail rail.
  //
  // "At the start" is NOT scrollLeft === 0. The strip carries the list gutter as
  // inline padding and its cards snap to `start`, so the browser settles the
  // resting position at scrollLeft === padding-left — leaving a back-arrow
  // painted over the first card with nothing behind it to scroll to. Measure the
  // threshold off the real padding instead of assuming zero.
  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const restingLeft = Number.parseFloat(getComputedStyle(el).paddingLeft) || 0;
    setAtStart(el.scrollLeft <= restingLeft + 1);
    setAtEnd(max <= 1 || el.scrollLeft >= max - 1);
  }, []);

  useEffect(() => {
    measure();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure, familiars.length]);

  const scrollBy = (direction: -1 | 1) => {
    // Smooth scrolling is enhancement, not meaning — honour the same preference
    // the stylesheet does for the card transitions.
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    scrollRef.current?.scrollBy({ left: direction * 240, behavior: reduced ? "auto" : "smooth" });
  };

  const allSelected = selected.size === 0;

  return (
    <div className="rituals-fam-carousel">
      <span aria-hidden className="rituals-fam-carousel__fade rituals-fam-carousel__fade--left" hidden={atStart} />
      <span aria-hidden className="rituals-fam-carousel__fade rituals-fam-carousel__fade--right" hidden={atEnd} />
      <Button variant="ghost" density="compact"
        type="button"
        className="rituals-fam-carousel__nav rituals-fam-carousel__nav--prev focus-ring"
        aria-label="Scroll familiars left"
        hidden={atStart}
        onClick={() => scrollBy(-1)}
      >
        <Icon name="ph:caret-left" width={15} aria-hidden />
      </Button>
      <Button variant="ghost" density="compact"
        type="button"
        className="rituals-fam-carousel__nav rituals-fam-carousel__nav--next focus-ring"
        aria-label="Scroll familiars right"
        hidden={atEnd}
        onClick={() => scrollBy(1)}
      >
        <Icon name="ph:caret-right" width={15} aria-hidden />
      </Button>

      {/* A GROUP of toggle buttons, not a listbox. The strip also carries the
          "combine" action, which is not an option — a non-option child makes a
          listbox structurally invalid and assistive tech may drop it. The
          toggle-group shape is what the chip picker this replaces already used
          (`FamiliarMultiSelect`), it is what a filter actually is, and
          `aria-pressed` describes a multi-select honestly where a radio-ish
          `aria-selected` does not. */}
      <div
        ref={scrollRef}
        onScroll={measure}
        role="group"
        aria-label="Filter jobs by familiar"
        className="rituals-fam-carousel__scroll"
      >
        <Button variant="ghost" density="compact"
          type="button"
          aria-pressed={allSelected}
          aria-label={`All familiars, ${totalCount} scheduled job${totalCount === 1 ? "" : "s"}`}
          className="rituals-fam-card focus-ring"
          onClick={() => onChange(selectAll())}
        >
          <Icon name="ph:moon" width={16} aria-hidden />
          <span className="rituals-fam-card__name">All familiars</span>
          <span className="rituals-fam-card__count">{totalCount}</span>
        </Button>

        {familiars.map((familiar) => {
          const active = selected.has(familiar.id);
          const count = countById.get(familiar.id) ?? 0;
          return (
            <Button variant="ghost" density="compact"
              key={familiar.id}
              type="button"
              aria-pressed={active}
              title={familiar.role || familiar.display_name}
              aria-label={`${familiar.display_name} — ${count} job${count === 1 ? "" : "s"}. Click to scope, ${keys.mod}-click to combine.`}
              className="rituals-fam-card focus-ring"
              onClick={(event) =>
                onChange(toggleFamiliarSelection(selected, familiar.id, event.metaKey || event.ctrlKey))
              }
            >
              <FamiliarAvatar familiar={familiar} size="sm" />
              <span className="rituals-fam-card__name">{familiar.display_name}</span>
              <span className="rituals-fam-card__count">{count}</span>
            </Button>
          );
        })}

        {familiars.length > 1 ? (
          <>
            <Button variant="ghost" density="compact"
              ref={combineRef}
              type="button"
              className="rituals-fam-card rituals-fam-card--combine focus-ring"
              title={`Select multiple familiars here or ${keys.mod}-click filters to combine them.`}
              aria-haspopup="menu"
              aria-expanded={combineOpen}
              onClick={() => setCombineOpen((value) => !value)}
            >
              <Icon name="ph:plus" width={14} aria-hidden />
              Combine
            </Button>
            <Popover
              open={combineOpen}
              onOpenChange={setCombineOpen}
              anchorRef={combineRef}
              placement="bottom-start"
              minWidth={200}
              ariaLabel="Combine familiars"
              className="rituals-fam-combine-panel"
            >
              <PopoverBody role="menu" ariaLabel="Combine familiars">
                {familiars.map((familiar) => (
                  <PopoverItem
                    key={familiar.id}
                    checked={selected.has(familiar.id)}
                    onSelect={() => onChange(toggleFamiliarSelection(selected, familiar.id, true))}
                  >
                    {familiar.display_name}
                  </PopoverItem>
                ))}
              </PopoverBody>
            </Popover>
          </>
        ) : null}
      </div>
    </div>
  );
}
