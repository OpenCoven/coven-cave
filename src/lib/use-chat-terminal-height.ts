"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import {
  chatTerminalKeyHeight,
  chatTerminalRoom,
  clampChatTerminalHeight,
  clearChatTerminalHeight,
  defaultChatTerminalHeight,
  readChatTerminalHeight,
  writeChatTerminalHeight,
} from "@/lib/chat-terminal-height";

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The room left for the terminal, measured while it is open: the column it
 *  shares with the chat, less the status bar, the composer and some reply. */
function useTerminalRoom(panel: RefObject<HTMLElement | null>, open: boolean): number | null {
  const [room, setRoom] = useState<number | null>(null);
  useEffect(() => {
    const host = panel.current;
    const column = host?.parentElement;
    const chat = host?.previousElementSibling;
    if (!open || !host || !column || !chat || typeof ResizeObserver === "undefined") return;
    let composer: Element | null = null;
    const measure = () => {
      let chromePx = 0;
      for (const row of column.children) {
        if (row !== host && row !== chat) chromePx += row.getBoundingClientRect().height;
      }
      setRoom(chatTerminalRoom({
        columnPx: column.clientHeight,
        chromePx,
        composerPx: composer?.getBoundingClientRect().height ?? 0,
      }));
    };
    const sizes = new ResizeObserver(measure);
    // Switching chats replaces the composer, so follow whichever is showing.
    const follow = () => {
      if (composer?.isConnected && composer.getClientRects().length) return;
      const next = Array.from(chat.querySelectorAll(".cave-composer-dock")).find((dock) => dock.getClientRects().length) ?? null;
      if (next === composer) return;
      if (composer) sizes.unobserve(composer);
      composer = next;
      if (composer) sizes.observe(composer);
      measure();
    };
    const mounts = new MutationObserver(follow);
    mounts.observe(chat, { childList: true, subtree: true });
    sizes.observe(column);
    follow();
    measure();
    return () => {
      mounts.disconnect();
      sizes.disconnect();
    };
  }, [open, panel]);
  return room;
}

export function useChatTerminalHeight(panel: RefObject<HTMLElement | null>, open: boolean) {
  // Storage and the window are read after mount, so the server's render agrees.
  const [chosen, setChosen] = useState<number | null>(null);
  const [fallback, setFallback] = useState<number | null>(null);
  const room = useTerminalRoom(panel, open);
  useEffect(() => {
    setChosen(readChatTerminalHeight(safeStorage()));
    const resize = () => setFallback(defaultChatTerminalHeight(window.innerHeight));
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const wanted = chosen ?? fallback;
  // A smaller window lowers what is shown, never what was chosen.
  const height = wanted === null ? null : clampChatTerminalHeight(wanted, room);

  const choose = useCallback((next: number) => {
    setChosen(next);
    writeChatTerminalHeight(safeStorage(), next);
  }, []);
  const reset = useCallback(() => {
    setChosen(null);
    clearChatTerminalHeight(safeStorage());
  }, []);

  const drag = useRef<AbortController | null>(null);
  useEffect(() => () => drag.current?.abort(), []);
  const onPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || height === null) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    drag.current?.abort();
    const controller = new AbortController();
    drag.current = controller;
    const { signal } = controller;
    const { pointerId, clientY: from } = event;
    let last = height;
    // On window, so a drag that outruns the thin handle keeps going.
    window.addEventListener("pointermove", (move) => {
      if (move.pointerId !== pointerId) return;
      last = clampChatTerminalHeight(height - (move.clientY - from), room);
      setChosen(last);
    }, { signal });
    const end = (up: globalThis.PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      controller.abort();
      if (last !== height) choose(last);
    };
    window.addEventListener("pointerup", end, { signal });
    window.addEventListener("pointercancel", end, { signal });
  }, [choose, height, room]);
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (height === null || event.metaKey || event.ctrlKey || event.altKey) return;
    // The keyboard's double-click.
    if (event.key === "Enter") {
      event.preventDefault();
      reset();
      return;
    }
    const next = chatTerminalKeyHeight(event, height, room);
    if (next === null) return;
    event.preventDefault();
    choose(next);
  }, [choose, height, reset, room]);

  return { height, room, grip: { onPointerDown, onKeyDown, onDoubleClick: reset } };
}
