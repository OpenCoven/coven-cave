"use client";

import { useEffect, useRef, type RefObject } from "react";
import { requestAgentsNewChat } from "@/lib/agents-new-chat";

export type ChatAddition = { text: string; files?: File[] };

type OpenChat = {
  box: () => HTMLTextAreaElement | null;
  add: (addition: ChatAddition) => void;
};

const openChats = new Set<OpenChat>();

/** A new chat takes only words, so its files wait here for the chat with that draft. */
let waiting: { draft: string; files: File[] } | null = null;

/** A chat behind another surface has no size. */
const canTake = (chat: OpenChat) => {
  const box = chat.box();
  return openChats.has(chat) && Boolean(box && !box.disabled && box.getClientRects().length);
};

/** The chat that would take something now. With several side by side, the one being used. */
export function chatOnScreen(): OpenChat | null {
  const chats = [...openChats].filter(canTake);
  return chats.find((chat) => chat.box()?.closest('[data-focused="true"]')) ?? chats[0] ?? null;
}

/**
 * Put something in a message box, for the person to read, change and send. It
 * goes to the chat on screen, or to a new one when there is none. Never sends.
 * If it takes time to prepare, pass the chat that was on screen when they chose.
 */
export function sendToChat({ text, files = [] }: ChatAddition, chat = chatOnScreen()): { ok: true; chat: "open" | "new" } | { ok: false; error: string } {
  if (chat) {
    if (!canTake(chat)) return { ok: false, error: "The chat changed first, so nothing was added. Try again." };
    chat.add({ text, files });
    return { ok: true, chat: "open" };
  }
  waiting = files.length ? { draft: text, files } : null;
  const started = requestAgentsNewChat({ initialDraft: text });
  if (started.ok) return { ok: true, chat: "new" };
  waiting = null;
  return started;
}

/** Lets this chat's message box take what `sendToChat` offers while it is on screen. */
export function useChatAdditions(chat: {
  enabled: boolean;
  /** Changes when the message box starts to belong to another chat. */
  chatId?: string | number;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  initialDraft?: string;
  addText: (text: string) => void;
  addFiles: (files: File[]) => unknown;
}): void {
  const { enabled, chatId, initialDraft } = chat;
  const latest = useRef(chat);
  useEffect(() => { latest.current = chat; });

  useEffect(() => {
    if (!enabled) return;
    const open: OpenChat = {
      box: () => latest.current.inputRef.current,
      add: ({ text, files }) => {
        latest.current.addText(text);
        if (files?.length) latest.current.addFiles(files);
      },
    };
    openChats.add(open);
    return () => { openChats.delete(open); };
  }, [enabled, chatId]);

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
