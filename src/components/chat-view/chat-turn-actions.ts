"use client";

import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import type { ApproveSubmissionResult } from "@/components/chat-approve-card";
import { planningPrompt } from "@/components/home/home-destinations";
import { APPROVE_MISSION_MESSAGE, DENY_MISSION_MESSAGE } from "@/lib/auto-mission-approval";
import { runAutoReflectionIfMissing } from "@/lib/auto-thread-reflection";
import { MAX_CHAT_ATTACHMENTS, type ChatAttachment } from "@/lib/chat-attachments";
import type { ChatModelState } from "@/lib/chat-model-state";
import { NO_PROJECT_ID } from "@/lib/chat-projects";
import { chatTurnVisibleText } from "@/lib/chat-rendered-text";
import { buildReplySnippet, buildQuotedPrompt, type ReplyTarget } from "@/lib/chat-reply";
import type { SessionRemovalReason } from "@/lib/chat-session-removal";
import { CHAT_OPEN_COVEN_EVENT, markCovenGroupPending, markCovenTabPending } from "@/lib/chat-tab-events";
import { retryTurnModelRequest, type Turn } from "@/lib/chat-turn-state";
import { openChatWindow } from "@/lib/chat-window";
import type { ChatHistoryState } from "@/lib/chat/history-load";
import type { CommandPermissionMode } from "@/lib/command-controls";
import { promoteSessionToCoven } from "@/lib/coven-promotion";
import { canDropFamiliar, readFamiliarDrag, type FamiliarDragDetail } from "@/lib/familiar-drag";
import { streamFamiliarText } from "@/lib/familiar-stream";
import { MAX_FILE_MENTIONS } from "@/lib/file-mention";
import { loadGroups, saveGroups } from "@/lib/group-chat";
import type { LocalCodexRefusalCode } from "@/lib/local-codex";
import type { ModelControlValues } from "@/lib/model-control-capabilities";
import { isOmnigentHostOptionId } from "@/lib/omnigent/ids";
import { handlePlaceholderTab } from "@/lib/prompt-placeholders";
import { matchesStopPhrase, readStopPhrase } from "@/lib/stop-phrase";
import { buildThreadReflectPrompt, type ThreadSelfReport } from "@/lib/thread-self-report";
import type { Familiar, SessionRow } from "@/lib/types";
import { readUserProfileSnapshot, userDisplayName } from "@/lib/user-profile";
import { startVoiceConversation, voiceChatStartErrorMessage } from "@/lib/voice/start-voice-chat";
import type { ChatSendSubmissionCallbacks } from "./chat-send-controller";
import type { TranscriptHandlers } from "./chat-transcript";
import {
  APPROVAL_RELOAD_REQUIRED,
  isTurnReplyable,
  runWithCatch,
  runWithFinally,
  type ChatSendControls,
  type ChatSendOptions,
  type ComposerResponseSpeed,
  type ComposerThinkingEffort,
  type QueuedChatMessage,
} from "./chat-view-helpers";

