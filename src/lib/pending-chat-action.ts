import type { InitialCommandControls } from "@/lib/command-controls";
import type { ChatAttachment } from "@/lib/chat-attachments";
import type { SessionOrigin } from "@/lib/types";

export type PendingChatAction =
  | {
      kind: "new";
      familiarId?: string | null;
      projectRoot?: string | null;
      /** Prompt handed off from the home composer; ChatView auto-sends it so
       *  the send runs through the normal streaming path. */
      initialPrompt?: string | null;
      /** Editable starter text. Never sent automatically. */
      initialDraft?: string | null;
      /** Files handed off with the prompt; included in the auto-sent message. */
      initialAttachments?: ChatAttachment[] | null;
      initialControls?: InitialCommandControls | null;
      origin?: SessionOrigin;
      /** Content key when the prompt delivers a handoff (#6630). */
      handoffDigest?: string;
      nonce: number;
    }
  | {
      kind: "open";
      sessionId: string;
      familiarId?: string | null;
      findQuery?: string;
      /** Voice new-chat: auto-open the voice call overlay once the session
       *  is mounted (the session was pre-created for a call). */
      autoVoice?: boolean;
      nonce: number;
    }
  | {
      /** Open the conversation in a split pane beside the current chat
       *  (thread-rail ⌥↵ / alt-click). Falls back to a plain open when the
       *  chat surface can't split (mobile). */
      kind: "open-split";
      sessionId: string;
      nonce: number;
    }
  | { kind: "list"; nonce: number }
  | null;
