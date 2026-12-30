import type { ChatAttachment } from "@/lib/chat-attachments";
import type { ChatSessionPromotionRequest } from "@/lib/chat-router-promotion";
import type { SessionRemovalReason } from "@/lib/chat-session-removal";
import type { InitialCommandControls } from "@/lib/command-controls";
import type { Familiar, SessionOrigin, SessionRow } from "@/lib/types";

export type ChatViewProps = {
  familiar: Familiar;
  sessionId: string | null;
  /** Opaque identity restored only for the original refused blank compose. */
  retryComposeId?: string;
  initialRetryRuntimeHost?: string | null;
  projectsRetryPassive?: boolean;
  session?: SessionRow | null;
  projectRoot?: string;
  /** Prompt handed off from the home composer. Auto-sent once on mount so the
   *  send runs through this view's streaming path instead of a detached fetch. */
  initialPrompt?: string;
  /** Content key when `initialPrompt` delivers a handoff (#6630). */
  handoffDigest?: string;
  /** A reviewed onboarding starter, preserved as editable text without dispatch. */
  initialDraft?: string;
  /** Explicit task-card model forwarded through a native Board handoff. */
  initialModelOverride?: string;
  /** Task work can reserve its conversation id before mounting the bridge. */
  autoSendInitialPrompt?: boolean;
  taskTitle?: string;
  /** Stable id for THIS handoff, for callers that can remount the view while
   * `initialPrompt` is still set. */
  initialPromptHandoffId?: string | null;
  /** The Board reserved this Cave conversation id before any native harness
   * session exists, so the first send must not pass it as a resume token. */
  startNewConversation?: boolean;
  /** Files handed off from the home composer alongside `initialPrompt`. */
  initialAttachments?: ChatAttachment[];
  initialControls?: InitialCommandControls;
  /** Provenance for a newly-created conversation (e.g. "eval"). */
  origin?: SessionOrigin;
  /** When set (with a changing nonce), opens the in-thread find on this query. */
  openFindQuery?: string;
  openFindNonce?: number;
  /** Voice new-chat: fire-once nonce; opens the voice call overlay. */
  openVoiceNonce?: number;
  /** The session id `openVoiceNonce` was armed for. */
  openVoiceSessionId?: string;
  daemonRunning?: boolean;
  /** Workspace's current sidebar familiar filter. */
  activeFamiliarId?: string | null;
  /** Roster used to promote this chat into a coven from the familiar rail. */
  familiars?: Familiar[];
  /** Workspace-owned session list. */
  sessions?: SessionRow[];
  composerDraftKey?: string;
  composeInstance?: number;
  /** Freeze new-chat execution context before awaiting its first session id. */
  onComposeStarted?: () => void;
  onSessionStarted?: (request: ChatSessionPromotionRequest) => void;
  /** Pre-session voice call: ChatView created a conversation for the call. */
  onVoiceSessionCreated?: (sessionId: string) => void;
  /** An auto-created call session was discarded while the view was parked on it. */
  onVoiceSessionDiscarded?: (sessionId: string) => void;
  onSessionsChanged?: () => void;
  onSessionsDeleted: (sessionIds: readonly string[]) => void;
  /** Fires exactly when THIS view's own session is confirmed removed. */
  onSessionRemoved?: (sessionId: string, reason: SessionRemovalReason) => void;
  onBack?: (sessionId: string | null) => void;
  onSlashCommand?: (command: string, args: string) => boolean;
  onOpenOnboarding?: () => void;
  onOpenTask?: (cardId: string) => void;
  onOpenUrl?: (url: string) => void;
  onOpenPreview?: (url: string) => void;
  onProjectRootChange?: (
    projectRoot: string | null,
    runtimeHost: string | null,
  ) => void;
};
