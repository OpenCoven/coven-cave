"use client";

import dynamic from "next/dynamic";
import type { AutoMissionRecord } from "@/lib/auto-mission-state";
import {
  accessRefusalActions,
  refusalAccessFix,
  type AccessBlockerFix,
  type AccessGrantTarget,
  type AccessRefusalCode,
  type ChatBuildAccess,
} from "@/lib/chat-access-escape";
import { projectNameForRoot } from "@/lib/chat-add-project";
import { shouldShowChatArchiveNudge } from "@/lib/chat-archive-nudge";
import type { modelRefusalFix } from "@/lib/chat-error-copy";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import { CODEX_SANDBOX_GUIDE_URL, refusalCopy, type TurnRefusal } from "@/lib/chat-refusal";
import type { Turn } from "@/lib/chat-turn-state";
import type { CaveProject } from "@/lib/cave-projects-types";
import type { CommandPermissionMode } from "@/lib/command-controls";
import { openFamiliarProjects } from "@/lib/familiar-projects-events";
import { canonicalHarnessId } from "@/lib/harness-adapters";
import { authRecoveryHarness, type HarnessAuthFailure } from "@/lib/harness-failure";
import { Icon } from "@/lib/icon";
import type { LocalCodexRefusalCode } from "@/lib/local-codex";
import { projectAccessLabel } from "@/lib/project-access-levels";
import type { PromptOption } from "@/lib/slash-prompt";
import type { Familiar, SessionRow } from "@/lib/types";
import type { useRuntimeModelInventory } from "@/lib/use-runtime-model-options";
import { ChatArchiveNudge } from "@/components/chat-archive-nudge";
import { IconButton } from "@/components/ui/icon-button";
import { ChatErrorStrip, CLAUDE_USAGE_SETTINGS_URL } from "../chat-view-error-strip";
import type { ChatSendOptions, FailedSend } from "./chat-view-helpers";

// Non-initial modals and overlays code-split out of `/` first load:
const HarnessAuthTerminal = dynamic(
  () => import("@/components/harness-auth-terminal").then((m) => m.HarnessAuthTerminal),
  { ssr: false },
);
const PromptSnippetsModal = dynamic(
  () => import("@/components/prompt-snippets-modal").then((m) => m.PromptSnippetsModal),
  { ssr: false },
);
const VoiceCallOverlay = dynamic(
  () => import("../voice-call-overlay").then((m) => m.VoiceCallOverlay),
  { ssr: false },
);
const AutoModeFeedbackModal = dynamic(
  () => import("@/components/auto-mode-feedback-modal").then((m) => m.AutoModeFeedbackModal),
  { ssr: false },
);
const SaveTemplateModal = dynamic(
  () => import("@/components/save-template-modal").then((m) => m.SaveTemplateModal),
  { ssr: false },
);

export interface ChatAccessRefusalState {
  code: AccessRefusalCode;
  requested: CommandPermissionMode;
  refusal?: TurnRefusal | null;
  fix?: AccessBlockerFix | null;
  ruledOut: readonly CommandPermissionMode[];
}

export interface ChatDebugErrorState {
  turnId?: string;
  code?: string;
  harness?: string;
  model?: string | null;
  localRefusal?: LocalCodexRefusalCode;
  seq: number;
}

