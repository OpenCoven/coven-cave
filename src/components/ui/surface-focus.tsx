"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { FocusViewButton } from "@/components/ui/focus-view-button";
import "@/styles/surface-focus.css";

type SurfaceFocusState = { label: string; expanded: boolean; toggle: () => void };
const FocusContext = createContext<SurfaceFocusState | null>(null);

export function useSurfaceExpanded() {
  return useContext(FocusContext)?.expanded ?? false;
}

export function SurfaceFocus({ label, children }: { label: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!expanded) return;
    let timer: number | undefined;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.repeat || event.isComposing || document.fullscreenElement) return;
      // Editors and portaled menus get first use of Escape. Wait for the event
      // to finish propagating before handling an unclaimed press at page level.
      if ((event.target as Element | null)?.closest?.('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      timer = window.setTimeout(() => {
        if (event.defaultPrevented) return;
        setExpanded(false);
        root.current?.querySelector<HTMLButtonElement>("[data-surface-focus-toggle]")?.focus({ preventScroll: true });
      }, 0);
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(timer);
    };
  }, [expanded]);

  return (
    <FocusContext.Provider value={{ label, expanded, toggle: () => setExpanded((current) => !current) }}>
      <div ref={root} className="workspace-surface-focus" data-expanded={expanded || undefined}>
        {children}
      </div>
    </FocusContext.Provider>
  );
}

export function SurfaceFocusButton({ corner = false }: { corner?: boolean }) {
  const focus = useContext(FocusContext);
  if (!focus) return null;
  const label = focus.expanded ? `Exit ${focus.label} focus` : `Focus ${focus.label}`;
  return (
    <FocusViewButton
      data-surface-focus-toggle=""
      className={corner ? "workspace-surface-focus__corner" : undefined}
      expanded={focus.expanded}
      aria-label={label}
      title={focus.expanded ? `${label} (Esc)` : label}
      onClick={focus.toggle}
    />
  );
}
