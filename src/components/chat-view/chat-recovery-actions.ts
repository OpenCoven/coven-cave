import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { Familiar } from "@/lib/types";
import type { ChatAttachment } from "@/lib/chat-attachments";
import { MAX_FILE_MENTIONS } from "@/lib/file-mention";
import { continueWithoutPrompt, type TurnRefusal } from "@/lib/chat-refusal";
import {
  BUILD_PLAN_PROMPT,
  GrantChangeError,
  grantProjectAccess,
  undoProjectGrant,
  type AccessBlockerFix,
  type AccessGrantTarget,
  type AccessRefusalCode,
  type ChatGrantUndo,
} from "@/lib/chat-access-escape";
import { invalidateConversation } from "@/lib/conversation-cache";
import type { Turn } from "@/lib/chat-turn-state";
import { CONTINUE_STOPPED_REPLY } from "@/lib/chat-stopped-reply";
import type { LocalCodexRefusalCode } from "@/lib/local-codex";
import { modelForRuntimeSwitch } from "@/lib/runtime-models";
import type { createModelSelectionMutationQueue } from "@/lib/model-selection-mutation-queue";
import { canonicalHarnessId } from "@/lib/harness-adapters";
import { chatProjectById, projectIdForRoot } from "@/lib/chat-projects";
import { addChatProject } from "@/lib/chat-add-project";
import type { CommandPermissionMode } from "@/lib/command-controls";
import { chatComposerDraftKey, readComposerDraft, writeComposerDraft } from "@/lib/use-composer-draft";
import { childLeaf } from "@/lib/conversation-tree";
import type { CaveProject } from "@/lib/cave-projects";
import type { useProjects } from "@/lib/use-projects";
import {
  SWITCH_RUNTIME_FAILED,
  listNames,
  mergeDraft,
  ownWords,
  runWithCatch,
  runWithFinally,
  type ChatSendControls,
  type ChatSendOptions,
  type FailedSend,
} from "./chat-view-helpers";

type AccessRefusalState = {
  code: AccessRefusalCode;
  requested: CommandPermissionMode;
  refusal?: TurnRefusal | null;
  fix?: AccessBlockerFix | null;
  ruledOut: readonly CommandPermissionMode[];
};

type UseProjectsReturn = ReturnType<typeof useProjects>;

