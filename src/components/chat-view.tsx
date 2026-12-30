"use client";

import { ChatLinkContext } from "./chat-link-context";

import "@/styles/empty-workspace.css";
import { KEYBOARD_OPEN_THRESHOLD_PX } from "./chat-view-mobile-chrome";
import {
  ToolProjectRootContext,
} from "./chat-view-tool-blocks";
import { createProjectsRetryCarry, type ProjectsRetryRoute } from "@/lib/chat-projects-retry";
import { useFirstUse } from "@/components/first-use-provider";

import "@/styles/cave-chat.css";
import "@/styles/cave-md.css";
import "@/styles/cave-composer.css";

import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { SessionRow } from "@/lib/types";
import { CodeReadingContext, FileLinkResolverContext } from "@/components/message-bubble";
// Lazy so the inspector's markup AND its stylesheet code-split out of the home
// first load (#3264) — nobody pays ~15 KB of CSS for a panel they have not
// opened. `ssr: false` is honest about it: the panel only ever exists after a
// click, so there is nothing to prerender.
const CodeReadingInspector = dynamic(
  () => import("@/components/code-reading-inspector").then((m) => m.CodeReadingInspector),
  { ssr: false },
);
// Non-initial modals, drawers, and overlays code-split out of `/` first load:
const ChatFindBand = dynamic(
  () => import("@/components/chat-find-band").then((m) => m.ChatFindBand),
  { ssr: false },
);
const DebugPane = dynamic(
  () => import("@/components/debug-pane").then((m) => m.DebugPane),
  { ssr: false },
);
const ThreadSignalCard = dynamic(
  () => import("@/components/thread-signal-card").then((m) => m.ThreadSignalCard),
  { ssr: false },
);
const ChatFileReader = dynamic(
  () => import("@/components/chat-file-reader").then((m) => m.ChatFileReader),
  { ssr: false },
);
const ProjectSetupModal = dynamic(
  () => import("@/components/project-setup-modal").then((m) => m.ProjectSetupModal),
  { ssr: false },
);
import { useFlowBuilderBridge } from "@/components/workflow-builder/flow-builder-bridge";
import { ChatActivityMap } from "@/components/chat-run-rail";
import { openFamiliarProjects } from "@/lib/familiar-projects-events";
import { addableFamiliars } from "@/lib/coven-promotion";
import { canDropFamiliar, listenForFamiliarDrag, type FamiliarDragDetail } from "@/lib/familiar-drag";
import { type TurnRefusal } from "@/lib/chat-refusal";
import { buildReachNote, COVEN_UPDATE_SETTINGS_HREF, type AccessGrantTarget, modeRuledOutBy, planReadyFromTools, type AccessRefusalCode } from "@/lib/chat-access-escape";
import { readLiveChatGeneration, type LiveChatGenerationMetadata, type Turn } from "@/lib/chat-turn-state";
import { chatErrorCode, modelRefusalFix } from "@/lib/chat-error-copy";
import { groupTranscriptTurns } from "@/lib/chat-transcript-groups";
import { type ChatHistoryState } from "@/lib/chat/history-load";
import { generateChatTitle } from "@/lib/chat-title-generation";
import { defaultChatTitleForSession } from "@/lib/cave-chat-titles";
import { shouldShowDockedComposer } from "@/lib/chat-composer-visibility";
import { isFlowSession, useFlowDiscussion } from "@/lib/flow-discussion";
import { type ReplyTarget } from "@/lib/chat-reply";
import { Icon } from "@/lib/icon";
import { useSurfacePreference } from "@/lib/surface-preferences";
import { surfacePreferenceSpecs } from "@/lib/surface-preference-specs";
import {
  CHAT_VIEW_HANDOFF_SCOPE,
  claimInitialPromptHandoff,
  initialPromptHandoffClaimed,
} from "@/lib/initial-prompt-handoff";
import { type HarnessAuthFailure } from "@/lib/harness-failure";
import { type LocalCodexRefusalCode } from "@/lib/local-codex";
import { ErrorState } from "@/components/ui/error-state";
import { useKeySymbols } from "@/lib/platform-keys";
import { useIsMobile, useIsPhone, useVisualViewport } from "@/lib/use-viewport";
import { useTauriPlatform } from "@/lib/tauri-platform";
import { ChatEmptyState } from "@/components/chat-empty-state";
import { ChatNewDashboard } from "@/components/chat-new-dashboard";
import { useAnnouncer } from "@/components/ui/live-region";
import { useToolMilestones } from "@/lib/use-tool-milestones";
import {
  isChatArchiveNudgeDismissed,
  markChatArchiveNudgeDismissed,
} from "@/lib/chat-archive-nudge";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import { openExternalUrl } from "@/lib/open-external";
import { type ChatAttachment } from "@/lib/chat-attachments";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { FloatingNotice } from "@/components/ui/floating-notice";
import { WaitingDraftNotice } from "@/components/waiting-draft-notice";
import { LOCAL_HOST_ID } from "@/lib/chat-hosts";
import {
  buildSkillPrompt,
  skillCarryOverText,
  type SkillOption,
} from "@/lib/slash-skill";
import {
  promptInsertion,
  type PromptOption,
} from "@/lib/slash-prompt";
import { clearChatDebugState, consumePendingDebugOpen, publishChatDebugState } from "@/lib/chat-debug-store";
import { discardVoiceSessionIfEmpty } from "@/lib/voice/start-voice-chat";
import { useDictation } from "@/lib/voice/use-dictation";
import {
  responseMetadataModel,
} from "@/lib/chat-response-metadata";
import type { StreamEvent } from "@/lib/stream-events";
import {
  extractChatRenderedText,
} from "@/lib/chat-rendered-text";
import {
  AUTO_MISSION_CHANGED_EVENT,
  autoMissionStatusDraft,
  isAutoMissionArmed,
  isAutoModeDraft,
  readAutoMission,
  reconcileAutoMissionOnSessionChange,
  toggleAutoModeDraft,
  writeAutoMission,
  type AutoMissionRecord,
} from "@/lib/auto-mission-state";
import {
  createAdoptedAttentionSettlementRegistry,
  createChatAttentionAdoptionTracker,
  createExternallySettledGenerationRegistry,
} from "@/lib/chat-attention-lifecycle";
import { HandoffDeliveryContext, type HandoffDeliveryContextValue } from "@/lib/handoff-delivery-context";
import { UiBlockHostContext, type UiBlockHost } from "@/components/chat-ui-block";
import { resolveChatProjectSelection } from "@/lib/chat-projects";
import { normalizeCommandControls, type CommandPermissionMode } from "@/lib/command-controls";
import { cleanModelControlValues } from "@/lib/model-control-capabilities";
import { canAutofocusElement } from "@/lib/use-focus-trap";
import { useAutogrowTextarea } from "@/lib/use-autogrow-textarea";
import { focusTextareaAfterEdit } from "@/lib/prompt-placeholders";
import { recordPromptRecent } from "@/lib/prompt-prefs";
import { LEGACY_HOME_DRAFT_KEY, initialComposerDraftDecision, readComposerDraft, writeComposerDraft } from "@/lib/use-composer-draft";
import { ChatThreadSpine } from "@/components/chat-thread-instruments";
import { purgeRetiredChatPreferences } from "@/lib/retired-chat-preferences";
import { useComposerHistory } from "@/lib/use-composer-history";
import { useAttachmentStaging } from "@/lib/use-attachment-staging";
import { useInlineSlashMenus } from "@/lib/use-inline-slash-menus";
import { resolveActivePath, buildSiblingIndex } from "@/lib/conversation-tree";
import {
  EMPTY_CHAT_STREAM_CLIENT_HEALTH,
  chatStreamHealthReducer,
  type ChatStreamClientHealth,
  type ChatStreamHealthAction,
} from "@/lib/chat-stream-health";
import { buildReflectTranscript, advanceReviewCheckpoint, shouldAutoReviewThread, type ReviewCheckpoint, type ThreadSelfReport } from "@/lib/thread-self-report";
import { preloadMarkdownPreview } from "@/lib/markdown-preview";
import { type CreationRefreshState } from "@/lib/chat-creation-refresh";
import { createPointerPressTracker, type PointerPressTracker } from "@/lib/pointer-press";

import { ACCESS_FOCUS_RETURN_MS, CHAT_ATTACHMENT_ACCEPT, COMPOSER_HISTORY_KEY, COMPOSER_MAX_HEIGHT, DEFAULT_CHAT_COMPOSER_DRAFT_KEY, RETRY_SETTLE_LIMIT_MS, ownWords, type ChatSendControls, type ChatSendOptions, type ChatViewHandle, type FailedSend, type LiveStreamGeneration, type QueuedChatMessage } from "./chat-view/chat-view-helpers";
export { DEFAULT_CHAT_COMPOSER_DRAFT_KEY, type ChatViewHandle };
import {
  ChatHistoryNotice,
  ChatHistorySkeleton,
  FlowSessionTranscriptFallback,
} from "./chat-view/chat-view-meta-line";
import {
  ProgressFamiliarContext,
} from "./chat-view/chat-view-activity";
import {
  TranscriptRows,
  type TranscriptHandlers,
} from "./chat-view/chat-transcript";
import { runChatSlashCommand } from "./chat-view/chat-slash-commands";
import { createChatStreamEventController } from "./chat-view/chat-stream-events";
import { createChatSendController, type ChatSendSubmissionCallbacks } from "./chat-view/chat-send-controller";
import { createChatRecoveryActions } from "./chat-view/chat-recovery-actions";
import { ChatHeader } from "./chat-view/chat-header";
import { ChatComposerDock } from "./chat-view/chat-composer-dock";
import { ChatErrorAndOverlays } from "./chat-view/chat-overlays";
import type { ChatViewProps } from "./chat-view/chat-view-types";
import { useChatProjectContext } from "./chat-view/use-chat-project-context";
import { useUnrestrictedAccess, withUnrestrictedOption } from "@/components/chat-unrestricted";
import { harnessHasUnrestricted } from "@/lib/chat-unrestricted";
import { useChatTranscriptScroll } from "./chat-view/use-chat-transcript-scroll";
import { useChatModelState } from "./chat-view/use-chat-model-controls";
import { useChatHistory } from "./chat-view/use-chat-history";
import { useChatFind } from "./chat-view/use-chat-find";
import { useChatMentions } from "./chat-view/use-chat-mentions";
import { createChatTurnActions } from "./chat-view/chat-turn-actions";

// Chat history commonly arrives before syntax highlighting is needed. Warm the
// lightweight browser-only serializer while that request is in flight so
// settled messages do not first paint as raw Markdown.
preloadMarkdownPreview();

// A remounted view can evict and externally settle a stale/orphaned live
// snapshot before the original send owner's `finally` runs. Share that
// suppression by the generation controller: it is unique per run, survives
// remount adoption through the live registry, and does not leak if an orphaned
// owner never comes back to consume it.
const externallySettledChatAttentionControllers = createExternallySettledGenerationRegistry();
const adoptedPendingAttentionSettlementOwners = createAdoptedAttentionSettlementRegistry();

type Props = ChatViewProps;

const projectsRetryCarry = createProjectsRetryCarry<{
  failed: FailedSend;
  message: string;
  root: string;
  route: ProjectsRetryRoute;
  draft: { key: string; text: string };
}>();

export function readProjectsRetryRoute(): ProjectsRetryRoute | null {
  return projectsRetryCarry.peek()?.route ?? null;
}

export function discardProjectsRetry(): void {
  projectsRetryCarry.drop();
}

// ── ChatView ──────────────────────────────────────────────────────────────────