export interface ChatErrorAndOverlaysProps {
  familiar: Familiar;
  sessionId: string | null;
  session: SessionRow | null | undefined;
  turns: Turn[];
  offlineReadOnly: boolean;
  busy: boolean;
  input: string;
  // Errors & recovery
  reflectError: string | null;
  onDismissReflectError: () => void;
  signInFailure: HarnessAuthFailure | null;
  onCloseSignInFailure: () => void;
  error: string | null;
  accessRefusal: ChatAccessRefusalState | null;
  debugError: ChatDebugErrorState | null;
  buildAccess: ChatBuildAccess | null;
  accessProject: CaveProject | null;
  grantableProject: CaveProject | null;
  lastFailedSend: FailedSend | null;
  accessActionBusy: boolean;
  effectivePermissionMode: CommandPermissionMode;
  buildReach: string | null;
  retryPending: boolean;
  projectRootRequired: boolean;
  modelHarness: string;
  modelFix: ReturnType<typeof modelRefusalFix>;
  modelFixState: "idle" | "saving" | "failed";
  composerModelOptions: ReturnType<typeof useRuntimeModelInventory>["models"];
  composerModelInventory: ReturnType<typeof useRuntimeModelInventory>;
  projectAccessRoot: string | null;
  addingProject: boolean;
  folderConfirm: { message: string } | null;
  confirmingFolder: boolean;
  projectsFixNeeded: boolean;
  privateStateProjectRoot: string | null;
  privateStateChatFolder: string | null;
  pickableProjects: CaveProject[];
  earlierRunSessionId: string | null;
  earlierRunId: string | null;
  grantChatProjectWrite: (retry: boolean, target?: AccessGrantTarget | null) => Promise<void>;
  onContinueWithoutRefusal: (refusal: TurnRefusal) => void;
  onOpenExternalGuide: (url: string) => void;
  onUpdateCoven: () => void;
  onChooseRuntime: (from: HTMLElement) => void;
  onOpenSetup: () => void;
  onRetryWithAccess: (mode: CommandPermissionMode) => void;
  onOpenPrivateStateProjects: (root: string) => void;
  onSendWithFittingRuntime: (target: { runtime: string; model: string }) => void;
  onSendWithFittingModel: (model: string) => void;
  onRetryFromErrorCard: () => void;
  onErrorCardRetryShown: (shown: boolean) => void;
  onOpenDebug: () => void;
  handleUseHarnessFix: (runtime: string) => void;
  onLeaveChatForSettings: (href: string) => void;
  retryFailedSend: (options: Partial<ChatSendOptions>) => void;
  onOpenUrl?: (url: string) => void;
  handleAddProject: () => void;
  confirmFolderAndRetry: () => Promise<void>;
  handlePickProjectFix: (projectId: string) => void;
  overflowAddProject: { beginAddProject: () => void };
  onStopEarlierRun: () => void;
  onDismiss: () => void;
  // Archive nudge & docked composer slot
  linkedContext: ChatLinkedContext | null;
  archiveNudgeDismissed: boolean;
  autoMissionActive: boolean;
  voiceCallOpen: boolean;
  archiving: boolean;
  setChatArchived: (archived: boolean) => Promise<void>;
  dismissArchiveNudge: () => void;
  dockedComposer: React.ReactNode;
  // Overlays / modals
  onCloseVoiceCall: () => void;
  promptSnippetsOpen: boolean;
  prompts: PromptOption[];
  setPromptSnippetsOpen: (open: boolean) => void;
  insertPrompt: (prompt: PromptOption) => void;
  saveTemplateSeed: string | null;
  setSaveTemplateSeed: (seed: string | null) => void;
  autoFeedbackOpen: boolean;
  autoMission: AutoMissionRecord | null;
  onCloseAutoFeedback: () => void;
}