export type ChatRecoveryActionsContext = {
  familiar: Familiar;
  sessionId: string | null;
  busy: boolean;
  input: string;
  composerDraftKey: string;
  scopedDraftKey: string;
  composerHostValue: string;
  lastFailedSend: FailedSend | null;
  /** The reply that failed, when the send got as far as having one. */
  failedTurnId: string | undefined;
  grantableProject: CaveProject | null;
  grantUndo: ChatGrantUndo | null;
  accessActionBusy: boolean;
  chatAccessOverride: CommandPermissionMode | null;
  folderConfirm: { projectId: string; message: string } | null;
  error: string | null;
  confirmingFolder: boolean;
  projectAccessRoot: string | null;
  addingProject: boolean;
  projects: CaveProject[];
  turns: Turn[];
  // Refs
  switchingHarnessRef: MutableRefObject<boolean>;
  sendGenerationRef: MutableRefObject<number>;
  currentSessionRef: MutableRefObject<string | null>;
  runtimeMutationRef: MutableRefObject<Promise<boolean> | null>;
  viewMountedRef: MutableRefObject<boolean>;
  lastFailedSendRef: MutableRefObject<FailedSend | null>;
  abortRef: MutableRefObject<AbortController | null>;
  continuingRef: MutableRefObject<boolean>;
  turnsRef: MutableRefObject<Turn[]>;
  priorChatAccessRef: MutableRefObject<CommandPermissionMode | null>;
  modelSelectionRevisionRef: MutableRefObject<number>;
  modelMutationQueueRef: MutableRefObject<ReturnType<typeof createModelSelectionMutationQueue>>;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  // Callbacks & setters
  focusedAccessControl: () => HTMLElement | null;
  keepFocusInChat: (pressed?: HTMLElement | null) => void;
  currentSendControls: () => ChatSendControls;
  forgetRuledOutModes: () => void;
  setChatAccess: (mode: CommandPermissionMode | null) => void;
  setModelFixState: Dispatch<SetStateAction<"idle" | "saving" | "failed">>;
  setError: Dispatch<SetStateAction<string | null>>;
  setDebugError: Dispatch<SetStateAction<{ seq: number; turnId?: string; code?: string; harness?: string; model?: string | null; localRefusal?: LocalCodexRefusalCode } | null>>;
  raiseDebugError: (ctx: { turnId?: string; code?: string; harness?: string; model?: string | null; localRefusal?: LocalCodexRefusalCode }) => void;
  setLastFailedSend: Dispatch<SetStateAction<FailedSend | null>>;
  setAccessRefusal: Dispatch<SetStateAction<AccessRefusalState | null>>;
  setGrantUndo: Dispatch<SetStateAction<ChatGrantUndo | null>>;
  setAccessActionBusy: Dispatch<SetStateAction<boolean>>;
  setConfirmingFolder: Dispatch<SetStateAction<boolean>>;
  setFolderConfirm: Dispatch<SetStateAction<{ projectId: string; message: string } | null>>;
  setAddingProject: Dispatch<SetStateAction<boolean>>;
  setProjectAccessRoot: Dispatch<SetStateAction<string | null>>;
  setProjectsFixNeeded: Dispatch<SetStateAction<boolean>>;
  setPrivateStateProjectRoot: Dispatch<SetStateAction<string | null>>;
  setPrivateStateChatFolder: Dispatch<SetStateAction<string | null>>;
  setProjectRootRequired: Dispatch<SetStateAction<boolean>>;
  setProjectIdDraft: Dispatch<SetStateAction<string | null>>;
  setInput: Dispatch<SetStateAction<string>>;
  setMentionedFiles: Dispatch<SetStateAction<string[]>>;
  setMentionsRoot: Dispatch<SetStateAction<string>>;
  setPendingBranchParent: Dispatch<SetStateAction<string | null | undefined>>;
  setRestoreNotice: Dispatch<SetStateAction<string | null>>;
  setActiveLeafId: Dispatch<SetStateAction<string>>;
  clearDraft: () => void;
  restoreAttachments: (attachments: ChatAttachment[]) => string[];
  updateFollowing: (next: boolean) => void;
  handleSelectRuntime: (runtime: string, options?: { keepFamiliar?: boolean }) => void;
  refreshModelState: (shouldApply?: () => boolean, expectedRevision?: number) => Promise<unknown>;
  reloadProjects: () => void;
  confirmRoot: UseProjectsReturn["confirmRoot"];
  createProject: UseProjectsReturn["createProject"];
  createProjectOrThrow: UseProjectsReturn["createProjectOrThrow"];
  siblingsFor: (turnId: string) => { siblings: Turn[]; index: number };
  announce: (message: string, priority?: "polite" | "assertive") => void;
  sendRaw: (
    text: string,
    outgoingAttachments?: ChatAttachment[],
    outgoingMentions?: string[],
    opts?: ChatSendOptions,
    controlsOverride?: ChatSendControls,
  ) => Promise<void>;
};

