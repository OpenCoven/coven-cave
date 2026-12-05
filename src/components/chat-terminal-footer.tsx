"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { RailTerminalPanel } from "@/components/lazy-surfaces";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import "@/styles/chat-terminal-footer.css";

export function ChatTerminalFooter({
  sessionId,
  projectRoot,
  mobileSlot,
  footer,
}: {
  sessionId: string | null;
  projectRoot: string | null;
  mobileSlot?: HTMLElement | null;
  footer: (trigger: ReactNode) => ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [openedSession, setOpenedSession] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const host = useRef<HTMLElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const toggle = useCallback(() => {
    if (open) {
      setOpen(false);
      const previous = returnTo.current;
      (previous?.isConnected && previous.getClientRects().length ? previous : trigger.current)?.focus({
        preventScroll: true,
      });
    } else {
      if (document.activeElement instanceof HTMLElement) returnTo.current = document.activeElement;
      setOpenedSession(sessionId);
      setOpen(true);
    }
  }, [open, sessionId]);
  useEffect(() => {
    if (!open) return;
    setOpenedSession(sessionId);
    const target = host.current?.querySelector<HTMLElement>(".xterm-helper-textarea") ?? host.current;
    target?.focus({ preventScroll: true });
  }, [open, sessionId]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        !event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.shiftKey ||
        event.isComposing ||
        event.defaultPrevented
      )
        return;
      if (event.code !== "Backquote" && event.key !== "`") return;
      if (
        Array.from(document.querySelectorAll('[aria-modal="true"]')).some(
          (dialog) => dialog.getClientRects().length,
        )
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggle();
    };
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [toggle]);
  const terminalButton = (
    <Button
      ref={trigger}
      variant="ghost"
      size="sm"
      leadingIcon="ph:terminal-window"
      className="chat-terminal-footer__tab status-bar__chip status-bar__chip--action focus-ring"
      aria-label="Terminal"
      aria-expanded={open}
      aria-controls={id}
      aria-keyshortcuts="Control+`"
      title="Toggle terminal (Ctrl+`)"
      onClick={toggle}
    >
      {mobileSlot ? null : "Terminal"}
    </Button>
  );
  return (
    <>
      <section
        ref={host}
        id={id}
        className="chat-terminal-footer__panel"
        aria-label="Chat terminal"
        data-terminal-host=""
        tabIndex={-1}
        hidden={!open}
      >
        {(open || (sessionId && openedSession === sessionId)) && (
          <RailTerminalPanel key={sessionId} sessionId={sessionId} projectRoot={projectRoot} active={open} />
        )}
      </section>
      {footer(mobileSlot ? null : terminalButton)}
      {mobileSlot && createPortal(terminalButton, mobileSlot)}
    </>
  );
}
