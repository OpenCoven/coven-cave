"use client";

import { useRef, type ReactNode } from "react";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Icon } from "@/lib/icon";
import { useRovingTabIndex } from "@/lib/use-roving-tabindex";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import "@/styles/familiar-column.css";

type Props = {
  familiars: readonly ResolvedFamiliar[];
  /** The global familiar selection; empty is "All familiars". */
  selectedIds: ReadonlySet<string>;
  /** A click selects only that familiar, ⌘/Ctrl-click adds or removes it, `null` is All. */
  onSelect: (id: string | null, opts?: { multi?: boolean }) => void;
  /** The familiar menu (create, manage, reorder, open a profile), pinned to
   *  the column's foot. It is the same menu the title bar opens on phones. */
  menu?: ReactNode;
};

/**
 * The global familiar selection as a column of avatars at the window's edge.
 * It replaced the title bar's familiar dropdown: every familiar is one click
 * away and the selection is visible without opening anything.
 *
 * Each avatar is a toggle button (aria-pressed) named for its familiar. "All"
 * clears the selection. The list takes one Tab stop; arrow keys move between
 * avatars.
 */
export function FamiliarColumn({ familiars, selectedIds, onSelect, menu }: Props) {
  const listRef = useRef<HTMLUListElement>(null);
  const keys = useKeySymbols();
  const addHint = platformizeHint("⌘", keys);
  useRovingTabIndex({
    containerRef: listRef,
    itemSelector: ".familiar-column__btn",
    orientation: "vertical",
    itemsVersion: familiars.map((familiar) => familiar.id).join("|"),
  });
  const all = selectedIds.size === 0;

  return (
    <nav className="familiar-column" aria-label="Familiars">
      <ul ref={listRef} className="familiar-column__list">
        <li>
          <button
            type="button"
            className="familiar-column__btn familiar-column__btn--all focus-ring"
            aria-pressed={all}
            aria-label="All familiars"
            title="All familiars"
            onClick={() => onSelect(null)}
          >
            <Icon name="ph:users-three" width={18} aria-hidden />
          </button>
        </li>
        {familiars.map((familiar) => {
          const name = familiar.display_name || familiar.id;
          const pressed = selectedIds.has(familiar.id);
          return (
            <li key={familiar.id}>
              <button
                type="button"
                className="familiar-column__btn focus-ring"
                aria-pressed={pressed}
                aria-label={name}
                title={`${name} · ${addHint}-click to add or remove`}
                onClick={(event) => onSelect(familiar.id, { multi: event.metaKey || event.ctrlKey })}
              >
                <FamiliarAvatar familiar={familiar} size="lg" className="familiar-column__avatar" />
              </button>
            </li>
          );
        })}
      </ul>
      {menu ? <div className="familiar-column__menu">{menu}</div> : null}
    </nav>
  );
}