export function createChatRecoveryActions(ctx: ChatRecoveryActionsContext) {
  const {
    abortRef,
    accessActionBusy,
    addingProject,
    announce,
    busy,
    chatAccessOverride,
    clearDraft,
    composerDraftKey,
    composerHostValue,
    confirmRoot,
    confirmingFolder,
    continuingRef,
    createProject,
    createProjectOrThrow,
    currentSendControls,
    currentSessionRef,
    error,
    familiar,
    focusedAccessControl,
    folderConfirm,
    forgetRuledOutModes,
    grantUndo,
    grantableProject,
    handleSelectRuntime,
    input,
    inputRef,
    keepFocusInChat,
    lastFailedSend,
    failedTurnId,
    lastFailedSendRef,
    modelMutationQueueRef,
    modelSelectionRevisionRef,
    priorChatAccessRef,
    projectAccessRoot,
    projects,
    raiseDebugError,
    refreshModelState,
    reloadProjects,
    restoreAttachments,
    runtimeMutationRef,
    scopedDraftKey,
    sendGenerationRef,
    sendRaw,
    sessionId,
    setAccessActionBusy,
    setAccessRefusal,
    setActiveLeafId,
    setAddingProject,
    setChatAccess,
    setConfirmingFolder,
    setDebugError,
    setError,
    setFolderConfirm,
    setGrantUndo,
    setInput,
    setLastFailedSend,
    setMentionedFiles,
    setMentionsRoot,
    setModelFixState,
    setPendingBranchParent,
    setPrivateStateChatFolder,
    setPrivateStateProjectRoot,
    setProjectAccessRoot,
    setProjectIdDraft,
    setProjectRootRequired,
    setProjectsFixNeeded,
    setRestoreNotice,
    siblingsFor,
    switchingHarnessRef,
    turns,
    turnsRef,
    updateFollowing,
    viewMountedRef,
  } = ctx;

  function refusedModelOptions(model: string): Partial<ChatSendOptions> {
    return {
      modelOverride: model,
      modelOverrideScope: !sessionId ? "next-message" : model ? "session" : "runtime-default",
    };
  }

  // A retry takes the failed attempt's place in the chat, as the reply's own
  // Retry does. Without this the same message would be there twice (#7312).
  function failedAttemptBranch(): Partial<ChatSendOptions> {
    const reply = failedTurnId ? turnsRef.current.find((turn) => turn.id === failedTurnId) : undefined;
    const asked = reply?.parentId ? turnsRef.current.find((turn) => turn.id === reply.parentId) : undefined;
    return asked?.role === "user" ? { parentTurnId: asked.parentId ?? null } : {};
  }

  function retryFailedSend(optionOverrides?: Partial<ChatSendOptions>, controlOverrides?: Partial<ChatSendControls>) {
    if (!lastFailedSend || busy) return;
    setError(null);
    setLastFailedSend(null);
    const savedOptions = lastFailedSend.options ??
      (lastFailedSend.promptOverride
        ? { promptOverride: lastFailedSend.promptOverride }
        : undefined);
    void sendRaw(
      lastFailedSend.text,
      lastFailedSend.attachments,
      lastFailedSend.mentionedFiles ?? [],
      { ...failedAttemptBranch(), ...savedOptions, ...optionOverrides },
      controlOverrides
        ? { ...(lastFailedSend.controls ?? currentSendControls()), ...controlOverrides }
        : lastFailedSend.controls,
    );
  }

  function retryLastSend() {
    forgetRuledOutModes();
    retryFailedSend();
  }

  async function sendWithFittingRuntime(target: { runtime: string; model: string }) {
    if (!lastFailedSend || busy || switchingHarnessRef.current) return;
    const pressed = focusedAccessControl();
    const generation = sendGenerationRef.current;
    const chatSession = currentSessionRef.current;
    switchingHarnessRef.current = true;
    setModelFixState("saving");
    await runWithFinally(async () => {
      handleSelectRuntime(target.runtime, {
        keepFamiliar: canonicalHarnessId(familiar.harness ?? "") === canonicalHarnessId(target.runtime),
      });
      const saved = await runtimeMutationRef.current;
      if (!viewMountedRef.current || currentSessionRef.current !== chatSession) return;
      if (!saved) {
        // Keep the card and both choices: the message is still unsent.
        runtimeMutationRef.current = null;
        setModelFixState("failed");
        return;
      }
      setModelFixState("idle");
      if (sendGenerationRef.current !== generation || !lastFailedSendRef.current) return;
      keepFocusInChat(pressed);
      retryFailedSend(refusedModelOptions(target.model));
    }, () => {
      switchingHarnessRef.current = false;
    });
  }

  function sendWithFittingModel(model: string) {
    keepFocusInChat();
    setModelFixState("idle");
    retryFailedSend(refusedModelOptions(model));
  }

  function retryWithAccess(mode: CommandPermissionMode) {
    if (!lastFailedSend || busy) return;
    setChatAccess(mode);
    setAccessRefusal(null);
    setDebugError(null);
    announce(mode === "full" ? "This chat now uses Build. Retrying your message." : "This chat now uses Explore. Retrying your message.", "polite");
    retryFailedSend(undefined, { permissionMode: mode });
    keepFocusInChat();
  }

  function switchChatToBuild() {
    setChatAccess("full");
    // Say only what Cave controls: a harness's own sandbox can still limit
    // writes (Codex keeps its sandbox_mode, #6096).
    announce("This chat now uses Build.", "polite");
    keepFocusInChat();
  }

  // Carry on without the refused action: one new message, never the refused
  // one again (#7104).
  function continueWithoutRefusal(refusal: TurnRefusal) {
    if (busy) return;
    setAccessRefusal(null);
    setError(null);
    setLastFailedSend(null);
    void sendRaw(continueWithoutPrompt(refusal), [], [], undefined, currentSendControls());
    keepFocusInChat();
  }

  // Go on from a reply the person stopped: one new message per press. The
  // draft and its files stay in the message box (#7104).
  function continueStoppedReply(turnId: string) {
    if (busy || abortRef.current || continuingRef.current || turnsRef.current.at(-1)?.id !== turnId) return;
    continuingRef.current = true;
    updateFollowing(true);
    void sendRaw(CONTINUE_STOPPED_REPLY, [], [], undefined, currentSendControls())
      .finally(() => { continuingRef.current = false; });
    keepFocusInChat();
  }

  // Settings is a page load away, which drops the in-memory Retry: the failed
  // message waits as this chat's draft unless something newer is typed (#7104).
  function leaveChatForSettings(href: string) {
    const words = lastFailedSend && ownWords(lastFailedSend);
    if (words && !input.trim()) {
      // Through the composer, so its own flush on page hide writes this text.
      setInput(words);
      writeComposerDraft(scopedDraftKey, words);
    }
    window.location.assign(href);
  }

  function buildThisPlan() {
    if (busy) return;
    setChatAccess("full");
    announce("This chat now uses Build. Sending the plan to build.", "polite");
    void sendRaw(BUILD_PLAN_PROMPT, [], [], undefined, { ...currentSendControls(), permissionMode: "full" });
    keepFocusInChat();
  }

  // `target` is the refused project and level from a refusal record (#7104);
  // without one, the chat's own project gets write access.
  async function grantChatProjectWrite(retry: boolean, target?: AccessGrantTarget | null) {
    const project = target ? { id: target.projectId, name: target.projectName } : grantableProject;
    const level = target?.access ?? "write";
    if (!project || accessActionBusy) return;
    setAccessActionBusy(true);
    await runWithFinally(
      () => runWithCatch(async () => {
        const undo = await grantProjectAccess(fetch, {
          familiarId: familiar.id,
          familiarName: familiar.display_name,
          projectId: project.id,
          projectName: project.name,
        }, level);
        priorChatAccessRef.current = chatAccessOverride;
        setGrantUndo(undo);
        reloadProjects();
        if (level === "write") setChatAccess("full");
        setAccessRefusal(null);
        announce(`${familiar.display_name} can now ${level === "write" ? "change" : "read"} files in ${project.name}.`, "polite");
        if (retry) retryFailedSend(undefined, level === "write" ? { permissionMode: "full" } : undefined);
      }, (failure) => {
        const message = `Couldn't change ${familiar.display_name}'s access: ${failure instanceof Error ? failure.message : "the request failed"}`;
        setError(message);
        announce(message, "assertive");
      }),
      () => {
        setAccessActionBusy(false);
      },
    );
  }

  async function undoChatGrant() {
    const undo = grantUndo;
    if (!undo || accessActionBusy) return;
    const pressed = focusedAccessControl();
    setAccessActionBusy(true);
    await runWithFinally(
      () => runWithCatch(async () => {
        await undoProjectGrant(fetch, undo);
        setGrantUndo(null);
        setChatAccess(priorChatAccessRef.current);
        priorChatAccessRef.current = null;
        reloadProjects();
        announce(`Undid ${undo.familiarName}'s write access to ${undo.projectName}.`, "polite");
        keepFocusInChat(pressed);
      }, (failure) => {
        // Someone changed the grant after this one: Undo no longer applies.
        if (failure instanceof GrantChangeError && failure.code === "grant_changed") {
          setGrantUndo(null);
          priorChatAccessRef.current = null;
          keepFocusInChat(pressed);
        }
        const message = `Couldn't undo the access change: ${failure instanceof Error ? failure.message : "the request failed"}`;
        setError(message);
        announce(message, "assertive");
      }),
      () => {
        setAccessActionBusy(false);
      },
    );
  }

  // Confirm the refused project's folder in place (#6560). This is the same
  // PUT /api/projects/[id] { confirmRoot } route and native Touch ID prompt as
  // project settings, so the server still decides. Only a confirmed folder
  // retries; a declined or unavailable prompt keeps the server's message.
  //
  // The Touch ID prompt can stay open while the person keeps working, so the
  // retry is bound to what was failing when they clicked: the same send
  // generation, the same chat, and the same preserved message. If any of
  // those moved on, the folder is still confirmed but nothing is resent.
  const confirmFolderAndRetry = async () => {
    const target = folderConfirm;
    if (!target || target.message !== error || confirmingFolder || busy) return;
    const generation = sendGenerationRef.current;
    const chatSession = currentSessionRef.current;
    const pending = lastFailedSend;
    setConfirmingFolder(true);
    await runWithFinally(async () => {
      const result = await confirmRoot(target.projectId);
      if (!result.ok) {
        // The strip is an alert region, so setting the error announces it.
        // The same project stays confirmable beside the new message.
        setFolderConfirm({ projectId: target.projectId, message: result.error });
        setError(result.error);
        return;
      }
      setFolderConfirm(null);
      const stillPending =
        pending !== null &&
        sendGenerationRef.current === generation &&
        currentSessionRef.current === chatSession &&
        lastFailedSendRef.current === pending;
      if (!stillPending) {
        setError(null);
        announce("Folder confirmed.", "polite");
        return;
      }
      announce("Folder confirmed. Retrying your message.", "polite");
      retryFailedSend();
    }, () => {
      setConfirmingFolder(false);
    });
  };

  // Recovery for a harness/runtime failure: before a session exists, rebind
  // the familiar to the chosen adapter via /api/config, then retry the send.
  // Existing conversations are pinned to their persisted harness.
  async function handleUseHarnessFix(runtime: string) {
    if (busy || switchingHarnessRef.current) return;
    if (sessionId) {
      const message = "This conversation is pinned to its original runtime. Start a new chat to use another runtime.";
      setError(message);
      announce(message, "assertive");
      return;
    }
    switchingHarnessRef.current = true;
    const selectionRevision = ++modelSelectionRevisionRef.current;
    await runWithFinally(
      () => runWithCatch(async () => {
        const nextModel = modelForRuntimeSwitch(runtime);
        const runtimeMutation = modelMutationQueueRef.current.enqueue(() => fetch("/api/config", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            familiars: {
              [familiar.id]: {
                harness: runtime,
                model: nextModel,
              },
            },
          }),
        }));
        runtimeMutationRef.current = runtimeMutation.then((response) => response.ok, () => false);
        const res = await runtimeMutation;
        if (!res.ok) {
          setError(SWITCH_RUNTIME_FAILED);
          raiseDebugError({ code: "runtime_switch_failed" });
          return;
        }
        if (selectionRevision !== modelSelectionRevisionRef.current) return;
        window.dispatchEvent(new Event("cave:familiars-refresh"));
        void refreshModelState(
          () => selectionRevision === modelSelectionRevisionRef.current,
          selectionRevision,
        );
        // The saved failure belongs to the old harness. Let the retry resolve
        // the newly selected runtime instead of forwarding a stale model id.
        retryFailedSend({ modelOverride: null, modelOverrideScope: undefined });
      }, () => {
        setError(SWITCH_RUNTIME_FAILED);
        raiseDebugError({ code: "runtime_switch_failed" });
      }),
      () => {
        switchingHarnessRef.current = false;
      },
    );
  }

  // Recovery for a 403 project-access failure: register the chat's cwd as a
  // Cave project and grant it to this familiar (both user-initiated writes the
  // server accepts), then retry the send. The daemon re-reads projects/grants
  // from disk, so the same request now clears the gate.
  async function handleAddProject() {
    const root = projectAccessRoot;
    if (!root || addingProject) return;
    setAddingProject(true);
    await runWithFinally(async () => {
      const result = await addChatProject({
        root,
        familiarId: familiar?.id ?? null,
        createProject: createProject,
        createProjectOrThrow: createProjectOrThrow,
        existingProjectId: projectIdForRoot(root, projects),
      });
      if (result.ok) {
        reloadProjects();
        setProjectAccessRoot(null);
        setError(null);
        retryLastSend();
      } else {
        setError(result.error);
        raiseDebugError({ code: "project_add_failed" });
      }
    }, () => {
      setAddingProject(false);
    });
  }

  // Recovery for a chat that can't run where it is. Adopt the picked project
  // as this chat's selection and give the message back to be checked. A new
  // folder can mean something else for the same words, so this never sends:
  // only the person's own Send does (#7104).
  function handlePickProjectFix(projectId: string) {
    if (busy) return;
    const project = chatProjectById(projectId, projects);
    if (!project?.access || !project.root) return;
    const failed = lastFailedSend;
    setProjectIdDraft(projectId);
    setProjectRootRequired(false);
    setPrivateStateChatFolder(null);
    setError(null);
    setDebugError(null);
    setLastFailedSend(null);
    setAccessRefusal(null);
    setProjectAccessRoot(null);
    setProjectsFixNeeded(false);
    setFolderConfirm(null);
    setPrivateStateProjectRoot(null);
    // A phone keyboard must not open unasked; elsewhere, typing goes on.
    if (!window.matchMedia("(pointer: coarse)").matches) inputRef.current?.focus({ preventScroll: true });
    // A client-blocked composer send kept its draft in place: nothing to restore.
    if (!failed) return;
    const words = ownWords(failed) ?? failed.text;
    // An unsent chat keeps one draft per project, so this one moves along.
    const draftKey = chatComposerDraftKey(composerDraftKey, {
      familiarId: familiar.id, sessionId: sessionId, project: project.root, host: composerHostValue,
    });
    const typed = input;
    let draft = mergeDraft(words, typed);
    if (draftKey === scopedDraftKey) {
      setInput(draft);
    } else {
      draft = mergeDraft(draft, readComposerDraft(draftKey));
      setInput("");
      clearDraft();
      writeComposerDraft(draftKey, draft);
    }
    const lost = restoreAttachments(failed.attachments);
    if (failed.mentionedFiles?.length) {
      setMentionedFiles((current) => [...new Set([...failed.mentionedFiles!, ...current])].slice(0, MAX_FILE_MENTIONS));
      setMentionsRoot(failed.options?.mentionedFilesRoot ?? "");
    }
    if (failed.options?.parentTurnId !== undefined) setPendingBranchParent(failed.options.parentTurnId);
    setRestoreNotice([
      "Your message is back in the message box.",
      draft === words ? null : "It’s above what you were typing.",
      `Check it, then send it to run in ${project.name}.`,
      lost.length ? `Couldn’t bring back ${listNames(lost)}. Add ${lost.length === 1 ? "it" : "them"} again.` : null,
    ].filter(Boolean).join(" "));
  }

  // Branch navigator: switch to a sibling turn and make its deepest descendant
  // the new active leaf. Persists the new leaf to the conversation so a reload
  // restores the same branch. Optimistic — the in-memory switch is immediate;
  // the PATCH is best-effort (network errors are silently swallowed).
  async function switchBranch(turnId: string, dir: -1 | 1) {
    const { siblings, index } = siblingsFor(turnId);
    const next = siblings[index + dir];
    if (!next) return;
    const leaf = childLeaf(turns, next.id);
    setActiveLeafId(leaf);
    if (!sessionId) return;
    invalidateConversation(sessionId);
    try {
      await fetch(`/api/chat/conversation/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ activeLeafId: leaf }),
      });
    } catch {
      // optimistic; the in-memory switch already happened
    }
  }

  return {
    retryFailedSend,
    retryLastSend,
    sendWithFittingRuntime,
    sendWithFittingModel,
    retryWithAccess,
    switchChatToBuild,
    continueWithoutRefusal,
    continueStoppedReply,
    leaveChatForSettings,
    buildThisPlan,
    grantChatProjectWrite,
    undoChatGrant,
    confirmFolderAndRetry,
    handleUseHarnessFix,
    handleAddProject,
    handlePickProjectFix,
    switchBranch,
  };
}