export interface ChatTurnActionsContext {
  familiar: Familiar;
  familiars: Familiar[];
  sessionId: string | null;
  session: SessionRow | null | undefined;
  activePath: Turn[];
  activeLeafId: string;
  turnsRef: RefObject<Turn[]>;
  currentSessionRef: RefObject<string | null>;
  familiarIdRef: RefObject<string>;
  currentDraftKeyRef: RefObject<string>;
  scopedDraftKey: string;
  projectLaunchRef: RefObject<{ ready: boolean; message: string; root: string }>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  fileInputRef: RefObject<HTMLInputElement | null>;
  abortRef: RefObject<AbortController | null>;
  modelStateRef: RefObject<ChatModelState | null>;
  prefillUndoRef: MutableRefObject<{ before: string; after: string } | null>;
  transcriptHandlersRef: RefObject<TranscriptHandlers>;
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  attachments: readonly ({ id: string } & ChatAttachment)[];
  attachmentsReading: boolean;
  mentionedFiles: string[];
  mentionsPending: boolean;
  mentionRoot: string;
  mentionOpen: boolean;
  mentionMatches: string[];
  mentionActiveIdx: number;
  setMentionIdx: Dispatch<SetStateAction<number>>;
  setMentionDismissed: Dispatch<SetStateAction<boolean>>;
  setMentionedFiles: Dispatch<SetStateAction<string[]>>;
  selectMention: (relPath: string) => void;
  replyTarget: ReplyTarget | null;
  setReplyTarget: Dispatch<SetStateAction<ReplyTarget | null>>;
  pendingBranchParent: string | null | undefined;
  setPendingBranchParent: Dispatch<SetStateAction<string | null | undefined>>;
  busy: boolean;
  historyState: ChatHistoryState;
  flowBackedSession: boolean;
  planSelected: boolean;
  projectLaunchReady: boolean;
  projectLaunchMessage: string;
  requestProjectRoot: string;
  resolvedProjectId: string | null;
  runtimeHost: string | null;
  modelState: ChatModelState | null;
  thinkingEffort: ComposerThinkingEffort;
  responseSpeed: ComposerResponseSpeed;
  modelControls: ModelControlValues;
  effectivePermissionMode: CommandPermissionMode;
  /** The runtime of a chat with Unrestricted on (#7178). */
  unrestrictedHarness?: string;
  recommendedNextPath: { prompt: string } | null;
  reflecting: boolean;
  setReflecting: Dispatch<SetStateAction<boolean>>;
  setReflectError: Dispatch<SetStateAction<string | null>>;
  setThreadSignalReport: Dispatch<SetStateAction<ThreadSelfReport | null>>;
  reflectTranscript: string;
  voiceCallPending: boolean;
  setVoiceCallOpen: Dispatch<SetStateAction<boolean>>;
  setVoiceCallPending: Dispatch<SetStateAction<boolean>>;
  deleting: boolean;
  setDeleting: Dispatch<SetStateAction<boolean>>;
  archiving: boolean;
  setArchiving: Dispatch<SetStateAction<boolean>>;
  familiarDrag: FamiliarDragDetail | null;
  setFamiliarDrag: Dispatch<SetStateAction<FamiliarDragDetail | null>>;
  setDropHover: Dispatch<SetStateAction<boolean>>;
  promotableFamiliarIds: readonly string[];
  setError: Dispatch<SetStateAction<string | null>>;
  setProjectRootRequired: Dispatch<SetStateAction<boolean>>;
  firstUseEnsureIntroduction: () => boolean;
  announce: (message: string, politeness?: "polite" | "assertive") => void;
  raiseDebugError: (ctx: { turnId?: string; code?: string; harness?: string; model?: string | null; localRefusal?: LocalCodexRefusalCode }) => void;
  updateFollowing: (next: boolean) => void;
  schedulePin: () => void;
  clearDraft: () => void;
  clearAttachments: () => void;
  clearDraftNotices: () => void;
  forgetRuledOutModes: () => void;
  pushHistory: (text: string) => void;
  resetPromptEnhance: () => void;
  intentFromSlash: (raw: string) => boolean;
  cancelSend: () => void;
  enqueueMessage: (msg: Omit<QueuedChatMessage, "id">) => void;
  sendRaw: (
    text: string,
    sendAttachments: ChatAttachment[],
    sendMentionedFiles?: string[],
    options?: ChatSendOptions,
    controlsOverride?: ChatSendControls,
    retryable?: boolean,
    submissionCallbacks?: ChatSendSubmissionCallbacks,
    unrestrictedHarness?: string,
  ) => Promise<void>;
  handleMenuKey: (e: React.KeyboardEvent<HTMLTextAreaElement>) => boolean;
  handleArrowKey: (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    value: string,
    setValue: (next: string) => void,
  ) => boolean;
  freezeComposeContext: () => void;
  promoteDraft: (newSessionId: string) => void;
  onVoiceSessionCreated?: (sessionId: string) => void;
  onSessionsChanged?: () => void;
  onSessionsDeleted: (sessionIds: readonly string[]) => void;
  onSessionRemoved?: (sessionId: string, reason: SessionRemovalReason) => void;
  onBack?: (sessionId: string | null) => void;
}