export function ChatErrorAndOverlays({
  familiar,
  sessionId,
  session,
  turns,
  offlineReadOnly,
  busy,
  input,
  reflectError,
  onDismissReflectError,
  signInFailure,
  onCloseSignInFailure,
  error,
  accessRefusal,
  debugError,
  buildAccess,
  accessProject,
  grantableProject,
  lastFailedSend,
  accessActionBusy,
  effectivePermissionMode,
  buildReach,
  retryPending,
  projectRootRequired,
  modelHarness,
  modelFix,
  modelFixState,
  composerModelOptions,
  composerModelInventory,
  projectAccessRoot,
  addingProject,
  folderConfirm,
  confirmingFolder,
  projectsFixNeeded,
  privateStateProjectRoot,
  privateStateChatFolder,
  pickableProjects,
  earlierRunSessionId,
  earlierRunId,
  grantChatProjectWrite,
  onContinueWithoutRefusal,
  onOpenExternalGuide,
  onUpdateCoven,
  onChooseRuntime,
  onOpenSetup,
  onRetryWithAccess,
  onOpenPrivateStateProjects,
  onSendWithFittingRuntime,
  onSendWithFittingModel,
  onRetryFromErrorCard,
  onErrorCardRetryShown,
  onOpenDebug,
  handleUseHarnessFix,
  onLeaveChatForSettings,
  retryFailedSend,
  onOpenUrl,
  handleAddProject,
  confirmFolderAndRetry,
  handlePickProjectFix,
  overflowAddProject,
  onStopEarlierRun,
  onDismiss,
  linkedContext,
  archiveNudgeDismissed,
  autoMissionActive,
  voiceCallOpen,
  archiving,
  setChatArchived,
  dismissArchiveNudge,
  dockedComposer,
  onCloseVoiceCall,
  promptSnippetsOpen,
  prompts,
  setPromptSnippetsOpen,
  insertPrompt,
  saveTemplateSeed,
  setSaveTemplateSeed,
  autoFeedbackOpen,
  autoMission,
  onCloseAutoFeedback,
}: ChatErrorAndOverlaysProps) {
  let accessFix: React.ComponentProps<typeof ChatErrorStrip>["accessFix"];
  if (accessRefusal) {
    // A refusal the runtime described picks its own buttons and words (#7104).
    const refusal = accessRefusal.refusal ?? null;
    const fromRefusal = refusal ? refusalAccessFix(refusal, { buildRunnable: buildAccess?.available !== false }) : null;
    accessFix = {
      actions: (fromRefusal?.actions ?? accessRefusalActions({
        code: accessRefusal.code,
        requested: accessRefusal.requested,
        buildAccess: accessRefusal.ruledOut.includes("full") && buildAccess?.available !== false
          ? { available: false, code: accessRefusal.code, message: "" }
          : buildAccess,
        exploreUnavailable: accessRefusal.ruledOut.includes("read"),
        projectAccess: accessProject?.access ?? null,
        projectPrivateState: accessProject?.privateState === true,
        canGrant: Boolean(grantableProject && lastFailedSend),
        fix: accessRefusal.fix,
      })).filter((action) => action === "open-project-access" || action === "continue-without"
        || action === "sandbox-guide" || action === "update-coven"
        || action === "choose-runtime" || action === "open-setup" || Boolean(lastFailedSend)),
      familiarName: familiar.display_name,
      projectName: fromRefusal ? fromRefusal.grant?.projectName ?? null : accessProject?.name ?? null,
      grantAccess: fromRefusal?.grant?.access ?? "write",
      copy: refusal ? refusalCopy(refusal, familiar.display_name) : null,
      // Retry resends the refused turn unchanged, so it can only be
      // refused again. Runtime blockers keep Retry: it follows a runtime
      // switch in the composer (#6419).
      replacesRetry: Boolean(fromRefusal) || accessRefusal.code === "project_write_access_required",
      busy: busy || accessActionBusy,
      onGrantWriteAndRetry: () => void grantChatProjectWrite(true, fromRefusal?.grant ?? null),
      onContinueWithout: refusal ? () => onContinueWithoutRefusal(refusal) : undefined,
      onOpenSandboxGuide: () => onOpenExternalGuide(CODEX_SANDBOX_GUIDE_URL),
      onUpdateCoven,
      exploring: effectivePermissionMode === "read",
      buildProjectName: accessProject?.name ?? null,
      buildReachNote: buildReach,
      onChooseRuntime,
      onOpenSetup,
      onRetryExplore: () => onRetryWithAccess("read"),
      onRetryBuild: () => onRetryWithAccess("full"),
      // Familiar → Projects, for this chat's familiar: a split or side
      // chat can belong to a different one from the sidebar's.
      onOpenProjectAccess: () => openFamiliarProjects({ familiarId: familiar.id }),
    };
  }

  return (
    <>
      {reflectError ? (
        <div
          role="alert"
          className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-md border border-[color-mix(in_oklch,var(--color-warning)_40%,transparent)] bg-[color-mix(in_oklch,var(--color-warning)_18%,transparent)] px-3 py-2 text-xs text-[var(--color-warning)]"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Icon name="ph:warning-circle" width={13} className="shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{reflectError}</span>
          </span>
          <IconButton
            icon="ph:x-bold"
            size="xs"
            onClick={onDismissReflectError}
            aria-label="Dismiss reflection error"
          />
        </div>
      ) : null}

      {signInFailure ? (
        <HarnessAuthTerminal failure={signInFailure} onClose={onCloseSignInFailure} />
      ) : null}

      {error ? (
        <ChatErrorStrip
          message={error}
          accessFix={accessFix}
          code={debugError?.code}
          localRefusal={debugError?.localRefusal}
          errorSeq={debugError?.seq ?? 0}
          failingTurn={
            debugError?.turnId ? turns.find((t) => t.id === debugError.turnId) ?? null : null
          }
          canRetry={!!lastFailedSend && !projectRootRequired}
          busy={busy}
          retryPending={retryPending}
          failedHarness={debugError?.harness}
          currentHarness={modelHarness}
          modelFix={modelFix ? {
            ...modelFix,
            state: modelFixState,
            // Moving also changes what this familiar's new chats use.
            changesFamiliar: modelFix.move && canonicalHarnessId(familiar.harness ?? "") !== canonicalHarnessId(modelFix.move.runtime)
              ? familiar.display_name : null,
            onMove: () => { if (modelFix.move) onSendWithFittingRuntime(modelFix.move); },
            onStay: () => { if (modelFix.stay) onSendWithFittingModel(modelFix.stay.model); },
          } : undefined}
          draftWaiting={Boolean(input.trim())}
          onRetry={onRetryFromErrorCard}
          onRetryShown={onErrorCardRetryShown}
          onOpenDebug={onOpenDebug}
          onUseHarness={lastFailedSend ? handleUseHarnessFix : undefined}
          onOpenSetup={onOpenSetup}
          onChooseRuntime={onChooseRuntime}
          // Settings holds a runtime's update (#7104).
          onUpdateRuntime={onLeaveChatForSettings}
          authFamiliarId={familiar.id}
          harnessId={authRecoveryHarness(debugError?.harness, session?.harness, familiar.harness)}
          usageLimitModel={debugError?.model ?? null}
          modelOptions={composerModelOptions}
          modelInventory={composerModelInventory}
          onRetryWithModel={
            lastFailedSend
              ? (modelId) => retryFailedSend({ modelOverride: modelId, modelOverrideScope: "next-message" })
              : undefined
          }
          onManageUsage={() => {
            if (onOpenUrl) onOpenUrl(CLAUDE_USAGE_SETTINGS_URL);
            else window.open(CLAUDE_USAGE_SETTINGS_URL, "_blank", "noopener,noreferrer");
          }}
          addProjectLabel={
            projectAccessRoot ? `Add "${projectNameForRoot(projectAccessRoot)}" as project` : undefined
          }
          addingProject={addingProject}
          onAddProject={projectAccessRoot ? handleAddProject : undefined}
          onConfirmFolder={
            folderConfirm && error === folderConfirm.message
              ? () => void confirmFolderAndRetry()
              : undefined
          }
          confirmingFolder={confirmingFolder}
          onOpenProjects={
            projectsFixNeeded
              ? () => openFamiliarProjects({ familiarId: familiar.id })
              : privateStateProjectRoot
                ? () => onOpenPrivateStateProjects(privateStateProjectRoot)
                : undefined
          }
          pickProjectOptions={
            projectRootRequired
              ? pickableProjects
                  .map((project) => ({
                    id: project.id,
                    name: `${project.name} · ${projectAccessLabel(project.access!)}`,
                  }))
              : undefined
          }
          pickProjectEmptyLabel={
            privateStateChatFolder ? "No other project yet. Add a folder to run this chat there." : undefined
          }
          onPickProject={projectRootRequired ? handlePickProjectFix : undefined}
          onRegisterProject={
            projectRootRequired && pickableProjects.length === 0
              ? overflowAddProject.beginAddProject
              : undefined
          }
          onStopEarlierRun={
            earlierRunSessionId && earlierRunSessionId === sessionId && earlierRunId
              ? onStopEarlierRun
              : undefined
          }
          onDismiss={onDismiss}
        />
      ) : null}

      {!offlineReadOnly && shouldShowChatArchiveNudge({
        taskLifecycle: linkedContext?.task?.lifecycle ?? null,
        sessionArchived: Boolean(session?.archived_at),
        dismissed: archiveNudgeDismissed,
        sessionBusy: busy || autoMissionActive || voiceCallOpen || session?.status === "running",
      }) ? (
        <ChatArchiveNudge
          taskTitle={linkedContext?.task?.title ?? ""}
          onArchive={() => void setChatArchived(true)}
          onDismiss={dismissArchiveNudge}
          archiving={archiving}
        />
      ) : null}
      {dockedComposer}
      {voiceCallOpen && sessionId && !offlineReadOnly && (
        <VoiceCallOverlay
          familiar={familiar}
          sessionId={sessionId}
          onClose={onCloseVoiceCall}
        />
      )}
      {promptSnippetsOpen ? (
        <PromptSnippetsModal
          open={promptSnippetsOpen}
          onClose={() => setPromptSnippetsOpen(false)}
          prompts={prompts}
          onPick={(p) => {
            setPromptSnippetsOpen(false);
            insertPrompt(p);
          }}
        />
      ) : null}
      {saveTemplateSeed !== null ? (
        <SaveTemplateModal
          open={saveTemplateSeed !== null}
          onClose={() => setSaveTemplateSeed(null)}
          initialBody={saveTemplateSeed ?? ""}
        />
      ) : null}
      {autoFeedbackOpen ? (
        <AutoModeFeedbackModal
          open={autoFeedbackOpen}
          onClose={onCloseAutoFeedback}
          familiarId={familiar.id}
          mission={autoMission?.mission ?? ""}
          outcome={autoMission?.outcome ?? null}
        />
      ) : null}
    </>
  );
}
