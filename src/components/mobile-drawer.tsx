"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "@/lib/use-focus-trap";

export type MobileDrawerSlot = "nav" | "list" | null;

type MobileDrawerProps = {
  /** Which shell panel is currently open as a drawer, or null when closed. */
  open: MobileDrawerSlot;
  onClose: () => void;
};

/** Backdrop and focus management for the shell's mobile navigation drawers. */
export function MobileDrawer({ open, onClose }: MobileDrawerProps) {
  // nav/list panels are Shell's own persistent nav/list landmarks (rendered
  // in shell.tsx, not by this portal) that CSS merely slides into an
  // overlay at mobile widths — same cross-boundary reach as the `.shell-
  // frame` query below, since this component has no direct render access to
  // them. Refreshed on every render (not a dedicated effect) so useFocusTrap's
  // own activation effect always reads the live node; assigning a ref's
  // `.current` directly in the render body is the same pattern chat-router.tsx
  // uses for its always-current `viewRef`.
  const navContainerRef = useRef<HTMLElement | null>(null);
  const listContainerRef = useRef<HTMLElement | null>(null);
  if (typeof document !== "undefined") {
    navContainerRef.current = document.querySelector<HTMLElement>(".shell-nav-panel");
    listContainerRef.current = document.querySelector<HTMLElement>(".shell-list-panel");
  }

  useFocusTrap(open === "nav", navContainerRef);
  useFocusTrap(open === "list", listContainerRef);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevRootOverflow = document.documentElement.style.overflow;
    const prevRootOverscroll = document.documentElement.style.overscrollBehavior;
    const prevOverflow = document.body.style.overflow;
    const prevOverscroll = document.body.style.overscrollBehavior;
    document.documentElement.style.overflow = "hidden";
    document.documentElement.style.overscrollBehavior = "none";
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = prevRootOverflow;
      document.documentElement.style.overscrollBehavior = prevRootOverscroll;
      document.body.style.overflow = prevOverflow;
      document.body.style.overscrollBehavior = prevOverscroll;
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <button
      type="button"
      className="mobile-drawer-backdrop"
      data-drawer-slot={open}
      aria-label="Close drawer"
      onClick={onClose}
    />,
    document.body,
  );
}