export const ChatView = forwardRef<ChatViewHandle, Props>(function ChatView(
  { familiar, taskTitle, sessionId, retryComposeId, initialRetryRuntimeHost, projectsRetryPassive = false, session, projectRoot, initialPrompt, initialDraft, initialModelOverride, autoSendInitialPrompt = false, initialPromptHandoffId = null, startNewConversation = false, initialAttachments, initialControls, origin, openFindQuery, openFindNonce, openVoiceNonce, openVoiceSessionId, daemonRunning, activeFamiliarId, familiars = [], sessions, composerDraftKey = DEFAULT_CHAT_COMPOSER_DRAFT_KEY, composeInstance = 0, onComposeStarted, onSessionStarted, onVoiceSessionCreated, onVoiceSessionDiscarded, onSessionsChanged, onSessionsDeleted, onSessionRemoved, onBack, onSlashCommand, onOpenOnboarding, onOpenTask, onOpenUrl, onOpenPreview, onProjectRootChange },
  ref,
) {
  const firstUse = useFirstUse();
  // Present only inside the Workflow builder studio (#6821).
  const flowBuilder = useFlowBuilderBridge();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [streamHealth, dispatchStreamHealth] = useReducer(
    chatStreamHealthReducer,
    EMPTY_CHAT_STREAM_CLIENT_HEALTH,
  );
  const streamHealthRef = useRef(EMPTY_CHAT_STREAM_CLIENT_HEALTH);
  function applyStreamHealthAction(action: ChatStreamHealthAction): ChatStreamClientHealth {
    const next = chatStreamHealthReducer(streamHealthRef.current, action);
    streamHealthRef.current = next;
    dispatchStreamHealth(action);
    return next;
  }
  const [activeLeafId, setActiveLeafId] = useState<string>("");
  // Branching: undefined = no pending branch; null = branch at the ROOT (the
  // edited/regenerated turn was itself a root, so its sibling is also a root);
  // string = branch under that parent turn. The undefined-vs-null distinction
  // is what lets the first exchange branch instead of silently appending.
  const [pendingBranchParent, setPendingBranchParent] = useState<string | null | undefined>(undefined);
  const [historyState, setHistoryState] = useState<ChatHistoryState>("idle");
  const [flowTranscriptFallback, setFlowTranscriptFallback] = useState<string | null>(null);
  const [debugModalOpen, setDebugModalOpen] = useState(false);
  const [reflecting, setReflecting] = useState(false);
  const [reflectError, setReflectError] = useState<string | null>(null);
  const [threadSignalReport, setThreadSignalReport] = useState<ThreadSelfReport | null>(null);
  const [sending, setBusy] = useState(false);
  const [observedRun, setObservedRun] = useState<{ sessionId: string; runId: string | null } | null>(null);
  const followingRun = observedRun !== null && observedRun.sessionId === sessionId;
  const busy = sending || followingRun;
  const canStop = followingRun ? Boolean(observedRun.runId) : sending;
  // "Open daily note" from the completed Reflect: pre-arm the Familiars
  // surface preferences (same registry the detail panel reads), then switch
  // modes — the roster mounts already on the familiar's Daily Notes tab.
  const [, setFamiliarsSelectedId] = useSurfacePreference(surfacePreferenceSpecs.familiars.selectedId);
  const [, setFamiliarsViewMode] = useSurfacePreference(surfacePreferenceSpecs.familiars.viewMode);
  const [, setFamiliarsDetailTab] = useSurfacePreference(surfacePreferenceSpecs.familiars.detailTab);
  const openFamiliarDailyNote = useCallback((familiarId: string) => {
    setThreadSignalReport(null);
    setFamiliarsSelectedId(familiarId);
    setFamiliarsViewMode("detail");
    setFamiliarsDetailTab("daily-notes");
    window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "agents" } }));
  }, [setFamiliarsDetailTab, setFamiliarsSelectedId, setFamiliarsViewMode]);
  const flowBackedSession = isFlowSession(session) || origin === "flow";
  const flowDiscussion = useFlowDiscussion((newSessionId) => {
    onSessionsChanged?.();
    onSessionStarted?.({ newSessionId, expectedSessionId: sessionId, composeInstance });
  }, sessionId);
  const reflectTranscript = useMemo(() => buildReflectTranscript(turns), [turns]);
  const autoSelfReportSessionsRef = useRef<Set<string>>(new Set());
  const autoSelfReportEligibilityRef = useRef<ReviewCheckpoint>({ sessionId: null, eligible: null });

  // Publish live chat state for the session debug pane (modal) and the code
  // rail. Per-instance token: a second ChatView instance unmounting
  // must not clear state this instance published after it.
  const debugToken = useMemo(() => Symbol("chat-debug-publisher"), []);
  useEffect(() => {
    publishChatDebugState(debugToken, { sessionId, session: session ?? null, familiar, turns });
  }, [debugToken, sessionId, session, familiar, turns]);
  useEffect(() => () => clearChatDebugState(debugToken), [debugToken]);

  // The right-panel debug pane is retired — the modal is the single debug
  // surface at every breakpoint.
  const openDebug = useCallback(() => {
    setDebugModalOpen(true);
  }, []);

  // Other surfaces (chat-list row actions, the thread rail's Debug launcher)
  // still reach debug through the cave:debug-open window-event bridge; the
  // latch catches a request dispatched before this listener mounted
  // (chat-list opens the session, then asks for debug one rAF later).
  useEffect(() => {
    const onDebugOpen = () => setDebugModalOpen(true);
    window.addEventListener("cave:debug-open", onDebugOpen);
    if (consumePendingDebugOpen()) setDebugModalOpen(true);
    return () => window.removeEventListener("cave:debug-open", onDebugOpen);
  }, []);

  useEffect(() => {
    setThreadSignalReport(null);
    setReflectError(null);
  }, [sessionId]);

  useEffect(() => {
    if (!reflectError) return;
    const timer = window.setTimeout(() => setReflectError(null), 4500);
    return () => window.clearTimeout(timer);
  }, [reflectError]);

  // `/auto` mission tracking (cave auto-mode). The record lives in
  // localStorage, not just component state, because /auto exists precisely for
  // UNATTENDED runs: the human starts a mission and walks away, so a reload or
  // an app restart is the expected case. State-only arming would silently drop
  // the completion ping the feature exists to deliver. See auto-mission-state.ts.
  const [autoMission, setAutoMission] = useState<AutoMissionRecord | null>(null);
  const [autoFeedbackOpen, setAutoFeedbackOpen] = useState(false);

  // Always-current mirror of the mission, so the re-hydrate effect below can
  // read what this view is holding without taking `autoMission` as a dep —
  // which would re-run it on our own writes.
  const autoMissionRef = useRef<AutoMissionRecord | null>(null);
  useLayoutEffect(() => {
    autoMissionRef.current = autoMission;
  });
  const autoMissionSessionRef = useRef<string | null>(sessionId ?? null);
  // The session id this view's own generation minted (stamped in the stream's
  // `owned` adoption branch). A sessionless mission may be carried onto THAT id
  // and no other: a mission can be armed while the send is still in flight — or
  // has failed, so no id ever arrives — and clicking into an unrelated existing
  // chat is also a null -> real transition. Read one-shot below.
  const autoMissionMintedSessionRef = useRef<string | null>(null);

  // Re-hydrate (or drop) the mission whenever the chat changes. Without this a
  // mission started in chat A stays armed while chat B is on screen, and any
  // auto-status marker over there pings against A's mission.
  //
  // The one carry-over is a mission armed before this chat had a session id at
  // all: a plain re-hydrate would drop it the instant the first send mints one,
  // silently disarming a mission that is already running. The rule lives in
  // reconcileAutoMissionOnSessionChange, which also says why nothing else
  // crosses a session change.
  useEffect(() => {
    setAutoFeedbackOpen(false);
    const storage = typeof window === "undefined" ? null : window.localStorage;
    const previousSessionId = autoMissionSessionRef.current;
    autoMissionSessionRef.current = sessionId ?? null;
    // One-shot: an id may be adopted only on the transition immediately after
    // this view minted it, never on a later navigation that happens to land
    // back on it.
    const mintedSessionId = autoMissionMintedSessionRef.current;
    autoMissionMintedSessionRef.current = null;
    const { record, persistUnder } = reconcileAutoMissionOnSessionChange({
      previousSessionId,
      nextSessionId: sessionId ?? null,
      held: autoMissionRef.current,
      stored: readAutoMission(sessionId, storage),
      mintedSessionId,
    });
    if (persistUnder && record) writeAutoMission(persistUnder, record, storage);
    setAutoMission(record);
  }, [sessionId]);

  // Workspace supervision owns marker parsing, watchdogs, and inbox delivery.
  // This mirror keeps a mounted ChatView in sync with those durable writes,
  // including cancellation issued by `/auto stop` after another surface (or a
  // second workspace observer) won the race.
  useEffect(() => {
    const onMissionChange = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: unknown }>).detail;
      if (detail?.sessionId !== sessionId) return;
      let storage: Storage | null = null;
      try {
        storage = window.localStorage;
      } catch {
        return;
      }
      const next = readAutoMission(sessionId, storage);
      setAutoMission(next);
      if (next?.completedAt && next.feedbackPending) setAutoFeedbackOpen(true);
    };
    window.addEventListener(AUTO_MISSION_CHANGED_EVENT, onMissionChange);
    return () => window.removeEventListener(AUTO_MISSION_CHANGED_EVENT, onMissionChange);
  }, [sessionId]);

  const [historyRetryKey, setHistoryRetryKey] = useState(0);
  const retryHistory = useCallback(() => setHistoryRetryKey((k) => k + 1), []);
  const [linkedContext, setLinkedContext] = useState<ChatLinkedContext | null>(null);
  const { announce } = useAnnouncer();
  useToolMilestones(turns.findLast((turn) => turn.role === "assistant"));
  // "Start a task" (card-follows-chat): the starting page arms this, and the
  // stream's "session" event — where the session id is born — creates the
  // linked board card from the first prompt. State renders the armed chip; the
  // ref is what handleEvent reads mid-stream (one-shot, cleared on fire).
  const [taskArmed, setTaskArmed] = useState(false);
  const [planSelected, setPlanSelected] = useState(false);
  const composerMode = taskArmed ? "board" : planSelected ? "plan" : "chat";
  const modeTabsId = useId();
  const modePanelId = `${modeTabsId}-input`;
  const taskArmedRef = useRef(false);
  const armTask = () => {
    setPlanSelected(false);
    taskArmedRef.current = true;
    setTaskArmed(true);
    inputRef.current?.focus();
  };
  const disarmTask = () => {
    taskArmedRef.current = false;
    setTaskArmed(false);
  };
  // In-chat "final nudge" — surfaces when the linked task hits `completed`
  // lifecycle. Dismiss is persisted per-session in localStorage so the banner
  // doesn't reappear on every reload after the user waved it off.
  const [archiveNudgeDismissed, setArchiveNudgeDismissed] = useState<boolean>(() =>
    typeof window === "undefined"
      ? false
      : isChatArchiveNudgeDismissed(sessionId ?? "", window.localStorage),
  );
  // "Save as default" (Chat.dc.html 2b): pins the current project so a
  // brand-new chat stops inferring it from the most recent chat. Project only —
  // An explicit draft choice takes precedence over this familiar’s saved default.
  const currentSessionRef = useRef<string | null>(sessionId);
  const {
    thinkingEffort, setThinkingEffort, responseSpeed, setResponseSpeed,
    permissionMode, setPermissionMode, chatAccessOverride, effectivePermissionMode,
    buildAccess, setBuildAccess, accessRefusal, setAccessRefusal, ruledOutModesRef,
    grantUndo, setGrantUndo, accessActionBusy, setAccessActionBusy, priorChatAccessRef,
    runtimeHost, setRuntimeHost, composerHostValue, projectIdDraft, setProjectIdDraft,
    projects, projectsLoading, projectsError, projectsLoadedSuccessfully,
    createProject, createProjectOrThrow, confirmRoot, reloadProjects, setupCandidateRoot,
    resolvedProjectId, selectedProject, explicitNoProject, activeProjectRoot, freezeComposeContext,
    scopedDraftKey, retiredRailDraftKey, input, setInput, clearDraft,
    currentDraftKeyRef, promoteDraft, legacyDraft, setLegacyDraft,
    legacyHomeDraft, setLegacyHomeDraft, defaultsAlreadySaved, saveNewSessionDefaults,
    readingTarget, setReadingTarget, readingPin, changeReadingPin, codeReading,
    projectLaunchReady, projectLaunchMessage, projectLaunchRef, requestProjectRoot,
    overflowAddProject, projectSetupRoot, setProjectSetupRoot, setupBannerDismissed,
    dismissSetupBanner, setChatAccess, adoptDraftAccess: adoptDraftAccessBase,
  } = useChatProjectContext({
    familiar, sessionId, session, projectRoot, initialRetryRuntimeHost,
    initialControls, composerDraftKey, linkedContext, currentSessionRef,
    onComposeStarted, onProjectRootChange,
  });
  const autoMissionActive = isAutoMissionArmed(autoMission);
  const autoModeSelected = autoMissionActive || isAutoModeDraft(input);
  // CHAT-D11-04: Input history navigation (↑↓) — shared hook (use-composer-history);
  // chat deliberately never records slash commands (send() returns before the push).
  const { push: pushHistory, handleArrowKey } = useComposerHistory(COMPOSER_HISTORY_KEY);
  // Reply to Chat: the turn the next message quotes, shown as a composer chip
  // and prepended as a markdown blockquote to the outgoing prompt at send time.
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);
  const [queuedMessages, setQueuedMessages] = useState<QueuedChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  // /login opens this chat's runtime sign-in (#7201).
  const [signInFailure, setSignInFailure] = useState<HarnessAuthFailure | null>(null);
  // Debug context for the inline error strip below the chat: which turn failed
  // and an optional machine code. `seq` increments per occurrence so the strip
  // re-expands its detail every time a *new* error fires (not just the first).
  const [debugError, setDebugError] = useState<{ seq: number; turnId?: string; code?: string; harness?: string; model?: string | null; localRefusal?: LocalCodexRefusalCode } | null>(null);
  const debugErrorSeqRef = useRef(0);
  // The refused-model choice in progress on the error card (#7062).
  const [modelFixState, setModelFixState] = useState<"idle" | "saving" | "failed">("idle");
  const raiseDebugError = useCallback((ctx: { turnId?: string; code?: string; harness?: string; model?: string | null; localRefusal?: LocalCodexRefusalCode }) => {
    debugErrorSeqRef.current += 1;
    const seq = debugErrorSeqRef.current;
    setDebugError((previous) => ({
      // A terminal done(isError) follows the actionable error frame. Keep
      // that turn's recovery code/runtime instead of replacing it with the
      // later payload-free failure notice; never carry it to another turn.
      ...(ctx.turnId && previous?.turnId === ctx.turnId ? previous : {}),
      seq,
      ...ctx,
    }));
  }, [setDebugError]);
  const [lastFailedSend, setLastFailedSend] = useState<FailedSend | null>(null);
  const lastFailedSendRef = useRef<FailedSend | null>(null);
  useEffect(() => {
    lastFailedSendRef.current = lastFailedSend;
  }, [lastFailedSend]);
  // The working directory of a send that failed the 403 project-access check —
  // a chat whose cwd sits outside every registered project the familiar can
  // reach. Drives the error strip's "Add project" recovery action.
  const [projectAccessRoot, setProjectAccessRoot] = useState<string | null>(null);
  // The fix lives in Projects, and Retry can never succeed: the chat's project
  // folder no longer exists on disk (400 project_root_unavailable, cave-ivcc),
  // or a person must confirm the folder in project settings (409
  // project_root_unconfirmed / project_root_moved, #6215).
  const [projectsFixNeeded, setProjectsFixNeeded] = useState(false);
  // The project the server refused as unconfirmed (409 project_root_unconfirmed
  // with its id): the error strip confirms that folder in place (#6560).
  // The project a refusal asks a person to confirm, tied to the message it
  // came with: the button shows only while that message is on screen (#6560).
  const [folderConfirm, setFolderConfirm] = useState<{ projectId: string; message: string } | null>(null);
  // Read after the Touch ID await in confirmFolderAndRetry: render values
  // captured at click time can be stale by then (#6560).
  const sendGenerationRef = useRef(0);
  const [confirmingFolder, setConfirmingFolder] = useState(false);
  // A project whose Write grant overlaps Cave's private state: Projects is
  // where that grant changes, so the error offers to open it there (#6451).
  const [privateStateProjectRoot, setPrivateStateProjectRoot] = useState<string | null>(null);
  // Projects unmounts Chat. Keep only this explicit round trip in memory;
  // opening any other recipient discards it, including in a reused view.
  const [localRetryComposeId] = useState(() => crypto.randomUUID());
  const retryChatId = sessionId ?? retryComposeId ?? localRetryComposeId;
  const projectsRetryOwnedRef = useRef(false);
  useEffect(() => {
    const target = { familiarId: familiar.id, chatId: retryChatId };
    const carried = projectsRetryPassive ? projectsRetryCarry.read(target) : projectsRetryCarry.returnTo(target);
    if (!carried && !projectsRetryOwnedRef.current) return;
    projectsRetryOwnedRef.current = Boolean(carried);
    setLastFailedSend(carried?.failed ?? null);
    setError(carried?.message ?? null);
    setDebugError(null);
    setPrivateStateProjectRoot(carried?.root ?? null);
    if (carried) {
      // A side panel can stay mounted through the Projects round trip. Its debounced draft may not have reached storage when the main chat opens.
      if (!projectsRetryPassive && carried.draft.key === scopedDraftKey && carried.draft.text) {
        setInput(current => current || carried.draft.text);
      }
      announce("Your refused message is ready to retry.");
    }
  }, [familiar.id, retryChatId, projectsRetryPassive, announce, scopedDraftKey, setInput]);
  // 409 chat_run_active: the server still runs an earlier turn of this chat
  // that this view no longer tracks. Holds that chat's id so the error strip
  // can stop the earlier run; Retry then sends the preserved message.
  const [earlierRunSessionId, setEarlierRunSessionId] = useState<string | null>(null);
  const [earlierRunId, setEarlierRunId] = useState<string | null>(null);
  const earlierRunErrorVersionRef = useRef(0);
  // 400 project_root_required: the chat has no root anywhere (analytics-opened
  // daemon thread with no recorded cwd + familiar without a workspace). The
  // error strip renders an inline project picker that retries the send in the
  // chosen project (cave-yjnr).
  const [projectRootRequired, setProjectRootRequired] = useState(false);
  // The chat's own folder overlaps Cave's private state: the project picker
  // offers somewhere else to run, never this folder again (#7104).
  const [privateStateChatFolder, setPrivateStateChatFolder] = useState<string | null>(null);
  const [addingProject, setAddingProject] = useState(false);
  const [voiceCallOpen, setVoiceCallOpen] = useState(false);
  // The session id the OPEN overlay was auto-created for (voice new-chat), or
  // null when the overlay was opened mid-session with an existing chat. Close
  // with zero turns then discards exactly this session — not whatever
  // sessionId is current, since ⌘K session switching stays live behind the
  // overlay and would otherwise discard an unrelated session while leaking
  // this one.
  const voiceAutoCreatedRef = useRef<string | null>(null);
  // Guards the pre-session mint against rapid re-clicks: without it, N clicks
  // before the first mint resolves fire N startVoiceConversation calls, each
  // minting its own session — N-1 are orphaned, and if two resolutions land
  // in the same render batch the LAST one wins, which can promote a session
  // the nonce effect never consumes (the overlay silently never opens).
  const [voiceCallPending, setVoiceCallPending] = useState(false);
  // The familiar this view is showing right now, readable after an await —
  // openVoiceCall's own argument is captured at click time and goes stale if
  // the user switches familiars (same mounted ChatView, new familiar prop,
  // sessionId still null) while the mint is in flight.
  const familiarIdRef = useRef(familiar.id);
  // Project data is declared later with the rest of the composer context.
  // Keep the current fail-closed launch decision readable from the stable
  // voice callback without letting an older opener root leak into a mint.
  useEffect(() => {
    familiarIdRef.current = familiar.id;
  }, [familiar.id]);
  // Composer dictation (voice new-chat): finals append to the draft for
  // review — never auto-sent. The mic hides when no ears engine exists.
  const dictation = useDictation(
    (finalText) => {
      setInput((prev) => {
        const sep = prev && !/\s$/.test(prev) ? " " : "";
        return `${prev}${sep}${finalText}`;
      });
    },
    (code, hint) => announce(hint ?? `Dictation stopped: ${code}`, "assertive"),
  );
  // A live call and composer dictation can't share the mic: stop dictation
  // whenever the call overlay is (or becomes) open.
  useEffect(() => {
    if (voiceCallOpen && dictation.listening) dictation.toggle();
  }, [voiceCallOpen, dictation.listening, dictation.toggle]);
  const [expandedAvatarTurnId, setExpandedAvatarTurnId] = useState<string | null>(null);
  const expandedAvatarTurnIdRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    expandedAvatarTurnIdRef.current = expandedAvatarTurnId;
  });
  // Two-step delete via the header trash button: it opens a confirm popover and
  // only the explicit Delete commits (HeaderDeleteButton owns the armed state).
  const [deleting, setDeleting] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const adoptDraftAccess = (newSessionId: string) => {
    unrestricted.adopt(newSessionId);
    adoptDraftAccessBase(newSessionId, chatSpeed.adopt);
  };
  const liveSessionIdRef = useRef<string | null>(null);
  const creationRefreshStateRef = useRef<CreationRefreshState>({ pendingRuns: {} });
  // Tracks which generation run currently owns the displayed view. Cleared on
  // thread switch, adoption, and unmount. See ownsDisplayedView for the guard.
  const displayedCreationRunIdRef = useRef<string | null>(null);
  const viewMountedRef = useRef(false);
  const onSessionsChangedRef = useRef(onSessionsChanged);
  useLayoutEffect(() => {
    onSessionsChangedRef.current = onSessionsChanged;
  });
  useLayoutEffect(() => {
    viewMountedRef.current = true;
    return () => {
      viewMountedRef.current = false;
      displayedCreationRunIdRef.current = null;
    };
  }, []);
  const streamHealthSessionRef = useRef(sessionId);
  const currentStreamHealthRunIdRef = useRef<string | null>(null);
  useEffect(() => {
    const previousSessionId = streamHealthSessionRef.current;
    streamHealthSessionRef.current = sessionId;
    const isPromotedLiveSession =
      previousSessionId == null &&
      sessionId != null &&
      liveSessionIdRef.current === sessionId &&
      currentSessionRef.current === sessionId;
    if (!isPromotedLiveSession) {
      currentStreamHealthRunIdRef.current = null;
      applyStreamHealthAction({ type: "reset" });
    }
  }, [sessionId]);
  const turnsRef = useRef<Turn[]>([]);
  const transcriptResetRevisionRef = useRef(0);
  const tailRef = useRef<HTMLDivElement | null>(null);
  // Both find and rendering use the active branch, not abandoned siblings.
  const activePath = useMemo<Turn[]>(() => {
    if (!activeLeafId) return turns;
    return resolveActivePath(turns, activeLeafId) as Turn[];
  }, [turns, activeLeafId]);
  const { groupedTurns, turnIndexMap } = useMemo(() => groupTranscriptTurns(activePath), [activePath]);
  const activePathRef = useRef(activePath);
  useLayoutEffect(() => {
    activePathRef.current = activePath;
  });
  const transcriptGroupCountRef = useRef(groupedTurns.length);
  useLayoutEffect(() => {
    transcriptGroupCountRef.current = groupedTurns.length;
  });

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const latestResponseControlRef = useRef<HTMLButtonElement | null>(null);
  // The retired activity-map toggle wrote `cave:chat:thread-instruments`, and an
  // opt-out "0" can still be sitting in a browser from an older build. Nothing
  // reads it any more — the rail is automatic (cave-5m5hv) — so clear it once
  // per mount rather than leaving a machine carrying a switch for a feature it
  // can no longer reach.
  useEffect(() => {
    purgeRetiredChatPreferences();
  }, []);
  const threadRef = useRef<HTMLDivElement | null>(null);
  // Scroll-pin state (CHAT-D10-01). `following` means "keep the transcript
  // pinned to the newest content". It releases on user INTENT (wheel up /
  // touch drag toward earlier content), never on mere scroll position — the
  // old position-threshold release meant the stream's own smooth-scroll
  // animation kept re-arming the pin and yanked readers back per SSE chunk.
  // The ref mirrors the state so passive DOM listeners and rAF callbacks
  // read the live value without re-subscribing.
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const {
    following, followingRef, newResponseContent, transcriptWindowStart, foldOpen,
    transcriptWindowStartRef, setTranscriptWindowStart, setFoldOpen, expandAnchorRef,
    pageDirectionRef, returningPlaceRef, captureReleasedScrollAnchor, updateFollowing,
    toggleFold, pageTranscript, schedulePin,
  } = useChatTranscriptScroll({
    sessionId, turns, activePath, groupedTurns, historyState,
    scrollRef, threadRef, currentSessionRef, activePathRef, transcriptGroupCountRef, announce,
  });
  const {
    modelState, modelCapabilities, modelControls, setModelControls,
    chatSpeed, modelStateRef, modelSelectionRevisionRef, modelMutationQueueRef,
    pendingModelOverrideRef, pendingModelOverrideState, pendingModelScopeRef,
    runtimeMutationRef, setPendingModelOverride, usagePlan,
    refreshModelState, refreshUsagePlan, handleModelControlChange, handleSelectModel,
    promotableModel, handlePromoteModelToDefault, handleSelectRuntime, modelHarness,
    credentialMode, composerModelInventory, composerModelOptions,
    composerModelValue, composerResponseSections: baseResponseSections, feedbackContext,
  } = useChatModelState({
    familiar, sessionId, session, turns, runtimeHost, composerHostValue,
    thinkingEffort, responseSpeed, permissionMode, effectivePermissionMode,
    buildAccess, setBuildAccess, setPermissionMode, setChatAccess, setLastFailedSend, announce,
  });
  // One confirmed chat on this computer, never a phone, task, plan, group,
  // automation or remote chat (#7178). The server checks the same limits.
  const unrestricted = useUnrestrictedAccess({
    familiarId: familiar.id,
    familiarName: familiar.display_name,
    harness: modelHarness,
    projectRoot: activeProjectRoot ?? null,
    host: composerHostValue,
    sessionId: sessionId ?? null,
    draftKey: scopedDraftKey,
    allowed: !taskArmed && !planSelected && !autoModeSelected && !flowBackedSession && !flowBuilder &&
      composerHostValue === LOCAL_HOST_ID && (origin ?? "chat") === "chat" && (session?.origin ?? "chat") === "chat" &&
      harnessHasUnrestricted(modelHarness),
    ready: modelState !== null && projectLaunchReady,
  });
  const composerResponseSections = withUnrestrictedOption(baseResponseSections, unrestricted, busy);

  // `shouldApply` lets a caller (the effect below) veto the setState after the
  // await — a fetch that resolves after a thread switch must not overwrite the
  // new thread's model. Non-effect callers omit it and always apply.
  // Focus return for an access action's own control (#6445). It runs in the
  // commit that removes that control, before the next paint or keystroke, so
  // an immediate paste or Enter lands in the composer. A one-frame check
  // raced that commit, and in WebKit a focused button that turns disabled
  // keeps focus until it unmounts.
  const focusReturnRef = useRef<{ from: HTMLElement; until: number } | null>(null);
  useLayoutEffect(() => {
    const pending = focusReturnRef.current;
    if (!pending) return;
    if (Date.now() > pending.until) {
      focusReturnRef.current = null;
      return;
    }
    if (pending.from.isConnected) return;
    focusReturnRef.current = null;
    const active = document.activeElement;
    if (!active || active === document.body) inputRef.current?.focus({ preventScroll: true });
  });
  // Native UI tier: a coven:ui Button may PREFILL the composer for review. It
  // never sends; an existing draft is kept and the text is appended below it.
  // The browser's undo stack can't hold this edit (React sets the value, and
  // WebKit would merge it with the typing before it), so the composer keeps
  // one explicit undo step: the first Cmd/Ctrl+Z while the composer still
  // holds exactly the pre-filled text restores the earlier draft (#6521).
  const prefillUndoRef = useRef<{ before: string; after: string } | null>(null);
  const prefillComposerFromUiBlock = useCallback((text: string) => {
    const before = inputRef.current?.value ?? "";
    const after = before.trim() ? `${before.replace(/\s+$/, "")}\n\n${text}` : text;
    prefillUndoRef.current = { before, after };
    setInput(after);
    focusTextareaAfterEdit(inputRef);
    announce("Draft added to the composer. Nothing was sent.");
  }, [announce, setInput]);
  const toggleMobileAutoMode = () => {
    if (autoMissionActive) {
      const statusDraft = autoMissionStatusDraft(input);
      if (statusDraft) {
        setInput(statusDraft);
        announce("Auto mission is active. The status command is ready.");
      } else {
        announce("Auto mission is active. Your existing draft is unchanged.");
      }
    } else {
      const next = toggleAutoModeDraft(input);
      setInput(next);
      announce(
        isAutoModeDraft(next)
          ? "Auto mode selected. Your next message will run as an autonomous mission."
          : "Auto mode cleared.",
      );
    }
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  // Attachments staged in the composer (50 total, at most 10 non-images) with drag-and-drop
  // (CHAT-D1-03: enter/leave-counted so child transitions don't flicker the
  // overlay; only file drags arm it) and paste-to-attach (CHAT-D1-02).
  // Announce staging changes without moving focus away from the draft.
  const {
    attachments,
    addFiles,
    removeAttachment,
    clearAttachments,
    restoreAttachments,
    handlePaste,
    dropActive,
    dropHandlers,
    notice: attachmentNotice,
    dismissNotice: dismissAttachmentNotice,
    isReading: attachmentsReading,
  } = useAttachmentStaging({
    focus: () => inputRef.current?.focus(),
    onAdded: (count) => announce(`Attached ${count} file${count === 1 ? "" : "s"}.`),
    onLimit: () => announce("Attachment limit reached. Remove a file before adding another."),
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeSlashOptionRef = useRef<HTMLButtonElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Queue state is ref-mirrored because a stream's settle path drains it from
  // an async closure, where React state alone could be one render behind.
  const queuedMessagesRef = useRef<QueuedChatMessage[]>([]);
  const sendQueuedMessageRef = useRef<(message: QueuedChatMessage) => Promise<void>>(
    async () => {},
  );
  const drainNextQueuedMessage = useCallback(() => {
    const [next, ...rest] = queuedMessagesRef.current;
    if (!next || next.observedRunId !== undefined) return;
    queuedMessagesRef.current = rest;
    setQueuedMessages(rest);
    void sendQueuedMessageRef.current(next);
  }, []);
  const releaseObservedQueue = useCallback((runId: string) => {
    const queue = queuedMessagesRef.current;
    if (!queue.some(message => message.observedRunId === runId)) return;
    // Only this run's follow-ups join normal sequential delivery. Other
    // observed items retain their fence, including unidentifiable legacy runs.
    queuedMessagesRef.current = queue.map(message =>
      message.observedRunId === runId ? { ...message, observedRunId: undefined } : message,
    );
    setQueuedMessages(queuedMessagesRef.current);
    if (queue[0]?.observedRunId === runId) drainNextQueuedMessage();
  }, [drainNextQueuedMessage]);
  const enqueueMessage = useCallback(
    (message: Omit<QueuedChatMessage, "id">) => {
      const item: QueuedChatMessage = {
        id: crypto.randomUUID(), ...message,
        ...(followingRun ? { observedRunId: observedRun.runId } : {}),
      };
      queuedMessagesRef.current = [...queuedMessagesRef.current, item];
      setQueuedMessages(queuedMessagesRef.current);
      announce(
        `Queued message ${queuedMessagesRef.current.length}. It will send after the current response finishes.`,
        "polite",
      );
    },
    [announce, followingRun, observedRun],
  );
  const removeQueuedMessage = useCallback(
    (id: string) => {
      queuedMessagesRef.current = queuedMessagesRef.current.filter((message) => message.id !== id);
      setQueuedMessages(queuedMessagesRef.current);
      announce("Removed queued message.", "polite");
    },
    [announce],
  );
  const steerQueuedMessage = useCallback(
    (id: string) => {
      const index = queuedMessagesRef.current.findIndex((message) => message.id === id);
      if (index < 0) return;
      const next = queuedMessagesRef.current[index];
      if (!next) return;
      const rest = queuedMessagesRef.current.filter((message) => message.id !== id);
      // Most chat streams have an AbortController, but some supported runtime
      // hosts (for example Omnigent) are busy before they expose one. Treat
      // either case as in-flight so Send next only reprioritizes rather than
      // starting a concurrent request.
      if (busy || abortRef.current) {
        queuedMessagesRef.current = [next, ...rest];
        setQueuedMessages(queuedMessagesRef.current);
        announce("Queued message will send next.", "polite");
        return;
      }
      queuedMessagesRef.current = rest;
      setQueuedMessages(rest);
      announce("Sending queued message.", "polite");
      void sendQueuedMessageRef.current(next);
    },
    [announce, busy],
  );
  /** Keys for POST /api/chat/stop — a deliberate Stop must be an explicit
   *  server call; a bare fetch abort now reads as a transport drop and the
   *  turn finishes server-side. runId targets a run this instance started
   *  or adopted (and works before the server assigns a session id); sessionId
   *  remains the fallback for legacy snapshots without run metadata. */
  const stopKeysRef = useRef<{ runId: string | null; sessionId: string | null }>({
    runId: null,
    sessionId: null,
  });
  const canRestoreHomeDraft = !sessionId && projectLaunchReady && Boolean(legacyHomeDraft);
  const restoreHomeDraft = () => {
    if (!canRestoreHomeDraft || input.trim() || currentDraftKeyRef.current !== scopedDraftKey) return;
    const saved = readComposerDraft(LEGACY_HOME_DRAFT_KEY);
    if (!saved.trim()) {
      setLegacyHomeDraft("");
      return;
    }
    setInput(saved);
    writeComposerDraft(scopedDraftKey, saved);
    if (readComposerDraft(scopedDraftKey) === saved) writeComposerDraft(LEGACY_HOME_DRAFT_KEY, "");
    setLegacyHomeDraft("");
    announce("Previous draft restored to this chat.");
    inputRef.current?.focus();
  };
  const initialPromptSentRef = useRef(false);
  const initialDraftConsumedRef = useRef(false);
  const [initialDraftSettled, setInitialDraftSettled] = useState(false);
  // Its words are held until a project is chosen, so say so (#7087).
  const waitingDraft = !sessionId && !initialDraftSettled && !projectLaunchReady && !projectsLoading && (projectsLoadedSuccessfully || projectsError)
    ? initialDraft?.trim() ?? ""
    : "";
  const [starterDraftConflict, setStarterDraftConflict] = useState<{ key: string; text: string } | null>(null);
  const currentStarterConflict = starterDraftConflict?.key === scopedDraftKey ? starterDraftConflict : null;
  useEffect(() => {
    if (!initialDraft || initialDraftConsumedRef.current) return;
    const decision = initialComposerDraftDecision({ incoming: initialDraft, current: input, sessionId, expectedProject: projectRoot, project: activeProjectRoot, ready: projectLaunchReady });
    if (decision === "wait") return;
    initialDraftConsumedRef.current = true;
    setInitialDraftSettled(true);
    if (decision === "apply") setInput(initialDraft);
    else if (decision === "review") setStarterDraftConflict({ key: scopedDraftKey, text: initialDraft });
  }, [initialDraft, input, sessionId, projectRoot, activeProjectRoot, projectLaunchReady, scopedDraftKey, setInput]);
  /** True while THIS instance's sendRaw reader loop is running. The owner
   *  applies stream events itself (handleEvent), so it never needs the
   *  settle-refetch below; an instance that merely ADOPTED a live snapshot
   *  (remounted mid-generation) does. */
  const streamOwnerRef = useRef(false);
  const adoptedPendingAttentionClearRef = useRef(createChatAttentionAdoptionTracker());
  /** Session whose settle (registry clear) should trigger a disk refetch:
   *  set when this non-owner view adopts a live snapshot, or when it evicts
   *  a stale one while the orphaned stream may still be running (cave-0er). */
  const refetchOnSettleRef = useRef<string | null>(null);
  /** Count of registry null-notifications to swallow: evicting a stale
   *  snapshot emits one, and that self-inflicted settle must not refetch a
   *  conversation the history effect is already loading. */
  const skipSettleNotifyRef = useRef(0);
  const keys = useKeySymbols();

  const { emitAttentionClear, persistLiveTurns, updateLiveTurns, chatGone } = useChatHistory({
    familiar, sessionId, session, sessions, activeFamiliarId, flowBackedSession,
    historyState, historyRetryKey, setHistoryRetryKey, setTurns, setActiveLeafId,
    setHistoryState, setObservedRun, setBusy, setLinkedContext, setFlowTranscriptFallback,
    setLastFailedSend, setError, setQueuedMessages, setTaskArmed, setPlanSelected,
    turnsRef, currentSessionRef, liveSessionIdRef, transcriptResetRevisionRef,
    earlierRunErrorVersionRef, displayedCreationRunIdRef, queuedMessagesRef, abortRef,
    stopKeysRef, taskArmedRef, streamOwnerRef, currentStreamHealthRunIdRef,
    adoptedPendingAttentionClearRef, refetchOnSettleRef, skipSettleNotifyRef,
    onSessionsChangedRef, externallySettledChatAttentionControllers,
    adoptedPendingAttentionSettlementOwners,
    dropProjectsRetryCarry: () => projectsRetryCarry.drop(),
    applyStreamHealthAction, releaseObservedQueue, onSessionsChanged, announce,
  });

  // ── In-transcript find (CHAT-D9-04) ────────────────────────────────────
  // Turn-level find: case-insensitive substring over each turn's VISIBLE
  // text. `m` counts matching TURNS (honest scope — intra-turn highlighting
  // inside sanitized rendered HTML is deferred render-pipeline surgery).
  const {
    findOpen, findQuery, setFindQuery, findActiveIdx, findFocusNonce,
    findMatchCase, setFindMatchCase, findWholeWord, setFindWholeWord, foundTurnId,
    findHits, findOperatorName, findNext, findPrev, selectFindHit, openFind, closeFind,
    onChatSectionKeyDown,
  } = useChatFind({
    sessionId, activePath, groupedTurns, openFindQuery, openFindNonce,
    scrollRef, inputRef, followingRef, transcriptWindowStartRef, returningPlaceRef,
    expandAnchorRef, pageDirectionRef, expandedAvatarTurnIdRef, setExpandedAvatarTurnId,
    setFoldOpen, setTranscriptWindowStart, updateFollowing, captureReleasedScrollAnchor,
  });

  // Track the iOS visual viewport so the composer dock can translate up
  // by the on-screen keyboard height. `100dvh` shrinks the layout for
  // most browsers; iOS Safari is the laggard where position:sticky alone
  // leaves the dock under the keyboard until the next layout pass.
  // Keyboard height ≈ window.innerHeight - visualViewport.height; on
  // desktop both are equal so the offset stays 0.
  const vv = useVisualViewport();
  const isMobile = useIsMobile();
  // The composer's edge tabs are phone geometry. A narrow desktop window or a
  // tablet has room for the desktop action row, so it gets that row.
  const composerOnEdge = useIsPhone();
  const tauriPlatform = useTauriPlatform();
  const canOpenChatWindow = composerDraftKey === DEFAULT_CHAT_COMPOSER_DRAFT_KEY
    && !session?.archived_at && session?.status !== "archived"
    && !isMobile && (tauriPlatform === "desktop" || tauriPlatform === "browser");
  // #5546: set when the composer input takes focus, and kept while focus stays
  // anywhere in the composer dock (Tab to Send or a chip, a tap on Tools), so
  // the phone composer never collapses under the control being used.
  const [composerEngaged, setComposerEngaged] = useState(false);
  // #5840: leaving the composer rests it only once the press that moved focus
  // has been released, so the control being tapped stays under the finger.
  const pointerPressRef = useRef<PointerPressTracker | null>(null);
  const cancelComposerRestRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const tracker = createPointerPressTracker(window);
    pointerPressRef.current = tracker;
    return () => {
      cancelComposerRestRef.current?.();
      cancelComposerRestRef.current = null;
      tracker.dispose();
      pointerPressRef.current = null;
    };
  }, []);
  const engageComposer = useCallback(() => {
    cancelComposerRestRef.current?.();
    cancelComposerRestRef.current = null;
    setComposerEngaged(true);
  }, []);
  const restComposerAfterPress = useCallback((dock: Element) => {
    cancelComposerRestRef.current?.();
    const rest = () => {
      cancelComposerRestRef.current = null;
      if (!dock.contains(document.activeElement)) setComposerEngaged(false);
    };
    const tracker = pointerPressRef.current;
    if (tracker) cancelComposerRestRef.current = tracker.afterPress(rest);
    else rest();
  }, []);
  const keyboardOffset =
    typeof window !== "undefined" && vv.height > 0
      ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      : 0;
  // Inline slash menus (/command listbox + Skills group, /model, /skill,
  // /prompt pickers) — shared hook (use-inline-slash-menus). What a pick DOES
  // stays chat's: model picks append a system line + clear, skill picks send
  // in-thread (invokeSkillOption), prompts insert-for-editing, and Enter on a
  // command runs the highlighted suggestion's intent — never the partially
  // typed text, and never recorded in ↑ history (send() owns that push).
  // Before model-state answers, a chat stays on its own saved runtime rather
  // than borrowing the familiar's current one (#5954: cody rebound to Claude
  // while this chat still runs Codex).
  const [modelMenuRequest, setModelMenuRequest] = useState<{ from: HTMLElement; menu?: "runtime" } | null>(null);
  const [composerCaret, setComposerCaret] = useState(0);
  const completeComposerText = useCallback((nextText: string, nextCaret: number) => {
    setInput(nextText);
    setComposerCaret(nextCaret);
    requestAnimationFrame(() => {
      const textarea = inputRef.current;
      if (!textarea) return;
      textarea.focus();
      textarea.setSelectionRange(nextCaret, nextCaret);
    });
  }, [setInput]);
  const {
    skills,
    prompts,
    slashSuggestions,
    skillCommandRows,
    modelOptions,
    skillOptions,
    promptOptions,
    modelMenuActive,
    skillMenuActive,
    promptMenuActive,
    menuOpen,
    slashIdx,
    setSlashIdx,
    slashListboxId,
    completeCommand,
    handleKeyDown: handleMenuKey,
  } = useInlineSlashMenus({
    text: planSelected ? "" : input,
    setText: setInput,
    caret: composerCaret,
    onCompleteText: completeComposerText,
    modelHarness,
    modelOptionsOverride: composerModelOptions,
    onPickModel: (id) => {
      handleSelectModel(id);
      appendSystem(`Model set to ${id}.`);
      setInput("");
    },
    onPickSkill: (s) => invokeSkillOption(s),
    onInsertPrompt: (p) => insertPrompt(p),
    onRunCommand: (cmd) => {
      intentFromSlash(cmd.name);
    },
  });
  const [promptSnippetsOpen, setPromptSnippetsOpen] = useState(false);
  // Save-as-template (cave-jg6k): snapshots the draft for the modal form.
  const [saveTemplateSeed, setSaveTemplateSeed] = useState<string | null>(null);

  // @-file mentions (CHAT-D1-04). Typing `@` opens a workspace-file picker
  // for the selected predetermined project. The file index is fetched once
  // per root from /api/project/files and fuzzy-filtered client-side. Mentions
  // stay disjoint from the slash menu because each requires its own boundary.
  const {
    mentionRoot, setMentionIdx, setMentionDismissed, mentionedFiles, setMentionedFiles, setMentionsRoot,
    mentionsPending, mentionNotice, setMentionNotice, restoreNotice, setRestoreNotice,
    clearDraftNotices, promptEnhance, mentionListboxId, activeMentionOptionRef,
    mentionMatches, mentionOpen, mentionActiveIdx, mentionAriaOverrides,
    fileLinkResolver, documentTarget, setDocumentTarget, selectMention, syncComposerCaret,
  } = useChatMentions({
    familiarId: familiar.id, session, projectRoot, activeProjectRoot,
    selectedProjectName: selectedProject?.name ?? null, input, setInput,
    composerCaret, setComposerCaret, inputRef, attachments, turns,
    modelState, composerModelValue, linkedContext, busy,
  });
  // In-flight assistant turn drives the MetaLine's live state: its lifecycle
  // picks the phase wording and its createdAt anchors the elapsed ticker
  // (CHAT-D3-06).
  const activePendingTurn = useMemo(
    () => [...turns].reverse().find((turn) => turn.role === "assistant" && turn.pending),
    [turns],
  );
  const activeLifecycle = activePendingTurn?.lifecycle ?? (busy ? "connecting" : null);
  // Latest settled assistant turn feeds the MetaLine's complete-state
  // one-liner: duration plus token usage / cost (CHAT-D12-02).
  const lastSettledAssistantTurn = useMemo(
    () =>
      [...turns]
        .reverse()
        .find(
          (t) =>
            t.role === "assistant" &&
            !t.pending,
        ),
    [turns],
  );

  // cave-quiva: the title row's sparkle names the chat from the transcript this
  // view already holds — no titling round-trip, and it works with the daemon
  // down. Null when the thread has nothing nameable yet; the control then
  // leaves the current title alone.
  const generateTitleFromTranscript = useCallback(() => generateChatTitle(turns), [turns]);

  // A freshly launched session is absent from the caller's sessions roster
  // until its next poll, and the header used to hide the subject line entirely
  // for that whole window (`session ? <ChatTitleEditable/> : null`). Synthesize
  // a stub row carrying the server's default title so a new chat shows its
  // subject line — editable, PATCH targets the real session id — from the first
  // paint; the authoritative roster row replaces it as soon as it arrives.
  const launchStubSession = useMemo<SessionRow | null>(() => {
    if (!sessionId) return null;
    const now = new Date().toISOString();
    return {
      id: sessionId,
      project_root: projectRoot ?? "",
      harness: familiar.harness ?? "cave",
      model: familiar.model ?? null,
      title: defaultChatTitleForSession(sessionId),
      status: "running",
      exit_code: null,
      archived_at: null,
      created_at: now,
      updated_at: now,
      attention: { state: "none", since: null, reason: null },
      familiarId: familiar.id ?? null,
    };
  }, [sessionId, projectRoot, familiar.harness, familiar.model, familiar.id]);


  // The last settled assistant turn's first reply next-path. Typed task/action
  // suggestions are deliberately excluded: keyboard fill may only prepare
  // editable chat text, never start a task or navigate as a side effect.
  const recommendedNextPath = useMemo(() => {
    const last = [...activePath]
      .reverse()
      .find((t) => t.role === "assistant" && !t.pending && !t.error);
    if (!last?.text) return null;
    return extractChatRenderedText(last.text).nextPaths.find((path) => path.kind === "reply") ?? null;
  }, [activePath]);

  // Branch-nav siblings for EVERY turn, built once per `turns` change instead
  // of scanning the whole array per rendered row (which ran on every stream
  // chunk). Lookups are O(1).
  const siblingIndex = useMemo(() => buildSiblingIndex(turns), [turns]);
  const siblingsFor = useCallback(
    (turnId: string) => siblingIndex.get(turnId) ?? { siblings: [] as Turn[], index: 0 },
    [siblingIndex],
  );

  // The slash-menu index/dismissal resets live in useInlineSlashMenus; the
  // @-mention picker re-arms here (same any-edit-brings-it-back contract).
  useEffect(() => {
    setMentionIdx(0);
    setMentionDismissed(false);
  }, [input]);

  useEffect(() => {
    if (slashSuggestions.length === 0 && skillCommandRows.length === 0) return;
    activeSlashOptionRef.current?.scrollIntoView({ block: "nearest" });
  }, [slashIdx, slashSuggestions.length, skillCommandRows.length]);

  useEffect(() => {
    if (mentionMatches.length === 0) return;
    setMentionIdx((i) => (mentionMatches.length === 0 ? 0 : Math.min(i, mentionMatches.length - 1)));
  }, [mentionMatches.length]);

  useEffect(() => {
    if (mentionMatches.length === 0) return;
    activeMentionOptionRef.current?.scrollIntoView({ block: "nearest" });
  }, [mentionActiveIdx, mentionMatches.length]);

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  // Load history on attach; new chats open with a clean empty state


  useEffect(() => {
    const composer = inputRef.current;
    if (!composer || !canAutofocusElement(composer)) return;
    // The workflow chat can finish opening after the person starts editing
    // the adjacent canvas. Keep their keyboard focus in the builder.
    const builder = composer.closest(".wfb-studio")?.querySelector(".wfb-studio__builder");
    if (builder?.contains(document.activeElement)) return;
    // Touch devices read first when a thread opens on the chat surface (#5546).
    // A programmatic focus pops the keyboard on Android and, on iOS, leaves the
    // composer focused with no keyboard, which also holds the phone composer
    // expanded. A chat inside a dialog (the mobile Chat drawer) still takes
    // focus: a modal dialog must hold it whatever the pointer. Checked
    // synchronously: useIsCoarsePointer() is false on the first render.
    if (window.matchMedia("(pointer: coarse)").matches && !composer.closest('[role="dialog"]')) return;
    composer.focus();
  }, [sessionId]);

  // Auto-grow the composer with its content (shared with the home composer).
  useAutogrowTextarea(inputRef, input, { fallbackMaxHeight: COMPOSER_MAX_HEIGHT });
  // cave-7ncq: the markdown decoration layer reports when it is both showing
  // something and measurably aligned with the textarea. Only then are the
  // textarea's own glyphs hidden, so every path that leaves this false — a
  // plain-prose draft, an unmeasured first paint, a platform whose text
  // metrics we could not match — lands on an ordinary readable composer.
  const [composerDecorated, setComposerDecorated] = useState(false);

  const appendSystem = (text: string) => {
    const newTurn = {
      id: crypto.randomUUID(),
      role: "system" as const,
      text,
      createdAt: new Date().toISOString(),
    };
    // Route through the live registry (cave-7ft): while a response streams the
    // registry is the source of truth — a raw setTurns append would be
    // discarded when the next assistant_chunk mirrors the registry snapshot
    // back. updateLiveTurns also keeps turnsRef in sync. Preserve the current
    // leaf: mid-stream the registry's activeLeafId is the streaming assistant
    // turn, and overwriting it with this view's (possibly stale) state would
    // re-point the rendered branch.
    const live = currentSessionRef.current ? readLiveChatGeneration(currentSessionRef.current) : null;
    updateLiveTurns((prev) => [...prev, newTurn], live?.activeLeafId ?? activeLeafId);
  };

  // Drop a prompt template into the composer for editing — never a send. When
  // the body carries a {{placeholder}}, select the first one so typing
  // replaces it; otherwise park the caret at the end.
  const insertPrompt = (p: PromptOption) => {
    const ins = promptInsertion(p);
    recordPromptRecent(p.id);
    setInput(ins.text);
    setSlashIdx(0);
    announce("Prompt inserted — edit and send.");
    focusTextareaAfterEdit(inputRef, ins);
  };

  // Invoke a picked skill (from the /skill picker or the command menu's Skills
  // group). Anything the operator has already typed is CARRIED into the
  // invocation as their message — picking a skill augments the outgoing
  // message, it never replaces it. A skill with an argument-hint autofills
  // `/skill <id> ` so the user can type arguments, but only when the composer
  // holds nothing but scaffolding; picking again on the filled text (or a
  // hint-less skill) sends the invocation directive.
  const invokeSkillOption = (s: SkillOption) => {
    const filled = `/skill ${s.id}`;
    const carried = skillCarryOverText(input);
    if (s.argumentHint && !carried && input.trim().toLowerCase() !== filled.toLowerCase()) {
      const next = `${filled} `;
      // A picker selection replaces the controlled value. Keep the hook's
      // caret and the native textarea selection in the same commit before a
      // paste can arrive (Windows WebView otherwise pastes at the old
      // `/skill` caret and leaves the selected skill detached).
      completeComposerText(next, next.length);
      return;
    }
    setInput("");
    setSlashIdx(0);
    setTimeout(() => sendRaw(buildSkillPrompt(s, "", carried), [], [], { draftText: carried ? `${filled} ${carried}` : filled }), 0);
    inputRef.current?.focus();
  };

  const intentFromSlash = (raw: string): boolean => runChatSlashCommand(raw, {
    familiarId: familiar.id,
    sessionId,
    activeLeafId,
    modelHarness,
    modelState,
    composerHostValue,
    composerModelOptions,
    composerModelInventory,
    skills,
    prompts,
    autoMission,
    currentSessionRef,
    liveSessionIdRef,
    transcriptResetRevisionRef,
    appendSystem,
    updateLiveTurns,
    setActiveLeafId,
    setTurns,
    setInput,
    setAutoMission,
    setAutoFeedbackOpen,
    setSignInFailure,
    announce,
    cancelSend: () => cancelSend(),
    handleSelectModel,
    completeComposerText,
    insertPrompt,
    onSlashCommand,
    sendRaw: (...args) => sendRaw(...args),
  });

  const getSendController = () => createChatSendController({
    familiar,
    sessionId,
    session,
    projectRoot,
    startNewConversation,
    origin,
    credentialMode,
    scopedDraftKey,
    requestProjectRoot,
    activeProjectRoot,
    resolvedProjectId,
    mentionRoot,
    explicitNoProject,
    selectedProject,
    projects,
    projectsLoading,
    projectsError,
    projectsLoadedSuccessfully,
    projectLaunchMessage,
    busy,
    followingRun,
    observedRun,
    earlierRunSessionId,
    earlierRunId,
    thinkingEffort,
    responseSpeed,
    modelControls,
    modelHarness,
    effectivePermissionMode,
    runtimeHost,
    activeLeafId,
    ensureIntroduction: firstUse.ensureIntroduction,
    dropProjectsRetryCarry: () => projectsRetryCarry.drop(),
    freezeComposeContext,
    chatSpeed,
    flowBuilder,
    externallySettledChatAttentionControllers,
    adoptedPendingAttentionSettlementOwners,
    runtimeMutationRef,
    viewMountedRef,
    currentDraftKeyRef,
    modelStateRef,
    pendingModelOverrideRef,
    pendingModelScopeRef,
    abortRef,
    sendGenerationRef,
    earlierRunErrorVersionRef,
    currentSessionRef,
    liveSessionIdRef,
    creationRefreshStateRef,
    displayedCreationRunIdRef,
    currentStreamHealthRunIdRef,
    onSessionsChangedRef,
    stopKeysRef,
    streamOwnerRef,
    refetchOnSettleRef,
    turnsRef,
    inputRef,
    announce,
    setBusy,
    setError,
    setDebugError,
    raiseDebugError,
    setModelFixState,
    setLastFailedSend,
    setAccessRefusal,
    setProjectAccessRoot,
    setProjectsFixNeeded,
    setFolderConfirm,
    setPrivateStateProjectRoot,
    setPrivateStateChatFolder,
    setProjectRootRequired,
    setEarlierRunSessionId,
    setEarlierRunId,
    setPendingModelOverride,
    setHistoryState,
    setHistoryRetryKey,
    setTurns,
    setActiveLeafId,
    setInput,
    setRestoreNotice,
    setLinkedContext,
    enqueueMessage,
    drainNextQueuedMessage,
    appendSystem,
    applyStreamHealthAction,
    emitAttentionClear,
    applyAssistantChunk,
    handleEvent,
    markAssistantError,
    setAssistantLifecycle,
    upsertTurnProgress,
    updateLiveTurns,
    refreshModelState: () => refreshModelState(),
    reloadProjects,
    ruleOutMode,
  });

  const sendRaw = (
    text: string,
    outgoingAttachments: ChatAttachment[] = [],
    outgoingMentions: string[] = [],
    opts?: ChatSendOptions,
    controlsOverride?: ChatSendControls,
    allowBusy = false,
    submission?: ChatSendSubmissionCallbacks,
    unrestrictedHarness?: string,
  ) => getSendController().sendRaw(
    text,
    outgoingAttachments,
    outgoingMentions,
    opts,
    controlsOverride,
    allowBusy,
    submission,
    unrestrictedHarness,
  );

  useLayoutEffect(() => {
    sendQueuedMessageRef.current = (message) =>
      sendRaw(
        message.text,
        message.attachments,
        message.mentionedFiles,
        message.options,
        message.controls,
        true,
      );
  });

  const cancelSend = () => {
    if (followingRun) {
      // A reloaded tab owns neither the session alias nor a local controller.
      // A delayed click may only address the run shown when it was clicked.
      if (!observedRun.runId) {
        announce("Stop is unavailable for this turn.", "polite");
        return;
      }
      void fetch("/api/chat/stop", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId: observedRun.runId }),
      }).then(res => {
        if (!res.ok) throw new Error();
        announce("Stop requested.", "polite");
      }).catch(() => announce("Stop could not be confirmed.", "assertive"));
      return;
    }
    const { runId, sessionId } = stopKeysRef.current;
    if (runId || sessionId) {
      // Deliberate Stop is an explicit server call (kills the harness and
      // persists the honest cancelled record); the abort below only tears
      // down this client's stream.
      void fetch("/api/chat/stop", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(runId ? { runId } : {}),
          ...(sessionId ? { sessionId } : {}),
        }),
      }).catch(() => {
        /* best-effort — the server's detach cap still bounds the run */
      });
    }
    abortRef.current?.abort();
    announce("Response stopped.", "polite");
  };
  const stopEarlierRun = () => getSendController().stopEarlierRun();

  function currentSendControls(): ChatSendControls {
    return {
      thinkingEffort,
      responseSpeed,
      modelControls,
      permissionMode: effectivePermissionMode,
      ...(runtimeHost ? { runtimeHost } : {}),
    };
  }

  // The server sends a failure before it has finished saving the turn, and
  // refuses a new one until then. The reply is over for the reader, so the
  // composer stops saying it streams, and a Retry pressed now waits (#7062).
  const replySettling = busy && !followingRun && error !== null && lastFailedSend !== null;
  const [retryWaiting, setRetryWaiting] = useState(false);
  const retryWhenSettledRef = useRef({ retry: () => {}, stop: () => {} });
  const retryPending = retryWaiting && error !== null && lastFailedSend !== null;
  function retryFromErrorCard() {
    keepFocusInChat();
    if (busy) setRetryWaiting(true);
    else retryLastSend();
  }

  // A refused model (#7062). Both choices send an explicit runtime and model:
  // leaving either to what is saved can repeat the refusal.
  const modelFix = lastFailedSend && error
    ? modelRefusalFix({
        code: chatErrorCode(error, debugError?.code),
        failedHarness: debugError?.harness,
        failedModel: debugError?.model,
        currentHarness: modelHarness,
        currentModel: modelState?.effectiveModel,
      })
    : null;

  // In-place access actions (#6445). Each is an explicit press; none runs
  // from model output, and a grant is confirmed in the UI first.
  const accessProject =
    selectedProject?.access ? selectedProject : null;
  // A folder holding Cave's private state can't be given Write (#6451), so
  // Chat never offers that grant (#7104).
  const grantableProject = accessProject && !accessProject.privateState ? accessProject : null;
  const buildReach = buildReachNote({ harness: modelHarness, remote: composerHostValue !== LOCAL_HOST_ID });
  // A chat refused for its own folder runs elsewhere: not in that folder, nor
  // in another one holding Cave's private state, refused the same way (#7104).
  const pickableProjects = privateStateChatFolder
    ? projects.filter((project) => project.root !== privateStateChatFolder && !project.privateState)
    : projects;

  // The access bar or strip button that had focus unmounts after its action.
  // Return focus to the composer only when that control held focus (keyboard
  // use) and the focus was then lost. A tap that never moved focus leaves it
  // alone, so a phone keyboard doesn't open unasked.
  function focusedAccessControl(): HTMLElement | null {
    if (typeof document === "undefined") return null;
    const active = document.activeElement;
    return active instanceof HTMLElement && active.closest(".cave-chat-access-bar, .cave-chat-error-strip") ? active : null;
  }
  function keepFocusInChat(pressed: HTMLElement | null = focusedAccessControl()) {
    if (!pressed) return;
    focusReturnRef.current = { from: pressed, until: Date.now() + ACCESS_FOCUS_RETURN_MS };
  }

  /** Remember a mode this runtime refused here, so the card can tell when none is left (#7104). */
  function ruleOutMode(code: AccessRefusalCode, root: string): CommandPermissionMode[] {
    const scope = `${modelHarness ?? ""}\n${root}`;
    const known = ruledOutModesRef.current;
    const mode = modeRuledOutBy(code);
    const modes = [...new Set([...(known.scope === scope ? known.modes : []), ...(mode ? [mode] : [])])];
    ruledOutModesRef.current = { scope, modes };
    return modes;
  }
  /** Something may have been repaired: ask the runtime again. */
  function forgetRuledOutModes() {
    ruledOutModesRef.current = { scope: "", modes: [] };
  }

  const continuingRef = useRef(false);
  const switchingHarnessRef = useRef(false);

  function getRecoveryActions() {
    return createChatRecoveryActions({
      familiar,
      sessionId,
      busy,
      input,
      composerDraftKey,
      scopedDraftKey,
      composerHostValue,
      lastFailedSend,
      grantableProject,
      grantUndo,
      accessActionBusy,
      chatAccessOverride,
      folderConfirm,
      error,
      confirmingFolder,
      projectAccessRoot,
      addingProject,
      projects,
      turns,
      switchingHarnessRef,
      sendGenerationRef,
      currentSessionRef,
      runtimeMutationRef,
      viewMountedRef,
      lastFailedSendRef,
      abortRef,
      continuingRef,
      turnsRef,
      priorChatAccessRef,
      modelSelectionRevisionRef,
      modelMutationQueueRef,
      inputRef,
      focusedAccessControl,
      keepFocusInChat,
      currentSendControls,
      forgetRuledOutModes,
      setChatAccess,
      setModelFixState,
      setError,
      setDebugError,
      raiseDebugError,
      setLastFailedSend,
      setAccessRefusal,
      setGrantUndo,
      setAccessActionBusy,
      setConfirmingFolder,
      setFolderConfirm,
      setAddingProject,
      setProjectAccessRoot,
      setProjectsFixNeeded,
      setPrivateStateProjectRoot,
      setPrivateStateChatFolder,
      setProjectRootRequired,
      setProjectIdDraft,
      setInput,
      setMentionedFiles,
      setMentionsRoot,
      setPendingBranchParent,
      setRestoreNotice,
      setActiveLeafId,
      clearDraft,
      restoreAttachments,
      updateFollowing,
      handleSelectRuntime,
      refreshModelState,
      reloadProjects,
      confirmRoot,
      createProject,
      createProjectOrThrow,
      siblingsFor,
      announce,
      sendRaw,
    });
  }

  function retryFailedSend(optionOverrides?: Partial<ChatSendOptions>, controlOverrides?: Partial<ChatSendControls>) {
    getRecoveryActions().retryFailedSend(optionOverrides, controlOverrides);
  }
  function retryLastSend() {
    getRecoveryActions().retryLastSend();
  }
  function sendWithFittingRuntime(target: { runtime: string; model: string }) {
    return getRecoveryActions().sendWithFittingRuntime(target);
  }
  function sendWithFittingModel(model: string) {
    getRecoveryActions().sendWithFittingModel(model);
  }
  function retryWithAccess(mode: CommandPermissionMode) {
    getRecoveryActions().retryWithAccess(mode);
  }
  function switchChatToBuild() {
    getRecoveryActions().switchChatToBuild();
  }
  function continueWithoutRefusal(refusal: TurnRefusal) {
    getRecoveryActions().continueWithoutRefusal(refusal);
  }
  function continueStoppedReply(turnId: string) {
    getRecoveryActions().continueStoppedReply(turnId);
  }
  function openExternalGuide(url: string) {
    (onOpenUrl ?? openExternalUrl)(url);
  }
  function leaveChatForSettings(href: string) {
    getRecoveryActions().leaveChatForSettings(href);
  }
  function openSetup() {
    forgetRuledOutModes();
    window.dispatchEvent(new CustomEvent("cave:onboarding-open"));
  }
  function openCovenUpdate() {
    leaveChatForSettings(COVEN_UPDATE_SETTINGS_HREF);
  }
  function buildThisPlan() {
    getRecoveryActions().buildThisPlan();
  }
  function grantChatProjectWrite(retry: boolean, target?: AccessGrantTarget | null) {
    return getRecoveryActions().grantChatProjectWrite(retry, target);
  }
  function undoChatGrant() {
    return getRecoveryActions().undoChatGrant();
  }
  function confirmFolderAndRetry() {
    return getRecoveryActions().confirmFolderAndRetry();
  }
  function handleUseHarnessFix(runtime: string) {
    return getRecoveryActions().handleUseHarnessFix(runtime);
  }
  function handleAddProject() {
    return getRecoveryActions().handleAddProject();
  }
  function handlePickProjectFix(projectId: string) {
    getRecoveryActions().handlePickProjectFix(projectId);
  }

  useEffect(() => { retryWhenSettledRef.current = { retry: () => { keepFocusInChat(); retryFailedSend(); }, stop: cancelSend }; });
  useEffect(() => {
    if (!retryWaiting) return;
    if (!retryPending) { setRetryWaiting(false); return; }
    if (!busy) {
      setRetryWaiting(false);
      retryWhenSettledRef.current.retry();
      return;
    }
    if (!replySettling) return;
    // A server that never finishes must not strand the Retry.
    const timer = setTimeout(() => retryWhenSettledRef.current.stop(), RETRY_SETTLE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [busy, replySettling, retryPending, retryWaiting]);

  // CHAT-D6-01: edit-and-resend. Loads a user turn's text into the composer so
  // the user can revise and send it as a NEW message — append semantics, no
  // truncation/forking (that's D6-03: the harness session keeps its own
  // server-side context, so locally rewriting the transcript would lie on
  // reload). A non-empty draft is never silently destroyed: we only prefill
  // when the composer is empty, and always hand focus back to it.
  // When the edited turn is the LAST user turn on the active path, the next
  // send will branch from its parent (creating a sibling instead of a child).
  const promotableFamiliars = useMemo(
    () => addableFamiliars(familiars, familiar.id),
    [familiar.id, familiars],
  );
  const promotableFamiliarIds = useMemo(
    () => promotableFamiliars.map((candidate) => candidate.id),
    [promotableFamiliars],
  );
  const [familiarDrag, setFamiliarDrag] = useState<FamiliarDragDetail | null>(null);
  const [dropHover, setDropHover] = useState(false);
  const transcriptHandlersRef = useRef<TranscriptHandlers>(null as unknown as TranscriptHandlers);
  const getTurnActions = () => createChatTurnActions({
    familiar, familiars, sessionId, session, activePath, activeLeafId, turnsRef, currentSessionRef,
    familiarIdRef, currentDraftKeyRef, scopedDraftKey, projectLaunchRef, inputRef, fileInputRef,
    abortRef, modelStateRef, prefillUndoRef, transcriptHandlersRef, input, setInput, attachments,
    attachmentsReading, mentionedFiles, mentionsPending, mentionRoot, mentionOpen, mentionMatches,
    mentionActiveIdx, setMentionIdx, setMentionDismissed, setMentionedFiles, selectMention,
    replyTarget, setReplyTarget, pendingBranchParent, setPendingBranchParent, busy, historyState,
    flowBackedSession, planSelected, projectLaunchReady, projectLaunchMessage, requestProjectRoot,
    resolvedProjectId, runtimeHost, modelState, thinkingEffort, responseSpeed, modelControls,
    effectivePermissionMode, unrestrictedHarness: unrestricted.active ? modelHarness : undefined, recommendedNextPath, reflecting, setReflecting, setReflectError,
    setThreadSignalReport, reflectTranscript, voiceCallPending, setVoiceCallOpen, setVoiceCallPending,
    deleting, setDeleting, archiving, setArchiving, familiarDrag, setFamiliarDrag, setDropHover,
    promotableFamiliarIds, setError, setProjectRootRequired,
    firstUseEnsureIntroduction: firstUse.ensureIntroduction, announce, raiseDebugError,
    updateFollowing, schedulePin, clearDraft, clearAttachments, clearDraftNotices,
    forgetRuledOutModes, pushHistory, resetPromptEnhance: promptEnhance.reset, intentFromSlash,
    cancelSend, enqueueMessage, sendRaw, handleMenuKey, handleArrowKey, freezeComposeContext,
    promoteDraft, onVoiceSessionCreated, onSessionsChanged, onSessionsDeleted, onSessionRemoved, onBack,
  });
  const editTurnInComposer = (turn: Turn) => getTurnActions().editTurnInComposer(turn);
  const reflectOnThread = () => getTurnActions().reflectOnThread();
  const autoReflectOnThread = (targetSessionId: string) => getTurnActions().autoReflectOnThread(targetSessionId);
  const openVoiceCall = () => getTurnActions().openVoiceCall();
  const openSessionInNewWindow = () => getTurnActions().openSessionInNewWindow();
  const summarizeSession = () => getTurnActions().summarizeSession();
  const replyFor = (turn: Turn) => getTurnActions().replyFor(turn);
  const askAboutFor = (turn: Turn) => getTurnActions().askAboutFor(turn);
  const readerPromptFor = (turn: Turn) => getTurnActions().readerPromptFor(turn);
  const rerunWithFor = (turn: Turn) => getTurnActions().rerunWithFor(turn);
  const regenerateFor = (turn: Turn) => getTurnActions().regenerateFor(turn);
  const switchBranch = (turnId: string, dir: -1 | 1) => getRecoveryActions().switchBranch(turnId, dir);
  const send = (override?: string) => getTurnActions().send(override);
  const approveAutoMission = () => getTurnActions().approveAutoMission();
  const denyAutoMission = () => getTurnActions().denyAutoMission();
  const approvalUnavailableReason = (turnId: string) => getTurnActions().approvalUnavailableReason(turnId);
  const sendApprovalAnswers = (turnId: string, text: string) => getTurnActions().sendApprovalAnswers(turnId, text);
  const stableSendApprovalAnswers = (turnId: string, text: string) =>
    transcriptHandlersRef.current.sendApprovalAnswers(turnId, text);
  useLayoutEffect(() => {
    transcriptHandlersRef.current = {
      siblingsFor,
      switchBranch,
      editTurnInComposer,
      regenerateFor,
      continueStoppedReply,
      replyFor,
      askAboutFor,
      readerPromptFor,
      rerunWithFor,
      send,
      approveAutoMission,
      denyAutoMission,
      sendApprovalAnswers,
      approvalUnavailableReason,
    };
    transcriptHandlersRef.current.cancelSend = cancelSend;
  });

  useEffect(() => {
    const status = session?.status?.toLowerCase();
    const terminal = Boolean(
      session?.archived_at ||
      status === "closed" ||
      status === "completed" ||
      status === "complete" ||
      status === "done" ||
      status === "stopped",
    );
    const settledAssistantTurns = turns.filter(
      (turn) => turn.role === "assistant" && !turn.pending && !turn.error,
    ).length;
    const eligible = shouldAutoReviewThread({
      settledAssistantTurns,
      terminal,
      busy,
    });
    const { next, reached: reachedReviewCheckpoint } = advanceReviewCheckpoint(
      autoSelfReportEligibilityRef.current,
      {
        sessionId,
        eligible,
        historyPainted: historyState === "loaded" || historyState === "revalidating" || historyState === "offline",
      },
    );
    autoSelfReportEligibilityRef.current = next;
    if (!sessionId || !reachedReviewCheckpoint || !familiar.autoSelfReport) return;
    if (autoSelfReportSessionsRef.current.has(sessionId)) return;
    autoSelfReportSessionsRef.current.add(sessionId);
    void autoReflectOnThread(sessionId);
  }, [
    autoReflectOnThread,
    busy,
    familiar.autoSelfReport,
    historyState,
    session?.archived_at,
    session?.status,
    sessionId,
    turns,
  ]);

  const openVoiceNonceRef = useRef(0);
  useEffect(() => {
    if (!openVoiceNonce || openVoiceNonce === openVoiceNonceRef.current) return;
    if (!sessionId || sessionId !== openVoiceSessionId) return;
    if (!firstUse.ensureIntroduction()) return;
    if (!projectLaunchReady) return;
    openVoiceNonceRef.current = openVoiceNonce;
    voiceAutoCreatedRef.current = sessionId;
    void openVoiceCall();
  }, [firstUse, openVoiceCall, openVoiceNonce, projectLaunchReady, sessionId, openVoiceSessionId]);

  // Auto-send a prompt handed off from the home composer. Deferred one
  // macrotask so it runs after strict-mode's mount-effect replay — sending
  // synchronously here lets the replayed history-load effect (null-session
  // branch) setTurns([]) right after sendRaw appended the optimistic bubbles,
  // leaving a busy composer over an empty thread. The cleanup cancels the
  // first pass's timer, so only the final pass sends; the ref latches when
  // the send actually fires. The router drops initialPrompt from its view
  // state on session promotion, which clears the prop and re-arms the guard
  // for the next handoff.
  useEffect(() => {
    if (!initialPrompt) {
      initialPromptSentRef.current = false;
      return;
    }
    if (!projectLaunchReady) return;
    if (!firstUse.ensureIntroduction()) return;
    if (initialPromptSentRef.current || (sessionId && !autoSendInitialPrompt)) return;
    // A caller that can remount this view under a live handoff (the Task Work
    // cockpit, whose Group is keyed by the visible pane set) supplies a stable
    // id, and the latch moves out of the instance ref so the remount cannot
    // re-send. Callers without one keep the instance-ref-only behaviour.
    if (
      initialPromptHandoffId
      && initialPromptHandoffClaimed(CHAT_VIEW_HANDOFF_SCOPE, initialPromptHandoffId)
    ) {
      initialPromptSentRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      if (initialPromptSentRef.current) return;
      if (
        initialPromptHandoffId
        && !claimInitialPromptHandoff(CHAT_VIEW_HANDOFF_SCOPE, initialPromptHandoffId)
      ) {
        initialPromptSentRef.current = true;
        return;
      }
      initialPromptSentRef.current = true;
      const normalized = initialControls ? normalizeCommandControls(initialControls) : null;
      if (normalized) {
        setThinkingEffort(normalized.thinkingEffort);
        setResponseSpeed(normalized.responseSpeed);
      }
      // Thinking · Speed picks made on Home (#5902) seed this chat's chips and
      // ride the first send explicitly — state alone is not synchronous here.
      const handoffModelControls = cleanModelControlValues(initialControls?.modelControls);
      if (Object.keys(handoffModelControls).length > 0) setModelControls(handoffModelControls);
      // Host state is initialized before draft ownership. The handoff still
      // rides this first send explicitly so it cannot inherit a later pick.
      const stagedInitialModelOverride = initialModelOverride !== undefined
        ? initialModelOverride
        : initialControls?.modelOverride;
      const stagedInitialModelScope = initialModelOverride !== undefined
        ? undefined
        : initialControls?.modelOverrideScope;
      const initialSendOptions = stagedInitialModelOverride !== undefined
        ? {
            modelOverride: stagedInitialModelOverride,
            ...(stagedInitialModelScope
              ? { modelOverrideScope: stagedInitialModelScope }
              : {}),
          }
        : undefined;
      if (
        (initialAttachments?.length ?? 0) === 0 &&
        intentFromSlash(initialPrompt)
      ) {
        return;
      }
      void sendRaw(
        initialPrompt,
        initialAttachments ?? [],
        [],
        initialSendOptions,
        normalized
          ? {
              ...normalized,
              permissionMode: effectivePermissionMode,
              runtimeHost: initialControls?.runtimeHost,
              ...(Object.keys(handoffModelControls).length > 0
                ? { modelControls: handoffModelControls }
                : {}),
            }
          : undefined,
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [autoSendInitialPrompt, initialPrompt, initialPromptHandoffId, projectLaunchReady, sessionId, firstUse.payload?.state.step]);

  const createLinkedTaskCard = (forSessionId: string, promptText: string) =>
    getSendController().createLinkedTaskCard(forSessionId, promptText);

  const getStreamEventController = () => createChatStreamEventController({
    composeInstance,
    startNewConversation,
    effectivePermissionMode,
    currentSessionRef,
    liveSessionIdRef,
    turnsRef,
    creationRefreshStateRef,
    displayedCreationRunIdRef,
    autoMissionMintedSessionRef,
    taskArmedRef,
    onSessionsChangedRef,
    emitAttentionClear,
    adoptDraftAccess,
    promoteDraft,
    onSessionStarted,
    onOpenOnboarding,
    setHistoryState,
    setTaskArmed,
    setLastFailedSend,
    setError,
    setAccessRefusal,
    raiseDebugError,
    refreshUsagePlan,
    ruleOutMode,
    createLinkedTaskCard,
    persistLiveTurns,
    updateLiveTurns,
  });

  const applyAssistantChunk = (
    text: string,
    assistantId: string,
    liveGeneration: LiveStreamGeneration,
  ) => getStreamEventController().applyAssistantChunk(text, assistantId, liveGeneration);

  const handleEvent = (
    ev: StreamEvent,
    assistantId: string,
    request: FailedSend,
    liveGeneration: LiveStreamGeneration,
  ) => getStreamEventController().handleEvent(ev, assistantId, request, liveGeneration);

  const markAssistantError = (
    id: string,
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) => getStreamEventController().markAssistantError(id, targetSessionIdArg, metadata);

  const setAssistantLifecycle = (
    id: string,
    lifecycle: Parameters<ReturnType<typeof createChatStreamEventController>["setAssistantLifecycle"]>[1],
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) => getStreamEventController().setAssistantLifecycle(id, lifecycle, targetSessionIdArg, metadata);

  const upsertTurnProgress = (
    id: string,
    event: Parameters<ReturnType<typeof createChatStreamEventController>["upsertTurnProgress"]>[1],
    targetSessionIdArg?: string | null,
    metadata?: LiveChatGenerationMetadata,
  ) => getStreamEventController().upsertTurnProgress(id, event, targetSessionIdArg, metadata);

  const onComposerKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => getTurnActions().onComposerKey(e);

  // Sync the selected project when switching sessions. Do NOT overwrite a
  // user-set draft just because the projects list was re-fetched (e.g. after a
  // rename or create), which would discard an in-session selection. (The header
  // delete confirm resets itself — HeaderDeleteButton is keyed on sessionId.)
  //
  // Resolve a new draft from its opener, task and familiar-specific default.
  // Preserve an explicit choice while its first send is being promoted to a session.
  const draftViewKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const viewKey = sessionId
      ? `session:${sessionId}`
      : `draft:${projectRoot ?? ""}`;
    const viewChanged = draftViewKeyRef.current !== viewKey;
    draftViewKeyRef.current = viewKey;
    setProjectIdDraft((prev) => {
      if (!session) return sessionId === null && viewChanged ? null : prev;
      // Mirrors resolveChatProjectSelection: the linked task's project first
      // (a task chat belongs in its task's project), then a registered project
      // mapped from the session/opener root, then NO_PROJECT_ID for an
      // existing session in an unregistered cwd. linkedContext loads async
      // with the conversation, so its deps re-seed the draft once the task
      // arrives.
      const resolved = resolveChatProjectSelection({
        draftId: null,
        hasSession: true,
        sessionProjectRoot: session.project_root,
        fallbackProjectRoot: projectRoot,
        taskProjectId: linkedContext?.task?.projectId,
        taskCwd: linkedContext?.task?.cwd,
        projects,
      }).projectId;
      // Initialise when unset, or always resync on session switch.
      return prev === null ? resolved : resolved ?? prev;
    });
    if (viewChanged) {
      setMentionedFiles([]);
      // ChatView is a single instance reused across threads (not keyed by
      // sessionId in ChatRouter), so per-thread composer context must be cleared
      // on switch or it bleeds into the next conversation's next send: a
      // reply-quote and staged attachments would be injected into the wrong
      // thread, a pending branch parent would mis-parent the turn onto a node
      // that doesn't exist in the new tree, and the "Prompt improved / Revert"
      // strip would resurrect the previous thread's pre-enhancement draft.
      setReplyTarget(null);
      clearAttachments();
      setPendingBranchParent(undefined);
      promptEnhance.reset();
      setMentionNotice(null);
      setRestoreNotice(null);
    }
  }, [sessionId, session?.project_root, projectRoot, projects, linkedContext?.task?.projectId, linkedContext?.task?.cwd]);

  // Re-read the per-session dismiss flag whenever the active chat changes, so
  // dismissing one chat doesn't silently hide the nudge on a different chat.
  useEffect(() => {
    if (typeof window === "undefined") return;
    setArchiveNudgeDismissed(isChatArchiveNudgeDismissed(sessionId ?? "", window.localStorage));
  }, [sessionId]);

  const dismissArchiveNudge = useCallback(() => {
    if (typeof window !== "undefined" && sessionId) {
      markChatArchiveNudgeDismissed(sessionId, window.localStorage);
    }
    setArchiveNudgeDismissed(true);
  }, [sessionId]);

  const setChatArchived = (archived: boolean) => getTurnActions().setChatArchived(archived);
  const deleteChat = () => getTurnActions().deleteChat();

  const promoteToCoven = (addedId: string) => getTurnActions().promoteToCoven(addedId);

  useEffect(() => {
    return listenForFamiliarDrag((detail) => {
      if (!detail?.id) return;
      if (!canDropFamiliar({ draggedId: detail.id, hostId: familiar.id, addableIds: promotableFamiliarIds })) return;
      setFamiliarDrag(detail);
    }, () => {
      setFamiliarDrag(null);
      setDropHover(false);
    });
  }, [familiar.id, promotableFamiliarIds]);

  const handleFamiliarDrop = (e: React.DragEvent) => getTurnActions().handleFamiliarDrop(e);

  useImperativeHandle(
    ref,
    () => ({
      clearTranscript: () => {
        liveSessionIdRef.current = null;
        transcriptResetRevisionRef.current += 1;
        setTurns([]);
        setActiveLeafId("");
      },
      runSlash: (command: string) => {
        // Push command into the composer + dispatch
        if (command === "/clear") {
          liveSessionIdRef.current = null;
          transcriptResetRevisionRef.current += 1;
          setTurns([]);
          setActiveLeafId("");
          return;
        }
        if (command === "/help") {
          intentFromSlash("/help");
          return;
        }
        // For commands that need args, just prefill the composer
        setInput(command + " ");
        inputRef.current?.focus();
      },
    }),
    [],
  );

  // The linked-context strip (task/GitHub chips + link/create affordances)
  // rides the composer footer band — beside the project, runtime, and git
  // context — so the chat's metadata reads where the message is written; the
  // composer menu's linked-work group offers the same flows as menu rows.
  // The pending response must not inherit the preceding turn's identity while
  // waiting for its own native report. Header and context meter share it.
  const displayResponseMetadata = activePendingTurn
    ? activePendingTurn.responseMetadata : lastSettledAssistantTurn?.responseMetadata;
  const contextRowModel = responseMetadataModel(displayResponseMetadata);

  const inlineComposer = sessionId === null && turns.length === 0;
  const showEmptyBackground = !flowTranscriptFallback && (inlineComposer || (historyState === "loaded" && turns.length === 0));
  const guidanceLabel = firstUse.payload?.state.step !== "complete" ? "Continue introduction" : firstUse.payload.resolution.kind === "repair" ? "Review default context" : "Working with familiars";
  const historyDenied = historyState === "denied";
  const offlineReadOnly = historyState === "offline" || historyDenied || flowBackedSession;
  // Native UI tier host: opts this chat's transcript into coven:ui rendering.
  // Memoized so the context value is stable across composer keystrokes.
  const uiBlockHost = useMemo<UiBlockHost>(
    () => ({ prefill: offlineReadOnly ? null : prefillComposerFromUiBlock, announce }),
    [offlineReadOnly, prefillComposerFromUiBlock, announce],
  );
  // Handoff cards send their document to another familiar through the
  // workspace's verified new-chat launch; they need the roster and this chat.
  const handoffDelivery = useMemo<HandoffDeliveryContextValue>(
    () => ({
      sourceSessionId: sessionId ?? null,
      sourceFamiliar: { id: familiar.id, name: familiar.display_name || familiar.id },
      familiars,
      projectRoot: activeProjectRoot || null,
      canSend: !offlineReadOnly,
    }),
    [sessionId, familiar.id, familiar.display_name, familiars, activeProjectRoot, offlineReadOnly],
  );
  const hasStagedComposerInput =
    input.length > 0 ||
    attachments.length > 0 ||
    attachmentsReading ||
    Boolean(attachmentNotice ?? restoreNotice ?? mentionNotice) ||
    replyTarget !== null ||
    taskArmed ||
    dictation.listening ||
    dropActive;
  const showDockedComposer = shouldShowDockedComposer({ readOnly: flowBackedSession });
  const latestPathTurn = activePath.at(-1);
  const latestPlanReady = Boolean(
    modelHarness === "claude" &&
    latestPathTurn &&
    latestPathTurn.role === "assistant" &&
    !latestPathTurn.pending &&
    !latestPathTurn.error &&
    planReadyFromTools(latestPathTurn.tools),
  );

  const composerNode = (
    <ChatComposerDock
      familiar={familiar}
      sessionId={sessionId}
      session={session}
      turns={turns}
      turnsRef={turnsRef}
      activePath={activePath}
      activeLeafId={activeLeafId}
      activePendingTurn={activePendingTurn}
      lastSettledAssistantTurn={lastSettledAssistantTurn}
      historyState={historyState}
      historyDenied={historyDenied}
      offlineReadOnly={offlineReadOnly}
      flowBackedSession={flowBackedSession}
      inlineComposer={inlineComposer}
      busy={busy}
      canStop={canStop}
      replySettling={replySettling}
      isMobile={isMobile}
      composerOnEdge={composerOnEdge}
      keys={keys}
      firstUse={firstUse}
      guidanceLabel={guidanceLabel}
      projects={projects}
      resolvedProjectId={resolvedProjectId ?? ""}
      projectIdDraft={projectIdDraft}
      setProjectIdDraft={setProjectIdDraft}
      createProject={createProject}
      createProjectOrThrow={createProjectOrThrow}
      activeProjectRoot={activeProjectRoot}
      requestProjectRoot={requestProjectRoot}
      projectLaunchReady={projectLaunchReady}
      setupCandidateRoot={setupCandidateRoot}
      setupBannerDismissed={setupBannerDismissed}
      onOpenProjectSetup={setProjectSetupRoot}
      onDismissSetupBanner={dismissSetupBanner}
      linkedContext={linkedContext}
      setLinkedContext={setLinkedContext}
      onOpenTask={onOpenTask}
      onOpenUrl={onOpenUrl}
      modelHarness={modelHarness}
      modelState={modelState}
      pendingModelOverrideState={pendingModelOverrideState}
      composerModelValue={composerModelValue}
      composerModelOptions={composerModelOptions}
      composerModelInventory={composerModelInventory}
      contextRowModel={contextRowModel}
      modelMenuRequest={modelMenuRequest}
      onModelMenuRequest={setModelMenuRequest}
      promotableModel={promotableModel}
      onPromoteModelToDefault={handlePromoteModelToDefault}
      modelCapabilities={modelCapabilities}
      modelControls={modelControls}
      handleModelControlChange={handleModelControlChange}
      handleSelectRuntime={handleSelectRuntime}
      handleSelectModel={handleSelectModel}
      chatSpeed={chatSpeed}
      runtimeHost={runtimeHost}
      composerHostValue={composerHostValue}
      onRuntimeHostChange={setRuntimeHost}
      composerResponseSections={composerResponseSections}
      thinkingEffort={thinkingEffort}
      responseSpeed={responseSpeed}
      effectivePermissionMode={effectivePermissionMode}
      unrestrictedActive={unrestricted.active}
      onEndUnrestricted={() => {
        unrestricted.clear();
        setChatAccess("full");
        announce("This chat is back in Build.");
      }}
      accessProject={accessProject}
      grantableProject={grantableProject}
      buildReach={buildReach}
      buildAccess={buildAccess}
      latestPlanReady={latestPlanReady}
      accessActionBusy={accessActionBusy}
      grantUndo={grantUndo}
      onSwitchToBuild={switchChatToBuild}
      onBuildPlan={buildThisPlan}
      grantChatProjectWrite={grantChatProjectWrite}
      onUndoGrant={() => void undoChatGrant()}
      onDismissGrantUndo={() => {
        setGrantUndo(null);
        priorChatAccessRef.current = null;
      }}
      onUpdateCoven={openCovenUpdate}
      composerMode={composerMode}
      planSelected={planSelected}
      modeTabsId={modeTabsId}
      modePanelId={modePanelId}
      onComposerModeChange={(next) => {
        taskArmedRef.current = next === "board";
        setTaskArmed(next === "board");
        setPlanSelected(next === "plan");
      }}
      input={input}
      onInputChange={setInput}
      inputRef={inputRef}
      latestResponseControlRef={latestResponseControlRef}
      composerDecorated={composerDecorated}
      onComposerDecoratedChange={setComposerDecorated}
      engageComposer={engageComposer}
      restComposerAfterPress={restComposerAfterPress}
      onComposerKey={onComposerKey}
      onSyncComposerCaret={syncComposerCaret}
      onPaste={handlePaste}
      recommendedNextPath={recommendedNextPath}
      replyTarget={replyTarget}
      onCancelReply={() => setReplyTarget(null)}
      pendingBranchParent={pendingBranchParent}
      onClearScheduledSendState={() => {
        setInput("");
        clearDraft();
        clearAttachments();
        setMentionedFiles([]);
        setReplyTarget(null);
        setPendingBranchParent(undefined);
        promptEnhance.reset();
      }}
      legacyDraft={legacyDraft}
      composerDraftKey={composerDraftKey}
      scopedDraftKey={scopedDraftKey}
      retiredRailDraftKey={retiredRailDraftKey}
      onClearLegacyDraft={() => setLegacyDraft("")}
      canRestoreHomeDraft={canRestoreHomeDraft}
      onRestoreHomeDraft={restoreHomeDraft}
      attachments={attachments}
      attachmentsReading={attachmentsReading}
      attachmentNotice={attachmentNotice}
      restoreNotice={restoreNotice}
      mentionNotice={mentionNotice}
      mentionsPending={mentionsPending}
      mentionedFiles={mentionedFiles}
      mentionRoot={mentionRoot}
      onDismissAttachmentNotice={dismissAttachmentNotice}
      onClearDraftNotices={clearDraftNotices}
      onRemoveAttachment={removeAttachment}
      fileInputRef={fileInputRef}
      queuedMessages={queuedMessages}
      steerQueuedMessage={steerQueuedMessage}
      removeQueuedMessage={removeQueuedMessage}
      mentionOpen={mentionOpen}
      mentionListboxId={mentionListboxId}
      mentionMatches={mentionMatches}
      mentionActiveIdx={mentionActiveIdx}
      activeMentionOptionRef={activeMentionOptionRef}
      onHighlightMention={setMentionIdx}
      selectMention={selectMention}
      mentionAriaOverrides={mentionAriaOverrides}
      menuOpen={menuOpen}
      slashListboxId={slashListboxId}
      slashIdx={slashIdx}
      activeSlashOptionRef={activeSlashOptionRef}
      onHighlightSlash={setSlashIdx}
      modelMenuActive={modelMenuActive}
      modelOptions={modelOptions}
      skillMenuActive={skillMenuActive}
      skillOptions={skillOptions}
      promptMenuActive={promptMenuActive}
      promptOptions={promptOptions}
      slashSuggestions={slashSuggestions}
      skillCommandRows={skillCommandRows}
      onAppendSystem={appendSystem}
      onInvokeSkillOption={invokeSkillOption}
      onInsertPrompt={insertPrompt}
      onCompleteCommand={completeCommand}
      promptEnhance={promptEnhance}
      dictation={dictation}
      autoModeSelected={autoModeSelected}
      autoMissionActive={autoMissionActive}
      lastFailedSend={lastFailedSend}
      voiceCallPending={voiceCallPending}
      onToggleMobileAutoMode={toggleMobileAutoMode}
      onRetryLastSend={retryLastSend}
      onRetryHistory={retryHistory}
      cancelSend={cancelSend}
      onSummarizeSession={summarizeSession}
      openVoiceCall={openVoiceCall}
      setPromptSnippetsOpen={setPromptSnippetsOpen}
      setSaveTemplateSeed={setSaveTemplateSeed}
      send={send}
      announce={announce}
    />
  );

  return (
    <ChatLinkContext.Provider value={onOpenUrl}>
    <UiBlockHostContext.Provider value={uiBlockHost}>
    <HandoffDeliveryContext.Provider value={handoffDelivery}>
    <section
      className="cave-chat-linear flex h-full flex-col bg-[var(--bg-base)] text-[var(--text-primary)]"
      onKeyDown={onChatSectionKeyDown}
      {...(offlineReadOnly ? {} : dropHandlers)}
      data-new-chat={inlineComposer || undefined}
      data-first-use={firstUse.payload?.state.version === 2 && !sessionId && turns.length === 0 ? "true" : undefined}
      // On the root, not the dock: the dock rides up by it and the transcript
      // reserves the same height so its last turn is never under the keyboard.
      style={{ "--composer-kb-offset": `${keyboardOffset}px` } as React.CSSProperties}
      data-auto-mode={autoMissionActive ? "running" : autoModeSelected ? "selected" : undefined}
      // #5529: the phone action strip only shows while the keyboard is up; at
      // rest its actions live in the composer's Tools menu. Browser chrome can
      // shift the visual viewport a few px, so only a real keyboard counts.
      data-keyboard-open={keyboardOffset > KEYBOARD_OPEN_THRESHOLD_PX ? "true" : undefined}
      // #5546: on a phone the composer collapses to its input (and Tools) at
      // rest; CSS keeps it expanded while the composer holds focus, so tapping
      // in brings Send, Enhance, voice and the context chips straight back.
      // Any staged composer state (text, attachments, a reply target, an armed
      // task, live dictation, a drag in progress) keeps it expanded.
      data-composer-rest={
        keyboardOffset <= KEYBOARD_OPEN_THRESHOLD_PX && !hasStagedComposerInput && !busy && !composerEngaged
          ? "true"
          : undefined
      }
    >
      {dropActive ? (
        <div className="cave-drop-overlay" aria-hidden="true">
          <div className="cave-drop-overlay-inner">
            <Icon name="ph:paperclip" width={16} aria-hidden />
            <span>Drop files to attach</span>
          </div>
        </div>
      ) : null}
      <input
        ref={fileInputRef}
        type="file"
        accept={CHAT_ATTACHMENT_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = e.currentTarget.files ? Array.from(e.currentTarget.files) : null;
          e.currentTarget.value = "";
          void addFiles(files);
        }}
      />
      {(!inlineComposer || busy) && (
        <ChatHeader
          familiar={familiar}
          taskTitle={taskTitle}
          sessionId={sessionId}
          session={session}
          launchStubSession={launchStubSession}
          turns={turns}
          activePendingTurn={activePendingTurn}
          lastSettledAssistantTurn={lastSettledAssistantTurn}
          activeLifecycle={activeLifecycle}
          displayResponseMetadata={displayResponseMetadata}
          linkedContext={linkedContext}
          historyState={historyState}
          historyDenied={historyDenied}
          offlineReadOnly={offlineReadOnly}
          busy={busy}
          error={error}
          daemonRunning={daemonRunning}
          usagePlan={usagePlan}
          projectRoot={projectRoot}
          projects={projects}
          resolvedProjectId={resolvedProjectId}
          setProjectIdDraft={setProjectIdDraft}
          modelHarness={modelHarness}
          composerModelValue={composerModelValue}
          voiceCallOpen={voiceCallOpen}
          onOpenVoiceCall={() => void openVoiceCall()}
          archiving={archiving}
          setChatArchived={setChatArchived}
          findOpen={findOpen}
          onOpenFind={openFind}
          keys={keys}
          onOpenTask={onOpenTask}
          onSessionsChanged={onSessionsChanged}
          generateTitleFromTranscript={generateTitleFromTranscript}
          onOpenDebugModal={() => setDebugModalOpen(true)}
          onOpenDebug={openDebug}
          canOpenChatWindow={canOpenChatWindow}
          onOpenSessionInNewWindow={() => void openSessionInNewWindow()}
          onOpenGuidance={firstUse.openGuide}
          guidanceLabel={guidanceLabel}
          promotableFamiliars={promotableFamiliars}
          promoteToCoven={promoteToCoven}
          reflecting={reflecting}
          reflectTranscript={reflectTranscript}
          onReflect={() => void reflectOnThread()}
          deleting={deleting}
          deleteChat={deleteChat}
          setupCandidateRoot={setupCandidateRoot}
          onSetupCandidateRoot={setProjectSetupRoot}
          overflowAddProject={overflowAddProject}
        />
      )}
      {overflowAddProject.addProjectModal}
      {projectSetupRoot ? (
        <ProjectSetupModal
          root={projectSetupRoot}
          familiar={{ id: familiar.id ?? null, name: familiar.display_name }}
          createProject={createProjectOrThrow}
          onClose={() => setProjectSetupRoot(null)}
          onCreated={(newProjectId) => {
            setProjectIdDraft(newProjectId);
            reloadProjects();
          }}
        />
      ) : null}
      {/* Chat.dc.html 2a: find slides open as a band under the title row —
          controls over a scrollable list of every hit. The list is the point:
          a bare "3 / 17" makes you press Next until you recognise the one you
          wanted, while rows let you read them and jump straight there. */}
      {findOpen ? (
        <ChatFindBand
          open={findOpen}
          query={findQuery}
          hits={findHits}
          activeIndex={findActiveIdx}
          matchCase={findMatchCase}
          wholeWord={findWholeWord}
          focusNonce={findFocusNonce}
          familiar={familiar}
          operatorName={findOperatorName}
          onQueryChange={setFindQuery}
          onToggleMatchCase={() => setFindMatchCase((v) => !v)}
          onToggleWholeWord={() => setFindWholeWord((v) => !v)}
          onSelectHit={selectFindHit}
          onNext={findNext}
          onPrev={findPrev}
          onClose={closeFind}
        />
      ) : null}
      {waitingDraft ? (
        <WaitingDraftNotice
          text={waitingDraft}
          familiarName={familiar.display_name}
          projects={projects.filter((project) => project.access)}
          problem={projectsError ? projectLaunchMessage : null}
          onPickProject={(projectId) => { setProjectIdDraft(projectId); inputRef.current?.focus(); }}
          onAddProject={overflowAddProject.beginAddProject}
        />
      ) : null}
      {currentStarterConflict ? (
        <FloatingNotice
          label="Starter request needs review"
          title="Your existing draft is kept."
          actions={
            <>
              <Button variant="primary" size="sm" onClick={() => { if (currentDraftKeyRef.current !== currentStarterConflict.key) return; setInput(currentStarterConflict.text); setStarterDraftConflict(null); }}>Use starter request</Button>
              <Button variant="ghost" size="sm" onClick={() => setStarterDraftConflict(null)}>Keep my draft</Button>
            </>
          }
        >
          <p>Use the incoming request instead?</p>
        </FloatingNotice>
      ) : null}
      <ToolProjectRootContext.Provider value={session?.project_root ?? projectRoot ?? null}>
      <ProgressFamiliarContext.Provider value={familiar.id}>
      <FileLinkResolverContext.Provider value={fileLinkResolver}>
      <CodeReadingContext.Provider value={codeReading}>
      {/* Row, so a `split` inspector docks BESIDE the transcript and narrows it
          rather than covering it. With no inspector open the row collapses to
          the transcript alone and the layout is unchanged. The Thread Signal
          host stays inside the transcript column but outside its scroll flow.
          min-w-0: off-screen turns (content-visibility: auto) remember their
          last rendered width, so without it this flex item kept the
          transcript at its old width when the pane narrowed — opening the
          nav or docking the inspector clipped the conversation (#6009). */}
      <div className="flex min-h-0 flex-1">
      <div className="cave-chat-overlay-host relative min-h-0 min-w-0 flex-1">
      <div
        ref={scrollRef}
        tabIndex={0}
        className="cave-chat-transcript relative h-full min-h-0 overflow-y-auto"
        data-empty-workspace={showEmptyBackground || undefined}
        onDragOver={!offlineReadOnly && familiarDrag ? (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDropHover(true); } : undefined}
        onDragLeave={!offlineReadOnly && familiarDrag ? () => setDropHover(false) : undefined}
        onDrop={!offlineReadOnly && familiarDrag ? handleFamiliarDrop : undefined}
      >
        {!offlineReadOnly && familiarDrag ? (
          <div className="cave-chat-drop" data-hover={dropHover ? "true" : undefined} aria-hidden>
            <span className="cave-chat-drop__hint">
              <Icon name="ph:users-three" width={20} height={20} aria-hidden />
              Add {familiarDrag.name} to this chat
            </span>
          </div>
        ) : null}
        {/* Left turn spine (Chat.dc.html 2a, cave-j86la). One node per turn in
            the transcript's left gutter, derived from the SAME activePath the
            transcript renders. An absolutely-positioned overlay inside the
            scroller, so it costs no layout and adds no horizontal axis; it
            gates itself to panes wide enough to have a gutter and stays home
            everywhere else. Retained deliberately through the minimap's removal
            (cave-5m5hv) — it annotates the left side, which the right rail that
            replaced the minimap never occupied. */}
        {activePath.length > 0 ? (
          <ChatThreadSpine
            turns={activePath}
            scrollRef={scrollRef}
            familiarName={familiar.display_name}
          />
        ) : null}
        <div
          ref={threadRef}
          className="cave-chat-thread"
          role="log"
          aria-label="Conversation"
          aria-busy={busy || undefined}
        >
          {followingRun && <p role="status">Waiting for the running response…</p>}
          {flowBackedSession ? (
            <div className="flex flex-wrap items-center gap-3 p-4 text-[length:var(--text-sm)] text-[var(--text-secondary)]">
              <p>This is a read-only Flow execution, not a Chat conversation.</p>
              {sessionId && onSessionStarted ? (
                <Button size="sm" loading={flowDiscussion.busy} onClick={() => void flowDiscussion.discuss(sessionId)}>
                  Discuss in Chat
                </Button>
              ) : null}
              {flowDiscussion.error ? (
                <ErrorState compact live={false} headline="Couldn’t open discussion" subtitle={flowDiscussion.error} />
              ) : null}
            </div>
          ) : null}
          {turns.length === 0 ? (
            historyState === "loading" ? (
              <ChatHistorySkeleton />
            ) : flowTranscriptFallback ? (
              <FlowSessionTranscriptFallback
                transcript={flowTranscriptFallback}
                onRetry={retryHistory}
                onBack={onBack ? () => onBack(sessionId) : undefined}
              />
            ) : historyState === "missing" && chatGone ? (
              <ChatHistoryNotice
                variant="empty"
                title="This chat was deleted or moved"
                body="It is no longer in your chat list, and Coven Cave has no saved transcript for it."
                onBack={onBack ? () => onBack(sessionId) : undefined}
              />
            ) : historyState === "missing" ? (
              <ChatHistoryNotice
                variant="empty"
                title={flowBackedSession ? "Flow output unavailable" : "Chat history unavailable"}
                body={flowBackedSession
                  ? "This flow run exists, but no saved assistant output is available to display. Retry to check for a transcript."
                  : "This chat exists, but Coven Cave couldn't find a saved transcript yet."}
                onRetry={retryHistory}
                onBack={onBack ? () => onBack(sessionId) : undefined}
              />
            ) : historyDenied ? (
              <ChatHistoryNotice
                variant="error"
                title="Chat access changed"
                body={input.trim()
                  ? "Check your sign-in and project access, then retry. Your message is saved and will be in the message box."
                  : "Check your sign-in and project access, then retry."}
                onRetry={retryHistory}
                onBack={onBack ? () => onBack(sessionId) : undefined}
              />
            ) : historyState === "error" ? (
              <ChatHistoryNotice
                variant="error"
                title="Couldn't load chat history"
                body="The transcript request failed. You can still continue this chat."
                onRetry={retryHistory}
                onBack={onBack ? () => onBack(sessionId) : undefined}
              />
            ) : sessionId === null ? (
              // Brand-new chat (no session yet): the 2b launcher — hero, the
              // brief composer inline beneath it, then a band per source of
              // work. The composer is ChatView's own, handed down rather than
              // rebuilt, so project picking / model / branch / enhance all keep
              // working and there is exactly one draft. Existing zero-turn
              // sessions (fresh task chats with linked context) keep the
              // quieter ChatEmptyState below.
              <ChatNewDashboard
                familiar={familiar}
                firstUse={firstUse.payload?.state.version === 2}
                onPrompt={(text) => { setInput(text); inputRef.current?.focus(); }}
                sessions={sessions}
                projects={projects}
                onShowAllChats={onBack ? () => onBack(null) : undefined}
                composer={composerNode}
                onSaveDefaults={saveNewSessionDefaults}
                defaultsSaved={defaultsAlreadySaved}
              />
            ) : (
              <ChatEmptyState
                familiar={familiar}
                onPrompt={(text) => {
                  setInput(text);
                  inputRef.current?.focus();
                }}
                onOpenPromptSnippets={() => setPromptSnippetsOpen(true)}
                projectId={resolvedProjectId}
                onProjectChange={setProjectIdDraft}
                projects={projects}
                createProject={createProject}
                createProjectOrThrow={createProjectOrThrow}
                fileMentions={Boolean(mentionRoot)}
                sessionId={sessionId}
                sessions={sessions}
                linkedContext={linkedContext}
                daemonRunning={daemonRunning}
                modelId={
                  modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
                    ? modelState.effectiveModel
                    : familiar.model ?? null
                }
                taskArmed={taskArmed}
                onArmTask={armTask}
                onDisarmTask={disarmTask}
              />
            )
          ) : null}
          {/* Transcript rows: memoized subtree (cave-likl) — the row loop no
              longer re-runs on composer keystrokes / caret moves / menu
              toggles. Data props are all referentially stable between
              transcript changes; per-row actions route through
              transcriptHandlersRef (read at call time, never stale). */}
          <TranscriptRows
            groupedTurns={groupedTurns}
            turnIndexMap={turnIndexMap}
            siblingIndex={siblingIndex}
            allTurns={activePath}
            autoMission={autoMission}
            windowStart={transcriptWindowStart}
            foldOpen={foldOpen}
            onToggleFold={toggleFold}
            onPage={pageTranscript}
            familiar={familiar}
            busy={busy}
            readOnly={offlineReadOnly}
            saved={sessionId !== null}
            foundTurnId={foundTurnId}
            feedbackContext={feedbackContext}
            expandedAvatarTurnId={expandedAvatarTurnId}
            setExpandedAvatarTurnId={setExpandedAvatarTurnId}
            onOpenUrl={onOpenUrl}
            onOpenPreview={onOpenPreview}
            onSendApprovalAnswers={stableSendApprovalAnswers}
            handlersRef={transcriptHandlersRef}
          />
          <div ref={tailRef} />
        </div>

        {/* Released-reader response control (CHAT-D10-03). */}
        {!following && (
          <button
            ref={latestResponseControlRef}
            type="button"
            className="cave-new-response-content focus-ring"
            onClick={() => {
              updateFollowing(true);
              schedulePin();
            }}
          >
            {newResponseContent ? "New response content" : "Latest"}
          </button>
        )}
      </div>
      {threadSignalReport ? (
        <div className="cave-thread-signal-overlay">
          <ThreadSignalCard
            report={threadSignalReport}
            onDismiss={() => setThreadSignalReport(null)}
            onOpenDailyNote={openFamiliarDailyNote}
            onViewFull={() => {
              const params = new URLSearchParams({ sessionId: threadSignalReport.sessionId, tab: "signals" });
              window.location.href = `/dashboard/familiars/${encodeURIComponent(threadSignalReport.familiarId)}/analytics?${params.toString()}`;
            }}
          />
        </div>
      ) : null}
      </div>
      {readingTarget ? (
        <CodeReadingInspector
          target={readingTarget}
          projectRoot={activeProjectRoot || null}
          pin={readingPin}
          onPinChange={changeReadingPin}
          onClose={() => setReadingTarget(null)}
          onReference={(label) =>
            setInput((prev) => {
              const sep = prev && !/\s$/.test(prev) ? " " : "";
              return `${prev}${sep}\`${label}\` `;
            })
          }
          onQuote={(markdown) =>
            setInput((prev) => (prev ? `${prev.replace(/\s*$/, "")}\n\n${markdown}` : markdown))
          }
          onOpenInWorkshop={({ path, line, selectionLabel: range, origin }) => {
            // The workshop consumes this through the same shell handler that
            // inline file refs use (workspace.tsx → pending-code-open), so the
            // handoff has one route, not a second parallel one.
            window.dispatchEvent(
              new CustomEvent("cave:open-project-file", {
                detail: {
                  path,
                  line: line ?? undefined,
                  origin: { ...origin, selectionLabel: range },
                },
              }),
            );
            setReadingTarget(null);
          }}
        />
      ) : null}
      {documentTarget ? (
        <ChatFileReader
          target={documentTarget}
          familiarId={familiar.id}
          onClose={() => setDocumentTarget(null)}
          onOpenUrl={onOpenUrl}
        />
      ) : null}
              {/* Run rail (Coven Cave - Chat Session handoff, cave-w716g): the
                  timeline, tool mix and live step, derived from the SAME
                  activePath the transcript renders.

                  AUTOMATIC (cave-5m5hv). This is the transcript's right-side
                  instrument now — it replaced the thread minimap — and it
                  carries no visibility preference: no kebab item, no stored
                  key, nothing a person can switch off. The only condition left
                  here is "there is a transcript at all"; the rail's own gates
                  (no tool calls yet → renders nothing, narrow row → CSS
                  display:none) are about data and room, not about choice.

                  Mounted AFTER the transcript on purpose. It was briefly the
                  row's first child with CSS `order` doing the visual placement,
                  which put the rail ahead of the conversation for screen
                  readers — `order` moves boxes, never reading order. DOM order
                  is the accessible order, so the annotation follows the log. */}
              {activePath.length > 0 ? (
                <ChatActivityMap turns={activePath} conversationCreatedAt={session?.created_at} />
              ) : null}
      </div>
      </CodeReadingContext.Provider>
      </FileLinkResolverContext.Provider>
      </ProgressFamiliarContext.Provider>
      </ToolProjectRootContext.Provider>

      <ChatErrorAndOverlays
        familiar={familiar}
        sessionId={sessionId}
        session={session}
        turns={turns}
        offlineReadOnly={offlineReadOnly}
        busy={busy}
        input={input}
        reflectError={reflectError}
        onDismissReflectError={() => setReflectError(null)}
        signInFailure={signInFailure}
        onCloseSignInFailure={() => setSignInFailure(null)}
        error={error}
        accessRefusal={accessRefusal}
        debugError={debugError}
        buildAccess={buildAccess}
        accessProject={accessProject}
        grantableProject={grantableProject}
        lastFailedSend={lastFailedSend}
        accessActionBusy={accessActionBusy}
        effectivePermissionMode={effectivePermissionMode}
        buildReach={buildReach}
        retryPending={retryPending}
        projectRootRequired={projectRootRequired}
        modelHarness={modelHarness}
        modelFix={modelFix}
        modelFixState={modelFixState}
        composerModelOptions={composerModelOptions}
        composerModelInventory={composerModelInventory}
        projectAccessRoot={projectAccessRoot}
        addingProject={addingProject}
        folderConfirm={folderConfirm}
        confirmingFolder={confirmingFolder}
        projectsFixNeeded={projectsFixNeeded}
        privateStateProjectRoot={privateStateProjectRoot}
        privateStateChatFolder={privateStateChatFolder}
        pickableProjects={pickableProjects}
        earlierRunSessionId={earlierRunSessionId}
        earlierRunId={earlierRunId}
        grantChatProjectWrite={grantChatProjectWrite}
        onContinueWithoutRefusal={continueWithoutRefusal}
        onOpenExternalGuide={openExternalGuide}
        onUpdateCoven={openCovenUpdate}
        onChooseRuntime={(from) => setModelMenuRequest({ from, menu: "runtime" })}
        onOpenSetup={openSetup}
        onRetryWithAccess={retryWithAccess}
        onOpenPrivateStateProjects={(root) => {
          const failed = lastFailedSend;
          if (failed) {
            projectsRetryOwnedRef.current = true;
            projectsRetryCarry.save({ familiarId: familiar.id, chatId: retryChatId }, {
              failed, message: error ?? "", root,
              draft: { key: scopedDraftKey, text: input },
              route: { sessionId, familiarId: familiar.id, projectRoot: activeProjectRoot, composerDraftKey, composeId: retryChatId, runtimeHost },
            });
          }
          const words = failed && ownWords(failed);
          if (words && !input.trim()) {
            setInput(words);
            writeComposerDraft(scopedDraftKey, words);
          }
          openFamiliarProjects({ root, familiarId: familiar.id });
        }}
        onSendWithFittingRuntime={(target) => void sendWithFittingRuntime(target)}
        onSendWithFittingModel={sendWithFittingModel}
        onRetryFromErrorCard={retryFromErrorCard}
        onOpenDebug={openDebug}
        handleUseHarnessFix={handleUseHarnessFix}
        onLeaveChatForSettings={leaveChatForSettings}
        retryFailedSend={retryFailedSend}
        onOpenUrl={onOpenUrl}
        handleAddProject={handleAddProject}
        confirmFolderAndRetry={confirmFolderAndRetry}
        handlePickProjectFix={handlePickProjectFix}
        overflowAddProject={overflowAddProject}
        onStopEarlierRun={() => void stopEarlierRun()}
        onDismiss={() => {
          keepFocusInChat();
          projectsRetryCarry.drop();
          setLastFailedSend(null);
          setError(null);
          setDebugError(null);
          setAccessRefusal(null);
          setProjectAccessRoot(null);
          setProjectsFixNeeded(false);
          setFolderConfirm(null);
          setPrivateStateProjectRoot(null);
          setPrivateStateChatFolder(null);
          setProjectRootRequired(false);
          setEarlierRunSessionId(null);
          setEarlierRunId(null);
          earlierRunErrorVersionRef.current += 1;
        }}
        linkedContext={linkedContext}
        archiveNudgeDismissed={archiveNudgeDismissed}
        autoMissionActive={autoMissionActive}
        voiceCallOpen={voiceCallOpen}
        archiving={archiving}
        setChatArchived={setChatArchived}
        dismissArchiveNudge={dismissArchiveNudge}
        dockedComposer={inlineComposer ? null : showDockedComposer ? composerNode : null}
        onCloseVoiceCall={() => {
          setVoiceCallOpen(false);
          const target = voiceAutoCreatedRef.current;
          voiceAutoCreatedRef.current = null;
          if (target) {
            void discardVoiceSessionIfEmpty(target).then((deleted) => {
              if (deleted) {
                onSessionsChanged?.();
                if (target === sessionId) {
                  onSessionRemoved?.(target, "discarded");
                  onVoiceSessionDiscarded?.(target);
                }
              }
            });
          }
        }}
        promptSnippetsOpen={promptSnippetsOpen}
        prompts={prompts}
        setPromptSnippetsOpen={setPromptSnippetsOpen}
        insertPrompt={insertPrompt}
        saveTemplateSeed={saveTemplateSeed}
        setSaveTemplateSeed={setSaveTemplateSeed}
        autoFeedbackOpen={autoFeedbackOpen}
        autoMission={autoMission}
        onCloseAutoFeedback={() => {
          setAutoFeedbackOpen(false);
          setAutoMission((prev) => {
            if (!prev) return prev;
            const settled = { ...prev, feedbackPending: false };
            writeAutoMission(sessionId, settled, typeof window === "undefined" ? null : window.localStorage);
            return settled;
          });
        }}
      />
      <Modal
        open={debugModalOpen}
        onClose={() => setDebugModalOpen(false)}
        breadcrumb={["Chat", "Debug"]}
        ariaLabel="Session debug info"
      >
        <div className="h-[60vh] min-h-0">
          {/* This instance's own state — not the global debug store, which a
              sibling split-pane ChatView may have published over. */}
          {debugModalOpen ? (
            <DebugPane
              sessionId={sessionId}
              session={session ?? null}
              familiar={familiar}
              turns={turns}
              streamHealth={streamHealth}
            />
          ) : null}
        </div>
      </Modal>
    </section>
    </HandoffDeliveryContext.Provider>
    </UiBlockHostContext.Provider>
    </ChatLinkContext.Provider>
  );
});