export function createChatTurnActions({
  familiar,
  familiars,
  sessionId,
  session,
  activePath,
  activeLeafId,
  turnsRef,
  currentSessionRef,
  familiarIdRef,
  currentDraftKeyRef,
  scopedDraftKey,
  projectLaunchRef,
  inputRef,
  fileInputRef,
  abortRef,
  modelStateRef,
  prefillUndoRef,
  transcriptHandlersRef,
  input,
  setInput,
  attachments,
  attachmentsReading,
  mentionedFiles,
  mentionsPending,
  mentionRoot,
  mentionOpen,
  mentionMatches,
  mentionActiveIdx,
  setMentionIdx,
  setMentionDismissed,
  setMentionedFiles,
  selectMention,
  replyTarget,
  setReplyTarget,
  pendingBranchParent,
  setPendingBranchParent,
  busy,
  historyState,
  flowBackedSession,
  planSelected,
  projectLaunchReady,
  projectLaunchMessage,
  requestProjectRoot,
  resolvedProjectId,
  runtimeHost,
  modelState,
  thinkingEffort,
  responseSpeed,
  modelControls,
  effectivePermissionMode,
  unrestrictedHarness,
  recommendedNextPath,
  reflecting,
  setReflecting,
  setReflectError,
  setThreadSignalReport,
  reflectTranscript,
  voiceCallPending,
  setVoiceCallOpen,
  setVoiceCallPending,
  deleting,
  setDeleting,
  archiving,
  setArchiving,
  familiarDrag,
  setFamiliarDrag,
  setDropHover,
  promotableFamiliarIds,
  setError,
  setProjectRootRequired,
  firstUseEnsureIntroduction,
  announce,
  raiseDebugError,
  updateFollowing,
  schedulePin,
  clearDraft,
  clearAttachments,
  clearDraftNotices,
  forgetRuledOutModes,
  pushHistory,
  resetPromptEnhance,
  intentFromSlash,
  cancelSend,
  enqueueMessage,
  sendRaw,
  handleMenuKey,
  handleArrowKey,
  freezeComposeContext,
  promoteDraft,
  onVoiceSessionCreated,
  onSessionsChanged,
  onSessionsDeleted,
  onSessionRemoved,
  onBack,
}: ChatTurnActionsContext) {
  function editTurnInComposer(turn: Turn) {
    setInput((current) => (current.trim() ? current : turn.text));
    const lastUser = [...activePath].reverse().find((t) => t.role === "user");
    if (lastUser?.id === turn.id) setPendingBranchParent(turn.parentId ?? null);
    inputRef.current?.focus();
  }

  // Reply to Chat: stage a turn as the quoted target for the next message.
  function replyToTurn(turn: Turn, quote?: string) {
    const author =
      turn.role === "assistant"
        ? familiar.display_name
        : turn.role === "system"
          ? "System"
          : userDisplayName(readUserProfileSnapshot()?.profile);
    const source = chatTurnVisibleText(turn);
    const snippet = buildReplySnippet(quote ?? source);
    if (!snippet) return;
    setReplyTarget({ turnId: turn.id, author, snippet });
    inputRef.current?.focus();
  }

  function replyFor(turn: Turn): (() => void) | undefined {
    return isTurnReplyable(turn) ? () => replyToTurn(turn) : undefined;
  }

  function askAboutFor(turn: Turn): ((quote: string) => void) | undefined {
    return replyFor(turn) ? (quote: string) => replyToTurn(turn, quote) : undefined;
  }

  function precedingUserTurn(turn: Turn): Turn | undefined {
    const idx = activePath.findIndex((t) => t.id === turn.id);
    if (idx < 0) return undefined;
    for (let j = idx - 1; j >= 0; j -= 1) {
      const candidate = activePath[j];
      if (candidate && candidate.role === "user") return candidate;
    }
    return undefined;
  }

  function readerPromptFor(turn: Turn): { text: string; createdAt?: string } | undefined {
    if (turn.role !== "assistant" || turn.pending) return undefined;
    const prevUser = precedingUserTurn(turn);
    const text = prevUser?.text?.trim();
    return text ? { text, createdAt: prevUser?.createdAt } : undefined;
  }

  function rerunWithFor(turn: Turn): ((prompt: string) => void) | undefined {
    if (busy || turn.role !== "assistant" || turn.pending) return undefined;
    if (activePath[activePath.length - 1]?.id !== turn.id) return undefined;
    const prevUser = precedingUserTurn(turn);
    if (!prevUser) return undefined;
    const { attachments: prevAttachments, parentId } = prevUser;
    return (prompt: string) => {
      const next = prompt.trim();
      if (!next) return;
      void sendRaw(
        next,
        prevAttachments ?? [],
        [],
        { parentTurnId: parentId ?? null, ...retryTurnModelRequest(prevUser, turn, modelStateRef.current?.harness) },
        {
          thinkingEffort,
          responseSpeed,
          modelControls: prevUser.modelControls ?? {},
          permissionMode: effectivePermissionMode,
          runtimeHost: runtimeHost ?? undefined,
        },
      );
    };
  }

  function regenerateFor(turn: Turn): (() => void) | undefined {
    if (busy || turn.role !== "assistant" || turn.pending) return undefined;
    if (activePath[activePath.length - 1]?.id !== turn.id) return undefined;
    const prevUser = precedingUserTurn(turn);
    if (!prevUser) return undefined;
    const { text, attachments: prevAttachments, parentId } = prevUser;
    if (!text.trim() && !prevAttachments?.length) return undefined;
    return () => void sendRaw(
      text,
      prevAttachments ?? [],
      [],
      {
        parentTurnId: parentId ?? null,
        ...retryTurnModelRequest(prevUser, turn, modelStateRef.current?.harness),
      },
      {
        thinkingEffort,
        responseSpeed,
        modelControls: prevUser.modelControls ?? {},
        permissionMode: effectivePermissionMode,
        runtimeHost: runtimeHost ?? undefined,
      },
    );
  }

  const send = async (override?: string) => {
    if (historyState === "denied") {
      announce("Restore chat access before sending.", "assertive");
      return;
    }
    if (flowBackedSession) {
      announce("Flow transcripts are read-only. Choose Discuss in Chat to continue.", "assertive");
      return;
    }
    if (historyState === "offline") {
      announce("Offline copies are read only. Reconnect before sending.", "assertive");
      return;
    }
    const text = (override ?? input).trim();
    if (!text && attachments.length === 0) return;
    // Global stop phrases (cave-uf2x): while a task is running, typing any
    // configured phrase is a command — halt the turn.
    if (busy && matchesStopPhrase(text, readStopPhrase())) {
      cancelSend();
      setInput("");
      clearDraft();
      return;
    }
    if (!firstUseEnsureIntroduction()) return;
    const planning = planSelected && override === undefined;
    // A queued message goes out later, when nobody may be watching.
    if (unrestrictedHarness && (busy || abortRef.current)) {
      announce("Unrestricted messages can’t be queued. Send this when the reply finishes.", "assertive");
      return;
    }
    if (planning && isOmnigentHostOptionId(runtimeHost)) {
      announce("Choose a local or SSH host to send a read-only plan request.", "assertive");
      return;
    }
    if (!planning && attachments.length === 0 && intentFromSlash(text)) {
      clearDraftNotices();
      return;
    }
    if (attachmentsReading || mentionsPending) return;
    if (!projectLaunchReady) {
      setError(projectLaunchMessage);
      setProjectRootRequired(true);
      raiseDebugError({ code: "project_root_required" });
      announce(projectLaunchMessage, "assertive");
      return;
    }
    updateFollowing(true);
    schedulePin();
    const outgoingAttachments = attachments.map(({ id: _id, ...attachment }) => attachment);
    const outgoingMentions = mentionedFiles
      .filter((p) => text.includes(`@${p}`))
      .slice(0, MAX_FILE_MENTIONS);
    clearDraftNotices();
    forgetRuledOutModes();
    pushHistory(text);
    const quotedText = buildQuotedPrompt(replyTarget, text);
    const outgoingText = planning ? planningPrompt(quotedText) : quotedText;
    const branchParent = pendingBranchParent;
    setPendingBranchParent(undefined);
    const queueing = busy || abortRef.current;
    const queuedParentTurnId = queueing
      ? (branchParent !== undefined ? branchParent : (activeLeafId || null))
      : undefined;
    const sendOptions: ChatSendOptions = {
      ...(queuedParentTurnId !== undefined
        ? { parentTurnId: queuedParentTurnId }
        : branchParent !== undefined
          ? { parentTurnId: branchParent }
          : {}),
      projectRoot: requestProjectRoot,
      ...(planning ? { draftText: quotedText } : {}),
      ...(outgoingMentions.length ? { mentionedFilesRoot: mentionRoot } : {}),
      modelOverride:
        modelState?.source === "session" &&
        modelState.effectiveModel &&
        modelState.effectiveModel !== "unknown"
          ? modelState.effectiveModel
          : modelState?.source === "runtime-default" && !modelState.replacedModel
            ? ""
            : modelState?.source === "familiar-default" &&
                modelState.applicationState === "pending" &&
                modelState.effectiveModel &&
                modelState.effectiveModel !== "unknown"
              ? modelState.effectiveModel
              : null,
      ...(modelState?.source === "runtime-default" && !modelState.replacedModel
        ? {
            modelOverrideScope:
              modelState.applicationState === "pending" && sessionId
                ? "runtime-default" as const
                : "next-message" as const,
          }
        : modelState?.source === "session"
          ? { modelOverrideScope: "session" as const }
          : modelState?.source === "familiar-default" &&
              modelState.applicationState === "pending"
            ? { modelOverrideScope: "next-message" as const }
            : {}),
    };
    setReplyTarget(null);
    setInput("");
    clearDraft();
    clearAttachments();
    setMentionedFiles([]);
    resetPromptEnhance();
    if (queueing) {
      enqueueMessage({
        text: outgoingText,
        attachments: outgoingAttachments,
        mentionedFiles: outgoingMentions,
        options: sendOptions,
        controls: {
          thinkingEffort,
          responseSpeed,
          modelControls,
          permissionMode: planning ? "read" : effectivePermissionMode,
          queuedRuntimeHost: runtimeHost,
        },
      });
      return;
    }
    await sendRaw(outgoingText, outgoingAttachments, outgoingMentions, sendOptions,
      planning
        ? { thinkingEffort, responseSpeed, modelControls, permissionMode: "read" }
        : undefined,
      false, undefined, unrestrictedHarness,
    );
  };

  const approveAutoMission = () => {
    announce("Mission approved — resuming.", "polite");
    void send(APPROVE_MISSION_MESSAGE);
  };

  const denyAutoMission = () => {
    announce("Mission denied — resuming.", "polite");
    void send(DENY_MISSION_MESSAGE);
  };

  function approvalUnavailableReason(turnId: string): string | undefined {
    if (historyState !== "loaded") return "Reconnect and load this chat before sending answers.";
    if (busy || abortRef.current) return "Wait for the current response before sending answers.";
    if (activePath.at(-1)?.id !== turnId) return "This request is from an earlier turn. Reply in the composer instead.";
    if (turnsRef.current.find((turn) => turn.id === turnId)?.persistedTurnId === null) {
      return APPROVAL_RELOAD_REQUIRED;
    }
    if (!projectLaunchReady) return projectLaunchMessage;
    if (isOmnigentHostOptionId(runtimeHost)) return "Choose a chat host before sending answers in this conversation.";
    return undefined;
  }

  async function sendApprovalAnswers(turnId: string, text: string): Promise<ApproveSubmissionResult> {
    const unavailable = approvalUnavailableReason(turnId);
    if (unavailable) return { ok: false, error: unavailable };
    if (!text.trim()) return { ok: false, error: "Choose an option or enter an answer before sending." };
    const originSessionId = currentSessionRef.current;
    let persisted = false;
    updateFollowing(true);
    schedulePin();
    await sendRaw(text, [], [], { parentTurnId: turnId }, undefined, false, {
      canSend: () =>
        currentSessionRef.current === originSessionId &&
        !transcriptHandlersRef.current.approvalUnavailableReason(turnId),
      onPersisted: () => { persisted = true; },
    });
    return persisted
      ? { ok: true }
      : { ok: false, error: "Answers were not confirmed. Check the chat error and use Retry if available." };
  }

  const onComposerKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const prefillUndo = prefillUndoRef.current;
    if (prefillUndo) {
      if (e.currentTarget.value !== prefillUndo.after) {
        prefillUndoRef.current = null;
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        prefillUndoRef.current = null;
        setInput(prefillUndo.before);
        const field = e.currentTarget;
        requestAnimationFrame(() => field.setSelectionRange(field.value.length, field.value.length));
        announce("Draft restored.");
        return;
      }
    }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "a" || e.key === "A")) {
      e.preventDefault();
      if (attachments.length < MAX_CHAT_ATTACHMENTS) fileInputRef.current?.click();
      return;
    }
    if (mentionOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIdx((i) => Math.min(i + 1, mentionMatches.length - 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIdx((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const file = mentionMatches[mentionActiveIdx];
        if (file) selectMention(file);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionDismissed(true);
        return;
      }
    }
    if (handleMenuKey(e)) return;
    if (handlePlaceholderTab(e, inputRef.current, setInput)) return;
    if (handleArrowKey(e, input, setInput)) return;
    if (
      e.key === "Tab" &&
      !e.shiftKey &&
      input === "" &&
      !busy &&
      recommendedNextPath
    ) {
      e.preventDefault();
      setInput(recommendedNextPath.prompt);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
      return;
    }
    if (e.key === "Escape" && busy) {
      e.preventDefault();
      cancelSend();
    }
  };

  const setChatArchived = async (archived: boolean) => {
    if (!sessionId || archiving) return;
    setArchiving(true);
    setError(null);
    await runWithFinally(
      () => runWithCatch(async () => {
        const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ archived }),
        });
        const json = await res.json().catch(() => ({ ok: false }));
        if (!res.ok || !json.ok) {
          setError(json.error ?? "Nothing changed. Try again in a moment.");
          raiseDebugError({ code: archived ? "chat_archive_failed" : "chat_restore_failed" });
          return;
        }
        announce(archived ? "Chat archived — it won't appear in the rail." : "Chat restored to the rail.");
        onSessionsChanged?.();
        // Leaving mirrors delete only for archive; unarchive keeps you in place.
        if (archived) {
          onSessionRemoved?.(sessionId, "archived");
          onBack?.(sessionId);
        }
      }, (err) => {
        setError(err instanceof Error ? err.message : "Nothing changed. Try again in a moment.");
        raiseDebugError({ code: archived ? "chat_archive_failed" : "chat_restore_failed" });
      }),
      () => {
        setArchiving(false);
      },
    );
  };

  const deleteChat = async () => {
    if (!sessionId || deleting) return;
    setDeleting(true);
    setError(null);
    await runWithFinally(
      () => runWithCatch(async () => {
        const res = await fetch(`/api/chat/conversation/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
        const json = await res.json().catch(() => ({ ok: false }));
        if (!res.ok || !json.ok) {
          setError(json.error ?? "Nothing was deleted. Try again in a moment.");
          raiseDebugError({ code: "chat_delete_failed" });
          return;
        }
        onSessionsDeleted([sessionId]);
        onSessionRemoved?.(sessionId, "deleted");
        onBack?.(sessionId);
      }, (err) => {
        setError(err instanceof Error ? err.message : "Nothing was deleted. Try again in a moment.");
        raiseDebugError({ code: "chat_delete_failed" });
      }),
      () => {
        setDeleting(false);
      },
    );
  };

  const promoteToCoven = (addedId: string) => {
    const added = familiars.find((f) => f.id === addedId);
    if (!added) return;
    const { groups, group, carriedSession } = promoteSessionToCoven({
      groups: loadGroups(),
      host: { id: familiar.id, name: familiar.display_name },
      added: [{ id: added.id, name: added.display_name }],
      sessionId,
      projectId: resolvedProjectId !== NO_PROJECT_ID ? resolvedProjectId : null,
      now: new Date().toISOString(),
      groupId: crypto.randomUUID(),
    });
    saveGroups(groups);
    markCovenTabPending();
    markCovenGroupPending(group.id);
    window.dispatchEvent(new CustomEvent(CHAT_OPEN_COVEN_EVENT));
    announce(
      carriedSession
        ? `Added ${added.display_name}. This conversation continues as ${familiar.display_name}'s thread in the coven.`
        : `Started a coven with ${familiar.display_name} and ${added.display_name}.`,
    );
  };

  const handleFamiliarDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const dropped = readFamiliarDrag(e.dataTransfer) ?? familiarDrag?.id ?? null;
    setFamiliarDrag(null);
    setDropHover(false);
    if (!dropped) return;
    if (!canDropFamiliar({ draggedId: dropped, hostId: familiar.id, addableIds: promotableFamiliarIds })) return;
    promoteToCoven(dropped);
  };

  const reflectOnThread = async () => {
    if (!sessionId || reflecting || !reflectTranscript) return;
    setReflecting(true);
    setReflectError(null);
    await runWithFinally(
      () => runWithCatch(async () => {
        const prompt = buildThreadReflectPrompt({ sessionId, transcript: reflectTranscript });
        const { text, error, sessionId: reviewSessionId } = await streamFamiliarText({
          familiarId: familiar.id,
          prompt,
          origin: "enhance",
        });
        if (error) {
          setReflectError(error);
          return;
        }
        const res = await fetch(`/api/familiars/${encodeURIComponent(familiar.id)}/self-report`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sessionId,
            trigger: "manual",
            threadTitle: session?.title ?? familiar.display_name,
            payload: text,
            ...(reviewSessionId ? { reviewSessionId } : {}),
          }),
        });
        const json = await res.json() as
          | { ok: true; report: ThreadSelfReport; archivedAt?: string }
          | { ok: false; error?: string };
        if (!json.ok) {
          setReflectError(json.error ?? "reflection failed");
          return;
        }
        setThreadSignalReport(json.report);
        if (json.archivedAt) onSessionsChanged?.();
      }, (err) => {
        setReflectError(err instanceof Error ? err.message : "reflection failed");
      }),
      () => {
        setReflecting(false);
      },
    );
  };

  const autoReflectOnThread = async (targetSessionId: string) => {
    if (!familiar.autoSelfReport || !reflectTranscript) return;
    await runWithCatch(async () => {
      await runAutoReflectionIfMissing(familiar.id, targetSessionId, async () => {
        const prompt = buildThreadReflectPrompt({ sessionId: targetSessionId, transcript: reflectTranscript });
        const { text, error, sessionId: reviewSessionId } = await streamFamiliarText({
          familiarId: familiar.id,
          prompt,
          origin: "enhance",
        });
        if (error || !text.trim()) return;
        const res = await fetch(`/api/familiars/${encodeURIComponent(familiar.id)}/self-report`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sessionId: targetSessionId,
            trigger: "auto",
            threadTitle: session?.title ?? familiar.display_name,
            payload: text,
            ...(reviewSessionId ? { reviewSessionId } : {}),
          }),
        });
        const json = await res.json().catch(() => null) as
          | { ok: true; report: ThreadSelfReport; archivedAt?: string }
          | { ok: false; error?: string }
          | null;
        if (json?.ok) {
          setThreadSignalReport(json.report);
          if (json.archivedAt) onSessionsChanged?.();
        }
      });
    }, () => {
      /* Auto self-report is best-effort and intentionally silent. */
    });
  };

  const openVoiceCall = async () => {
    if (!firstUseEnsureIntroduction()) return;
    const launch = projectLaunchRef.current;
    if (!launch.ready) {
      setError(launch.message);
      setProjectRootRequired(true);
      raiseDebugError({ code: "project_root_required" });
      announce(launch.message, "assertive");
      return;
    }
    if (sessionId) {
      setVoiceCallOpen(true);
      return;
    }
    if (busy) return;
    if (voiceCallPending) return;
    freezeComposeContext();
    setVoiceCallPending(true);
    await runWithFinally(async () => {
      const requestedFamiliarId = familiar.id;
      const result = await startVoiceConversation(requestedFamiliarId, launch.root);
      if (familiarIdRef.current !== requestedFamiliarId) return;
      if (currentDraftKeyRef.current !== scopedDraftKey) return;
      if (!result.ok) {
        announce(voiceChatStartErrorMessage(result.error), "assertive");
        return;
      }
      promoteDraft(result.sessionId);
      onVoiceSessionCreated?.(result.sessionId);
    }, () => {
      setVoiceCallPending(false);
    });
  };

  const openSessionInNewWindow = async () => {
    if (!sessionId) return;
    const opened = await openChatWindow({ familiarId: familiar.id, sessionId });
    announce(
      opened ? "Chat opened in a new window." : "Couldn't open a new Chat window. Try again.",
      opened ? "polite" : "assertive",
    );
  };

  const summarizeSession = () => {
    setInput((current) => current.trim() ? current : "Summarize this session and call out decisions, blockers, and next actions.");
    inputRef.current?.focus();
  };

  return {
    editTurnInComposer,
    replyToTurn,
    replyFor,
    askAboutFor,
    precedingUserTurn,
    readerPromptFor,
    rerunWithFor,
    regenerateFor,
    send,
    approveAutoMission,
    denyAutoMission,
    approvalUnavailableReason,
    sendApprovalAnswers,
    onComposerKey,
    setChatArchived,
    deleteChat,
    promoteToCoven,
    handleFamiliarDrop,
    reflectOnThread,
    autoReflectOnThread,
    openVoiceCall,
    openSessionInNewWindow,
    summarizeSession,
  };
}
