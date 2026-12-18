"use client";

import { CodeRailToggle } from "@/components/code-rail-toggle";

import { createContext, useContext } from "react";
import { Icon } from "@/lib/icon";

/**
 * Phone chat chrome (#5529). While a thread is open on a phone, the chat
 * section tabs strip is folded away so the transcript gets the height. The
 * two controls that lived in that strip for an open thread — the route to the
 * chat list and the code-rail toggle — move into the chat header. ChatSurface
 * owns both pieces of state and provides them here, so ChatView can render
 * them without threading props through ChatRouter.
 */
export type ChatPhoneHeaderControlsValue = {
  threads: { open: boolean; onOpen: () => void } | null;
  codeRail: { open: boolean; changeCount: number; onToggle: () => void } | null;
  /** Group chat. From 1024px the section strip folds away and this button
   *  joins the header row below it (the chat list's, or the conversation's). */
  group?: { active: boolean; onToggle: (trigger?: HTMLElement | null) => void } | null;
};

export const ChatPhoneHeaderControlsContext = createContext<ChatPhoneHeaderControlsValue | null>(null);

/** The chat-list toggle for the phone chat header. Hidden above the phone
 *  breakpoint by CSS, where the section tabs strip keeps its own toggle. */
export function ChatPhoneThreadsToggle() {
  const threads = useContext(ChatPhoneHeaderControlsContext)?.threads;
  if (!threads) return null;
  return (
    <button
      type="button"
      className="cave-mobile-header-threads focus-ring"
      aria-label="Show chat list"
      aria-haspopup="dialog"
      aria-expanded={threads.open}
      onClick={threads.onOpen}
    >
      <Icon name="ph:sidebar-simple" width={16} aria-hidden />
    </button>
  );
}

const GROUP_CHAT_LABEL = "Group chat — broadcast one prompt to a coven of familiars";

/** The Group chat button for a desktop header row. Hidden below 1024px by
 *  CSS, where the section strip keeps its own copy. */
export function ChatGroupChatButton() {
  const group = useContext(ChatPhoneHeaderControlsContext)?.group;
  if (!group) return null;
  return (
    <button
      type="button"
      className={`chat-scope-group-btn chat-header-group-btn focus-ring${group.active ? " is-active" : ""}`}
      aria-label={GROUP_CHAT_LABEL}
      aria-pressed={group.active}
      title={GROUP_CHAT_LABEL}
      onClick={(event) => group.onToggle(event.currentTarget)}
    >
      <Icon name="ph:users-three" width={16} aria-hidden />
    </button>
  );
}

/** The code-rail toggle for the phone chat header. */
export function ChatPhoneCodeRailToggle() {
  const codeRail = useContext(ChatPhoneHeaderControlsContext)?.codeRail;
  if (!codeRail) return null;
  return (
    <CodeRailToggle {...codeRail} className="cave-mobile-header-code-rail" />
  );
}
