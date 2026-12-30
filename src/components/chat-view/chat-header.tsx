"use client";

import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import type { ChatHistoryState } from "@/lib/chat/history-load";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import { responseMetadataIdentity, runtimeIdentityGaps } from "@/lib/chat-response-metadata";
import type { ChatTurnLifecycle, Turn } from "@/lib/chat-turn-state";
import type { ChatUsagePlanSnapshot } from "@/lib/chat-usage-plan";
import type { CaveProject } from "@/lib/cave-projects-types";
import { Icon } from "@/lib/icon";
import { platformizeHint, type KeySymbols } from "@/lib/platform-keys";
import type { Familiar, SessionRow } from "@/lib/types";
import { ChatPhoneCodeRailToggle, ChatPhoneThreadsToggle } from "@/components/chat-phone-header-controls";
import { ArchiveChatButton, SessionOverflowMenu, VoiceCallButton } from "@/components/chat-session-header";
import { ChatSessionContextRow } from "@/components/chat-session-context-row";
import { FamiliarIcon } from "@/components/familiar-icon";
import { ProjectRootWorkspaceNotice } from "@/components/project-root-workspace-notice";
import { runtimeDisplayName } from "@/components/runtime-logo";
import { MobileChatContextMenu, MobileHeaderTask } from "../chat-view-mobile-chrome";
import { ProgressFamiliarContext, RunActivityStrip } from "./chat-view-activity";
import { MetaLine, MetaLineStartDaemon } from "./chat-view-meta-line";

export interface ChatHeaderProps {
  familiar: Familiar;
  taskTitle?: string;
  sessionId: string | null;
  session: SessionRow | null | undefined;
  launchStubSession: SessionRow | null;
  turns: Turn[];
  activePendingTurn: Turn | undefined;
  lastSettledAssistantTurn: Turn | undefined;
  activeLifecycle: ChatTurnLifecycle | null;
  displayResponseMetadata: ChatResponseMetadata | undefined;
  linkedContext: ChatLinkedContext | null;
  historyState: ChatHistoryState;
  historyDenied: boolean;
  offlineReadOnly: boolean;
  busy: boolean;
  error: string | null;
  daemonRunning?: boolean;
  usagePlan: ChatUsagePlanSnapshot | null;
  projectRoot?: string;
  projects: CaveProject[];
  resolvedProjectId: string | null;
  setProjectIdDraft: (projectId: string) => void;
  modelHarness: string;
  composerModelValue: string | null;
  voiceCallOpen: boolean;
  onOpenVoiceCall: () => void;
  archiving: boolean;
  setChatArchived: (next: boolean) => Promise<void>;
  findOpen: boolean;
  onOpenFind: () => void;
  keys: KeySymbols;
  onOpenTask?: (taskId: string) => void;
  onSessionsChanged?: () => void;
  generateTitleFromTranscript: () => string | null;
  onOpenDebugModal: () => void;
  onOpenDebug: () => void;
  canOpenChatWindow: boolean;
  onOpenSessionInNewWindow: () => void;
  onOpenGuidance: () => void;
  guidanceLabel: string;
  promotableFamiliars: Familiar[];
  promoteToCoven: (familiarId: string) => void;
  reflecting: boolean;
  reflectTranscript: string | null;
  onReflect: () => void;
  deleting: boolean;
  deleteChat: () => Promise<void>;
  setupCandidateRoot: string | null;
  onSetupCandidateRoot: (root: string) => void;
  overflowAddProject: {
    beginAddProject: () => void;
    addError: string | null;
    addErrorCode: string | null;
  };
}

