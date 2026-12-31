"use client";

import { useEffect, useRef, type RefObject } from "react";
import { requestAgentsNewChat } from "@/lib/agents-new-chat";

const CHAT_ADD_EVENT = "cave:chat-add";

export type ChatAddition = { text: string; files?: File[] };

/** A new chat takes only words, so its files wait here for the chat with that draft. */
let waiting: { draft: string; files: File[] } | null = null;

/**
 * Put something in a message box, for the person to read, change and send. It
 * goes to the chat on screen, or to a new one when there is none. Never sends.
 */
export function sendToChat({ text, files = [] }: ChatAddition): { ok: true; chat: "open" | "new" } | { ok: false; error: string } {
  const event = new CustomEvent<ChatAddition>(CHAT_ADD_EVENT, { detail: { text, files }, cancelable: true });
  window.dispatchEvent(event);
  if (event.defaultPrevented) return { ok: true, chat: "open" };
  waiting = files.length ? { draft: text, files } : null;
  const started = requestAgentsNewChat({ initialDraft: text });
  if (started.ok) return { ok: true, chat: "new" };
  waiting = null;
  return started;
}

/** Lets this chat's message box take what `sendToChat` offers while it is on screen. */
export function useChatAdditions(chat: {
  enabled: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  initialDraft?: string;
  addText: (text: string) => void;
  addFiles: (files: File[]) => unknown;
}): void {
  const { enabled, initialDraft } = chat;
  const latest = useRef(chat);
  useEffect(() => { latest.current = chat; });

  useEffect(() => {
    if (!enabled) return;
    const onAdd = (event: Event) => {
      const box = latest.current.inputRef.current;
      // One chat takes it. A chat behind another surface has no size.
      if (event.defaultPrevented || !box || box.disabled || !box.getClientRects().length) return;
      event.preventDefault();
      const { text, files } = (event as CustomEvent<ChatAddition>).detail;
      latest.current.addText(text);
      if (files?.length) latest.current.addFiles(files);
    };
    window.addEventListener(CHAT_ADD_EVENT, onAdd);
    return () => window.removeEventListener(CHAT_ADD_EVENT, onAdd);
  }, [enabled]);

  useEffect(() => {
    if (!initialDraft) return;
    // After mounting settles: a remount drops files that are still being read.
    const timer = setTimeout(() => {
      if (waiting?.draft !== initialDraft) return;
      const { files } = waiting;
      waiting = null;
      latest.current.addFiles(files);
    });
    return () => clearTimeout(timer);
  }, [initialDraft]);
}
