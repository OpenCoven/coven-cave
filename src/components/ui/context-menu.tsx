"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { useRovingTabIndex } from "@/lib/use-roving-tabindex";
import { Popover } from "@/components/ui/popover";

function ContextMenuItems({ children, label }: { children: ReactNode; label: string }) {
  const menu = useRef<HTMLDivElement>(null);
  const itemSelector = '[role^="menuitem"]:not([aria-disabled="true"])';
  useRovingTabIndex({ containerRef: menu, itemSelector, orientation: "vertical", loop: true });
  useEffect(() => {
    const frame = requestAnimationFrame(() => menu.current?.querySelector<HTMLElement>(itemSelector)?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div ref={menu} role="menu" aria-label={label} className="ui-popover-body">{children}</div>;
}

/** Cursor position for an open context menu, or null when closed. */
export type ContextMenuState = { x: number; y: number } | null;

/**
 * Right-click context menu built on the shared Popover. Instead of anchoring to
 * a trigger element, it anchors to a 0-size element pinned at the cursor
 * position, so the menu opens where the user clicked. Inherits the Popover's
 * Escape / outside-click / viewport-clamp / focus-return behavior.
 *
 * Usage: keep a ContextMenuState, set it from `onContextMenu` (preventDefault +
 * `{ x: e.clientX, y: e.clientY }`), and render <ContextMenu> with PopoverItem
 * children.
 */
export function ContextMenu({
  state,
  onClose,
  ariaLabel,
  children,
}: {
  state: ContextMenuState;
  onClose: () => void;
  ariaLabel: string;
  children: ReactNode;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  // Remember the element that had focus when the menu opened (typically the
  // right-clicked row) so focus can be returned there on close — rather than
  // stranding it on <body> or on the hidden cursor anchor.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const open = state !== null;
  useEffect(() => {
    if (open) returnFocusRef.current = document.activeElement as HTMLElement | null;
  }, [open]);
  return (
    <>
      <span
        ref={anchorRef}
        aria-hidden
        style={{ position: "fixed", left: state?.x ?? 0, top: state?.y ?? 0, width: 0, height: 0 }}
      />
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) return;
          onClose();
          const el = returnFocusRef.current;
          if (el && document.contains(el) && typeof el.focus === "function") el.focus();
        }}
        anchorRef={anchorRef}
        placement="bottom-start"
        ariaLabel={ariaLabel}
      >
        <ContextMenuItems label={ariaLabel}>{children}</ContextMenuItems>
      </Popover>
    </>
  );
}

/**
 * Build an `onContextMenu` handler that opens the menu at the cursor. Returns a
 * handler that preventDefaults the native menu and reports the click position.
 */
export function openContextMenuAt(set: (state: ContextMenuState) => void) {
  return (e: { preventDefault: () => void; clientX: number; clientY: number }) => {
    e.preventDefault();
    set({ x: e.clientX, y: e.clientY });
  };
}