export function ChatHeader({
  familiar,
  taskTitle,
  sessionId,
  session,
  launchStubSession,
  turns,
  activePendingTurn,
  lastSettledAssistantTurn,
  activeLifecycle,
  displayResponseMetadata,
  linkedContext,
  historyState,
  historyDenied,
  offlineReadOnly,
  busy,
  error,
  daemonRunning,
  usagePlan,
  projectRoot,
  projects,
  resolvedProjectId,
  setProjectIdDraft,
  modelHarness,
  composerModelValue,
  voiceCallOpen,
  onOpenVoiceCall,
  archiving,
  setChatArchived,
  findOpen,
  onOpenFind,
  keys,
  onOpenTask,
  onSessionsChanged,
  generateTitleFromTranscript,
  onOpenDebugModal,
  onOpenDebug,
  canOpenChatWindow,
  onOpenSessionInNewWindow,
  onOpenGuidance,
  guidanceLabel,
  promotableFamiliars,
  promoteToCoven,
  reflecting,
  reflectTranscript,
  onReflect,
  deleting,
  deleteChat,
  setupCandidateRoot,
  onSetupCandidateRoot,
  overflowAddProject,
}: ChatHeaderProps) {
  return (
    <header className="cave-chat-linear-header reveal-scope">
      <div className="cave-mobile-header-identity">
        <ChatPhoneThreadsToggle />
        {!taskTitle && (
          <div className="cave-mobile-header-familiar">
            <FamiliarIcon familiar={familiar} size="sm" />
            <div className="min-w-0">
              <div className="truncate text-[length:var(--text-base)] font-semibold leading-tight text-[var(--text-primary)]">{familiar.display_name}</div>
              {/* The composer's resolved runtime and selected model, so the
                  phone states the same facts as the composer below it rather
                  than the familiar's config (#5954). */}
              <div className="truncate font-mono text-[length:var(--text-2xs)] leading-tight text-[var(--text-muted)]">
                {runtimeDisplayName(modelHarness)}
                {composerModelValue ? ` · ${composerModelValue}` : ""}
              </div>
            </div>
          </div>
        )}
        <ChatPhoneCodeRailToggle />
        <MobileChatContextMenu
          familiar={familiar}
          session={session ?? null}
          daemonRunning={daemonRunning}
          linkedContext={linkedContext}
          historyState={historyState}
          projectRoot={projectRoot}
          onOpenDebug={sessionId ? onOpenDebugModal : undefined}
        />
      </div>
      {/* Ready is the resting state and says nothing (#7312). Offline gets its
          own line, so it never covers the familiar's name. */}
      {!taskTitle && daemonRunning === false ? (
        <div className="cave-mobile-offline">
          <Icon name="ph:plugs" width={14} aria-hidden />
          <span className="cave-mobile-offline__text">Server offline</span>
          <MetaLineStartDaemon />
        </div>
      ) : null}
      {!taskTitle && linkedContext?.task ? (
        <MobileHeaderTask task={linkedContext.task} onOpenTask={onOpenTask} />
      ) : null}
      <div className="cave-chat-header-row">
        <MetaLine
          taskTitle={taskTitle}
          session={session ?? launchStubSession}
          hasResponse={Boolean(activePendingTurn || lastSettledAssistantTurn)}
          linkedContext={linkedContext}
          checkingHistory={Boolean(sessionId && (historyState === "idle" || historyState === "loading" || historyState === "revalidating"))}
          historyDenied={historyDenied}
          busy={busy}
          lifecycle={activeLifecycle}
          pendingSince={activePendingTurn?.createdAt ?? null}
          error={!!error}
          daemonRunning={daemonRunning}
          durationMs={lastSettledAssistantTurn?.durationMs}
          usage={lastSettledAssistantTurn?.usage}
          costUsd={lastSettledAssistantTurn?.costUsd}
          usagePlan={usagePlan}
          responseMetadata={displayResponseMetadata}
          familiar={familiar}
          projectRoot={projectRoot}
          onSessionsChanged={onSessionsChanged}
          generateTitle={generateTitleFromTranscript}
          readOnly={offlineReadOnly}
        >
          <div className="cave-chat-header-status">
            {sessionId !== null || turns.length > 0 ? (
              <ChatSessionContextRow
                usage={lastSettledAssistantTurn?.usage}
                costUsd={lastSettledAssistantTurn?.costUsd}
              />
            ) : null}
            <ProgressFamiliarContext.Provider value={familiar.id}>
              <RunActivityStrip
                activeTurn={activePendingTurn}
                lastTurn={lastSettledAssistantTurn}
                turns={turns}
                identityGaps={lastSettledAssistantTurn ? runtimeIdentityGaps(responseMetadataIdentity(displayResponseMetadata)) : []}
              />
            </ProgressFamiliarContext.Provider>
          </div>
        </MetaLine>
        <div className="cave-chat-session-actions">
          {/* cave-zolo: lifecycle + call verbs are direct icons (the kebab
              no longer hides them). Voice joins the hover-reveal quick set;
              Archive stays always-visible (the design's "Mark done" slot,
              chat-revamp 1b) and flips to Unarchive on archived sessions so
              restore is one click too. Delete lives in the kebab with its
              confirm step (#5953). */}
          {sessionId && session && !offlineReadOnly ? (
            <VoiceCallButton
              familiar={familiar}
              voiceActive={voiceCallOpen}
              onOpenVoice={onOpenVoiceCall}
            />
          ) : null}
          {sessionId && session && !offlineReadOnly ? (
            <ArchiveChatButton
              archived={Boolean(session.archived_at)}
              archiving={archiving}
              onSetArchived={(next) => void setChatArchived(next)}
            />
          ) : null}
          {/* cave-7gr08: the header keeps only the trigger — the search
              itself lives in the band under the title row. */}
          {turns.length > 0 && !findOpen ? (
            <button
              type="button"
              className="focus-ring"
              title={platformizeHint("Find in conversation (⌘F)", keys)}
              aria-label="Find in conversation"
              onClick={onOpenFind}
            >
              <Icon name="ph:magnifying-glass" width={12} aria-hidden />
            </button>
          ) : null}
          {sessionId && !offlineReadOnly && (
            <SessionOverflowMenu
              key={sessionId}
              familiarId={familiar.id}
              projects={projects}
              projectId={resolvedProjectId}
              onProjectChange={setProjectIdDraft}
              onAddProject={overflowAddProject.beginAddProject}
              sessionId={sessionId}
              hasTurns={turns.length > 0}
              onOpenDebug={onOpenDebug}
              onOpenInNewWindow={canOpenChatWindow ? onOpenSessionInNewWindow : undefined}
              onOpenGuidance={onOpenGuidance}
              guidanceLabel={guidanceLabel}
              promotableFamiliars={promotableFamiliars}
              onPromoteToCoven={promoteToCoven}
              reflecting={reflecting}
              onReflect={familiar.id && reflectTranscript ? onReflect : undefined}
              deleting={deleting}
              onDelete={() => void deleteChat()}
              registerCurrentRoot={setupCandidateRoot ?? undefined}
              onRegisterCurrentRoot={
                setupCandidateRoot ? () => onSetupCandidateRoot(setupCandidateRoot) : undefined
              }
            />
          )}
          {overflowAddProject.addError ? (
            <ProjectRootWorkspaceNotice
              className="cave-project-picker__error"
              code={overflowAddProject.addErrorCode}
              error={overflowAddProject.addError}
            />
          ) : null}
        </div>
      </div>
    </header>
  );
}
